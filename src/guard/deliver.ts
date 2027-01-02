// Webhook delivery (G1 design §3 C / §4, approved 2026-12-29).
// - POST the stored JSON body, signed: keldrin-signature: v1=<HMAC-SHA256(secret, `${timestamp}.${body}`)>,
//   keldrin-timestamp, keldrin-event-id. Same event id on every attempt, so consumers can drop duplicates.
// - Success = any 2xx within 10 s. Redirects are not followed. At most 512 bytes of the answer are kept (as an error).
// - The address is resolved for every attempt and the connection is pinned to the checked address (no DNS rebinding):
//   private, loopback, link-local, CGNAT, reserved and metadata addresses are refused.
// - Retries after 1 m, 5 m, 15 m, 1 h, 3 h, 6 h, 12 h (about 22 h in all), then the delivery is "dead" (replayable).
// - An endpoint failing for 72 h in a row is switched off with the reason shown to the account.
import { request } from "node:https";
import type { PGlite } from "@electric-sql/pglite";
import { decryptSecret, sign, type SigningConfig } from "./crypto.ts";
import { isPrivateAddress, resolvesPublic, webhookUrlProblem } from "./ssrf.ts";
import { sendChannel } from "./channels.ts";

export const RETRY_MINUTES = [1, 5, 15, 60, 180, 360, 720];
export const DISABLE_AFTER_MS = 72 * 3600_000;
/** Hard limit for one attempt: connect, TLS, headers and body together (independent review 2026-12-29: an idle
 *  timeout alone let a server that trickles bytes hold the job open). */
export const SEND_DEADLINE_MS = 10_000;
/** A claimed row is not picked again for this long, so overlapping runs never send it twice. */
export const CLAIM_MS = 5 * 60_000;
/** Sends per account per run (re-review 2026-12-29: one account's slow endpoint or replays must not delay the rest). */
export const PER_ACCOUNT_PER_RUN = 10;
/** Timed-out sends after which an account gets no more sends in this run (G2 review 2026-12-29). */
export const SLOW_PER_ACCOUNT = 2;

export type SendResult = { ok: boolean; status: number | null; error: string | null; ms: number };
export type Sender = (url: string, headers: Record<string, string>, body: string) => Promise<SendResult>;

/** The real sender: https only, the checked address pinned, 10 s limit, no redirects, 512-byte answer cap. */
export const httpsSender: Sender = async (url, headers, body) => {
  const t0 = Date.now();
  const problem = webhookUrlProblem(url);
  if (problem) return { ok: false, status: null, error: problem, ms: 0 };
  const u = new URL(url);
  // the name lookup counts against the same 10 s limit (G2 review nit 2026-12-29: a slow DNS answer could hold the job)
  let dnsTimer: ReturnType<typeof setTimeout> | undefined;
  const pub = await Promise.race([
    resolvesPublic(u.hostname),
    new Promise<{ ok: false; reason: string }>((r) => { dnsTimer = setTimeout(() => r({ ok: false, reason: "the host did not resolve within 10 s" }), SEND_DEADLINE_MS); }),
  ]);
  clearTimeout(dnsTimer);
  if (!pub.ok) return { ok: false, status: null, error: pub.reason, ms: Date.now() - t0 };
  return new Promise<SendResult>((resolve) => {
    let done = false;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const finish = (r: Omit<SendResult, "ms">) => { if (!done) { done = true; clearTimeout(deadline); resolve({ ...r, ms: Date.now() - t0 }); } };
    const req = request({
      host: u.hostname, servername: u.hostname, port: 443, path: u.pathname + u.search, method: "POST",
      headers: { ...headers, "content-length": Buffer.byteLength(body) },
      // connect only to the address checked above (and re-check it, in case the resolver is consulted again)
      lookup: (_h: string, opts: any, cb: any) => {
        if (isPrivateAddress(pub.address)) return cb(new Error("private address"));
        return opts && opts.all ? cb(null, [{ address: pub.address, family: pub.address.includes(":") ? 6 : 4 }]) : cb(null, pub.address, pub.address.includes(":") ? 6 : 4);
      },
      timeout: 10_000,
    }, (res) => {
      let got = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => {
        got += c.slice(0, 512 - got.length);
        if (got.length >= 512) { res.destroy(); finishFromStatus(); } // keep at most 512 characters; read no more
      });
      const finishFromStatus = () => {
        const s = res.statusCode ?? 0;
        finish(s >= 200 && s < 300 ? { ok: true, status: s, error: null } : { ok: false, status: s, error: s >= 300 && s < 400 ? "redirects are not followed" : got.replace(/\s+/g, " ").slice(0, 200) || `HTTP ${s}` });
      };
      res.on("end", finishFromStatus);
      res.on("error", () => finish({ ok: false, status: res.statusCode ?? null, error: "the answer was cut off" }));
    });
    req.on("timeout", () => { req.destroy(); finish({ ok: false, status: null, error: "no answer within 10 s" }); });
    deadline = setTimeout(() => { req.destroy(); finish({ ok: false, status: null, error: "not finished within 10 s" }); }, Math.max(0, SEND_DEADLINE_MS - (Date.now() - t0)));
    req.on("error", (e) => finish({ ok: false, status: null, error: (e as Error).message.slice(0, 200) }));
    req.end(body);
  });
};

/** The sender the API server uses for instant test alerts; tests swap in a fake so they never reach the network. */
let apiSender: Sender | null = null;
export function setApiSender(s: Sender | null): void { apiSender = s; }
export function currentApiSender(): Sender { return apiSender ?? httpsSender; }

/** Send one delivery to its endpoint: Telegram or Discord as text, a webhook as signed JSON. Used by the Guard job and
 *  by the instant test alert (051), so both send exactly the same way. */
export async function sendOne(cfg: SigningConfig, d: { kind: string; url: string; chat_id: string | null; secret_enc: string; event_id: string; body: unknown }, send: Sender = httpsSender): Promise<SendResult> {
  const body = typeof d.body === "string" ? d.body : JSON.stringify(d.body);
  if (d.kind === "discord" || d.kind === "telegram") return sendChannel(d.kind, d.url, d.chat_id, body, send);
  const secret = decryptSecret(cfg, d.secret_enc);
  if (secret === null) return { ok: false, status: null, error: "signing secret unreadable (key changed?)", ms: 0 };
  const ts = Math.floor(Date.now() / 1000); // per send, so a late send in a long run is still inside the 5-minute window
  return send(d.url, { "content-type": "application/json", "user-agent": "keldrin-guard/1", "keldrin-event-id": d.event_id, "keldrin-timestamp": String(ts), "keldrin-signature": sign(secret, ts, body) }, body);
}

/** Send every due delivery (pending, or failed with its retry time reached) of active accounts. Each row is claimed first
 *  (its next attempt moved CLAIM_MS ahead, skipping rows another run holds), so overlapping runs never send one twice
 *  and a run that is killed mid-send cannot block the queue. Stops starting new sends after `budgetMs`. */
export async function deliverDue(db: PGlite, cfg: SigningConfig, send: Sender = httpsSender, now = new Date(), limit = 200, budgetMs = 150_000): Promise<{ sent: number; failed: number; dead: number; disabled: number }> {
  const t0 = Date.now();
  const due = (await db.query<{ id: number; account_id: number; n: number | string; event_id: string; body: unknown; attempts: number; endpoint_id: number; url: string; secret_enc: string; kind: string; chat_id: string | null }>(
    `WITH ranked AS (
       SELECT d.id, row_number() OVER (PARTITION BY d.account_id ORDER BY d.next_attempt_at, d.id) AS n FROM guard_deliveries d
         JOIN guard_endpoints e ON e.id = d.endpoint_id JOIN guard_accounts a ON a.id = d.account_id
        WHERE d.status IN ('pending', 'failed') AND d.next_attempt_at <= $1 AND e.active AND e.deleted_at IS NULL AND a.status = 'active'),
     c AS (
       SELECT d.id, r.n FROM guard_deliveries d JOIN ranked r ON r.id = d.id
        WHERE r.n <= $4 -- at most PER_ACCOUNT_PER_RUN per account, so one account cannot use up the run for everyone
        ORDER BY r.n, d.next_attempt_at, d.id LIMIT $2 FOR UPDATE OF d SKIP LOCKED)
     UPDATE guard_deliveries d SET next_attempt_at = $3 FROM c, guard_endpoints e
      -- re-check on the newest row version: an instant test send (051) may have claimed or delivered it meanwhile
      WHERE d.id = c.id AND e.id = d.endpoint_id AND d.status IN ('pending', 'failed') AND d.next_attempt_at <= $1
     RETURNING d.id, d.account_id, c.n, d.event_id, d.body, d.attempts, e.id AS endpoint_id, e.url, e.secret_enc, e.kind, e.chat_id`,
    [now.toISOString(), limit, new Date(now.getTime() + CLAIM_MS).toISOString(), PER_ACCOUNT_PER_RUN]))
    // round-robin: every account's first delivery, then every account's second, … (G2 review 2026-12-29: sending in id
    // order let one account's old deliveries use most of the run)
    .rows.sort((a, b) => Number(a.n) - Number(b.n) || a.id - b.id);
  const slow = new Map<number, number>(); // per account: sends that hit the 10 s limit in this run
  let sent = 0, failed = 0, dead = 0, disabled = 0;
  for (const d of due) {
    if (Date.now() - t0 > budgetMs) break; // the rest stay claimed for CLAIM_MS, then the next run sends them
    // an account whose endpoint timed out twice in this run gets no more sends this run (its rows wait CLAIM_MS, with no
    // attempt counted), so one slow endpoint cannot hold the run for everyone else
    if ((slow.get(d.account_id) ?? 0) >= SLOW_PER_ACCOUNT) continue;
    const r = await sendOne(cfg, d, send);
    // slow = timed out, or answered with an error only after 8 s (re-review 2026-12-29: a 5xx at 9.9 s dodged the cap)
    if (!r.ok && ((r.status === null && /within 10 s/.test(r.error ?? "")) || r.ms >= 8_000)) slow.set(d.account_id, (slow.get(d.account_id) ?? 0) + 1);
    const attempts = d.attempts + 1;
    const at = new Date(now.getTime() + (Date.now() - t0));
    if (r.ok) {
      sent++;
      await db.query("UPDATE guard_deliveries SET status = 'delivered', attempts = $2, last_status_code = $3, last_error = NULL, last_latency_ms = $4, delivered_at = $5 WHERE id = $1", [d.id, attempts, r.status, r.ms, at.toISOString()]);
      await db.query("UPDATE guard_endpoints SET failing_since = NULL WHERE id = $1", [d.endpoint_id]);
      continue;
    }
    const wait = RETRY_MINUTES[attempts - 1];
    const status = wait === undefined ? "dead" : "failed";
    if (status === "dead") dead++; else failed++;
    await db.query("UPDATE guard_deliveries SET status = $2, attempts = $3, last_status_code = $4, last_error = $5, last_latency_ms = $6, next_attempt_at = $7 WHERE id = $1",
      [d.id, status, attempts, r.status, r.error, r.ms, new Date(at.getTime() + (wait ?? 0) * 60_000).toISOString()]);
    // read the endpoint's failing-since afresh (a success earlier in this run may have cleared it)
    const f = (await db.query<{ failing_since: string | Date }>("UPDATE guard_endpoints SET failing_since = coalesce(failing_since, $2) WHERE id = $1 RETURNING failing_since", [d.endpoint_id, at.toISOString()])).rows[0];
    if (f && at.getTime() - new Date(f.failing_since).getTime() >= DISABLE_AFTER_MS) {
      const n = await db.query("UPDATE guard_endpoints SET active = false, disabled_reason = $2 WHERE id = $1 AND active RETURNING id", [d.endpoint_id, `switched off after failing for 72 hours (last error: ${r.error ?? r.status})`.slice(0, 300)]);
      if (n.rows.length) disabled++;
    }
  }
  return { sent, failed, dead, disabled };
}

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
import { decryptSecret, sign, type GuardConfig } from "./crypto.ts";
import { isPrivateAddress, resolvesPublic, webhookUrlProblem } from "./ssrf.ts";

export const RETRY_MINUTES = [1, 5, 15, 60, 180, 360, 720];
export const DISABLE_AFTER_MS = 72 * 3600_000;

export type SendResult = { ok: boolean; status: number | null; error: string | null; ms: number };
export type Sender = (url: string, headers: Record<string, string>, body: string) => Promise<SendResult>;

/** The real sender: https only, the checked address pinned, 10 s limit, no redirects, 512-byte answer cap. */
export const httpsSender: Sender = async (url, headers, body) => {
  const t0 = Date.now();
  const problem = webhookUrlProblem(url);
  if (problem) return { ok: false, status: null, error: problem, ms: 0 };
  const u = new URL(url);
  const pub = await resolvesPublic(u.hostname);
  if (!pub.ok) return { ok: false, status: null, error: pub.reason, ms: Date.now() - t0 };
  return new Promise<SendResult>((resolve) => {
    let done = false;
    const finish = (r: Omit<SendResult, "ms">) => { if (!done) { done = true; resolve({ ...r, ms: Date.now() - t0 }); } };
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
      res.on("data", (c: string) => { if (got.length < 512) got += c.slice(0, 512 - got.length); });
      res.on("end", () => {
        const s = res.statusCode ?? 0;
        finish(s >= 200 && s < 300 ? { ok: true, status: s, error: null } : { ok: false, status: s, error: s >= 300 && s < 400 ? "redirects are not followed" : got.replace(/\s+/g, " ").slice(0, 200) || `HTTP ${s}` });
      });
      res.on("error", () => finish({ ok: false, status: res.statusCode ?? null, error: "the answer was cut off" }));
    });
    req.on("timeout", () => { req.destroy(); finish({ ok: false, status: null, error: "no answer within 10 s" }); });
    req.on("error", (e) => finish({ ok: false, status: null, error: (e as Error).message.slice(0, 200) }));
    req.end(body);
  });
};

/** Send every due delivery (pending, or failed with its retry time reached). Returns counts. */
export async function deliverDue(db: PGlite, cfg: GuardConfig, send: Sender = httpsSender, now = new Date(), limit = 200): Promise<{ sent: number; failed: number; dead: number; disabled: number }> {
  const due = (await db.query<{ id: number; event_id: string; body: unknown; attempts: number; endpoint_id: number; url: string; secret_enc: string; failing_since: string | null }>(
    `SELECT d.id, d.event_id, d.body, d.attempts, e.id AS endpoint_id, e.url, e.secret_enc, e.failing_since
       FROM guard_deliveries d JOIN guard_endpoints e ON e.id = d.endpoint_id
      WHERE d.status IN ('pending', 'failed') AND d.next_attempt_at <= $1 AND e.active AND e.secret_enc <> 'deleted'
      ORDER BY d.next_attempt_at, d.id LIMIT $2`, [now.toISOString(), limit])).rows;
  let sent = 0, failed = 0, dead = 0, disabled = 0;
  for (const d of due) {
    const secret = decryptSecret(cfg, d.secret_enc);
    const body = typeof d.body === "string" ? d.body : JSON.stringify(d.body);
    const ts = Math.floor(now.getTime() / 1000);
    const r: SendResult = secret === null
      ? { ok: false, status: null, error: "signing secret unreadable (key changed?)", ms: 0 }
      : await send(d.url, { "content-type": "application/json", "user-agent": "keldrin-guard/1", "keldrin-event-id": d.event_id, "keldrin-timestamp": String(ts), "keldrin-signature": sign(secret, ts, body) }, body);
    const attempts = d.attempts + 1;
    if (r.ok) {
      sent++;
      await db.query("UPDATE guard_deliveries SET status = 'delivered', attempts = $2, last_status_code = $3, last_error = NULL, last_latency_ms = $4, delivered_at = $5 WHERE id = $1", [d.id, attempts, r.status, r.ms, now.toISOString()]);
      await db.query("UPDATE guard_endpoints SET failing_since = NULL WHERE id = $1", [d.endpoint_id]);
      continue;
    }
    const wait = RETRY_MINUTES[attempts - 1];
    const status = wait === undefined ? "dead" : "failed";
    if (status === "dead") dead++; else failed++;
    await db.query("UPDATE guard_deliveries SET status = $2, attempts = $3, last_status_code = $4, last_error = $5, last_latency_ms = $6, next_attempt_at = $7 WHERE id = $1",
      [d.id, status, attempts, r.status, r.error, r.ms, new Date(now.getTime() + (wait ?? 0) * 60_000).toISOString()]);
    const since = d.failing_since ? Date.parse(d.failing_since) : now.getTime();
    if (!d.failing_since) await db.query("UPDATE guard_endpoints SET failing_since = $2 WHERE id = $1 AND failing_since IS NULL", [d.endpoint_id, now.toISOString()]);
    else if (now.getTime() - since >= DISABLE_AFTER_MS) {
      const n = await db.query("UPDATE guard_endpoints SET active = false, disabled_reason = $2 WHERE id = $1 AND active RETURNING id", [d.endpoint_id, `switched off after failing for 72 hours (last error: ${r.error ?? r.status})`.slice(0, 300)]);
      if (n.rows.length) disabled++;
    }
  }
  return { sent, failed, dead, disabled };
}

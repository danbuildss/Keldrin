// Guard API (/v1/guard/*, G1 design §5, approved 2026-12-29). Every call needs `Authorization: Bearer kg_…`; the key's
// fingerprint goes to the guard_* SQL functions, which find the account themselves (no client-sent account id is ever
// trusted). Founder admin calls (/v1/internal/guard/*) need the admin token, checked by the server before this runs.
// Answers are never cached (no-store). Nothing here changes any keyless endpoint.
import type { PGlite } from "@electric-sql/pglite";
import { bearerKey, encryptSecret, guardConfig, keyHash, newApiKey, newBetaCode, newId, newWebhookSecret, type GuardConfig } from "./crypto.ts";
import { webhookUrlProblem } from "./ssrf.ts";
import { GUARD_ADMIN_SQL, GUARD_SQL } from "./sql.ts";
import { EVENT_NOTE } from "./detectors.ts";
import { newTopupToken, packOf, TOPUP_PACKS } from "./topup.ts";
import { currentApiSender, sendOne, type Sender } from "./deliver.ts";
import { challengeText, challengeValid, isAddress, readTreasuryTransfer, TX_RE, verifyWalletSignature, walletRpc } from "./wallet.ts";
import { DIRECT_PAY_TO } from "../pipeline/payments.ts";

type Json = Record<string, unknown>;
export type GuardOut = { status: number; body: Json };
const err = (status: number, code: string, message: string, hint?: string): GuardOut => ({ status, body: { error: { code, message, ...(hint ? { hint } : {}) } } });
const ok = (data: unknown, extra: Json = {}): GuardOut => ({ status: 200, body: { data, meta: { as_of: new Date().toISOString(), note: EVENT_NOTE, ...extra } } });

/** Event types a watchlist can enable (G0 event list). */
export const GUARD_TYPES = ["corporate_action.upcoming", "corporate_action.applied", "nav.stale", "nav.recovered", "price.gap_over", "price.gap_back",
  "liquidity.changed", "issuance.changed", "source.degraded", "source.restored"] as const;
/** Defaults (G1 D1: liquidity changes must hold ~10 minutes, two checks, before they fire; 0 = every change at first sight). */
export const DEFAULT_THRESHOLDS = { gap_pct: 2, liquidity_change_pct: 30, liquidity_persist_minutes: 10 } as const;
const PERSIST_ALLOWED = [0, 10];

const ADDR = /^0x[0-9a-fA-F]{40}$/;
const PUB = (p: string) => new RegExp(`^${p}_[0-9a-z]{12,32}$`);

/** Validate a watchlist body; returns the clean value or an error. */
export function parseWatchlist(b: unknown): { ok: { name: string; assets: string[]; types: string[]; thresholds: Json; active: boolean } } | { error: string } {
  if (!b || typeof b !== "object" || Array.isArray(b)) return { error: "the body must be a JSON object" };
  const o = b as Json;
  const name = typeof o.name === "string" ? o.name.trim() : "";
  if (!name || name.length > 80) return { error: "name: 1 to 80 characters" };
  if (!Array.isArray(o.assets) || o.assets.length > 1000 || !o.assets.every((a) => typeof a === "string" && ADDR.test(a))) return { error: "assets: a list of contract addresses (0x…)" };
  const types = o.types === undefined ? [...GUARD_TYPES] : o.types;
  if (!Array.isArray(types) || !types.length || !types.every((t) => (GUARD_TYPES as readonly string[]).includes(t as string))) return { error: `types: a non-empty list from ${GUARD_TYPES.join(", ")}` };
  const t = (o.thresholds ?? {}) as Json;
  if (typeof t !== "object" || Array.isArray(t)) return { error: "thresholds must be an object" };
  const extra = Object.keys(t).filter((k) => !(k in DEFAULT_THRESHOLDS));
  if (extra.length) return { error: `unknown threshold ${extra[0]}; allowed: ${Object.keys(DEFAULT_THRESHOLDS).join(", ")}` };
  const th = { ...DEFAULT_THRESHOLDS, ...t } as Record<string, unknown>;
  if (typeof th.gap_pct !== "number" || th.gap_pct < 2 || th.gap_pct > 50) return { error: "thresholds.gap_pct: a number from 2 (the detection threshold) to 50" };
  if (typeof th.liquidity_change_pct !== "number" || th.liquidity_change_pct < 30 || th.liquidity_change_pct > 95) return { error: "thresholds.liquidity_change_pct: a number from 30 (the detection threshold) to 95" };
  if (!PERSIST_ALLOWED.includes(th.liquidity_persist_minutes as number)) return { error: "thresholds.liquidity_persist_minutes: 0 (every change at first sight) or 10 (the change must hold for two checks)" };
  if (o.active !== undefined && typeof o.active !== "boolean") return { error: "active must be true or false" };
  return { ok: { name, assets: [...new Set((o.assets as string[]).map((a) => a.toLowerCase()))], types: types as string[], thresholds: th, active: o.active !== false } };
}

/** A dollar amount from the founder (number or string, at most 2 decimals, above 0 and at most `max`) in micro-dollars. */
export function usdMicros(v: unknown, max: number, allowZero = false): number | null {
  const t = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : "";
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return null;
  const [w, f = ""] = t.split(".");
  const micros = Number(w) * 1_000_000 + Number((f + "00").slice(0, 2)) * 10_000;
  if (micros > max * 1_000_000 || (!allowZero && micros === 0)) return null;
  return micros;
}
const MAX_GIFT_USD = 1000; // per gift or code: a typo guard, not a business limit

const sqlOut = (r: Json | null | undefined, notFound = "no such item on this account"): GuardOut => {
  if (!r) return err(401, "UNAUTHORIZED", "unknown or revoked key");
  if (r.error === "NOT_FOUND") return err(404, "NOT_FOUND", notFound);
  if (r.error === "PLAN_LIMIT") return err(403, "PLAN_LIMIT", String(r.detail ?? "plan limit reached"), "GET /v1/guard/usage shows this plan's limits");
  if (r.error === "UNKNOWN_ASSET") return err(400, "UNKNOWN_ASSET", `not tracked by keldrin: ${(r.detail as string[]).join(", ")}`, "GET /v1/assets lists tracked tokens");
  if (r.error === "RATE_LIMITED") return err(429, "RATE_LIMITED", String(r.detail ?? "too many requests"));
  if (r.error === "NOT_REPLAYABLE") return err(409, "NOT_REPLAYABLE", "only a failed or dead delivery on this account can be replayed");
  if (r.error) return err(400, String(r.error), String(r.detail ?? ""));
  return ok(r.ok ?? r);
};
type GuardDb = PGlite & { writeOne?: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };
// The deployed API login is read-only by default; its write path (pg.ts writeOne) runs only the GUARD_SQL statements.
export const guardOne = async (db: GuardDb, sql: string, args: unknown[]): Promise<Json | null> => {
  const rows = db.writeOne ? (await db.writeOne(sql, args)).rows : (await db.query<{ r: Json | string | null }>(sql, args)).rows;
  const r = (rows[0] as { r?: Json | string | null } | undefined)?.r ?? null;
  return typeof r === "string" ? JSON.parse(r) : r;
};

/** The customer API. `path` is the URL path, `q` its query, `body` the raw request body (or null). */
export async function guardApi(db: PGlite, method: string, path: string, q: URLSearchParams, auth: string | string[] | undefined, body: string | null, cfg: GuardConfig | null = guardConfig(), send: Sender = currentApiSender()): Promise<GuardOut> {
  if (!cfg) return err(503, "NOT_CONFIGURED", "Guard is not switched on");
  const key = bearerKey(auth);
  if (!key) return err(401, "UNAUTHORIZED", "send Authorization: Bearer kg_live_… (or kg_test_…)");
  const h = keyHash(cfg, key);
  const who = await guardOne(db, GUARD_SQL.auth, [h]);
  if (!who) return err(401, "UNAUTHORIZED", "unknown or revoked key");
  if (who.limited) return err(429, "DAILY_LIMIT", `this plan allows ${(who.limits as Json).api_calls_per_day} calls a day`, "the count resets at 00:00 UTC");
  let json: unknown = null;
  if (body !== null && body.length) { try { json = JSON.parse(body); } catch { return err(400, "BAD_JSON", "the body is not valid JSON"); } }
  const seg = path.replace(/\/+$/, "").split("/").slice(3); // after /v1/guard

  if (seg.length === 0 || (seg[0] === "usage" && seg.length === 1)) {
    if (method !== "GET") return err(405, "METHOD_NOT_ALLOWED", "GET only");
    return sqlOut(await guardOne(db, GUARD_SQL.usage_get, [h]));
  }
  if (seg[0] === "credits" && seg.length === 1) {
    if (method !== "GET") return err(405, "METHOD_NOT_ALLOWED", "GET only");
    return sqlOut(await guardOne(db, GUARD_SQL.credits_get, [h]));
  }
  // Wallet top-ups (founder approved 2027-01-02): connect a wallet by signing keldrin's message, then claim transfers
  if (seg[0] === "wallets") {
    const j = (json ?? {}) as Json;
    if (seg[1] === "challenge" && seg.length === 2) {
      if (method !== "POST") return err(405, "METHOD_NOT_ALLOWED", "POST only");
      if (!isAddress(j.address)) return err(400, "BAD_PARAM", "address: the wallet to connect (0x + 40 hex)");
      const issued = new Date().toISOString();
      return ok({ message: challengeText(cfg, h, j.address, issued), address: j.address.toLowerCase(), expires_at: new Date(Date.parse(issued) + 15 * 60_000).toISOString(),
        how: "Sign this exact message with the wallet (personal_sign), then POST /v1/guard/wallets {address, message, signature}. Signing is free and moves no money." });
    }
    if (seg.length === 1 && method === "GET") return sqlOut(await guardOne(db, GUARD_SQL.wallet_list, [h]));
    if (seg.length === 1 && method === "POST") {
      if (!isAddress(j.address)) return err(400, "BAD_PARAM", "address: 0x + 40 hex");
      if (!challengeValid(cfg, h, j.address, j.message)) return err(400, "BAD_CHALLENGE", "message: the exact text from POST /v1/guard/wallets/challenge for this key and wallet, under 15 minutes old");
      if (typeof j.signature !== "string" || !(await verifyWalletSignature(j.address, j.message as string, j.signature))) return err(400, "BAD_SIGNATURE", "the signature is not this wallet's signature of the message");
      return sqlOut(await guardOne(db, GUARD_SQL.wallet_add, [h, j.address.toLowerCase()]));
    }
    if (seg.length === 2 && method === "DELETE") {
      if (!isAddress(seg[1])) return err(400, "BAD_PARAM", "DELETE /v1/guard/wallets/{address}");
      return sqlOut(await guardOne(db, GUARD_SQL.wallet_remove, [h, seg[1].toLowerCase()]), "this wallet is not connected to this team");
    }
    return err(405, "METHOD_NOT_ALLOWED", "GET or POST /v1/guard/wallets, POST /v1/guard/wallets/challenge, DELETE /v1/guard/wallets/{address}");
  }
  // "I've sent it": a USDC transfer from a connected wallet to the treasury, read onchain now and credited at once
  if (seg[0] === "credits" && seg[1] === "claim" && seg.length === 2) {
    if (method !== "POST") return err(405, "METHOD_NOT_ALLOWED", "POST only");
    const tx = (json as Json | null)?.tx;
    if (typeof tx !== "string" || !TX_RE.test(tx)) return err(400, "BAD_PARAM", "tx: the transaction hash of your USDC transfer on Base (0x + 64 hex)");
    const read = await readTreasuryTransfer(await walletRpc(), tx.toLowerCase(), DIRECT_PAY_TO);
    if (!read.ok) return err(read.code === "UNAVAILABLE" ? 503 : 400, read.code, read.detail);
    // One sender per transaction: the receipt is the whole transaction, so crediting one sender's part would leave
    // another sender's part (maybe another team's) unclaimable. Such transactions are refused and handled by a person.
    if (read.senders.length !== 1) return err(400, "AMBIGUOUS", "this transaction has USDC transfers to keldrin from more than one wallet, so it can't be credited here; send each top-up as its own transfer, and contact keldrin about this one");
    const one = read.senders[0];
    return sqlOut(await guardOne(db, GUARD_SQL.wallet_credit, [h, tx.toLowerCase(), one.sender, one.micros.toString(), read.block.toString(), newId("gcl")]));
  }
  // USDC top-up (founder approved 2027-01-02): a one-time payment link for this team, 30 minutes, any x402 wallet pays it
  if (seg[0] === "credits" && seg[1] === "topup" && seg.length === 2) {
    if (method !== "POST") return err(405, "METHOD_NOT_ALLOWED", "POST only");
    const pack = packOf((json as Json | null)?.pack);
    if (pack === null) return err(400, "BAD_PARAM", "pack: 10, 50 or 200 (US dollars of credit, paid in USDC on Base)");
    const token = newTopupToken();
    const r = sqlOut(await guardOne(db, GUARD_SQL.topup_link_create, [h, keyHash(cfg, token), TOPUP_PACKS[pack]]));
    if (r.status !== 200) return r;
    const d = (r.body as { data: Json }).data;
    return ok({ pay_url: `https://usekeldrin.co/x402/guard/topup/${pack}?t=${token}`, pack_usd: d.pack_usd, expires_at: d.expires_at,
      how: "Pay this link once with any x402 wallet (USDC on Base). Your balance goes up when the payment settles. The link works once, for 30 minutes, and only pays into this team's credit; it is not a key." });
  }
  if (seg[0] === "watchlists") {
    if (seg.length === 1) {
      if (method === "GET") return sqlOut(await guardOne(db, GUARD_SQL.watchlists_list, [h]));
      if (method === "POST") {
        const w = parseWatchlist(json);
        if ("error" in w) return err(400, "BAD_WATCHLIST", w.error);
        const r = sqlOut(await guardOne(db, GUARD_SQL.watchlist_create, [h, newId("gw"), w.ok.name, w.ok.assets, w.ok.types, JSON.stringify(w.ok.thresholds), w.ok.active]));
        return r.status === 200 ? { ...r, status: 201 } : r;
      }
      return err(405, "METHOD_NOT_ALLOWED", "GET or POST");
    }
    if (seg.length === 2 && PUB("gw").test(seg[1])) {
      if (method === "GET") {
        const all = await guardOne(db, GUARD_SQL.watchlists_list, [h]);
        if (!all) return sqlOut(null);
        const w = (all as unknown as Json[]).find((x) => x.id === seg[1]);
        return w ? ok(w) : err(404, "NOT_FOUND", "no such watchlist on this account");
      }
      if (method === "PUT") {
        const w = parseWatchlist(json);
        if ("error" in w) return err(400, "BAD_WATCHLIST", w.error);
        return sqlOut(await guardOne(db, GUARD_SQL.watchlist_replace, [h, seg[1], w.ok.name, w.ok.assets, w.ok.types, JSON.stringify(w.ok.thresholds), w.ok.active]), "no such watchlist on this account");
      }
      if (method === "DELETE") return sqlOut(await guardOne(db, GUARD_SQL.watchlist_delete, [h, seg[1]]), "no such watchlist on this account");
      return err(405, "METHOD_NOT_ALLOWED", "GET, PUT or DELETE");
    }
  }
  if (seg[0] === "events") {
    if (method !== "GET") return err(405, "METHOD_NOT_ALLOWED", "GET only");
    if (seg.length === 1) {
      const type = q.get("type"), asset = q.get("asset"), since = q.get("since"), before = q.get("before"), limit = q.get("limit");
      if (type !== null && !(GUARD_TYPES as readonly string[]).includes(type)) return err(400, "BAD_PARAM", "unknown type", GUARD_TYPES.join(", "));
      if (asset !== null && !ADDR.test(asset)) return err(400, "BAD_PARAM", "asset must be a contract address");
      if (since !== null && (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})?)?$/.test(since) || Number.isNaN(Date.parse(since)))) return err(400, "BAD_PARAM", "since must be an ISO date or date-time, e.g. 2026-12-29T00:00:00Z");
      if (before !== null && !/^gev_[0-9a-f]{24,64}$/.test(before)) return err(400, "BAD_PARAM", "before must be an event id from a previous page");
      if (limit !== null && !/^\d{1,3}$/.test(limit)) return err(400, "BAD_PARAM", "limit must be 1 to 200");
      const r = await guardOne(db, GUARD_SQL.events_list, [h, type, asset, since, before, limit === null ? 50 : Number(limit)]);
      if (!r) return sqlOut(null);
      return ok(r.events, { next: r.next ?? null });
    }
    if (seg.length === 2 && /^gev_[0-9a-f]{24,64}$/.test(seg[1])) {
      const r = await guardOne(db, GUARD_SQL.event_get, [h, seg[1]]);
      if (r && r.ok) return ok({ ...(r.ok as Json), deliveries: r.deliveries });
      return sqlOut(r, "no such event on this account");
    }
  }
  if (seg[0] === "endpoints") {
    if (seg.length === 1) {
      if (method === "GET") return sqlOut(await guardOne(db, GUARD_SQL.endpoints_list, [h]));
      if (method === "POST") {
        const url = (json as Json | null)?.url;
        const problem = typeof url === "string" ? webhookUrlProblem(url) : "send {\"url\": \"https://…\"}";
        if (problem) return err(400, "BAD_URL", problem);
        const secret = newWebhookSecret();
        const r = sqlOut(await guardOne(db, GUARD_SQL.endpoint_create, [h, newId("ge"), url, encryptSecret(cfg, secret), secret.slice(0, 10)]));
        if (r.status !== 200) return r;
        // the signing secret is shown once, here; keldrin keeps it only encrypted
        return { status: 201, body: { ...r.body, data: { ...((r.body.data ?? {}) as Json), secret }, meta: { ...((r.body.meta ?? {}) as Json), secret_shown_once: true } } };
      }
      return err(405, "METHOD_NOT_ALLOWED", "GET or POST");
    }
    if (PUB("ge").test(seg[1] ?? "")) {
      if (seg.length === 2 && method === "DELETE") return sqlOut(await guardOne(db, GUARD_SQL.endpoint_delete, [h, seg[1]]), "no such endpoint on this account");
      if (seg.length === 2 && method === "PATCH") {
        const active = (json as Json | null)?.active;
        if (typeof active !== "boolean") return err(400, "BAD_ENDPOINT", "send {\"active\": true} or {\"active\": false}");
        return sqlOut(await guardOne(db, GUARD_SQL.endpoint_set_active, [h, seg[1], active]), "no such endpoint on this account");
      }
      if (seg.length === 3 && seg[2] === "test" && method === "POST") {
        const id = newId("gte"), now = new Date().toISOString();
        const ev = { event_id: id, type: "guard.test", severity: "info", asset: null, detected_at: now, observed_at: now, before: null, after: null,
          reason: "A test event sent from the API. Your endpoint received and verified it if you see it.", evidence: [], dedupe_key: id, note: EVENT_NOTE };
        const did = newId("gd");
        const r = sqlOut(await guardOne(db, GUARD_SQL.endpoint_test, [h, seg[1], did, id, JSON.stringify(ev)]), "no such endpoint on this account");
        if (r.status !== 200) return r;
        // instant test alert (051, founder 2027-01-02): send it now with the job's sender. If that fails, or the
        // endpoint is switched off, the test stays queued and the Guard job sends or retries it as before.
        const c = await guardOne(db, GUARD_SQL.test_claim, [h, did]);
        const d = c?.ok as Json | undefined;
        if (!d) return { ...r, status: 202 };
        const sent = await sendOne(cfg, d as never, send);
        // if recording fails, still answer with what happened; the claim lapses after 5 minutes and the job takes over
        try { await guardOne(db, GUARD_SQL.test_result, [h, did, sent.ok, sent.status, sent.error, sent.ms]); } catch { /* see above */ }
        const data = { delivery: did, event_id: id, status: sent.ok ? "delivered" : "pending", ...(sent.ok ? {} : { error: sent.error, retry: "the Guard job retries within a few minutes" }) };
        return { status: sent.ok ? 200 : 202, body: { ...r.body, data } };
      }
      return err(405, "METHOD_NOT_ALLOWED", "PATCH or DELETE /endpoints/{id}; POST /endpoints/{id}/test");
    }
  }
  if (seg[0] === "deliveries" && seg.length === 3 && PUB("gd").test(seg[1]) && seg[2] === "replay") {
    if (method !== "POST") return err(405, "METHOD_NOT_ALLOWED", "POST only");
    return sqlOut(await guardOne(db, GUARD_SQL.delivery_replay, [h, seg[1]]));
  }
  return err(404, "NOT_FOUND", "unknown Guard route", "see the Guard API reference you were given with your key");
}

/** Founder admin (/v1/internal/guard): the server checks the admin token before calling this. */
export async function guardAdmin(db: PGlite, method: string, body: string | null, cfg: GuardConfig | null = guardConfig()): Promise<GuardOut> {
  if (!cfg) return err(503, "NOT_CONFIGURED", "Guard is not switched on (GUARD_KEY_PEPPER and GUARD_SECRET_KEY)");
  if (method === "GET") return ok(await guardOne(db, GUARD_ADMIN_SQL.admin_overview, []));
  if (method !== "POST") return err(405, "METHOD_NOT_ALLOWED", "GET or POST");
  let o: Json;
  try { o = JSON.parse(body ?? ""); } catch { return err(400, "BAD_JSON", "the body is not valid JSON"); }
  if (!o || typeof o !== "object" || Array.isArray(o)) return err(400, "BAD_JSON", "the body must be a JSON object");
  if (o.action === "create_account") {
    const name = typeof o.name === "string" ? o.name.trim() : "";
    const plan = String(o.plan ?? "pilot");
    if (!name || name.length > 80) return err(400, "BAD_PARAM", "name: 1 to 80 characters");
    if (!["developer", "pilot", "team", "business"].includes(plan)) return err(400, "BAD_PARAM", "plan: developer, pilot, team or business");
    return ok(await guardOne(db, GUARD_ADMIN_SQL.admin_account_create, [newId("ga"), name, plan]));
  }
  if (o.action === "create_key") {
    if (typeof o.account !== "string" || !PUB("ga").test(o.account)) return err(400, "BAD_PARAM", "account: ga_…");
    const label = typeof o.label === "string" ? o.label.slice(0, 60) : null;
    const k = newApiKey(o.test === true);
    const r = sqlOut(await guardOne(db, GUARD_ADMIN_SQL.admin_key_create, [o.account, k.prefix, keyHash(cfg, k.key), label]), "no such account");
    if (r.status !== 200) return r;
    // the key is shown once, here; keldrin keeps only its fingerprint
    return { status: 201, body: { ...r.body, data: { ...((r.body.data ?? {}) as Json), key: k.key }, meta: { ...((r.body.meta ?? {}) as Json), key_shown_once: true } } };
  }
  if (o.action === "revoke_key") {
    if (typeof o.account !== "string" || typeof o.prefix !== "string") return err(400, "BAD_PARAM", "account and prefix");
    return ok(await guardOne(db, GUARD_ADMIN_SQL.admin_key_revoke, [o.account, o.prefix]));
  }
  if (o.action === "close_account") {
    if (typeof o.account !== "string" || !PUB("ga").test(o.account)) return err(400, "BAD_PARAM", "account: ga_…");
    return sqlOut(await guardOne(db, GUARD_ADMIN_SQL.admin_account_close, [o.account]), "no such open account");
  }
  if (o.action === "test_setup") {
    // the dry-run test team (G2 plan 2026-12-29): webhook to keldrin's own receiver, so no key or secret leaves the server
    const symbols = o.symbols;
    if (!Array.isArray(symbols) || !symbols.length || symbols.length > 5 || !symbols.every((x) => typeof x === "string" && /^[A-Za-z0-9.]{1,15}$/.test(x))) return err(400, "BAD_PARAM", "symbols: 1 to 5 stock symbols, like NVDAc");
    const secret = newWebhookSecret();
    const r = await guardOne(db, GUARD_ADMIN_SQL.admin_test_setup, [newId("ga"), newId("gw"), newId("ge"), encryptSecret(cfg, secret), secret.slice(0, 10), [...new Set(symbols as string[])]]);
    if (r?.error === "TEST_TEAM_EXISTS") return err(409, "TEST_TEAM_EXISTS", String(r.detail));
    return sqlOut(r, "not found");
  }
  // beta codes and gifted credits (app plan decision C 2026-12-29; credits rules 2026-12-31)
  if (o.action === "create_code") {
    const team = typeof o.team === "string" ? o.team.trim() : "";
    const plan = String(o.plan ?? "pilot");
    if (!team || team.length > 80) return err(400, "BAD_PARAM", "team: 1 to 80 characters");
    if (!["developer", "pilot", "team", "business"].includes(plan)) return err(400, "BAD_PARAM", "plan: developer, pilot, team or business");
    const gift = o.gift_usd === undefined ? 0 : usdMicros(o.gift_usd, MAX_GIFT_USD, true);
    if (gift === null) return err(400, "BAD_PARAM", `gift_usd: 0 to ${MAX_GIFT_USD}, at most 2 decimals`);
    const note = typeof o.note === "string" && o.note.trim() ? o.note.trim().slice(0, 200) : null;
    for (let i = 0; i < 3; i++) {
      const c = newBetaCode();
      let r: Json | null;
      try { r = await guardOne(db, GUARD_ADMIN_SQL.admin_code_create, [c.prefix, keyHash(cfg, c.code), team, plan, gift, note]); }
      catch (e) { if (/unique|duplicate/i.test(String((e as Error).message)) && i < 2) continue; throw e; }
      const out = sqlOut(r);
      if (out.status !== 200) return out;
      // the code is shown once, here; keldrin keeps only its fingerprint
      return { status: 201, body: { ...out.body, data: { ...((out.body.data ?? {}) as Json), code: c.code }, meta: { ...((out.body.meta ?? {}) as Json), code_shown_once: true } } };
    }
  }
  if (o.action === "revoke_code") {
    if (typeof o.prefix !== "string" || !/^KELD-[0-9A-Z]{4}$/.test(o.prefix)) return err(400, "BAD_PARAM", "prefix: KELD-XXXX");
    return sqlOut(await guardOne(db, GUARD_ADMIN_SQL.admin_code_revoke, [o.prefix]), "no open code with that prefix");
  }
  if (o.action === "list_codes") return ok(await guardOne(db, GUARD_ADMIN_SQL.admin_codes, []));
  if (o.action === "gift_credits") {
    if (typeof o.account !== "string" || !PUB("ga").test(o.account)) return err(400, "BAD_PARAM", "account: ga_…");
    const micros = usdMicros(o.usd, MAX_GIFT_USD);
    if (micros === null) return err(400, "BAD_PARAM", `usd: above 0 and at most ${MAX_GIFT_USD}, at most 2 decimals`);
    const reason = typeof o.reason === "string" ? o.reason.trim().slice(0, 200) : "";
    if (!reason) return err(400, "BAD_PARAM", "reason: say why, e.g. \"pilot: Othelio\"");
    return sqlOut(await guardOne(db, GUARD_ADMIN_SQL.admin_credit_gift, [o.account, newId("gcl"), micros, reason]), "no such open account");
  }
  if (o.action === "topups") return sqlOut(await guardOne(db, GUARD_ADMIN_SQL.admin_topups, [DIRECT_PAY_TO]));
  if (o.action === "credit_paid") {
    if (typeof o.account !== "string" || !PUB("ga").test(o.account)) return err(400, "BAD_PARAM", "account: ga_…");
    if (typeof o.receipt !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(o.receipt)) return err(400, "BAD_PARAM", "receipt: the payment's transaction hash (0x + 64 hex)");
    return sqlOut(await guardOne(db, GUARD_ADMIN_SQL.admin_credit_paid, [o.account, newId("gcl"), o.receipt.toLowerCase(), DIRECT_PAY_TO]), "no such open account");
  }
  if (o.action === "dismiss_topup") {
    if (typeof o.receipt !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(o.receipt)) return err(400, "BAD_PARAM", "receipt: the payment's transaction hash (0x + 64 hex)");
    if (typeof o.reason !== "string" || o.reason.trim().length < 3 || o.reason.length > 300) return err(400, "BAD_PARAM", "reason: 3 to 300 characters");
    return sqlOut(await guardOne(db, GUARD_ADMIN_SQL.admin_topup_dismiss, [o.receipt.toLowerCase(), o.reason, DIRECT_PAY_TO]));
  }
  if (o.action === "credits") {
    if (typeof o.account !== "string" || !PUB("ga").test(o.account)) return err(400, "BAD_PARAM", "account: ga_…");
    return sqlOut(await guardOne(db, GUARD_ADMIN_SQL.admin_credits, [o.account]), "no such account");
  }
  // credits per stock watched, per day (050, founder decision 2027-01-02); $0 until the G3 prices are approved
  if (o.action === "billing") return sqlOut(await guardOne(db, GUARD_ADMIN_SQL.admin_billing, []));
  if (o.action === "set_daily_price") {
    // per stock per day can be below a cent (e.g. 0.005), so this takes up to 6 decimals, unlike usdMicros
    const t = typeof o.usd === "number" ? String(o.usd) : typeof o.usd === "string" ? o.usd.trim() : "";
    const micros = /^\d{1,3}(\.\d{1,6})?$/.test(t) ? Number(t.split(".")[0]) * 1_000_000 + Number(((t.split(".")[1] ?? "") + "000000").slice(0, 6)) : null;
    if (micros !== null && micros > 100_000_000) return err(400, "BAD_PARAM", "usd: at most 100");
    if (micros === null) return err(400, "BAD_PARAM", "usd: the amount per stock per day, 0 to 100, at most 6 decimals");
    return sqlOut(await guardOne(db, GUARD_ADMIN_SQL.admin_daily_price_set, [micros]));
  }
  return err(400, "BAD_PARAM", "action: create_account, create_key, revoke_key, close_account, test_setup, create_code, revoke_code, list_codes, gift_credits, credits, topups, credit_paid, dismiss_topup, billing or set_daily_price");
}

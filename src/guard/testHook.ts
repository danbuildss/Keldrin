// keldrin's own test webhook receiver (G2 plan, founder-approved 2026-12-29). For the dry run, a test team's webhook
// points at https://usekeldrin.co/v1/guard/test-hook/<its endpoint id>. The receiver checks Guard's signature with that
// endpoint's secret (stored encrypted; only endpoints pointed exactly here can be read, see 044) and records what came
// in (event id and type) for /admin. A bad signature is answered 401 and NOT stored (G2 review 2026-12-29: anyone who
// learned the address could otherwise push junk rows); Guard's own delivery log then shows the failure.
import { decryptSecret, verifySignature, type SigningConfig } from "./crypto.ts";
import { GUARD_SQL } from "./sql.ts";

type Db = {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  writeOne?<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
};
type Out = { status: number; body: Record<string, unknown> };
const r0 = (rows: { r?: unknown }[]) => rows[0]?.r ?? null;

export async function testHook(db: Db, cfg: SigningConfig | null, endpoint: string, headers: Record<string, string | string[] | undefined>, body: string, nowSec = Math.floor(Date.now() / 1000)): Promise<Out> {
  if (!cfg) return { status: 503, body: { error: { code: "NOT_CONFIGURED", message: "Guard is not switched on" } } };
  const enc = r0((await db.query<{ r: string | null }>(GUARD_SQL.test_hook_secret, [endpoint])).rows);
  if (typeof enc !== "string") return { status: 404, body: { error: { code: "NOT_FOUND", message: "no test endpoint with this id" } } };
  const h = (k: string) => { const v = headers[k]; return typeof v === "string" ? v : ""; };
  let eventId: string | null = null, type: string | null = null;
  try {
    const o = JSON.parse(body);
    if (o && typeof o === "object") {
      if (typeof o.event_id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(o.event_id)) eventId = o.event_id;
      if (typeof o.type === "string" && /^[a-z0-9_.]{1,40}$/.test(o.type)) type = o.type;
    }
  } catch { /* recorded as received, signature decides */ }
  const secret = decryptSecret(cfg, enc);
  const ts = Number(h("keldrin-timestamp"));
  let reason: string | null = null;
  if (secret === null) reason = "secret unreadable on the website (GUARD_SECRET_KEY differs from the job's?)";
  else if (!/^\d{9,11}$/.test(h("keldrin-timestamp"))) reason = "missing or bad keldrin-timestamp";
  else if (Math.abs(nowSec - ts) > 300) reason = "timestamp more than 5 minutes off";
  else if (!verifySignature(secret, h("keldrin-signature"), ts, body, nowSec)) reason = "signature does not match";
  else if (h("keldrin-event-id") !== (eventId ?? "")) reason = "keldrin-event-id header does not match the body";
  const ok = reason === null;
  if (ok) {
    const sql = GUARD_SQL.test_hook_record, args = [endpoint, eventId, type, true, null];
    if (db.writeOne) await db.writeOne(sql, args); else await db.query(sql, args);
  }
  return ok ? { status: 200, body: { data: { received: true, signature_ok: true } } } : { status: 401, body: { error: { code: "BAD_SIGNATURE", message: reason } } };
}

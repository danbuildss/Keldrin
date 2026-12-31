// Guard secrets (G1 design §3 B–C, approved 2026-12-29). No I/O here.
//   API keys     kg_live_<32 base62> / kg_test_…; shown once. Stored: the 8-character prefix and
//                HMAC-SHA256(GUARD_KEY_PEPPER, key) as hex. Without the pepper a leaked table cannot be brute-forced.
//   Webhook      a per-endpoint signing secret (whsec_<32 base62>), stored encrypted with AES-256-GCM under
//   secrets      GUARD_SECRET_KEY (32 bytes, base64) so the Guard job can sign; shown once at creation.
//   Signatures   keldrin-signature: v1=<hex HMAC-SHA256(secret, `${timestamp}.${body}`)>; consumers reject a timestamp
//                older than 5 minutes.
// Both environment values are set only by the founder (Vercel and GitHub settings), never in code or chat. Missing or
// malformed → guardConfig() returns null and every Guard route answers 503 (fail closed).
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
/** Uniform base62 string from rejection-sampled random bytes. */
export function randomBase62(n: number): string {
  let out = "";
  while (out.length < n) for (const b of randomBytes(n * 2)) { if (b < 248 && out.length < n) out += B62[b % 62]; }
  return out;
}
/** Lower-case id with a type prefix, e.g. ga_k3x… (accounts), gw_ (watchlists), ge_ (endpoints), gd_ (deliveries). */
export const newId = (prefix: "ga" | "gw" | "ge" | "gd" | "gte" | "gcl"): string => {
  let s = "";
  while (s.length < 20) for (const b of randomBytes(40)) { if (b < 252 && s.length < 20) s += "0123456789abcdefghijklmnopqrstuvwxyz"[b % 36]; }
  return `${prefix}_${s}`;
};

export type GuardConfig = { pepper: Buffer; secretKey: Buffer };
/** What the Guard job needs: only the webhook-secret key, never the API-key pepper (independent review 2026-12-29). */
export type SigningConfig = { secretKey: Buffer };
export function signingConfig(env: Record<string, string | undefined> = process.env): SigningConfig | null {
  const k = env.GUARD_SECRET_KEY;
  if (!k) return null;
  const key = Buffer.from(k, "base64");
  return key.length === 32 ? { secretKey: key } : null;
}
export function guardConfig(env: Record<string, string | undefined> = process.env): GuardConfig | null {
  const p = env.GUARD_KEY_PEPPER, k = env.GUARD_SECRET_KEY;
  if (!p || p.length < 32 || !k) return null;
  const key = Buffer.from(k, "base64");
  if (key.length !== 32) return null;
  return { pepper: Buffer.from(p, "utf8"), secretKey: key };
}

export const KEY_RE = /^kg_(live|test)_[0-9A-Za-z]{32}$/;
export function newApiKey(test = false): { key: string; prefix: string } {
  const key = `kg_${test ? "test" : "live"}_${randomBase62(32)}`;
  return { key, prefix: key.slice(0, test ? 16 : 16) }; // kg_live_ + 8 chars
}
export function keyHash(cfg: GuardConfig, key: string): string {
  return createHmac("sha256", cfg.pepper).update(key).digest("hex");
}
/** The key from an Authorization header ("Bearer kg_…"), or null when absent or malformed. */
export function bearerKey(h: string | string[] | undefined): string | null {
  const v = Array.isArray(h) ? h[0] : h;
  const m = typeof v === "string" ? v.match(/^Bearer\s+(\S+)$/) : null;
  return m && KEY_RE.test(m[1]) ? m[1] : null;
}

// Beta codes (app plan decision C, founder 2026-12-29): KELD-XXXX-XXXX-XXXX from an alphabet without look-alike
// characters (no 0/O, 1/I/L): 12 random characters, single use, 14 days, 5 wrong tries an hour per login. The first
// group is stored and shown as the display prefix, so the secret part is the last 8 characters (≈ 40 bits: far out of
// reach at 5 tries an hour). Stored like API keys: HMAC with the pepper of the normalised code.
const CODE_ABC = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export function newBetaCode(): { code: string; prefix: string } {
  let s = "";
  while (s.length < 12) for (const b of randomBytes(24)) { if (b < 248 && s.length < 12) s += CODE_ABC[b % 31]; }
  const code = `KELD-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
  return { code, prefix: code.slice(0, 9) };
}
/** Upper-case, drop spaces, add the dashes back: "keld abcd efgh jkmn" → "KELD-ABCD-EFGH-JKMN"; null if malformed. */
export function normaliseBetaCode(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 40) return null;
  const s = input.toUpperCase().replace(/[\s-]/g, "");
  const m = /^KELD([23456789ABCDEFGHJKMNPQRSTUVWXYZ]{12})$/.exec(s);
  return m ? `KELD-${m[1].slice(0, 4)}-${m[1].slice(4, 8)}-${m[1].slice(8)}` : null;
}

export function newWebhookSecret(): string { return `whsec_${randomBase62(32)}`; }
export function encryptSecret(cfg: SigningConfig, plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", cfg.secretKey, iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1.${iv.toString("base64")}.${c.getAuthTag().toString("base64")}.${body.toString("base64")}`;
}
export function decryptSecret(cfg: SigningConfig, enc: string): string | null {
  const [v, iv, tag, body] = enc.split(".");
  if (v !== "v1" || !iv || !tag || !body) return null;
  try {
    const ivb = Buffer.from(iv, "base64"), tagb = Buffer.from(tag, "base64");
    if (ivb.length !== 12 || tagb.length !== 16) return null; // full-length tag only
    const d = createDecipheriv("aes-256-gcm", cfg.secretKey, ivb, { authTagLength: 16 });
    d.setAuthTag(tagb);
    return Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function sign(secret: string, timestamp: number, body: string): string {
  return "v1=" + createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}
/** What a consumer does (also published in the docs): constant-time compare and a 5-minute window. */
export function verifySignature(secret: string, header: string, timestamp: number, body: string, nowSec = Math.floor(Date.now() / 1000)): boolean {
  if (!Number.isInteger(timestamp) || Math.abs(nowSec - timestamp) > 300) return false;
  const want = Buffer.from(sign(secret, timestamp, body)), got = Buffer.from(header);
  return want.length === got.length && timingSafeEqual(want, got);
}

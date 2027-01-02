// keldrin app (app.usekeldrin.co) for Guard teams: sign-in and the /v1/app/* routes (founder approved 2027-01-02).
//
// Sign-in: the page signs the person in with Privy (X or Google) and sends Privy's access token once to
// POST /v1/app/session. We check that token ourselves (ES256 JWT, issuer privy.io, audience = our Privy app id, not
// expired) with Privy's verification key, then set our own short cookie for this host only (__Host-, HttpOnly, Secure,
// SameSite=Strict, 12 hours). Nothing else from the browser is trusted: every later call is matched to a login by that
// cookie, and the team by the database.
//
// Acting for the team: each login has an "app key", an ordinary Guard key whose plaintext is derived here from
// GUARD_SECRET_KEY and the Privy user id and never leaves the server (049). /v1/app/guard/* runs the normal customer API
// (guardApi) with that key, so isolation, limits and errors are the same code as for API keys.
//
// Cross-site requests: the cookie is SameSite=Strict and every call that changes something must also come from this
// same host (Origin header) with a JSON body.
import { createHmac, createPublicKey, timingSafeEqual, verify as cryptoVerify, type KeyObject } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { encryptSecret, guardConfig, keyHash, newApiKey, newId, newWebhookSecret, normaliseBetaCode, randomBase62, type GuardConfig } from "./crypto.ts";
import { ALERT_KINDS, telegramBot, telegramReply } from "./channels.ts";
import { httpsSender, type Sender } from "./deliver.ts";
import { guardApi, guardOne, type GuardOut } from "./api.ts";
import { GUARD_SQL } from "./sql.ts";

type Json = Record<string, unknown>;
const err = (status: number, code: string, message: string): GuardOut => ({ status, body: { error: { code, message } } });
const ok = (data: unknown): GuardOut => ({ status: 200, body: { data, meta: { as_of: new Date().toISOString() } } });

/** The Privy app id is public by design (it is in the sign-in page). Set PRIVY_APP_ID to override. */
export const PRIVY_APP_ID_DEFAULT = "cmy6p3tjw026l0ggwk3dm1iuo";
export const COOKIE = "__Host-kg_app";
export const SESSION_TTL_S = 12 * 3600;

export type PrivyConfig = { appId: string; secret: string | null; verificationKey: string | null };
export function privyConfig(env: Record<string, string | undefined> = process.env): PrivyConfig {
  const appId = (env.PRIVY_APP_ID ?? PRIVY_APP_ID_DEFAULT).trim();
  const secret = env.PRIVY_APP_SECRET && env.PRIVY_APP_SECRET.length >= 20 ? env.PRIVY_APP_SECRET : null;
  const vk = env.PRIVY_VERIFICATION_KEY?.includes("BEGIN PUBLIC KEY") ? env.PRIVY_VERIFICATION_KEY.replace(/\\n/g, "\n") : null;
  return { appId, secret, verificationKey: vk };
}

// ---- Privy: verification key, token check, display label ---------------------------------------------------------
type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
let deps: { fetch: Fetch; send?: Sender } = { fetch: (u, i) => fetch(u, i) as never };
/** Tests replace the network. */
export function useAppDeps(d: Partial<typeof deps>): void { deps = { ...deps, ...d }; keyCache = null; }

let keyCache: { pem: string; at: number; key: KeyObject; fetched: boolean; appId: string } | null = null;
const PRIVY_API = "https://auth.privy.io";
const basic = (c: PrivyConfig) => ({ authorization: "Basic " + Buffer.from(`${c.appId}:${c.secret}`).toString("base64"), "privy-app-id": c.appId });

/** A PEM public key, with or without line breaks (Privy's app settings send it on one line, which OpenSSL's PEM reader
 *  refuses): read the base64 body as DER. Null if it isn't a valid EC public key. */
export function readPublicKey(pem: string): KeyObject | null {
  const m = /-----BEGIN PUBLIC KEY-----([A-Za-z0-9+/=\s]+)-----END PUBLIC KEY-----/.exec(pem);
  if (!m) return null;
  try {
    const k = createPublicKey({ key: Buffer.from(m[1].replace(/\s+/g, ""), "base64"), format: "der", type: "spki" });
    return k.asymmetricKeyType === "ec" ? k : null;
  } catch { return null; }
}

/** Privy's public verification key: from PRIVY_VERIFICATION_KEY if set, else Privy's app settings (needs the secret). */
export async function privyKey(c: PrivyConfig, now = Date.now()): Promise<KeyObject | null> {
  if (c.verificationKey) {
    if (!keyCache || keyCache.fetched || keyCache.pem !== c.verificationKey) {
      const key = readPublicKey(c.verificationKey);
      if (!key) return null;
      keyCache = { pem: c.verificationKey, at: now, key, fetched: false, appId: c.appId };
    }
    return keyCache.key;
  }
  if (keyCache?.fetched && keyCache.appId === c.appId && now - keyCache.at < 3600_000) return keyCache.key;
  if (!c.secret) return null;
  try {
    const r = await deps.fetch(`${PRIVY_API}/api/v1/apps/${encodeURIComponent(c.appId)}`, { headers: basic(c) });
    if (!r.ok) return null;
    const pem = (await r.json() as { verification_key?: string }).verification_key;
    const key = typeof pem === "string" ? readPublicKey(pem) : null;
    if (!key) return null;
    keyCache = { pem: pem as string, at: now, key, fetched: true, appId: c.appId };
    return keyCache.key;
  } catch { return null; }
}

const b64json = (s: string): Json | null => { try { const v = JSON.parse(Buffer.from(s, "base64url").toString("utf8")); return v && typeof v === "object" ? v : null; } catch { return null; } };

/** Checks a Privy access token: returns the Privy user id (did:privy:…) or null. */
export async function verifyPrivyToken(token: unknown, c: PrivyConfig, now = Date.now()): Promise<string | null> {
  if (typeof token !== "string" || token.length > 4096) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || !parts.every((p) => /^[A-Za-z0-9_-]+$/.test(p))) return null;
  const head = b64json(parts[0]), body = b64json(parts[1]);
  if (!head || !body || head.alg !== "ES256" || (head.typ !== undefined && head.typ !== "JWT")) return null;
  const key = await privyKey(c, now);
  if (!key) return null;
  const sig = Buffer.from(parts[2], "base64url");
  if (sig.length !== 64) return null;
  let good = false;
  try { good = cryptoVerify("sha256", Buffer.from(`${parts[0]}.${parts[1]}`), { key, dsaEncoding: "ieee-p1363" }, sig); } catch { good = false; }
  if (!good) return null;
  const t = Math.floor(now / 1000);
  if (body.iss !== "privy.io" || body.aud !== c.appId) return null;
  if (typeof body.exp !== "number" || body.exp <= t) return null;
  if (typeof body.iat === "number" && body.iat > t + 60) return null;
  const sub = body.sub;
  return typeof sub === "string" && /^did:privy:[A-Za-z0-9]{10,64}$/.test(sub) ? sub : null;
}

/** "@handle" (X) or the Google email, for the profile; null when the secret isn't set or Privy doesn't answer. */
export async function privyLabel(c: PrivyConfig, user: string): Promise<string | null> {
  if (!c.secret) return null;
  try {
    const r = await deps.fetch(`${PRIVY_API}/api/v1/users/${encodeURIComponent(user)}`, { headers: basic(c) });
    if (!r.ok) return null;
    const acc = ((await r.json() as { linked_accounts?: Json[] }).linked_accounts ?? []);
    const x = acc.find((a) => a.type === "twitter_oauth" && typeof a.username === "string");
    if (x) return ("@" + String(x.username)).slice(0, 120);
    const g = acc.find((a) => a.type === "google_oauth" && typeof a.email === "string");
    return g ? String(g.email).slice(0, 120) : null;
  } catch { return null; }
}

// ---- our sign-in cookie ----------------------------------------------------------------------------------------
const sessKey = (cfg: GuardConfig) => createHmac("sha256", cfg.secretKey).update("keldrin-app-session-v1").digest();
export function makeSession(cfg: GuardConfig, user: string, now = Date.now()): string {
  const p = Buffer.from(JSON.stringify({ u: user, exp: Math.floor(now / 1000) + SESSION_TTL_S })).toString("base64url");
  return `${p}.${createHmac("sha256", sessKey(cfg)).update(p).digest("base64url")}`;
}
export function readSession(cfg: GuardConfig, v: string | undefined, now = Date.now()): string | null {
  const m = /^([A-Za-z0-9_-]{10,400})\.([A-Za-z0-9_-]{43})$/.exec(v ?? "");
  if (!m) return null;
  const a = Buffer.from(m[2]), b = Buffer.from(createHmac("sha256", sessKey(cfg)).update(m[1]).digest("base64url"));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const s = b64json(m[1]);
  if (!s || typeof s.u !== "string" || typeof s.exp !== "number" || s.exp * 1000 <= now) return null;
  return s.u;
}
export function cookieOf(header: string | string[] | undefined): string | undefined {
  for (const part of String(Array.isArray(header) ? header.join(";") : header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
  }
  return undefined;
}
export const setCookie = (v: string) => `${COOKIE}=${v}; Path=/; Max-Age=${SESSION_TTL_S}; HttpOnly; Secure; SameSite=Strict`;
export const clearCookie = () => `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;

/** The login's app key (never sent anywhere): kg_live_ + 32 base62 characters derived from the secret and the user. */
export function appKey(cfg: GuardConfig, user: string): string {
  const B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  let s = "";
  for (let n = 0; s.length < 32; n++) {
    for (const b of createHmac("sha256", cfg.secretKey).update(`keldrin-app-key-v1|${n}|${user}`).digest()) if (b < 248 && s.length < 32) s += B62[b % 62];
  }
  return "kg_live_" + s;
}

// ---- the routes ------------------------------------------------------------------------------------------------
export type AppReq = { method: string; path: string; query: URLSearchParams; headers: Record<string, string | string[] | undefined>; body: string | null };
export type AppOut = GuardOut & { setCookie?: string };

/** The app only answers on its own host (independent review 2027-01-02): a sign-in cookie must never live on the same
 *  origin as the marketing site or /admin. Local development and keldrin's Vercel preview addresses are allowed too. */
export function appHost(h: AppReq["headers"]): boolean {
  const host = String(h["x-forwarded-host"] ?? h.host ?? "").toLowerCase();
  return host === "app.usekeldrin.co" || /^(localhost|127\.0\.0\.1):\d{1,5}$/.test(host) || /^keldrin-[a-z0-9-]+\.vercel\.app$/.test(host);
}

/** A change must come from this same host (the app page), as JSON. */
function sameOrigin(h: AppReq["headers"]): boolean {
  const origin = String(h.origin ?? ""), host = String(h["x-forwarded-host"] ?? h.host ?? "");
  return !!host && (origin === `https://${host}` || (host.startsWith("localhost:") && origin === `http://${host}`));
}

export async function appApi(db: PGlite, r: AppReq, cfg: GuardConfig | null = guardConfig(), pc: PrivyConfig = privyConfig()): Promise<AppOut> {
  if (!cfg) return err(503, "NOT_CONFIGURED", "Guard is not switched on");
  if (!appHost(r.headers)) return err(404, "NOT_FOUND", "the keldrin app lives at https://app.usekeldrin.co");
  const seg = r.path.replace(/\/+$/, "").split("/").slice(3); // after /v1/app
  const write = r.method !== "GET" && r.method !== "HEAD";
  if (write) {
    if (!sameOrigin(r.headers)) return err(403, "BAD_ORIGIN", "this call only works from the keldrin app");
    if (r.body !== null && r.body.length && !String(r.headers["content-type"] ?? "").startsWith("application/json")) return err(415, "JSON_ONLY", "send JSON");
  }
  let json: Json = {};
  if (r.body) { try { const v = JSON.parse(r.body); json = v && typeof v === "object" && !Array.isArray(v) ? v : {}; } catch { return err(400, "BAD_JSON", "the body is not valid JSON"); } }

  // sign in: exchange a Privy access token for our cookie
  if (seg[0] === "session" && seg.length === 1) {
    if (r.method === "DELETE") return { ...ok({ signed_out: true }), setCookie: clearCookie() };
    if (r.method !== "POST") return err(405, "METHOD_NOT_ALLOWED", "POST to sign in, DELETE to sign out");
    const user = await verifyPrivyToken(json.token, pc);
    if (!user) return err(401, "BAD_SIGN_IN", "the sign-in could not be checked; please sign in again");
    const label = await privyLabel(pc, user);
    const s = await guardOne(db, GUARD_SQL.app_session, [user, keyHash(cfg, appKey(cfg, user)), label]);
    if (!s || s.error) return err(s?.error === "LOGIN_OFF" ? 403 : 400, String(s?.error ?? "BAD_SIGN_IN"), String(s?.detail ?? "sign-in failed"));
    return { ...ok({ ...(s.ok as Json), label: (s.ok as Json).label ?? label }), setCookie: setCookie(makeSession(cfg, user)) };
  }

  const user = readSession(cfg, cookieOf(r.headers.cookie));
  if (!user) return err(401, "SIGNED_OUT", "please sign in");
  const h = keyHash(cfg, appKey(cfg, user));

  if (seg[0] === "me" && seg.length === 1) {
    if (r.method !== "GET") return err(405, "METHOD_NOT_ALLOWED", "GET only");
    const s = await guardOne(db, GUARD_SQL.app_session, [user, h, null]);
    if (!s || s.error) return err(s?.error === "LOGIN_OFF" ? 403 : 400, String(s?.error ?? "BAD_SIGN_IN"), String(s?.detail ?? ""));
    return ok(s.ok);
  }

  // first time: a beta code makes the team and links this login
  if (seg[0] === "redeem" && seg.length === 1) {
    if (r.method !== "POST") return err(405, "METHOD_NOT_ALLOWED", "POST only");
    const code = normaliseBetaCode(json.code);
    const who = keyHash(cfg, "app-redeem|" + user); // wrong tries are counted per login
    const label = await privyLabel(pc, user); // from Privy, never from the page
    const res = await guardOne(db, GUARD_SQL.code_redeem, [code ? keyHash(cfg, code) : "0".repeat(64), who, user, label, newId("ga"), newId("gcl")]);
    if (!res) return err(500, "FAILED", "try again");
    if (res.error) return err(res.error === "RATE_LIMITED" ? 429 : 400, String(res.error), String(res.detail ?? ""));
    const s = await guardOne(db, GUARD_SQL.app_session, [user, h, label]);
    return ok({ ...(res.ok as Json), ...((s?.ok as Json) ?? {}) });
  }

  // the team's own API keys (shown once)
  if (seg[0] === "keys") {
    if (seg.length === 1 && r.method === "GET") return viaSql(await guardOne(db, GUARD_SQL.keys_list, [h]));
    if (seg.length === 1 && r.method === "POST") {
      const label = json.label === undefined || json.label === null ? null : typeof json.label === "string" ? json.label : undefined;
      if (label === undefined || (label && label.length > 60)) return err(400, "BAD_PARAM", "label: text, at most 60 characters");
      const k = newApiKey(false);
      const out = await guardOne(db, GUARD_SQL.key_create, [h, k.prefix, keyHash(cfg, k.key), label]);
      if (out?.ok) return ok({ ...(out.ok as Json), key: k.key, note: "shown once: copy it now; keldrin keeps only a fingerprint" });
      return viaSql(out);
    }
    if (seg.length === 2 && r.method === "DELETE" && /^kg_(live|test)_[0-9A-Za-z]{8}$/.test(seg[1])) return viaSql(await guardOne(db, GUARD_SQL.key_revoke, [h, seg[1]]), "no such live key on this team");
    return err(405, "METHOD_NOT_ALLOWED", "GET /keys, POST /keys {label}, DELETE /keys/{prefix}");
  }

  // Telegram and Discord alerts (founder 2027-01-02). List, test and remove go through /guard/endpoints like webhooks.
  if (seg[0] === "channels") {
    if (seg[1] === "discord" && seg.length === 2 && r.method === "POST") {
      const url = typeof json.url === "string" ? json.url.trim() : "";
      return viaSql(await guardOne(db, GUARD_SQL.channel_discord, [h, newId("ge"), url, encryptSecret(cfg, newWebhookSecret())]));
    }
    if (seg[1] === "telegram" && seg.length === 2 && r.method === "POST") {
      const bot = telegramBot();
      if (!bot) return err(503, "NOT_CONFIGURED", "Telegram alerts are not switched on yet");
      const token = randomBase62(32);
      const out = await guardOne(db, GUARD_SQL.telegram_link_create, [h, keyHash(cfg, "tg-link|" + token)]);
      if (!out?.ok) return viaSql(out);
      return ok({ url: `https://t.me/${bot}?start=${token}`, expires_in_minutes: 10 });
    }
    if (/^ge_[0-9a-z]{12,32}$/.test(seg[1] ?? "") && seg[2] === "types" && seg.length === 3 && r.method === "PUT") {
      const t = json.types;
      if (t !== null && (!Array.isArray(t) || t.length === 0 || t.some((x) => typeof x !== "string" || !ALERT_KINDS.includes(x)))) return err(400, "BAD_PARAM", "types: null (all) or a non-empty list of alert kinds");
      const all = t === null || ALERT_KINDS.every((k) => (t as string[]).includes(k));
      return viaSql(await guardOne(db, GUARD_SQL.endpoint_types, [h, seg[1], all ? null : `{${[...new Set(t as string[])].join(",")}}`]), "no such alert destination on this team");
    }
    return err(405, "METHOD_NOT_ALLOWED", "POST /channels/discord {url}, POST /channels/telegram, PUT /channels/{id}/types {types}");
  }

  // everything else: the normal Guard customer API, acting for this login's team
  if (seg[0] === "guard") {
    const path = "/v1/guard" + (seg.length > 1 ? "/" + seg.slice(1).join("/") : "");
    return guardApi(db, r.method, path, r.query, `Bearer ${appKey(cfg, user)}`, r.body, cfg);
  }
  return err(404, "NOT_FOUND", "no such app route");
}

function viaSql(r: Json | null, notFound = "not found"): GuardOut {
  if (!r) return err(401, "SIGNED_OUT", "this sign-in is not on a team yet");
  if (r.error === "NOT_FOUND") return err(404, "NOT_FOUND", notFound);
  if (r.error === "PLAN_LIMIT") return err(403, "PLAN_LIMIT", String(r.detail ?? ""));
  if (r.error) return err(400, String(r.error), String(r.detail ?? ""));
  return ok(r.ok ?? r);
}


/** keldrin's Telegram bot webhook (POST /v1/telegram/webhook). Telegram sends the secret we gave it when the webhook was
 *  set (TELEGRAM_WEBHOOK_SECRET) in x-telegram-bot-api-secret-token. Only "/start <token>" does anything. Always 200 for a
 *  correct secret, so Telegram does not retry. */
export async function telegramWebhook(db: PGlite, headers: AppReq["headers"], body: string | null, cfg: GuardConfig | null = guardConfig(), send: Sender = deps.send ?? httpsSender, env = process.env): Promise<GuardOut> {
  const want = env.TELEGRAM_WEBHOOK_SECRET ?? "";
  const got = String(headers["x-telegram-bot-api-secret-token"] ?? "");
  if (!cfg || want.length < 24) return err(503, "NOT_CONFIGURED", "not switched on");
  const a = Buffer.from(got), b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return err(401, "UNAUTHORIZED", "wrong secret");
  let u: any = null;
  try { u = JSON.parse(body ?? ""); } catch { return ok({ ignored: true }); }
  const m = u?.message;
  const chat = m?.chat?.id, text = typeof m?.text === "string" ? m.text : "";
  if ((typeof chat !== "number" && typeof chat !== "string") || !/^-?[0-9]{1,20}$/.test(String(chat))) return ok({ ignored: true });
  const start = /^\/start(?:@[A-Za-z0-9_]+)?(?:\s+([A-Za-z0-9]{32}))?\s*$/.exec(text.trim());
  if (!start) {
    if (m?.chat?.type === "private") await telegramReply(String(chat), "This is keldrin Guard's alert bot. To get alerts here, press Connect under Telegram in the keldrin app.", send, env);
    return ok({ ignored: true });
  }
  if (!start[1]) { await telegramReply(String(chat), "Open the keldrin app, go to Alerts and press Connect under Telegram to link this chat.", send, env); return ok({ ignored: true }); }
  const who = m.chat.username ? "@" + String(m.chat.username) : m.chat.title ? String(m.chat.title) : null;
  const res = await guardOne(db, GUARD_SQL.telegram_link_use, [keyHash(cfg, "tg-link|" + start[1]), String(chat), who ? who.replace(/[\u0000-\u001f]/g, "").slice(0, 120) : null, newId("ge"), encryptSecret(cfg, newWebhookSecret())]);
  await telegramReply(String(chat), res?.ok ? "Connected. keldrin Guard alerts for your team will arrive in this chat. You can change or stop them under Alerts in the keldrin app."
    : String(res?.detail ?? "This link did not work; press Connect in the keldrin app again."), send, env);
  return ok({ linked: Boolean(res?.ok) });
}

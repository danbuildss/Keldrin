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
import { guardConfig, keyHash, newApiKey, newId, normaliseBetaCode, type GuardConfig } from "./crypto.ts";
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
let deps: { fetch: Fetch } = { fetch: (u, i) => fetch(u, i) as never };
/** Tests replace the network. */
export function useAppDeps(d: Partial<typeof deps>): void { deps = { ...deps, ...d }; keyCache = null; }

let keyCache: { pem: string; at: number; key: KeyObject } | null = null;
const PRIVY_API = "https://auth.privy.io";
const basic = (c: PrivyConfig) => ({ authorization: "Basic " + Buffer.from(`${c.appId}:${c.secret}`).toString("base64"), "privy-app-id": c.appId });

/** Privy's public verification key: from PRIVY_VERIFICATION_KEY if set, else Privy's app settings (needs the secret). */
export async function privyKey(c: PrivyConfig, now = Date.now()): Promise<KeyObject | null> {
  if (c.verificationKey) {
    if (!keyCache || keyCache.pem !== c.verificationKey) keyCache = { pem: c.verificationKey, at: now, key: createPublicKey(c.verificationKey) };
    return keyCache.key;
  }
  if (keyCache && now - keyCache.at < 3600_000) return keyCache.key;
  if (!c.secret) return null;
  try {
    const r = await deps.fetch(`${PRIVY_API}/api/v1/apps/${encodeURIComponent(c.appId)}`, { headers: basic(c) });
    if (!r.ok) return null;
    const pem = (await r.json() as { verification_key?: string }).verification_key;
    if (typeof pem !== "string" || !pem.includes("BEGIN PUBLIC KEY")) return null;
    keyCache = { pem, at: now, key: createPublicKey(pem) };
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

/** A change must come from this same host (the app page), as JSON. */
function sameOrigin(h: AppReq["headers"]): boolean {
  const origin = String(h.origin ?? ""), host = String(h["x-forwarded-host"] ?? h.host ?? "");
  return !!host && (origin === `https://${host}` || (host.startsWith("localhost:") && origin === `http://${host}`));
}

export async function appApi(db: PGlite, r: AppReq, cfg: GuardConfig | null = guardConfig(), pc: PrivyConfig = privyConfig()): Promise<AppOut> {
  if (!cfg) return err(503, "NOT_CONFIGURED", "Guard is not switched on");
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
    const label = typeof json.label === "string" ? json.label.slice(0, 120) : null;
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


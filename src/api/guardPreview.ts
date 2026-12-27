// keldrin Guard design preview behind a founder access code (founder rule 27 Dec 2026: nothing Guard is public until
// the founder opens it). The dashboard files live in assets/guard (not public/), so Vercel never serves them directly;
// only this module does, and only to a browser holding a valid signed cookie.
//
// The code is a 6-digit number set by the founder as the Vercel environment variable GUARD_ACCESS_CODE. Without it
// (or with anything that is not exactly 6 digits) every preview path answers 404, as if it did not exist.
// Wrong codes are limited per network address and per server instance. This protects a design preview that shows
// public keldrin data and labelled examples only; real Guard accounts (G2) use API keys, not this code.
import { createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

export const GUARD_PREVIEW_PATHS = new Set(["/guard/app", "/guard/app.css", "/guard/app.js", "/guard/login", "/guard/logout"]);
export const COOKIE = "kg_preview";
const TTL_S = 7 * 86400;
export const LIMITS = { perIp: 5, perIpWindowMs: 15 * 60_000, global: 30, globalWindowMs: 60 * 60_000 };

export function accessCode(): string | null {
  const c = process.env.GUARD_ACCESS_CODE ?? "";
  // the cookie is signed with a key that also needs the server-only admin token; without it, stay switched off
  // (independent review 2026-12-27: a key from the code alone would let one cookie reveal the code offline)
  return /^\d{6}$/.test(c) && (process.env.KELDRIN_ADMIN_TOKEN ?? "").length >= 24 ? c : null;
}

// Signing key: derived from the code and the server-only admin token, so changing the code signs everyone out.
function signingKey(code: string): Buffer {
  return createHmac("sha256", "keldrin-guard-preview:" + (process.env.KELDRIN_ADMIN_TOKEN ?? "")).update(code).digest();
}
const sign = (code: string, exp: number) => createHmac("sha256", signingKey(code)).update("v1." + exp).digest("base64url");

export function makeToken(code: string, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + TTL_S;
  return `v1.${exp}.${sign(code, exp)}`;
}

export function tokenOk(token: string | undefined, code: string, now = Date.now()): boolean {
  const m = /^v1\.(\d{10})\.([A-Za-z0-9_-]{43})$/.exec(token ?? "");
  if (!m) return false;
  const exp = Number(m[1]);
  if (exp * 1000 <= now) return false;
  const a = Buffer.from(m[2]), b = Buffer.from(sign(code, exp));
  return a.length === b.length && timingSafeEqual(a, b);
}

export function codeMatches(given: string, code: string): boolean {
  const a = Buffer.from(given), b = Buffer.from(code);
  return a.length === b.length && timingSafeEqual(a, b);
}

function cookieValue(req: IncomingMessage): string | undefined {
  for (const part of String(req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
  }
  return undefined;
}

// Wrong-code limiter (memory of this server instance): 5 per address per 15 min, 30 in total per hour.
const ipFails = new Map<string, number[]>();
let allFails: number[] = [];
export function resetLimiter() { ipFails.clear(); allFails = []; }
export function isLocked(ip: string, now = Date.now()): boolean {
  allFails = allFails.filter((t) => now - t < LIMITS.globalWindowMs);
  const mine = (ipFails.get(ip) ?? []).filter((t) => now - t < LIMITS.perIpWindowMs);
  if (mine.length) ipFails.set(ip, mine); else ipFails.delete(ip);
  return mine.length >= LIMITS.perIp || allFails.length >= LIMITS.global;
}
export function recordFail(ip: string, now = Date.now()) {
  ipFails.set(ip, [...(ipFails.get(ip) ?? []), now]);
  allFails.push(now);
  if (ipFails.size > 10_000) ipFails.clear(); // bounded memory
}
/** Count an attempt as wrong BEFORE any await, so parallel requests cannot all pass the lock check (independent
 *  review 2026-12-27); a correct code gives the slot back. */
function releaseFail(ip: string, at: number) {
  const mine = ipFails.get(ip) ?? []; const i = mine.lastIndexOf(at); if (i >= 0) mine.splice(i, 1);
  const j = allFails.lastIndexOf(at); if (j >= 0) allFails.splice(j, 1);
}

/** The submitted code: Vercel may hand over the form already parsed (req.body = {code}); otherwise parse the text. */
export async function submittedCode(req: IncomingMessage, readBody: (req: IncomingMessage, max: number) => Promise<string | null>): Promise<string> {
  let pre: unknown;
  try { pre = (req as unknown as { body?: unknown }).body; } catch { pre = undefined; }
  if (pre && typeof pre === "object" && !Buffer.isBuffer(pre)) { const c = (pre as { code?: unknown }).code; return typeof c === "string" ? c.trim() : ""; }
  const raw = (await readBody(req, 1024)) ?? "";
  if (raw.trimStart().startsWith("{")) { try { const c = (JSON.parse(raw) as { code?: unknown }).code; return typeof c === "string" ? c.trim() : ""; } catch { return ""; } }
  return new URLSearchParams(raw).get("code")?.trim() ?? "";
}

const HEADERS = {
  "cache-control": "no-store",
  "x-robots-tag": "noindex, nofollow, noarchive",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
};
function reply(res: ServerResponse, status: number, body: string, type = "text/html; charset=utf-8", extra: Record<string, string> = {}) {
  res.writeHead(status, { ...HEADERS, "content-type": type, ...extra });
  res.end(body);
}
const redirect = (res: ServerResponse, to: string, extra: Record<string, string> = {}) => reply(res, 303, "", "text/plain", { location: to, ...extra });
const notFound = (res: ServerResponse) => reply(res, 404, JSON.stringify({ error: { code: "NOT_FOUND", message: "unknown path", hint: "GET / lists the endpoints" } }), "application/json");

const files = new Map<string, string>();
function asset(name: "app.html" | "app.css" | "app.js"): string {
  if (!files.has(name)) files.set(name, readFileSync(join(process.cwd(), "assets", "guard", name), "utf8"));
  return files.get(name)!;
}

export function loginPage(error: "" | "wrong" | "locked"): string {
  const msg = error === "wrong" ? "That code is not right." : error === "locked" ? "Too many wrong codes. Try again in 15 minutes." : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>keldrin</title>
<style>*{box-sizing:border-box;margin:0}body{font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;background:#F7F7F8;color:#111;display:grid;place-items:center;min-height:100vh;padding:24px}
form{background:#fff;border:1px solid #E3E6EA;padding:28px;width:min(360px,100%)}h1{font-size:17px;font-weight:600;display:flex;gap:8px;align-items:center}h1 svg{width:18px;height:18px;color:#0000FF}
label{display:block;font-family:"JetBrains Mono",ui-monospace,monospace;font-size:12px;color:#6b6b6b;margin-top:20px}input{width:100%;font-family:"JetBrains Mono",ui-monospace,monospace;font-size:22px;letter-spacing:.4em;padding:10px 12px;border:1px solid #cfd4da;margin-top:6px}
input:focus{outline:2px solid #0000FF;outline-offset:1px}button{width:100%;margin-top:14px;min-height:44px;border:0;background:#0000FF;color:#fff;font:inherit;font-weight:600;cursor:pointer}
p{font-size:13px;color:#b91c1c;margin-top:12px;min-height:18px}</style></head><body>
<form method="post" action="/guard/login"><h1><svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M3 4h26l-5 24H8L3 4zm11 6v12h4V10h-4z"/></svg>keldrin</h1>
<label for="code">Access code</label><input id="code" name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" required autofocus aria-describedby="msg">
<button type="submit">Continue</button><p id="msg" role="alert">${msg}</p></form></body></html>`;
}

/** Answers every GUARD_PREVIEW_PATHS request. `readBody` and `ip` come from the server. */
export async function handleGuardPreview(req: IncomingMessage, res: ServerResponse, path: string, query: URLSearchParams, readBody: (req: IncomingMessage, max: number) => Promise<string | null>, ip: string): Promise<void> {
  const code = accessCode();
  if (!code) return notFound(res);
  const signedIn = tokenOk(cookieValue(req), code);
  const cookieBase = `${COOKIE}=; Path=/guard; HttpOnly; Secure; SameSite=Strict`;

  if (path === "/guard/login") {
    if (req.method !== "POST") return redirect(res, "/guard/app");
    if (isLocked(ip)) return redirect(res, "/guard/app?e=locked");
    const at = Date.now();
    recordFail(ip, at); // reserved now, released below only for the right code
    const given = await submittedCode(req, readBody);
    if (!codeMatches(given, code)) return redirect(res, isLocked(ip) ? "/guard/app?e=locked" : "/guard/app?e=wrong");
    releaseFail(ip, at);
    return redirect(res, "/guard/app", { "set-cookie": `${COOKIE}=${makeToken(code)}; Path=/guard; Max-Age=${TTL_S}; HttpOnly; Secure; SameSite=Strict` });
  }
  if (path === "/guard/logout") {
    if (req.method !== "POST") return redirect(res, "/guard/app");
    return redirect(res, "/guard/app", { "set-cookie": `${cookieBase}; Max-Age=0` });
  }
  if (req.method !== "GET" && req.method !== "HEAD") return reply(res, 405, "", "text/plain", { allow: "GET" });
  if (path === "/guard/app") {
    if (signedIn) return reply(res, 200, asset("app.html"));
    const e = query.get("e");
    return reply(res, 200, loginPage(e === "wrong" ? "wrong" : e === "locked" ? "locked" : ""));
  }
  if (!signedIn) return notFound(res); // app.css / app.js only after sign-in
  return path === "/guard/app.css" ? reply(res, 200, asset("app.css"), "text/css; charset=utf-8") : reply(res, 200, asset("app.js"), "text/javascript; charset=utf-8");
}

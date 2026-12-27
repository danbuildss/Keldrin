// Guard design preview gate (src/api/guardPreview.ts): founder access code, signed cookie, wrong-code limits, no leaks.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { handleGuardPreview, makeToken, tokenOk, resetLimiter, isLocked, recordFail, LIMITS, COOKIE } from "../src/api/guardPreview.ts";
import { readBody } from "../src/api/server.ts";

type Out = { status: number; headers: Record<string, string>; body: string };
async function call(method: string, path: string, opts: { body?: string; parsed?: unknown; cookie?: string; ip?: string } = {}): Promise<Out> {
  const url = new URL(path, "http://localhost");
  const req = Readable.from(opts.body ? [Buffer.from(opts.body)] : []) as unknown as IncomingMessage;
  Object.assign(req, { method, url: path, headers: opts.cookie ? { cookie: opts.cookie } : {} });
  if (opts.parsed !== undefined) Object.assign(req, { body: opts.parsed }); // what Vercel's helpers do with a form post
  const out: Out = { status: 0, headers: {}, body: "" };
  const res = { writeHead(s: number, h: Record<string, string>) { out.status = s; out.headers = h; }, end(b?: string) { out.body = b ?? ""; } } as unknown as ServerResponse;
  await handleGuardPreview(req, res, url.pathname, url.searchParams, readBody, opts.ip ?? "1.1.1.1");
  return out;
}

beforeEach(() => { resetLimiter(); process.env.GUARD_ACCESS_CODE = "482913"; process.env.KELDRIN_ADMIN_TOKEN = "x".repeat(32); });

test("guard preview: without a valid 6-digit code configured, every path is a plain 404", async () => {
  process.env.KELDRIN_ADMIN_TOKEN = "short";
  assert.equal((await call("GET", "/guard/app")).status, 404, "off without the server-only admin token");
  process.env.KELDRIN_ADMIN_TOKEN = "x".repeat(32);
  for (const v of [undefined, "", "12345", "1234567", "abcdef"]) {
    if (v === undefined) delete process.env.GUARD_ACCESS_CODE; else process.env.GUARD_ACCESS_CODE = v;
    for (const p of ["/guard/app", "/guard/app.js", "/guard/app.css"]) assert.equal((await call("GET", p)).status, 404, `${v} ${p}`);
    assert.equal((await call("POST", "/guard/login", { body: "code=12345" })).status, 404);
  }
});

test("guard preview: signed out you get only the code form; the dashboard files stay hidden", async () => {
  const r = await call("GET", "/guard/app");
  assert.equal(r.status, 200);
  assert.match(r.body, /Access code/);
  assert.doesNotMatch(r.body, /app\.js|Inbox|webhook/i, "no dashboard markup before sign-in");
  assert.equal(r.headers["cache-control"], "no-store");
  assert.match(r.headers["x-robots-tag"], /noindex/);
  assert.equal((await call("GET", "/guard/app.js")).status, 404);
  assert.equal((await call("GET", "/guard/app.css")).status, 404);
});

test("guard preview: the right code sets a secure cookie that opens the dashboard", async () => {
  const r = await call("POST", "/guard/login", { body: "code=482913" });
  assert.equal(r.status, 303);
  assert.equal(r.headers.location, "/guard/app");
  const sc = r.headers["set-cookie"];
  for (const flag of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/guard"]) assert.ok(sc.includes(flag), flag);
  assert.ok(!sc.includes("482913"), "the code itself is never put in the cookie");
  const cookie = sc.split(";")[0];
  const app = await call("GET", "/guard/app", { cookie });
  assert.equal(app.status, 200);
  assert.match(app.body, /keldrin Guard/);
  assert.equal((await call("GET", "/guard/app.js", { cookie })).status, 200);
  assert.equal((await call("GET", "/guard/app.css", { cookie })).status, 200);
});

test("guard preview: wrong code is refused, and the cookie stops working when the code changes or it expires", async () => {
  const r = await call("POST", "/guard/login", { body: "code=000000" });
  assert.equal(r.headers.location, "/guard/app?e=wrong");
  assert.equal(r.headers["set-cookie"], undefined);
  const t = makeToken("482913");
  assert.ok(tokenOk(t, "482913"));
  assert.equal(tokenOk(t, "111111"), false);
  assert.equal(tokenOk(t, "482913", Date.now() + 8 * 86400_000), false);
  assert.equal(tokenOk(t.slice(0, -1) + (t.endsWith("A") ? "B" : "A"), "482913"), false);
  assert.equal((await call("GET", "/guard/app.js", { cookie: `${COOKIE}=${makeToken("111111")}` })).status, 404);
});

test("guard preview: 5 wrong codes lock that address; even the right code then waits", async () => {
  for (let i = 0; i < LIMITS.perIp; i++) await call("POST", "/guard/login", { body: "code=000000", ip: "9.9.9.9" });
  const r = await call("POST", "/guard/login", { body: "code=482913", ip: "9.9.9.9" });
  assert.equal(r.headers.location, "/guard/app?e=locked");
  assert.equal(r.headers["set-cookie"], undefined);
  assert.equal((await call("POST", "/guard/login", { body: "code=482913", ip: "8.8.8.8" })).headers.location, "/guard/app", "other addresses unaffected");
  assert.equal(isLocked("9.9.9.9", Date.now() + LIMITS.perIpWindowMs + 1), false, "unlocks after 15 minutes");
});

test("guard preview: 30 wrong codes in an hour from many addresses lock everyone (spread-out guessing)", () => {
  const now = Date.now();
  for (let i = 0; i < LIMITS.global; i++) recordFail("10.0.0." + i, now);
  assert.equal(isLocked("7.7.7.7", now), true);
});

test("guard preview: sign out clears the cookie; GET on login/logout changes nothing", async () => {
  const r = await call("POST", "/guard/logout");
  assert.match(r.headers["set-cookie"], /Max-Age=0/);
  assert.equal((await call("GET", "/guard/login")).headers["set-cookie"], undefined);
  assert.equal((await call("GET", "/guard/logout")).headers["set-cookie"], undefined);
});

test("guard preview: a form Vercel already parsed (req.body = {code}) signs in; a wrong one does not", async () => {
  const ok = await call("POST", "/guard/login", { parsed: { code: "482913" } });
  assert.equal(ok.headers.location, "/guard/app");
  assert.ok(ok.headers["set-cookie"]);
  const bad = await call("POST", "/guard/login", { parsed: { code: "000000" } });
  assert.equal(bad.headers.location, "/guard/app?e=wrong");
  assert.equal((await call("POST", "/guard/login", { parsed: { code: 482913 } })).headers["set-cookie"], undefined, "non-string ignored");
  assert.equal((await call("POST", "/guard/login", { body: '{"code":"482913"}' })).headers.location, "/guard/app", "JSON text too");
});

test("guard preview: 50 attempts sent at once from one address: only 5 are ever compared with the code", async () => {
  const wrong = await Promise.all(Array.from({ length: 50 }, () => call("POST", "/guard/login", { body: "code=000000", ip: "5.5.5.5" })));
  assert.ok(wrong.every((o) => o.headers.location === "/guard/app?e=locked" && !o.headers["set-cookie"]));
  resetLimiter();
  // even with the right code, parallel requests past the limit are not compared (proves the slot is taken before any await)
  const right = await Promise.all(Array.from({ length: 50 }, () => call("POST", "/guard/login", { body: "code=482913", ip: "5.5.5.5" })));
  assert.equal(right.filter((o) => o.headers["set-cookie"]).length, LIMITS.perIp);
  assert.equal(right.filter((o) => o.headers.location === "/guard/app?e=locked").length, 50 - LIMITS.perIp);
});

test("guard preview: a correct sign-in does not use up a wrong-code slot", async () => {
  for (let i = 0; i < LIMITS.perIp - 1; i++) await call("POST", "/guard/login", { body: "code=000000", ip: "6.6.6.6" });
  for (let i = 0; i < 3; i++) assert.equal((await call("POST", "/guard/login", { body: "code=482913", ip: "6.6.6.6" })).headers.location, "/guard/app");
});

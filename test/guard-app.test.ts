import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { openDb } from "../src/db/db.ts";
import { handle } from "../src/api/server.ts";
import { appKey, makeSession, readSession, useAppDeps, verifyPrivyToken, COOKIE } from "../src/guard/app.ts";
import { alertText, sendChannel } from "../src/guard/channels.ts";
import { deliverDue, setApiSender } from "../src/guard/deliver.ts";
// instant test alerts (051): no network in tests; the queued path below is what the Guard job then sends
setApiSender(async () => ({ ok: false, status: null, error: "offline in tests", ms: 0 }));
import { guardConfig, signingConfig } from "../src/guard/crypto.ts";

// keldrin app for Guard teams (founder approved 2027-01-02) + Telegram and Discord alerts ("Add both now")
const APP_ID = "cmy6p3tjw026l0ggwk3dm1iuo";
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const PEM = publicKey.export({ type: "spki", format: "pem" }).toString();
const other = generateKeyPairSync("ec", { namedCurve: "P-256" });
const BOT = "123456789:" + "A".repeat(35);
const ENV = { GUARD_KEY_PEPPER: "p".repeat(40), GUARD_SECRET_KEY: Buffer.alloc(32, 9).toString("base64"), PRIVY_APP_ID: APP_ID, PRIVY_VERIFICATION_KEY: PEM,
  TELEGRAM_BOT_USERNAME: "keldrin_guard_bot", TELEGRAM_BOT_TOKEN: BOT, TELEGRAM_WEBHOOK_SECRET: "t".repeat(32), KELDRIN_ADMIN_TOKEN: "a".repeat(32) };
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function jwt(claims: Record<string, unknown>, key = privateKey, head: Record<string, unknown> = { alg: "ES256", typ: "JWT" }) {
  const now = Math.floor(Date.now() / 1000);
  const body = { iss: "privy.io", aud: APP_ID, sub: "did:privy:abcdefghij0123456789", sid: "s", iat: now, exp: now + 3600, ...claims };
  const input = `${b64(head)}.${b64(body)}`;
  return `${input}.${cryptoSign("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}

async function setup() {
  Object.assign(process.env, ENV);
  const sent: { url: string; body: string }[] = [];
  useAppDeps({ fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }), send: async (url, _h, body) => { sent.push({ url, body }); return { ok: true, status: 200, error: null, ms: 1 }; } });
  const db = await openDb();
  const srv = createServer((q, s) => void handle(db, q, s));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const host = `127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, o: { body?: unknown; cookie?: string; origin?: string | null; type?: string; headers?: Record<string, string> } = {}) => {
    const h: Record<string, string> = { ...(o.headers ?? {}) };
    if (o.cookie) h.cookie = `${COOKIE}=${o.cookie}`;
    if (o.origin !== null && method !== "GET") h.origin = o.origin ?? `https://${host}`;
    h["x-forwarded-host"] = o.headers?.["x-forwarded-host"] ?? host;
    if (o.body !== undefined) h["content-type"] = o.type ?? "application/json";
    const r = await fetch(`http://${host}${path}`, { method, headers: h, body: o.body === undefined ? undefined : typeof o.body === "string" ? o.body : JSON.stringify(o.body) });
    return { status: r.status, json: (await r.json()) as any, cookie: r.headers.get("set-cookie"), cache: r.headers.get("cache-control") };
  };
  const admin = async (body: unknown) => (await fetch(`http://${host}/v1/internal/guard`, { method: "POST", headers: { authorization: `Bearer ${ENV.KELDRIN_ADMIN_TOKEN}`, "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<any>;
  const signIn = async (sub = "did:privy:abcdefghij0123456789") => {
    const r = await call("POST", "/v1/app/session", { body: { token: jwt({ sub }) } });
    const c = /__Host-kg_app=([^;]+)/.exec(r.cookie ?? "")?.[1] ?? "";
    return { r, c };
  };
  const join = async (sub: string, team: string) => {
    const s = await signIn(sub);
    const code = (await admin({ action: "create_code", team, plan: "pilot" })).data.code;
    const j = await call("POST", "/v1/app/redeem", { body: { code }, cookie: s.c });
    assert.equal(j.status, 200, JSON.stringify(j.json));
    return s.c;
  };
  return { db, call, admin, signIn, join, sent, close: () => { srv.close(); useAppDeps({ send: undefined }); } };
}

test("privy token check: good, wrong audience, expired, wrong key, wrong alg, bad sub", async () => {
  const c = { appId: APP_ID, secret: null, verificationKey: PEM };
  useAppDeps({});
  assert.equal(await verifyPrivyToken(jwt({}), c), "did:privy:abcdefghij0123456789");
  assert.equal(await verifyPrivyToken(jwt({ aud: "someone-else" }), c), null);
  assert.equal(await verifyPrivyToken(jwt({ iss: "evil" }), c), null);
  assert.equal(await verifyPrivyToken(jwt({ exp: Math.floor(Date.now() / 1000) - 5 }), c), null);
  assert.equal(await verifyPrivyToken(jwt({}, other.privateKey), c), null);
  assert.equal(await verifyPrivyToken(jwt({}, privateKey, { alg: "none" }), c), null);
  assert.equal(await verifyPrivyToken(jwt({ sub: "admin" }), c), null);
  assert.equal(await verifyPrivyToken("a.b.c", c), null);
  assert.equal(await verifyPrivyToken(jwt({}), { ...c, verificationKey: null }), null); // no key, no secret: nobody signs in
});

test("privy key as Privy's app settings send it (one line, no line breaks) and from the settings endpoint", async () => {
  const oneLine = PEM.replace(/\n/g, ""); // the exact shape auth.privy.io/api/v1/apps/{id} returns (seen live 2027-01-02)
  assert.ok(!oneLine.includes("\n"));
  useAppDeps({});
  assert.equal(await verifyPrivyToken(jwt({}), { appId: APP_ID, secret: null, verificationKey: oneLine }), "did:privy:abcdefghij0123456789");
  let asked = "";
  useAppDeps({ fetch: async (url) => { asked = url; return { ok: true, status: 200, json: async () => ({ verification_key: oneLine }) }; } });
  assert.equal(await verifyPrivyToken(jwt({}), { appId: APP_ID, secret: "s".repeat(32), verificationKey: null }), "did:privy:abcdefghij0123456789");
  assert.match(asked, /\/api\/v1\/apps\//);
  useAppDeps({ fetch: async () => ({ ok: true, status: 200, json: async () => ({ verification_key: "-----BEGIN PUBLIC KEY-----bm90IGEga2V5-----END PUBLIC KEY-----" }) }) });
  assert.equal(await verifyPrivyToken(jwt({}), { appId: APP_ID, secret: "s".repeat(32), verificationKey: null }), null);
  useAppDeps({});
});

test("session cookie: signed, expires, can't be forged; app key is stable per user and differs between users", () => {
  const cfg = guardConfig({ ...process.env, ...ENV })!;
  const s = makeSession(cfg, "did:privy:abcdefghij0123456789");
  assert.equal(readSession(cfg, s), "did:privy:abcdefghij0123456789");
  assert.equal(readSession(cfg, s, Date.now() + 13 * 3600_000), null);
  const [p, mac] = s.split(".");
  const forged = Buffer.from(JSON.stringify({ u: "did:privy:someoneelse000000", exp: 9e9 })).toString("base64url");
  assert.equal(readSession(cfg, `${forged}.${mac}`), null);
  assert.equal(readSession(cfg, `${p}.${mac.slice(0, -1)}${mac.endsWith("A") ? "B" : "A"}`), null); // always a real change (1 in 64 macs end in A)
  const k = appKey(cfg, "did:privy:abcdefghij0123456789");
  assert.match(k, /^kg_live_[0-9A-Za-z]{32}$/);
  assert.equal(k, appKey(cfg, "did:privy:abcdefghij0123456789"));
  assert.notEqual(k, appKey(cfg, "did:privy:abcdefghij0123456780"));
});

test("app: sign in, beta code, team API, keys shown once, app key hidden, teams isolated", async () => {
  const t = await setup();
  try {
    // not on a team yet
    const s = await t.signIn();
    assert.equal(s.r.status, 200);
    assert.equal(s.r.json.data.member, false);
    assert.match(s.r.cookie ?? "", /HttpOnly; Secure; SameSite=Strict/);
    assert.equal(s.r.cache, "private, no-store");
    assert.equal((await t.call("GET", "/v1/app/guard/usage", { cookie: s.c })).status, 401); // no team, no Guard data
    // bad token / no cookie
    assert.equal((await t.call("POST", "/v1/app/session", { body: { token: jwt({ aud: "x" }) } })).status, 401);
    assert.equal((await t.call("GET", "/v1/app/me")).status, 401);
    assert.equal((await t.call("GET", "/v1/app/me", { cookie: "x.y" })).status, 401);
    // wrong codes count; a good code makes the team
    const bad = await t.call("POST", "/v1/app/redeem", { body: { code: "KELD-AAAA-BBBB-CCCC" }, cookie: s.c });
    assert.equal(bad.json.error.code, "BAD_CODE");
    const code = (await t.admin({ action: "create_code", team: "Team One", plan: "pilot" })).data.code;
    const j = await t.call("POST", "/v1/app/redeem", { body: { code }, cookie: s.c });
    assert.equal(j.status, 200);
    assert.equal(j.json.data.member, true);
    assert.equal(j.json.data.name, "Team One");
    // the same code can't be used again by someone else
    const s2 = await t.signIn("did:privy:zzzzzzzzzz0123456789");
    assert.equal((await t.call("POST", "/v1/app/redeem", { body: { code }, cookie: s2.c })).json.error.code, "BAD_CODE");
    // the team's Guard API works through the app
    const me = await t.call("GET", "/v1/app/me", { cookie: s.c });
    assert.equal(me.json.data.name, "Team One");
    assert.equal((await t.call("GET", "/v1/app/guard/usage", { cookie: s.c })).status, 200);
    // API keys: shown once, listed by prefix only, the app key is never listed or cancellable
    const k = await t.call("POST", "/v1/app/keys", { body: { label: "my bot" }, cookie: s.c });
    assert.equal(k.status, 200);
    assert.match(k.json.data.key, /^kg_live_[0-9A-Za-z]{32}$/);
    const list = await t.call("GET", "/v1/app/keys", { cookie: s.c });
    assert.equal(list.json.data.length, 1);
    assert.equal(JSON.stringify(list.json).includes(k.json.data.key), false);
    assert.equal(JSON.stringify(list.json).includes("APP"), false);
    assert.equal((await t.call("DELETE", "/v1/app/keys/kg_live_APP", { cookie: s.c })).status, 405); // not a real prefix shape
    for (let i = 0; i < 4; i++) assert.equal((await t.call("POST", "/v1/app/keys", { body: {}, cookie: s.c })).status, 200);
    assert.equal((await t.call("POST", "/v1/app/keys", { body: {}, cookie: s.c })).json.error.code, "PLAN_LIMIT");
    assert.equal((await t.call("DELETE", `/v1/app/keys/${k.json.data.prefix}`, { cookie: s.c })).status, 200);
    // another team can't see or cancel this team's keys
    const c2 = await t.join("did:privy:yyyyyyyyyy0123456789", "Team Two");
    assert.equal((await t.call("GET", "/v1/app/keys", { cookie: c2 })).json.data.length, 0);
    const prefix = (await t.call("GET", "/v1/app/keys", { cookie: s.c })).json.data.find((x: any) => !x.revoked_at).prefix;
    assert.equal((await t.call("DELETE", `/v1/app/keys/${prefix}`, { cookie: c2 })).status, 404);
    // a login can only be on one team
    const again = await t.admin({ action: "create_code", team: "Team Three", plan: "pilot" });
    assert.equal((await t.call("POST", "/v1/app/redeem", { body: { code: again.data.code }, cookie: s.c })).json.error.code, "ALREADY_MEMBER");
    // sign out clears the cookie
    const out = await t.call("DELETE", "/v1/app/session", { cookie: s.c });
    assert.match(out.cookie ?? "", /Max-Age=0/);
  } finally { t.close(); }
});

test("app: changes only from the app's own origin and as JSON", async () => {
  const t = await setup();
  try {
    const c = await t.join("did:privy:cccccccccc0123456789", "Origin team");
    assert.equal((await t.call("POST", "/v1/app/keys", { body: {}, cookie: c, origin: "https://evil.example" })).json.error.code, "BAD_ORIGIN");
    assert.equal((await t.call("POST", "/v1/app/keys", { body: {}, cookie: c, origin: null })).json.error.code, "BAD_ORIGIN");
    assert.equal((await t.call("POST", "/v1/app/keys", { body: "label=x", cookie: c, type: "application/x-www-form-urlencoded" })).json.error.code, "JSON_ONLY");
    assert.equal((await t.call("POST", "/v1/app/session", { body: { token: jwt({}) }, origin: "https://evil.example" })).status, 403);
    // the app answers only on its own host, never on usekeldrin.co (where the marketing site and /admin live)
    assert.equal((await t.call("GET", "/v1/app/me", { cookie: c, headers: { "x-forwarded-host": "usekeldrin.co" } })).status, 404);
  } finally { t.close(); }
});

test("app: a login the founder cut off (app key cancelled in admin) can't sign in", async () => {
  const t = await setup();
  try {
    const c = await t.join("did:privy:dddddddddd0123456789", "Cut team");
    const acc = (await t.call("GET", "/v1/app/me", { cookie: c })).json.data.account;
    const r = await t.admin({ action: "revoke_key", account: acc, prefix: "kg_live_APP" });
    assert.ok(r.data || r.error, JSON.stringify(r));
    const me = await t.call("GET", "/v1/app/me", { cookie: c });
    assert.equal(me.status, 403);
    assert.equal(me.json.error.code, "LOGIN_OFF");
    assert.equal((await t.call("GET", "/v1/app/guard/usage", { cookie: c })).status, 401);
  } finally { t.close(); }
});

test("alerts: Discord paste, Telegram connect via the bot, per-kind switches, delivery text, delete wipes", async () => {
  const t = await setup();
  try {
    const c = await t.join("did:privy:eeeeeeeeee0123456789", "Alert team");
    // Discord: only real Discord webhook URLs; the stored URL is shown without its secret part
    assert.equal((await t.call("POST", "/v1/app/channels/discord", { body: { url: "https://evil.example/api/webhooks/1/x" }, cookie: c })).json.error.code, "BAD_URL");
    const hook = "https://discord.com/api/webhooks/123456789012/" + "a".repeat(40);
    const d = await t.call("POST", "/v1/app/channels/discord", { body: { url: hook }, cookie: c });
    assert.equal(d.status, 200, JSON.stringify(d.json));
    assert.equal(d.json.data.kind, "discord");
    assert.equal(d.json.data.url.includes("a".repeat(40)), false);
    // pasting again replaces, it doesn't add
    await t.call("POST", "/v1/app/channels/discord", { body: { url: hook.replace("a", "b") }, cookie: c });
    const eps = (await t.call("GET", "/v1/app/guard/endpoints", { cookie: c })).json.data;
    assert.equal(eps.filter((e: any) => e.kind === "discord").length, 1);
    // Telegram: the app gives a one-time bot link; the bot's /start links the chat
    const tg = await t.call("POST", "/v1/app/channels/telegram", { body: {}, cookie: c });
    assert.match(tg.json.data.url, /^https:\/\/t\.me\/keldrin_guard_bot\?start=[A-Za-z0-9]{32}$/);
    const token = tg.json.data.url.split("start=")[1];
    const hook2 = (text: string, secret = ENV.TELEGRAM_WEBHOOK_SECRET) => t.call("POST", "/v1/telegram/webhook", { origin: null, body: { message: { text, chat: { id: 7021605011, type: "private", username: "alertfan" } } }, headers: { "x-telegram-bot-api-secret-token": secret } });
    assert.equal((await hook2(`/start ${token}`, "w".repeat(32))).status, 401);
    const linked = await hook2(`/start ${token}`);
    assert.equal(linked.json.data.linked, true);
    assert.match(t.sent.at(-1)!.body, /Connected/);
    assert.equal((await hook2(`/start ${token}`)).json.data.linked, false); // one use only
    const all = (await t.call("GET", "/v1/app/guard/endpoints", { cookie: c })).json.data;
    const tgEp = all.find((e: any) => e.kind === "telegram");
    assert.equal(tgEp.label, "@alertfan");
    // switch a kind off; bad kinds refused
    assert.equal((await t.call("PUT", `/v1/app/channels/${tgEp.id}/types`, { body: { types: ["nope"] }, cookie: c })).status, 400);
    assert.equal((await t.call("PUT", `/v1/app/channels/${tgEp.id}/types`, { body: { types: [] }, cookie: c })).status, 400);
    const ty = await t.call("PUT", `/v1/app/channels/${tgEp.id}/types`, { body: { types: ["nav.stale", "nav.recovered"] }, cookie: c });
    assert.deepEqual(ty.json.data.types, ["nav.stale", "nav.recovered"]);
    // another team can't touch it
    const c2 = await t.join("did:privy:ffffffffff0123456789", "Other team");
    assert.equal((await t.call("PUT", `/v1/app/channels/${tgEp.id}/types`, { body: { types: null }, cookie: c2 })).status, 404);
    assert.equal((await t.call("DELETE", `/v1/app/guard/endpoints/${tgEp.id}`, { cookie: c2 })).status, 404);
    // Test alert goes out as text through the bot and to Discord
    assert.equal((await t.call("POST", `/v1/app/guard/endpoints/${tgEp.id}/test`, { body: {}, cookie: c })).status, 202);
    const dEp = all.find((e: any) => e.kind === "discord");
    assert.equal((await t.call("POST", `/v1/app/guard/endpoints/${dEp.id}/test`, { body: {}, cookie: c })).status, 202);
    const got: { url: string; body: string }[] = [];
    const r = await deliverDue(t.db as never, signingConfig()!, async (url, _h, body) => { got.push({ url, body }); return { ok: true, status: 200, error: null, ms: 1 }; });
    assert.equal(r.sent, 2);
    const tgMsg = got.find((g) => g.url.includes("api.telegram.org"))!;
    assert.equal(tgMsg.url, `https://api.telegram.org/bot${BOT}/sendMessage`);
    assert.equal(JSON.parse(tgMsg.body).chat_id, "7021605011");
    assert.match(JSON.parse(tgMsg.body).text, /^keldrin Guard: Test alert/);
    const dMsg = got.find((g) => g.url.startsWith("https://discord.com/"))!;
    // instant test alert (051): with a working sender the Telegram test arrives at once, as text through the bot
    const now: { url: string; body: string }[] = [];
    setApiSender(async (url, _h, body) => { now.push({ url, body }); return { ok: true, status: 200, error: null, ms: 2 }; });
    try {
      const fast = await t.call("POST", `/v1/app/guard/endpoints/${tgEp.id}/test`, { body: {}, cookie: c });
      assert.equal(fast.status, 200);
      assert.equal(fast.json.data.status, "delivered");
      assert.equal(now.length, 1);
      assert.equal(now[0].url, `https://api.telegram.org/bot${BOT}/sendMessage`);
      assert.match(JSON.parse(now[0].body).text, /^keldrin Guard: Test alert/);
    } finally { setApiSender(async () => ({ ok: false, status: null, error: "offline in tests", ms: 0 })); }
    assert.deepEqual(JSON.parse(dMsg.body).allowed_mentions, { parse: [] });
    // delete wipes the chat id
    assert.equal((await t.call("DELETE", `/v1/app/guard/endpoints/${tgEp.id}`, { cookie: c })).status, 200);
    const row = (await t.db.query<{ chat_id: string | null; label: string | null }>("SELECT chat_id, label FROM guard_endpoints WHERE public_id = $1", [tgEp.id])).rows[0];
    assert.deepEqual(row, { chat_id: null, label: null });
  } finally { t.close(); }
});

test("alert text: from keldrin's fields only, no markup or mentions, bot token never in errors", async () => {
  const txt = alertText(JSON.stringify({ type: "nav.stale", asset: { symbol: "NVDAc" }, reason: "No NAV update for 3 h <b>@everyone</b>", detected_at: "2027-01-02T10:00:00.000Z", event_id: "gev_1" }));
  assert.match(txt, /^keldrin Guard: NAV update is late \(NVDAc\)/);
  assert.equal(/[<>@]/.test(txt), false);
  assert.match(txt, /Not advice or a trading signal/);
  const r = await sendChannel("telegram", "x", "1", "{}", async () => ({ ok: false, status: 404, error: `bad url https://api.telegram.org/bot${BOT}/x`, ms: 1 }), { TELEGRAM_BOT_TOKEN: BOT } as never);
  assert.equal(r.error!.includes(BOT), false);
  const off = await sendChannel("telegram", "x", "1", "{}", async () => { throw new Error("should not send"); }, {} as never);
  assert.match(off.error!, /not set up/);
});

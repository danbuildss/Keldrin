import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { openDb, upsertAsset } from "../src/db/db.ts";
import { handle } from "../src/api/server.ts";
import { decryptSecret, guardConfig, keyHash, sign, verifySignature, encryptSecret } from "../src/guard/crypto.ts";
import { webhookUrlProblem, isPrivateAddress, resolvesPublic } from "../src/guard/ssrf.ts";
import { parseWatchlist } from "../src/guard/api.ts";
import { setApiSender } from "../src/guard/deliver.ts";
// instant test alerts (051): the API never reaches the network in tests; a test that wants a send swaps in its own fake
setApiSender(async () => ({ ok: false, status: null, error: "offline in tests", ms: 0 }));

// keldrin Guard API (G1 approved 2026-12-29): keys, isolation between accounts, limits, webhook secrets
const ENV = { GUARD_KEY_PEPPER: "p".repeat(40), GUARD_SECRET_KEY: Buffer.alloc(32, 7).toString("base64") };
const ADMIN = "a".repeat(32);
const NV = "0xb20000000000000000000078ee7ce2fE4908108C", TS = "0xb20000000000000000000000000000000000000a", AP = "0xb20000000000000000000000000000000000000b", MS = "0xb20000000000000000000000000000000000000c";
const asset = (c: string, s: string) => ({ chain_id: 8453, contract_address: c, symbol_registry: s, symbol_onchain: s, name: s, decimals_registry: 18, decimals_onchain: 18, isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000000000000000000", registry_multiplier_double: 1, first_mint_date: null, observed_block: "1", checks: [], identity_state: "verified" });

async function setup(env: Record<string, string> = ENV) {
  const db = await openDb();
  for (const [c, s] of [[NV, "NVDAc"], [TS, "TSLAc"], [AP, "AAPLc"], [MS, "MSFTc"]]) await upsertAsset(db, asset(c, s) as never);
  const prev = { ...process.env };
  Object.assign(process.env, env, { KELDRIN_ADMIN_TOKEN: ADMIN });
  const srv = createServer((q, s) => void handle(db, q, s));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, key: string | null, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, cache: r.headers.get("cache-control"), json: (await r.json()) as any };
  };
  const done = async () => { srv.close(); for (const k of ["GUARD_KEY_PEPPER", "GUARD_SECRET_KEY", "KELDRIN_ADMIN_TOKEN"]) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; } await db.close(); };
  const account = async (name: string, plan = "pilot") => {
    const a = await call("POST", "/v1/internal/guard", ADMIN, { action: "create_account", name, plan });
    const k = await call("POST", "/v1/internal/guard", ADMIN, { action: "create_key", account: a.json.data.account, label: "test" });
    return { id: a.json.data.account as string, key: k.json.data.key as string, prefix: k.json.data.prefix as string };
  };
  return { db, call, done, account, base };
}

test("guard: answers 503 until both secrets are set, and 401 without a valid key; never cached", async () => {
  const t = await setup({ GUARD_KEY_PEPPER: "", GUARD_SECRET_KEY: "" });
  try {
    const r = await t.call("GET", "/v1/guard/usage", "kg_live_" + "A".repeat(32));
    assert.equal(r.status, 503);
    assert.equal(r.cache, "no-store");
  } finally { await t.done(); }
  const u = await setup();
  try {
    assert.equal((await u.call("GET", "/v1/guard/usage", null)).status, 401);
    assert.equal((await u.call("GET", "/v1/guard/usage", "kg_live_" + "A".repeat(32))).status, 401, "well-formed but unknown");
    assert.equal((await u.call("GET", "/v1/guard/usage", "not-a-key")).status, 401);
    assert.equal((await u.call("POST", "/v1/internal/guard", "wrong", { action: "create_account", name: "x" })).status, 401, "admin token required");
  } finally { await u.done(); }
});

test("guard: a key is shown once and only its fingerprint is stored; revoked keys stop working", async () => {
  const t = await setup();
  try {
    const a = await t.account("Acme");
    assert.match(a.key, /^kg_live_[0-9A-Za-z]{32}$/);
    const rows = (await t.db.query<any>("SELECT prefix, key_hash FROM guard_api_keys")).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].key_hash, keyHash(guardConfig(ENV)!, a.key));
    assert.ok(!JSON.stringify(rows).includes(a.key), "the full key is never stored");
    assert.equal(a.key.slice(0, 16), rows[0].prefix);
    const u = await t.call("GET", "/v1/guard/usage", a.key);
    assert.equal(u.status, 200);
    assert.equal(u.json.data.account, a.id);
    assert.equal(u.json.data.limits.assets, 50);
    const ov = await t.call("GET", "/v1/internal/guard", ADMIN);
    assert.ok(!JSON.stringify(ov.json).includes(a.key), "the admin view never shows a key");
    await t.call("POST", "/v1/internal/guard", ADMIN, { action: "revoke_key", account: a.id, prefix: a.prefix });
    assert.equal((await t.call("GET", "/v1/guard/usage", a.key)).status, 401);
  } finally { await t.done(); }
});

test("guard: watchlists validate assets, types and thresholds, and respect plan limits", async () => {
  const t = await setup();
  try {
    const dev = await t.account("Solo dev", "developer");
    assert.equal((await t.call("POST", "/v1/guard/watchlists", dev.key, { name: "x", assets: ["0x1111111111111111111111111111111111111111"] })).json.error.code, "UNKNOWN_ASSET");
    assert.equal((await t.call("POST", "/v1/guard/watchlists", dev.key, { name: "x", assets: [NV], types: ["buy.signal"] })).status, 400);
    assert.equal((await t.call("POST", "/v1/guard/watchlists", dev.key, { name: "x", assets: [NV], thresholds: { liquidity_persist_minutes: 5 } })).status, 400, "persistence is 0 or 10");
    const w = await t.call("POST", "/v1/guard/watchlists", dev.key, { name: "Main", assets: [NV, TS, AP] });
    assert.equal(w.status, 201);
    assert.deepEqual(w.json.data.thresholds, { gap_pct: 2, liquidity_change_pct: 30, liquidity_persist_minutes: 10 }, "G1 D1: 10-minute default");
    assert.equal(w.json.data.assets.length, 3);
    const over = await t.call("PUT", `/v1/guard/watchlists/${w.json.data.id}`, dev.key, { name: "Main", assets: [NV, TS, AP, MS] });
    assert.equal(over.status, 403, "developer plan: 3 stocks");
    assert.equal((await t.call("POST", "/v1/guard/watchlists", dev.key, { name: "Second", assets: [] })).status, 403, "developer plan: 1 watchlist");
    const upd = await t.call("PUT", `/v1/guard/watchlists/${w.json.data.id}`, dev.key, { name: "Renamed", assets: [NV], thresholds: { liquidity_persist_minutes: 0 } });
    assert.equal(upd.status, 200);
    assert.equal(upd.json.data.thresholds.liquidity_persist_minutes, 0);
  } finally { await t.done(); }
});

test("guard: one account can never read or change another account's data by any id", async () => {
  const t = await setup();
  try {
    const a = await t.account("A"), b = await t.account("B");
    const w = (await t.call("POST", "/v1/guard/watchlists", a.key, { name: "A list", assets: [NV] })).json.data;
    const e = (await t.call("POST", "/v1/guard/endpoints", a.key, { url: "https://hooks.example-a.com/keldrin" })).json.data;
    // an event in A's inbox, with a failed delivery
    await t.db.query("INSERT INTO guard_events (event_id, type, severity, asset, payload, dedupe_key) VALUES ('gev_aaaaaaaaaaaaaaaaaaaaaaaa', 'nav.stale', 'review', lower($1), $2, 'k1')", [NV, JSON.stringify({ event_id: "gev_aaaaaaaaaaaaaaaaaaaaaaaa", type: "nav.stale" })]);
    const accA = (await t.db.query<any>("SELECT id FROM guard_accounts WHERE public_id = $1", [a.id])).rows[0].id;
    await t.db.query("INSERT INTO guard_inbox (account_id, event_id) VALUES ($1, 'gev_aaaaaaaaaaaaaaaaaaaaaaaa')", [accA]);
    const epA = (await t.db.query<any>("SELECT id FROM guard_endpoints WHERE public_id = $1", [e.id])).rows[0].id;
    await t.db.query("INSERT INTO guard_deliveries (public_id, event_id, account_id, endpoint_id, status) VALUES ('gd_aaaaaaaaaaaaaaaaaaaa', 'gev_aaaaaaaaaaaaaaaaaaaaaaaa', $1, $2, 'dead')", [accA, epA]);

    assert.equal((await t.call("GET", "/v1/guard/events", a.key)).json.data.length, 1);
    assert.equal((await t.call("GET", "/v1/guard/events", b.key)).json.data.length, 0);
    assert.equal((await t.call("GET", "/v1/guard/events/gev_aaaaaaaaaaaaaaaaaaaaaaaa", b.key)).status, 404);
    assert.equal((await t.call("GET", "/v1/guard/events/gev_aaaaaaaaaaaaaaaaaaaaaaaa", a.key)).json.data.deliveries[0].status, "dead");
    assert.deepEqual((await t.call("GET", "/v1/guard/watchlists", b.key)).json.data, []);
    assert.equal((await t.call("GET", `/v1/guard/watchlists/${w.id}`, b.key)).status, 404);
    assert.equal((await t.call("PUT", `/v1/guard/watchlists/${w.id}`, b.key, { name: "hijack", assets: [] })).status, 404);
    assert.equal((await t.call("DELETE", `/v1/guard/watchlists/${w.id}`, b.key)).status, 404);
    assert.deepEqual((await t.call("GET", "/v1/guard/endpoints", b.key)).json.data, []);
    assert.equal((await t.call("PATCH", `/v1/guard/endpoints/${e.id}`, b.key, { active: false })).status, 404);
    assert.equal((await t.call("DELETE", `/v1/guard/endpoints/${e.id}`, b.key)).status, 404);
    assert.equal((await t.call("POST", `/v1/guard/endpoints/${e.id}/test`, b.key)).status, 404);
    assert.equal((await t.call("POST", "/v1/guard/deliveries/gd_aaaaaaaaaaaaaaaaaaaa/replay", b.key)).status, 409);
    // A's data unchanged, and A can act on it
    assert.equal((await t.call("GET", `/v1/guard/watchlists/${w.id}`, a.key)).json.data.name, "A list");
    assert.equal((await t.call("POST", "/v1/guard/deliveries/gd_aaaaaaaaaaaaaaaaaaaa/replay", a.key)).status, 200);
  } finally { await t.done(); }
});

test("guard: webhook endpoints: https public hosts only, secret shown once and stored encrypted", async () => {
  const t = await setup();
  try {
    const a = await t.account("A");
    for (const url of ["http://hooks.example-a.com/x", "https://127.0.0.1/x", "https://localhost/x", "https://hooks.example-a.com:8443/x", "https://user:pw@hooks.example-a.com/x", "https://metadata.internal/x", "https://[::1]/x"])
      assert.equal((await t.call("POST", "/v1/guard/endpoints", a.key, { url })).status, 400, url);
    const c = await t.call("POST", "/v1/guard/endpoints", a.key, { url: "https://hooks.example-a.com/keldrin" });
    assert.equal(c.status, 201);
    assert.match(c.json.data.secret, /^whsec_[0-9A-Za-z]{32}$/);
    const list = await t.call("GET", "/v1/guard/endpoints", a.key);
    assert.ok(!JSON.stringify(list.json).includes(c.json.data.secret), "the secret is never shown again");
    const enc = (await t.db.query<any>("SELECT secret_enc FROM guard_endpoints")).rows[0].secret_enc;
    assert.ok(!enc.includes(c.json.data.secret));
    assert.equal(decryptSecret(guardConfig(ENV)!, enc), c.json.data.secret);
    const test1 = await t.call("POST", `/v1/guard/endpoints/${c.json.data.id}/test`, a.key);
    assert.equal(test1.status, 202, "the instant send failed: still queued for the Guard job");
    assert.equal(test1.json.data.status, "pending");
    assert.equal(test1.json.data.error, "offline in tests");
    const q1 = (await t.db.query<any>("SELECT status, attempts, last_error, next_attempt_at <= now() AS due FROM guard_deliveries")).rows;
    assert.deepEqual(q1.map((r) => [r.status, r.attempts, r.last_error, r.due]), [["pending", 0, "offline in tests", true]], "the job retries it with a fresh schedule");
    // instant test alert (051): sent at once, signed like a real alert
    const got: { url: string; h: Record<string, string>; body: string }[] = [];
    setApiSender(async (url, h, body) => { got.push({ url, h, body }); return { ok: true, status: 200, error: null, ms: 3 }; });
    try {
      const test2 = await t.call("POST", `/v1/guard/endpoints/${c.json.data.id}/test`, a.key);
      assert.equal(test2.status, 200);
      assert.equal(test2.json.data.status, "delivered");
      assert.equal(got.length, 1);
      assert.equal(got[0].url, "https://hooks.example-a.com/keldrin");
      assert.equal(JSON.parse(got[0].body).type, "guard.test");
      assert.ok(verifySignature(c.json.data.secret, got[0].h["keldrin-signature"], Number(got[0].h["keldrin-timestamp"]), got[0].body), "signed with the endpoint's secret");
      const row = (await t.db.query<any>("SELECT status, attempts, delivered_at IS NOT NULL AS at FROM guard_deliveries WHERE public_id = $1", [test2.json.data.delivery])).rows[0];
      assert.deepEqual([row.status, row.attempts, row.at], ["delivered", 1, true]);
      // another team can't claim or record this account's test
      const b = await t.account("B");
      assert.equal((await t.db.query<any>("SELECT guard_test_claim($1, $2) r", [keyHash(guardConfig(ENV)!, b.key), test2.json.data.delivery])).rows[0].r.error, "NOT_FOUND");
      // a delivered test can't be claimed again
      assert.equal((await t.db.query<any>("SELECT guard_test_claim($1, $2) r", [keyHash(guardConfig(ENV)!, a.key), test2.json.data.delivery])).rows[0].r.error, "NOT_FOUND");
    } finally { setApiSender(async () => ({ ok: false, status: null, error: "offline in tests", ms: 0 })); }
    assert.equal((await t.call("DELETE", `/v1/guard/endpoints/${c.json.data.id}`, a.key)).status, 200);
    assert.equal((await t.db.query<any>("SELECT secret_enc FROM guard_endpoints")).rows[0].secret_enc, "deleted", "a deleted endpoint's secret is wiped");
  } finally { await t.done(); }
});

test("guard: the daily call limit answers 429", async () => {
  const t = await setup();
  try {
    const a = await t.account("Dev", "developer");
    await t.db.query("UPDATE guard_usage SET api_calls = 1000");
    await t.db.query("INSERT INTO guard_usage (account_id, day, api_calls) SELECT id, (now() AT TIME ZONE 'UTC')::date, 1000 FROM guard_accounts ON CONFLICT (account_id, day) DO UPDATE SET api_calls = 1000");
    assert.equal((await t.call("GET", "/v1/guard/usage", a.key)).status, 429);
  } finally { await t.done(); }
});

test("guard G2 review: more private and special addresses are refused", () => {
  for (const ip of ["168.63.129.16", "::7f00:1", "::127.0.0.1", "2002:7f00:1::1", "fec0::1", "fef0::1"]) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ["8.8.8.8", "2606:4700:4700::1111"]) assert.equal(isPrivateAddress(ip), false, ip);
});

test("guard: signatures, secret encryption and address checks (pure)", async () => {
  const cfg = guardConfig(ENV)!;
  const sig = sign("whsec_x", 1700000000, '{"a":1}');
  assert.ok(verifySignature("whsec_x", sig, 1700000000, '{"a":1}', 1700000100));
  assert.ok(!verifySignature("whsec_x", sig, 1700000000, '{"a":1}', 1700000400), "older than 5 minutes");
  assert.ok(!verifySignature("whsec_y", sig, 1700000000, '{"a":1}', 1700000100), "wrong secret");
  assert.ok(!verifySignature("whsec_x", sig, 1700000000, '{"a":2}', 1700000100), "changed body");
  const enc = encryptSecret(cfg, "whsec_abc");
  assert.equal(decryptSecret(cfg, enc), "whsec_abc");
  assert.equal(decryptSecret(guardConfig({ GUARD_KEY_PEPPER: "p".repeat(40), GUARD_SECRET_KEY: Buffer.alloc(32, 8).toString("base64") })!, enc), null, "another key cannot decrypt");
  assert.equal(decryptSecret(cfg, enc.slice(0, -4) + "AAAA"), null, "tampered");
  assert.equal(guardConfig({ GUARD_KEY_PEPPER: "short", GUARD_SECRET_KEY: ENV.GUARD_SECRET_KEY }), null);
  assert.equal(guardConfig({ GUARD_KEY_PEPPER: ENV.GUARD_KEY_PEPPER, GUARD_SECRET_KEY: "AAAA" }), null);
  for (const ip of ["10.0.0.1", "127.0.0.1", "169.254.169.254", "172.16.5.5", "192.168.1.1", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "224.0.0.1"]) assert.ok(isPrivateAddress(ip), ip);
  for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700::1111"]) assert.ok(!isPrivateAddress(ip), ip);
  assert.equal(webhookUrlProblem("https://hooks.example-a.com/x"), null);
  const fake = (answers: string[]) => async () => answers.map((address) => ({ address, family: 4 }));
  assert.equal((await resolvesPublic("h", fake(["8.8.8.8"]))).ok, true);
  assert.equal((await resolvesPublic("h", fake(["8.8.8.8", "10.0.0.1"]))).ok, false, "a mixed answer is refused");
  assert.equal((await resolvesPublic("h", fake([]))).ok, false);
  assert.ok("error" in parseWatchlist({ name: "x", assets: [NV], thresholds: { buy_below: 1 } }), "unknown thresholds refused");
});

test("guard G2: the health address needs keldrin's real internal key; the test receiver takes POST only and refuses unknown endpoints", async () => {
  const t = await setup();
  const prevKey = process.env.KELDRIN_INTERNAL_KEY;
  try {
    const get = (h: Record<string, string>) => fetch(t.base + "/v1/internal/guard-health", { headers: h });
    delete process.env.KELDRIN_INTERNAL_KEY;
    assert.equal((await get({ "x-keldrin-internal": "1" })).status, 401, "never open on the plain marker");
    process.env.KELDRIN_INTERNAL_KEY = "k".repeat(30);
    assert.equal((await get({ "x-keldrin-internal": "1" })).status, 401);
    assert.equal((await get({ "x-keldrin-internal": "k".repeat(29) + "j" })).status, 401);
    const ok = await get({ "x-keldrin-internal": "k".repeat(30) });
    assert.equal(ok.status, 200);
    const h = (await ok.json() as any).data;
    assert.equal(h.state, "not_started");
    assert.equal(ok.headers.get("cache-control"), "no-store");
    assert.equal((await fetch(t.base + "/v1/guard/test-hook/ge_aaaaaaaaaaaa")).status, 405);
    assert.equal((await fetch(t.base + "/v1/guard/test-hook/ge_aaaaaaaaaaaa", { method: "POST", body: "{}" })).status, 404);
    // /health stays free of Guard (private beta)
    assert.ok(!JSON.stringify(await (await fetch(t.base + "/health")).json()).includes("guard"));
  } finally {
    if (prevKey === undefined) delete process.env.KELDRIN_INTERNAL_KEY; else process.env.KELDRIN_INTERNAL_KEY = prevKey;
    await t.done();
  }
});

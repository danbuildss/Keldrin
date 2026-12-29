import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openDb, upsertAsset } from "../src/db/db.ts";
import { guardAdmin, guardApi } from "../src/guard/api.ts";
import { GUARD_SQL_SET } from "../src/guard/sql.ts";
import { guardConfig, encryptSecret } from "../src/guard/crypto.ts";
import { deliverDue, type Sender } from "../src/guard/deliver.ts";
import { guardPass, type Reader } from "../src/guard/tick.ts";

// Fixes from the independent review (2026-12-29) and the retention job (privacy section approved 2026-12-29)
const CFG = guardConfig({ GUARD_KEY_PEPPER: "p".repeat(40), GUARD_SECRET_KEY: Buffer.alloc(32, 7).toString("base64") })!;
const NV = "0xb20000000000000000000078ee7ce2fe4908108c", TS = "0xb20000000000000000000000000000000000000a", AP = "0xb20000000000000000000000000000000000000b";
const asset = (c: string, s: string) => ({ chain_id: 8453, contract_address: c, symbol_registry: s, symbol_onchain: s, name: s, decimals_registry: 18, decimals_onchain: 18, isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000000000000000000", registry_multiplier_double: 1, first_mint_date: null, observed_block: "1", checks: [], identity_state: "verified" });
const json = (o: unknown) => JSON.stringify(o);

async function setup() {
  const db = await openDb();
  for (const [c, s] of [[NV, "NVDAc"], [TS, "TSLAc"], [AP, "AAPLc"]]) await upsertAsset(db, asset(c, s) as never);
  const admin = async (o: unknown) => (await guardAdmin(db, "POST", json(o), CFG)).body as any;
  const account = async (name: string, plan = "pilot") => {
    const a = (await admin({ action: "create_account", name, plan })).data.account as string;
    const k = (await admin({ action: "create_key", account: a })).data.key as string;
    return { id: a, key: k };
  };
  const call = (key: string, method: string, path: string, body?: unknown, q = "") => guardApi(db, method, path, new URLSearchParams(q), `Bearer ${key}`, body === undefined ? null : json(body), CFG);
  return { db, admin, account, call };
}

test("guard API works on a read-only login through the write path, and only the Guard statements pass it", async () => {
  const { db, account } = await setup();
  try {
    const a = await account("A");
    // the deployed API login: every plain query is read-only; writeOne runs only allowed statements read-write
    const ro: any = {
      query: (sql: string, args: unknown[]) => db.transaction(async (tx) => { await tx.query("SET TRANSACTION READ ONLY"); return tx.query(sql, args); }),
      writeOne: async (sql: string, args: unknown[]) => { if (!GUARD_SQL_SET.has(sql)) throw new Error("not allowed: " + sql); return db.query(sql, args); },
    };
    const r = await guardApi(ro, "POST", "/v1/guard/watchlists", new URLSearchParams(), `Bearer ${a.key}`, json({ name: "x", assets: [NV] }), CFG);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await guardApi(ro, "GET", "/v1/guard/usage", new URLSearchParams(), `Bearer ${a.key}`, null, CFG)).status, 200);
    // without the write path the same call fails closed (the bug the review found)
    await assert.rejects(guardApi({ query: ro.query } as any, "GET", "/v1/guard/usage", new URLSearchParams(), `Bearer ${a.key}`, null, CFG), /read-only/);
    // every statement in the API module comes from GUARD_SQL (no inline SQL that the write path would refuse)
    assert.doesNotMatch(readFileSync(new URL("../src/guard/api.ts", import.meta.url), "utf8"), /one\(db, "/);
  } finally { await db.close(); }
});

test("guard: a deleted endpoint frees its plan slot, cannot be re-activated, and is not listed", async () => {
  const { db, account, call } = await setup();
  try {
    const d = await account("Dev", "developer");
    const e = (await call(d.key, "POST", "/v1/guard/endpoints", { url: "https://hooks.example-a.com/1" })).body as any;
    assert.equal((await call(d.key, "DELETE", `/v1/guard/endpoints/${e.data.id}`)).status, 200);
    assert.equal((await call(d.key, "PATCH", `/v1/guard/endpoints/${e.data.id}`, { active: true })).status, 404);
    assert.deepEqual(((await call(d.key, "GET", "/v1/guard/endpoints")).body as any).data, []);
    assert.equal((await call(d.key, "POST", "/v1/guard/endpoints", { url: "https://hooks.example-a.com/2" })).status, 201, "developer plan: 1 endpoint, the deleted one no longer counts");
    assert.equal((await call(d.key, "POST", "/v1/guard/endpoints", { url: "https://hooks.example-a.com/3" })).status, 403);
  } finally { await db.close(); }
});

test("guard: plan limits hold under parallel calls; bad since and admin bodies answer 400", async () => {
  const { db, account, call } = await setup();
  try {
    const d = await account("Dev", "developer");
    const rs = await Promise.all([1, 2, 3, 4].map((i) => call(d.key, "POST", "/v1/guard/watchlists", { name: `w${i}`, assets: [] })));
    assert.equal(rs.filter((r) => r.status === 201).length, 1, "developer plan: 1 watchlist");
    assert.equal((await call(d.key, "GET", "/v1/guard/events", undefined, "since=1")).status, 400);
    assert.equal((await call(d.key, "GET", "/v1/guard/events", undefined, "since=2026-12-01")).status, 200);
    assert.equal((await guardAdmin(db, "POST", "null", CFG)).status, 400);
  } finally { await db.close(); }
});

test("guard: closing an account stops its key and wipes its webhooks at once; cleanup removes everything after 30 days", async () => {
  const { db, admin, account, call } = await setup();
  try {
    const a = await account("Leaving"), b = await account("Staying");
    await call(a.key, "POST", "/v1/guard/watchlists", { name: "w", assets: [NV] });
    await call(a.key, "POST", "/v1/guard/endpoints", { url: "https://hooks.example-a.com/x" });
    await call(b.key, "POST", "/v1/guard/watchlists", { name: "w", assets: [NV] });
    assert.equal((await admin({ action: "close_account", account: a.id })).data.closed, true);
    assert.equal((await call(a.key, "GET", "/v1/guard/usage")).status, 401);
    const ep = (await db.query<any>("SELECT url, secret_enc, active FROM guard_endpoints")).rows[0];
    assert.deepEqual([ep.url, ep.secret_enc, ep.active], ["https://deleted.invalid/", "deleted", false]);
    await db.query("SELECT guard_cleanup()");
    assert.equal((await db.query<any>("SELECT count(*)::int n FROM guard_accounts")).rows[0].n, 2, "kept for 30 days");
    await db.query("UPDATE guard_accounts SET closed_at = now() - interval '31 days' WHERE public_id = $1", [a.id]);
    const r = (await db.query<any>("SELECT guard_cleanup() r")).rows[0].r;
    assert.equal(r.accounts, 1);
    for (const t of ["guard_api_keys", "guard_watchlists", "guard_endpoints", "guard_usage"])
      assert.equal((await db.query<any>(`SELECT count(*)::int n FROM ${t} x JOIN guard_accounts g ON g.id = x.account_id WHERE g.public_id = $1`, [a.id])).rows[0].n, 0, t);
    assert.equal((await db.query<any>("SELECT count(*)::int n FROM guard_accounts")).rows[0].n, 1);
    assert.equal((await call(b.key, "GET", "/v1/guard/watchlists")).status, 200, "the other account is untouched");
  } finally { await db.close(); }
});

test("guard cleanup: alerts and deliveries after the plan window, daily counts after 13 months, deleted webhooks after 30 days, old unlinked events", async () => {
  const { db, account, call } = await setup();
  try {
    const dev = await account("Dev", "developer"), pilot = await account("Pilot");
    const ids: Record<string, number> = {};
    for (const [k, x] of [["dev", dev], ["pilot", pilot]] as const) {
      ids[k] = (await db.query<any>("SELECT id FROM guard_accounts WHERE public_id = $1", [x.id])).rows[0].id;
      await call(x.key, "POST", "/v1/guard/endpoints", { url: `https://hooks.example-a.com/${k}` });
    }
    const ev = async (id: string, daysAgo: number) => db.query("INSERT INTO guard_events (event_id, type, severity, asset, payload, dedupe_key, detected_at) VALUES ($1, 'nav.stale', 'review', $2, '{}'::jsonb, $1, now() - make_interval(days => $3))", [id, NV, daysAgo]);
    const give = async (acc: string, evId: string, daysAgo: number) => {
      await db.query("INSERT INTO guard_inbox (account_id, event_id, created_at) VALUES ($1, $2, now() - make_interval(days => $3))", [ids[acc], evId, daysAgo]);
      const ep = (await db.query<any>("SELECT id FROM guard_endpoints WHERE account_id = $1", [ids[acc]])).rows[0].id;
      await db.query("INSERT INTO guard_deliveries (public_id, event_id, account_id, endpoint_id, status, created_at) VALUES ($1, $2, $3, $4, 'delivered', now() - make_interval(days => $5))", [`gd_${evId.slice(4)}${acc}`, evId, ids[acc], ep, daysAgo]);
    };
    await ev("gev_000000000000000000000008", 8); await give("dev", "gev_000000000000000000000008", 8); await give("pilot", "gev_000000000000000000000008", 8);
    await ev("gev_000000000000000000000400", 400); // nobody's alert, older than 365 days
    await ev("gev_000000000000000000000100", 100); // nobody's alert, but younger than 365 days: kept
    await db.query("INSERT INTO guard_usage (account_id, day, api_calls) VALUES ($1, (now() - interval '14 months')::date, 5), ($1, (now() - interval '12 months')::date, 5)", [ids.pilot]);
    const r = (await db.query<any>("SELECT guard_cleanup() r")).rows[0].r;
    assert.equal(r.inbox, 1, "the developer plan keeps 7 days; the pilot plan 90");
    assert.equal(r.deliveries, 1);
    assert.equal(r.daily_counts, 1);
    assert.equal(r.events, 1);
    assert.equal((await db.query<any>("SELECT count(*)::int n FROM guard_inbox WHERE account_id = $1", [ids.pilot])).rows[0].n, 1);
    // a deleted webhook: address wiped now, row and its history removed after 30 days
    const pep = (await call(pilot.key, "GET", "/v1/guard/endpoints")).body as any;
    await call(pilot.key, "DELETE", `/v1/guard/endpoints/${pep.data[0].id}`);
    await db.query("SELECT guard_cleanup()");
    assert.equal((await db.query<any>("SELECT count(*)::int n FROM guard_endpoints WHERE account_id = $1", [ids.pilot])).rows[0].n, 1);
    await db.query("UPDATE guard_endpoints SET deleted_at = now() - interval '31 days' WHERE account_id = $1", [ids.pilot]);
    const r2 = (await db.query<any>("SELECT guard_cleanup() r")).rows[0].r;
    assert.equal(r2.endpoints, 1);
    assert.equal((await db.query<any>("SELECT count(*)::int n FROM guard_deliveries WHERE account_id = $1", [ids.pilot])).rows[0].n, 0);
    // events still cannot be changed or deleted outside the cleanup
    await assert.rejects(db.query("DELETE FROM guard_events"), /append-only/);
    await assert.rejects(db.query("UPDATE guard_events SET severity = 'info'"), /append-only/);
  } finally { await db.close(); }
});

test("guard delivery: overlapping runs send each delivery once; closed and suspended accounts get nothing", async () => {
  const { db, admin, account } = await setup();
  try {
    const a = await account("A"), b = await account("B");
    const idOf = async (p: string) => (await db.query<any>("SELECT id FROM guard_accounts WHERE public_id = $1", [p])).rows[0].id;
    for (const [acc, n] of [[a, 1], [b, 2]] as const) {
      const id = await idOf(acc.id);
      await db.query("INSERT INTO guard_endpoints (public_id, account_id, url, secret_enc, secret_prefix) VALUES ($1, $2, 'https://hooks.example-a.com/k', $3, 'whsec_abcd')", [`ge_aaaaaaaaaaa${n}`, id, encryptSecret(CFG, "whsec_s")]);
      const ep = (await db.query<any>("SELECT id FROM guard_endpoints WHERE account_id = $1", [id])).rows[0].id;
      for (let i = 0; i < 3; i++) await db.query("INSERT INTO guard_deliveries (public_id, event_id, account_id, endpoint_id, body) VALUES ($1, $2, $3, $4, '{}'::jsonb)", [`gd_aaaaaaaaaaaa${n}${i}`, `gte_x${n}${i}`, id, ep]);
    }
    await admin({ action: "close_account", account: b.id });
    const seen: string[] = [];
    const slow: Sender = async (_u, h) => { seen.push(h["keldrin-event-id"]); await new Promise((r) => setTimeout(r, 5)); return { ok: true, status: 200, error: null, ms: 5 }; };
    const [r1, r2] = await Promise.all([deliverDue(db, CFG, slow), deliverDue(db, CFG, slow)]);
    assert.equal(r1.sent + r2.sent, 3, "account A's three, once each");
    assert.deepEqual([...seen].sort(), ["gte_x10", "gte_x11", "gte_x12"]);
  } finally { await db.close(); }
});

test("guard job: re-watching a stock after a long gap starts from a fresh baseline (no replay of old changes)", async () => {
  const { db, account, call } = await setup();
  try {
    const a = await account("A");
    let depth = 100_000;
    const api: Reader = async (path) => {
      if (path.startsWith("/v1/status/history")) return { last_run: { run_id: "r1", checked_at: "2026-12-29T12:00:00Z", system_passed: true, failed: [] }, last_run_age_hours: 1, no_run_after_hours: 13 };
      if (path.endsWith("/market-context")) return { token: NV, symbol: "NVDAc", feed: "0xfeed", nav: { round_id: "7", updated_at: "2026-12-29T12:00:00Z" }, staleness: { state: "fresh" },
        dex: { depth_2pct_usd: depth, pool: "0xpool", venue: "uniswap_v3", block: String(depth), depth_method: "tick_walk", depth_scope: "main_pool", thin_market: false, nav_premium_pct: 0.4 } };
      return [];
    };
    await call(a.key, "POST", "/v1/guard/watchlists", { name: "w", assets: [NV], thresholds: { liquidity_persist_minutes: 0 } });
    const t = (min: number) => new Date(Date.parse("2026-12-29T15:00:00Z") + min * 60_000);
    await guardPass(db, api, t(0));
    await db.query("UPDATE guard_watchlists SET assets = '{}'"); // unwatched
    depth = 10_000;
    await guardPass(db, api, t(5));
    await db.query("UPDATE guard_watchlists SET assets = $1", [[NV]]); // watched again two hours later
    const p = await guardPass(db, api, t(125));
    assert.equal(p.events, 0, "the old baseline is not used");
    depth = 100_000;
    assert.equal((await guardPass(db, api, t(130))).events, 1, "changes after re-watching are seen");
    // a run missed for two hours while the stock stays watched: the change in the gap is still alerted
    depth = 10_000;
    assert.equal((await guardPass(db, api, t(250))).events, 1, "a missed-run gap never hides a change");
  } finally { await db.close(); }
});

test("guard admin login: the deployed API login never runs admin statements; without the admin login the route answers 503", async () => {
  const { guardAdminDb } = await import("../src/guard/adminDb.ts");
  const { GUARD_ADMIN_SQL_SET } = await import("../src/guard/sql.ts");
  for (const sql of GUARD_ADMIN_SQL_SET) assert.ok(!GUARD_SQL_SET.has(sql), "admin SQL is not on the API login's write path: " + sql);
  const deployed = { query: async () => ({ rows: [] }), writeOne: async () => ({ rows: [] }) };
  assert.equal(guardAdminDb(deployed, {}), null, "deployed API login without GUARD_ADMIN_DATABASE_URL");
  const local = await openDb();
  try {
    assert.equal(guardAdminDb(local, {}), local, "local PGlite runs use their own database");
    assert.equal(guardAdminDb(local, { DATABASE_URL: "postgres://reader" }), null, "never when a deployed database is configured");
    const viaUrl = guardAdminDb(deployed, { GUARD_ADMIN_DATABASE_URL: "postgres://x:y@127.0.0.1:1/db" })!;
    await assert.rejects(viaUrl.query("SELECT guard_usage_get($1) AS r", ["x"]), /only the guard_admin/, "the admin login refuses anything but admin statements, before connecting");
  } finally { await local.close(); }
});

test("guard G2: the test team sends signed alerts end to end to keldrin's own receiver; bad signatures are refused and shown", async () => {
  const { db, admin, call } = await setup();
  const { testHook } = await import("../src/guard/testHook.ts");
  const { sign } = await import("../src/guard/crypto.ts");
  const { guardHealth } = await import("../src/guard/health.ts");
  try {
    assert.equal((await guardHealth(db)).state, "not_started");
    const s = (await admin({ action: "test_setup", symbols: ["NVDAc", "TSLAc"] })).data;
    assert.ok(/^ge_/.test(s.endpoint), JSON.stringify(s));
    assert.equal((await guardAdmin(db, "POST", json({ action: "test_setup", symbols: ["NVDAc"] }), CFG)).status, 409, "only one open test team");
    assert.equal((await guardAdmin(db, "POST", json({ action: "test_setup", symbols: ["<script>"] }), CFG)).status, 400);
    const ep = (await db.query<{ url: string }>("SELECT url FROM guard_endpoints WHERE public_id = $1", [s.endpoint])).rows[0];
    assert.equal(ep.url, "https://usekeldrin.co/v1/guard/test-hook/" + s.endpoint);
    const w = (await db.query<{ assets: string[]; thresholds: any }>("SELECT assets, thresholds FROM guard_watchlists w JOIN guard_accounts a ON a.id = w.account_id WHERE a.public_id = $1", [s.account])).rows[0];
    assert.deepEqual(w.assets, [NV, TS].sort());
    assert.equal(w.thresholds.liquidity_persist_minutes, 0);
    // end to end: a key for the test team, a test alert queued, the job delivers it to the receiver (called in-process)
    const k = (await admin({ action: "create_key", account: s.account })).data.key as string;
    assert.equal((await call(k, "POST", `/v1/guard/endpoints/${s.endpoint}/test`)).status, 202);
    const toReceiver: Sender = async (url, headers, body) => {
      const id = url.split("/").pop()!;
      const r = await testHook(db, CFG, id, headers, body);
      return { ok: r.status === 200, status: r.status, error: r.status === 200 ? null : String((r.body as any).error?.message), ms: 1 };
    };
    const d = await deliverDue(db, CFG, toReceiver, new Date(Date.now() + 1000));
    assert.equal(d.sent, 1, JSON.stringify(d));
    let o = (await guardAdmin(db, "GET", null, CFG)).body as any;
    assert.equal(o.data.test_hook.length, 1);
    assert.equal(o.data.test_hook[0].signature_ok, true);
    assert.equal(o.data.test_hook[0].type, "guard.test");
    // a forged delivery: refused with 401 and recorded as bad; health counts it
    const body = json({ event_id: "gte_forged", type: "guard.test" }), ts = Math.floor(Date.now() / 1000);
    const bad = await testHook(db, CFG, s.endpoint, { "keldrin-timestamp": String(ts), "keldrin-signature": sign("whsec_wrong", ts, body), "keldrin-event-id": "gte_forged" }, body);
    assert.equal(bad.status, 401);
    o = (await guardAdmin(db, "GET", null, CFG)).body as any;
    assert.equal(o.data.test_hook.length, 1, "a forged delivery is refused and not stored (review 2026-12-29)");
    assert.equal((await guardHealth(db)).test_hook!.failing, 0);
    // a delivery to the test receiver that fails (for example a signature problem) shows in health as failing
    await db.query("UPDATE guard_deliveries SET status = 'failed' WHERE endpoint_id = (SELECT id FROM guard_endpoints WHERE public_id = $1)", [s.endpoint]);
    assert.equal((await guardHealth(db)).test_hook!.failing, 1);
    // a customer endpoint pointed at the receiver never counts (re-review 2026-12-29)
    const other = await (async () => { const a = (await admin({ action: "create_account", name: "Other" })).data.account; return (await admin({ action: "create_key", account: a })).data.key as string; })();
    const oe = (await call(other, "POST", "/v1/guard/endpoints", { url: "https://usekeldrin.co/v1/guard/test-hook/ge_zzzzzzzzzzzz" })).body as any;
    assert.equal((await call(other, "POST", `/v1/guard/endpoints/${oe.data.id}/test`)).status, 202);
    await db.query("UPDATE guard_deliveries SET status = 'dead' WHERE endpoint_id = (SELECT id FROM guard_endpoints WHERE public_id = $1)", [oe.data.id]);
    assert.equal((await guardHealth(db)).test_hook!.failing, 1, "still only the test team's own failing delivery");
    // an endpoint that does not point at the receiver is unknown to it
    assert.equal((await testHook(db, CFG, "ge_aaaaaaaaaaaa", {}, body)).status, 404);
    assert.equal((await testHook(db, null, s.endpoint, {}, body)).status, 503);
    // the job's run row makes /health report Guard as running
    await db.query("INSERT INTO runs (run_id, kind, started_at, finished_at, outcome, summary) VALUES ('guard-1','guard',now(),now(),'ok','{}')");
    assert.equal((await guardHealth(db)).state, "ok");
  } finally {
    await db.close();
  }
});

test("guard G2 review: sends go round-robin across accounts, a slow account stops after two timeouts, replays are limited", async () => {
  const { db, account, call } = await setup();
  try {
    const slowAcc = await account("Slow"), fastAcc = await account("Fast");
    const mk = async (a: { key: string }, host: string) => (await call(a.key, "POST", "/v1/guard/endpoints", { url: `https://${host}.example.org/hook` })).body as any;
    const se = (await mk(slowAcc, "slow")).data.id, fe = (await mk(fastAcc, "fast")).data.id;
    for (let i = 0; i < 6; i++) assert.equal((await call(slowAcc.key, "POST", `/v1/guard/endpoints/${se}/test`)).status, 202);
    assert.equal((await call(fastAcc.key, "POST", `/v1/guard/endpoints/${fe}/test`)).status, 202);
    const order: string[] = [];
    const sender: Sender = async (url) => {
      order.push(url.includes("slow") ? "slow" : "fast");
      return url.includes("slow") ? { ok: false, status: null, error: "no answer within 10 s", ms: 10 } : { ok: true, status: 200, error: null, ms: 1 };
    };
    const r = await deliverDue(db, CFG, sender, new Date(Date.now() + 1000));
    assert.equal(order.indexOf("fast") <= 1, true, "the other account is served in the first round: " + order.join(","));
    assert.equal(order.filter((x) => x === "slow").length, 2, "the slow account stops after two timeouts in a run");
    assert.equal(r.sent, 1);
    // replays: at most 20 an hour per account
    await db.query("UPDATE guard_deliveries SET status = 'dead'");
    const ids = (await db.query<{ public_id: string }>("SELECT d.public_id FROM guard_deliveries d JOIN guard_accounts a ON a.id = d.account_id WHERE a.name = 'Slow'")).rows.map((x) => x.public_id);
    let okN = 0, limited = 0;
    for (let i = 0; i < 25; i++) {
      await db.query("UPDATE guard_deliveries SET status = 'dead' WHERE public_id = $1", [ids[i % ids.length]]);
      const st = (await call(slowAcc.key, "POST", `/v1/guard/deliveries/${ids[i % ids.length]}/replay`)).status;
      if (st === 200) okN++; else if (st === 429) limited++;
    }
    assert.equal(okN, 20, "20 replays an hour");
    assert.equal(limited, 5);
  } finally {
    await db.close();
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, upsertAsset } from "../src/db/db.ts";
import { guardDue, guardPass, detectLiquidityHeld, type Reader } from "../src/guard/tick.ts";
import { deliverDue, httpsSender, type Sender } from "../src/guard/deliver.ts";
import { encryptSecret, guardConfig, verifySignature } from "../src/guard/crypto.ts";

// Guard job (G1 approved 2026-12-29): detect once per stock, liquidity persistence (D1), fan-out, delivery and retries
const CFG = guardConfig({ GUARD_KEY_PEPPER: "p".repeat(40), GUARD_SECRET_KEY: Buffer.alloc(32, 7).toString("base64") })!;
const NV = "0xb20000000000000000000078ee7ce2fe4908108c", TS = "0xb20000000000000000000000000000000000000a";
const asset = (c: string, s: string) => ({ chain_id: 8453, contract_address: c, symbol_registry: s, symbol_onchain: s, name: s, decimals_registry: 18, decimals_onchain: 18, isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000000000000000000", registry_multiplier_double: 1, first_mint_date: null, observed_block: "1", checks: [], identity_state: "verified" });

/** A fake keldrin API: depth per stock is set by the test before each pass. */
function fakeApi(depth: Record<string, number>, block = { n: 100 }): Reader {
  return async (path) => {
    if (path.startsWith("/v1/status/history")) return { last_run: { run_id: "r1", checked_at: "2026-12-29T12:00:00Z", system_passed: true, failed: [] }, last_run_age_hours: 1, no_run_after_hours: 13 };
    const m = path.match(/^\/v1\/assets\/(0x[0-9a-f]{40})\/market-context$/);
    if (m) return { token: m[1], symbol: m[1] === NV ? "NVDAc" : "TSLAc", feed: "0xfeed", nav: { round_id: "7", updated_at: "2026-12-29T12:00:00Z" }, staleness: { state: "fresh" },
      dex: { depth_2pct_usd: depth[m[1]], pool: "0xpool" + m[1].slice(-4), venue: "uniswap_v3", block: String(block.n++), depth_method: "tick_walk", depth_scope: "main_pool", thin_market: false, nav_premium_pct: 0.4 } };
    if (path.startsWith("/v1/events") || path.startsWith("/v1/issuance/events")) return [];
    return null;
  };
}

async function setup() {
  const db = await openDb();
  await upsertAsset(db, asset("0xb20000000000000000000078ee7ce2fE4908108C", "NVDAc") as never);
  await upsertAsset(db, asset(TS, "TSLAc") as never);
  const acct = async (name: string, hash: string, assets: string[], persist: number) => {
    const a = (await db.query<any>("SELECT guard_admin_account_create($1, $2, 'pilot') r", ["ga_" + name.padEnd(12, "0"), name])).rows[0].r;
    await db.query("SELECT guard_admin_key_create($1, 'kg_live_x', $2, null)", [a.account, hash]);
    const w = (await db.query<any>("SELECT guard_watchlist_put($1, NULL, $2, 'main', $3, ARRAY['liquidity.changed','nav.stale','source.degraded'], $4, true) r",
      [hash, "gw_" + name.padEnd(12, "0"), assets, JSON.stringify({ gap_pct: 2, liquidity_change_pct: 30, liquidity_persist_minutes: persist })])).rows[0].r;
    assert.ok(w.ok, JSON.stringify(w));
    const id = (await db.query<any>("SELECT id FROM guard_accounts WHERE public_id = $1", [a.account])).rows[0].id;
    return { id, hash };
  };
  const raw = await acct("rawacct", "a".repeat(64), [NV], 0);
  const held = await acct("heldacct", "b".repeat(64), [NV], 10);
  const other = await acct("otheracct", "c".repeat(64), [TS], 0);
  const inbox = async (id: number) => (await db.query<any>("SELECT e.payload FROM guard_inbox i JOIN guard_events e USING (event_id) WHERE i.account_id = $1 ORDER BY e.id", [id])).rows.map((r) => (typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload));
  return { db, raw, held, other, inbox };
}
const at = (min: number) => new Date(Date.parse("2026-12-29T15:00:00Z") + min * 60_000);

test("guard job: a dip that recovers within one check reaches only 0-minute accounts; a lasting change reaches both", async () => {
  const { db, raw, held, other, inbox } = await setup();
  try {
    const depth: Record<string, number> = { [NV]: 100_000, [TS]: 50_000 };
    const api = fakeApi(depth);
    const p1 = await guardPass(db, api, at(0));
    assert.equal(p1.stocks, 2, "stocks = union of watchlists");
    assert.equal(p1.events, 0, "the first pass only sets the baseline");
    depth[NV] = 10_000; // the open dip (28 Dec dry run)
    await guardPass(db, api, at(5));
    depth[NV] = 100_000;
    await guardPass(db, api, at(10));
    assert.deepEqual((await inbox(raw.id)).map((e) => e.reason), ["depth_down", "depth_up"], "0 minutes: every change at first sight");
    assert.equal((await inbox(held.id)).length, 0, "10 minutes (default): the dip never fires");
    assert.equal((await inbox(other.id)).length, 0, "not watching the stock");
    depth[NV] = 220_000; // a lasting increase
    await guardPass(db, api, at(15));
    assert.equal((await inbox(held.id)).length, 0, "seen once: not yet");
    await guardPass(db, api, at(20));
    const h = await inbox(held.id);
    assert.equal(h.length, 1);
    assert.equal(h[0].reason, "depth_up");
    assert.equal(h[0].persisted_minutes, 5);
    assert.equal(h[0].before.depth_2pct_usd, 100_000);
    assert.equal((await inbox(raw.id)).length, 3);
    // re-running a pass with nothing new adds nothing (dedupe)
    const again = await guardPass(db, api, at(25));
    assert.equal(again.events, 0);
  } finally { await db.close(); }
});

test("guard job: each event is queued once per active endpoint, then sent signed; failures retry, then die; 72 h of failures switch the endpoint off", async () => {
  const { db, raw } = await setup();
  try {
    await db.query("INSERT INTO guard_endpoints (public_id, account_id, url, secret_enc, secret_prefix) VALUES ('ge_aaaaaaaaaaaa', $1, 'https://hooks.example-a.com/k', $2, 'whsec_abcd')", [raw.id, encryptSecret(CFG, "whsec_s3cret")]);
    const depth: Record<string, number> = { [NV]: 100_000, [TS]: 50_000 };
    const api = fakeApi(depth);
    await guardPass(db, api, at(0));
    depth[NV] = 10_000;
    const p = await guardPass(db, api, at(5));
    assert.equal(p.deliveries, 1);
    const got: { headers: Record<string, string>; body: string }[] = [];
    const okSend: Sender = async (_u, headers, body) => { got.push({ headers, body }); return { ok: true, status: 200, error: null, ms: 3 }; };
    const r1 = await deliverDue(db, CFG, okSend, at(5));
    assert.equal(r1.sent, 1);
    const hd = got[0].headers;
    assert.ok(verifySignature("whsec_s3cret", hd["keldrin-signature"], Number(hd["keldrin-timestamp"]), got[0].body, Number(hd["keldrin-timestamp"])), "signed with the endpoint's secret");
    assert.equal(JSON.parse(got[0].body).event_id, hd["keldrin-event-id"]);
    assert.equal((await deliverDue(db, CFG, okSend, at(6))).sent, 0, "delivered once");

    // a failing endpoint: retries on the schedule, then dead
    depth[NV] = 100_000;
    await guardPass(db, api, at(10));
    const fail: Sender = async () => ({ ok: false, status: 500, error: "boom", ms: 2 });
    let t = at(10).getTime();
    const states: string[] = [];
    for (let i = 0; i < 8; i++) {
      await deliverDue(db, CFG, fail, new Date(t));
      const d = (await db.query<any>("SELECT status, attempts, next_attempt_at FROM guard_deliveries WHERE status <> 'delivered'")).rows[0];
      states.push(`${d.status}:${d.attempts}`);
      t = Date.parse(d.next_attempt_at) + 1000;
    }
    assert.equal(states.at(-1), "dead:8", states.join(" "));
    assert.equal(states[0], "failed:1");
    // 72 h of failures switch the endpoint off
    await db.query("UPDATE guard_endpoints SET failing_since = $1", [new Date(t - 73 * 3600_000).toISOString()]);
    await db.query("UPDATE guard_deliveries SET status = 'failed', next_attempt_at = $1 WHERE status = 'dead'", [new Date(t - 1000).toISOString()]);
    const r2 = await deliverDue(db, CFG, fail, new Date(t));
    assert.equal(r2.disabled, 1);
    const ep = (await db.query<any>("SELECT active, disabled_reason FROM guard_endpoints")).rows[0];
    assert.equal(ep.active, false);
    assert.match(ep.disabled_reason, /72 hours/);
  } finally { await db.close(); }
});

test("guard job: cadence (G1 D4) and the persistence rule (pure)", async () => {
  assert.equal(guardDue(new Date("2026-12-29T15:07:00Z")), true, "10:07 New York, trading day");
  assert.equal(guardDue(new Date("2026-12-29T09:07:00Z")), true, "04:07 New York: pre-market");
  assert.equal(guardDue(new Date("2026-12-30T02:07:00Z")), false, "21:07 New York: off hours, not a quarter hour");
  assert.equal(guardDue(new Date("2026-12-30T02:15:00Z")), true, "off hours: every 15 minutes");
  assert.equal(guardDue(new Date("2027-01-02T15:07:00Z")), false, "Saturday");
  assert.equal(guardDue(new Date("2027-01-01T15:07:00Z")), false, "holiday");
  const a = { chain_id: 8453 as const, contract: NV, symbol: "NVDAc" };
  const obs = (depth: number) => ({ status: "priced" as const, pool: "0xp", venue: "v3", depth, thin: false, block: String(depth) });
  let s = detectLiquidityHeld(a, null, obs(100), "2026-12-29T15:00:00Z").state;
  let r = detectLiquidityHeld(a, s, obs(200), "2026-12-29T15:05:00Z");
  assert.equal(r.events.length, 0); s = r.state;
  r = detectLiquidityHeld(a, s, obs(210), "2026-12-29T15:07:00Z");
  assert.equal(r.events.length, 0, "a second look less than 4 minutes later does not count"); s = r.state;
  r = detectLiquidityHeld(a, s, obs(205), "2026-12-29T15:10:00Z");
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].persisted_minutes, 5, "from the first sight at 15:05");
  assert.notEqual(r.events[0].event_id, "", "its own id, separate from the first-sight stream");
});

test("guard delivery: the real sender refuses unsafe addresses before any connection", async () => {
  for (const u of ["https://127.0.0.1/x", "http://hooks.example-a.com/x", "https://localhost/x"]) {
    const r = await httpsSender(u, {}, "{}");
    assert.equal(r.ok, false, u);
    assert.equal(r.status, null);
  }
});

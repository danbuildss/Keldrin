// Market label plan (founder-approved 2026-12-19): "market" = verified pools; dex_price_usable says whether one of them
// can price the token now, from the latest 15-minute DEX scan, or null (unknown) without a recent scan.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, upsertAsset } from "../src/db/db.ts";
import { coverageFor, coverageMap, coverageOf, latestDexScan, DEX_SCAN_MAX_AGE_MS } from "../src/api/coverage.ts";
import { classify, dexScan } from "../src/pipeline/dexScan.ts";
import { serve } from "../src/api/server.ts";
import type { AddressInfo } from "node:net";

const A = "0xb20000000000000000000078ee7ce2fE4908108C"; // deep pool
const B = "0xb200000000000000000000cf36D05963A3E2205c"; // thin pool
const row = (addr: string, sym: string) => ({ chain_id: 8453, contract_address: addr, symbol_registry: sym, symbol_onchain: sym, name: sym, decimals_registry: 18, decimals_onchain: 18, isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000000000000000000", registry_multiplier_double: 1, first_mint_date: null, observed_block: "1", checks: [], identity_state: "verified" });
async function seeded() {
  const db = await openDb();
  for (const [a, s, i] of [[A, "NVDAc", 1], [B, "AAOIc", 2]] as const) {
    await upsertAsset(db, row(a, s) as never);
    await db.query("INSERT INTO dex_reviews (review_id, chain_id, token_address, verdict, pools_checked, detail, checked_at) VALUES ($1,8453,$2,'CONFIRMED',1,$3,now())", [`r${i}`, a, JSON.stringify({ covered: ["uniswap_v3:0xp"] })]);
  }
  return db;
}
const fakeRead = (priced: string[]) => async (tokens: string[]) => ({
  block: 123n,
  dex: new Map(tokens.map((t) => [t, { status: 200, body: { data: priced.includes(t) ? { main: { price_usd: "1" } } : { main: null, unavailable_reason: "no_pool_with_usable_depth", pool_status_counts: { too_thin: 1, high_fee: 2 } } } }])),
});

test("dex scan: coverageOf keeps the level but separates verified pools from a usable price", () => {
  const usable = coverageOf({ id_ok: true, nav_ok: false, dex_ok: true, dex_usable: true });
  assert.equal(usable.coverage_level, "market");
  assert.equal(usable.capabilities.dex_price, true);
  assert.equal(usable.missing.dex_price, undefined);
  const thin = coverageOf({ id_ok: true, nav_ok: false, dex_ok: true, dex_usable: false });
  assert.equal(thin.coverage_level, "market", "the level stays: the pools are still verified");
  assert.equal(thin.capabilities.dex_pools_verified, true);
  assert.equal(thin.capabilities.dex_price_usable, false);
  assert.equal(thin.capabilities.dex_price, false, "no longer says true when no price can be served");
  assert.equal(thin.missing.dex_price, "no_usable_price_now");
  const unknown = coverageOf({ id_ok: true, nav_ok: false, dex_ok: true });
  assert.equal(unknown.capabilities.dex_price_usable, null, "no recent scan: unknown, not a guess");
  assert.equal(unknown.missing.dex_price, "dex_scan_unavailable");
  const none = coverageOf({ id_ok: true, nav_ok: false, dex_ok: false, dex_usable: true });
  assert.equal(none.capabilities.dex_price_usable, false, "a scan can never price a token without verified pools");
  assert.equal(none.missing.dex_pools_verified, "no_compatible_pool");
});

test("dex scan: stores one run, and coverage, Asset Check coverage and /v1/assets read it", async () => {
  const db = await seeded();
  try {
    assert.equal((await coverageMap(db))!.get(A.toLowerCase())!.capabilities.dex_price_usable, null, "before any scan");
    const s = await dexScan(db, fakeRead([A.toLowerCase()]));
    assert.equal(s.outcome, "ok");
    assert.equal(s.tokens, 2);
    assert.equal(s.usable, 1);
    assert.deepEqual(s.thin_tokens, [B.toLowerCase()]);
    const m = (await coverageMap(db))!;
    assert.equal(m.get(A.toLowerCase())!.capabilities.dex_price_usable, true);
    assert.equal(m.get(B.toLowerCase())!.capabilities.dex_price_usable, false);
    assert.equal(m.get(B.toLowerCase())!.coverage_level, "market");
    assert.equal((await coverageFor(db, B))!.capabilities.dex_price_usable, false, "one-token coverage agrees");
    const srv = await serve(db, 0);
    const body = await (await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/v1/assets`)).json() as any;
    srv.close();
    assert.equal(body.meta.dex_price_usable, 1);
    assert.equal(body.meta.dex_scan.block, "123");
    const b = body.data.find((d: any) => d.contract_address.toLowerCase() === B.toLowerCase());
    assert.match(b.missing_explained.dex_price, /none had at least \$100 of depth/);
  } finally { await db.close(); }
});

test("dex scan: an RPC outage is stored as source_unavailable and never read as 'no usable price'", async () => {
  const db = await seeded();
  try {
    const s = await dexScan(db, async () => { throw new Error("rpc_unavailable"); });
    assert.equal(s.outcome, "source_unavailable");
    const all = await dexScan(db, async (t) => ({ block: 5n, dex: new Map(t.map((x) => [x, { status: 200, body: { data: { main: null, unavailable_reason: "rpc_unavailable" } } }])) }));
    assert.equal(all.outcome, "source_unavailable", "every token rpc_unavailable = outage");
    assert.equal((await coverageMap(db))!.get(B.toLowerCase())!.capabilities.dex_price_usable, null);
    const r = await db.query<{ n: number }>("SELECT count(*)::int n FROM runs WHERE kind = 'dex_scan'");
    assert.equal(r.rows[0].n, 2);
  } finally { await db.close(); }
});

test("dex scan: a scan older than two hours is ignored (unknown)", async () => {
  const db = await seeded();
  try {
    await dexScan(db, fakeRead([A.toLowerCase()]));
    assert.ok(await latestDexScan(db, Date.now() + 1));
    assert.equal(await latestDexScan(db, Date.now() + DEX_SCAN_MAX_AGE_MS + 120_000), null);
  } finally { await db.close(); }
});

test("dex scan: only thin or high-fee pools mean 'no usable price'; a partial read failure is unknown (review 2026-12-19)", async () => {
  assert.equal(classify({ main: { price_usd: "1" } }), true);
  assert.equal(classify({ main: null, pool_status_counts: { too_thin: 2, high_fee: 1 } }), "thin");
  assert.equal(classify({ main: null, pool_status_counts: { outlier: 1, too_thin: 1 } }), "disagree");
  assert.equal(classify({ main: null, unavailable_reason: "uncorroborated_uncapped_pools_only", pool_status_counts: { ok: 1 } }), "disagree");
  assert.deepEqual(classify({ main: null, unavailable_reason: "no_pool_with_usable_depth", pool_status_counts: { no_eth_usd: 2, too_thin: 1 } }), { unknown: "pool_unreadable:no_eth_usd" }, "ETH/USD reference failed");
  assert.deepEqual(classify({ main: null, pool_status_counts: { unreadable: 1, too_thin: 1 } }), { unknown: "pool_unreadable:unreadable" });
  assert.deepEqual(classify({ main: null, unavailable_reason: "rpc_unavailable" }), { unknown: "rpc_unavailable" });
  assert.deepEqual(classify(undefined), { unknown: "not_read" });
  const db = await seeded();
  try {
    // A priced, B's ETH/USD reference read failed: B must be unknown, not "too small"
    await dexScan(db, async (t) => ({ block: 9n, dex: new Map(t.map((x) => [x, { status: 200, body: { data: x === A.toLowerCase() ? { main: { price_usd: "1" } } : { main: null, unavailable_reason: "no_pool_with_usable_depth", pool_status_counts: { no_eth_usd: 1 } } } }])) }));
    const m = (await coverageMap(db))!;
    assert.equal(m.get(A.toLowerCase())!.capabilities.dex_price_usable, true);
    assert.equal(m.get(B.toLowerCase())!.capabilities.dex_price_usable, null);
    assert.equal(m.get(B.toLowerCase())!.missing.dex_price, "dex_scan_unavailable");
    // pools that disagree get their own reason, not the depth/fee text
    await dexScan(db, async (t) => ({ block: 10n, dex: new Map(t.map((x) => [x, { status: 200, body: { data: { main: null, pool_status_counts: { outlier: 1, too_thin: 1 } } } }])) }));
    assert.equal((await coverageMap(db))!.get(B.toLowerCase())!.missing.dex_price, "no_agreeing_price_now");
    // a failed scan after an ok one: the last ok scan still answers
    await dexScan(db, async () => { throw new Error("rpc down"); });
    assert.equal((await coverageMap(db))!.get(B.toLowerCase())!.capabilities.dex_price_usable, false, "falls back to the last ok scan");
  } finally { await db.close(); }
});

test("dex scan: batchRead never runs more than 3 database reads at once (one-connection writer pool)", async () => {
  const { batchRead } = await import("../src/api/dex.ts");
  const db = await seeded();
  try {
    let live = 0, peak = 0;
    const slow = new Proxy(db, { get(t, k) {
      if (k === "query") return async (...a: unknown[]) => { live++; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 5)); try { return await (t as any).query(...a); } finally { live--; } };
      const v = (t as any)[k]; return typeof v === "function" ? v.bind(t) : v;
    } });
    const tokens = Array.from({ length: 20 }, (_, i) => (i % 2 ? A : B));
    // the fake RPC returns no multicall data, so batchRead may throw after preparing; only the bound matters here
    await batchRead(slow as never, tokens, [], async (m: string) => (m === "eth_blockNumber" ? "0x1" : "0x")).catch(() => null);
    assert.ok(peak >= 1 && peak <= 3, `peak ${peak}`);
  } finally { await db.close(); }
});

test("price-check alarm: /health degrades and the watchdog alarms after an hour without an ok check; not started is quiet", async () => {
  const { freshness } = await import("../src/api/freshness.ts");
  const { judge } = await import("../scripts/watchdog.mjs");
  const db = await openDb();
  const now = new Date("2026-12-19T14:00:00Z");
  try {
    await db.query("INSERT INTO runs (run_id, kind, started_at, finished_at, outcome) VALUES ('n', 'discover', '2026-12-18T21:30:00Z', '2026-12-18T21:30:00Z', 'ok')");
    let f = await freshness(db, now);
    assert.deepEqual([f.status, f.freshness.dex_price_check.state], ["ok", "not_started"]);
    assert.deepEqual(judge({ data: { state: "all_passed", last_run: { checked_at: "2026-12-19T13:00:00Z" } } }, { data: { last_run: { finished_at: "2026-12-18T21:30:00Z", outcome: "ok" }, freshness: { dex_price_check: f.freshness.dex_price_check } } }, now.getTime()).filter((x: string) => /DEX/.test(x)), [], "quiet before the first run");
    await db.query("INSERT INTO runs (run_id, kind, started_at, finished_at, outcome) VALUES ('d1', 'dex_scan', '2026-12-19T13:30:00Z', '2026-12-19T13:30:00Z', 'ok')");
    await db.query("INSERT INTO runs (run_id, kind, started_at, finished_at, outcome) VALUES ('d2', 'dex_scan', '2026-12-19T13:45:00Z', '2026-12-19T13:45:00Z', 'source_unavailable')");
    f = await freshness(db, now);
    assert.deepEqual([f.status, f.freshness.dex_price_check.state], ["ok", "ok"], "one failed run inside the hour is not an outage");
    f = await freshness(db, new Date("2026-12-19T14:45:00Z"));
    assert.deepEqual([f.status, f.freshness.dex_price_check.state], ["degraded", "stale"]);
    assert.match(f.degraded_reasons.join(";"), /DEX prices not checked for over 60 min/);
    const history = { data: { state: "all_passed", last_run: { checked_at: "2026-12-19T14:00:00Z" } } };
    assert.match(judge(history, { data: { last_run: { finished_at: "2026-12-18T21:30:00Z", outcome: "ok" }, freshness: { dex_price_check: f.freshness.dex_price_check } } }, Date.parse("2026-12-19T14:45:00Z")).join(";"), /DEX price check stopped/);
  } finally { await db.close(); }
});

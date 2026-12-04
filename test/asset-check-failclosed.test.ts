// Phase 1 (founder-approved 2026-12-04): Asset Check must never report all_checks_passed when something is wrong.
// A fixture token that passes every check is built first (so the harness can pass at all); then exactly one thing is
// broken at a time — wrong identity, missing or unverified NAV, stale or implausible NAV, missing price, closed
// market, wide gap, thin market — and the summary must not be a pass.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, upsertAsset } from "../src/db/db.ts";
import { assetCheck } from "../src/api/assetCheck.ts";

const A = "0xb2000000000000000000002d0ba3164cc74f58b7";
const FEED = "0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2";
const asset = { chain_id: 8453, contract_address: A, symbol_registry: "TESTc", symbol_onchain: "TESTc", name: "Test", decimals_registry: 8, decimals_onchain: 8, isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000000000000000000", registry_multiplier_double: 1, first_mint_date: null, observed_block: "1", checks: [], identity_state: "verified" as const, total_supply_raw: "5000000000" };
const OPEN = new Date("2026-12-02T16:00:00Z"); // Wednesday 11:00 New York: regular session open
const CLOSED = new Date("2026-12-06T16:00:00Z"); // Sunday
const PHASE = 2n;
const NAV_RAW = 15_000_000_000n; // 150.00000000 with 8 decimals
const roundAt = (when: Date, answer = NAV_RAW, phase = PHASE) => async () => ({ round_id: ((phase << 64n) | 9n).toString(), answer_raw: answer.toString(), updated_unix: Math.floor(when.getTime() / 1000) - 120, read_at: when.toISOString() });
const dexAt = (price: string | null, extra: Record<string, unknown> = {}) => async () => ({ status: 200, body: { data: price === null ? { main: null, unavailable_reason: "no_verified_pools" } : { main: { venue: "uniswap_v3", pool: "0x" + "ab".repeat(20), quote: "USDC", price_usd: price, depth_2pct_usd: 250_000, thin_market: false, ...extra }, block: "65000000" } } });

type Opts = { identity?: "verified" | "mismatch" | "incomplete"; feed?: boolean; review?: "CONFIRMED" | "REJECTED" | "UNSURE" | null; coveredPhase?: number; aggDecimals?: number | null; p99?: number | null };
async function fixture(o: Opts = {}) {
  const db = await openDb();
  await upsertAsset(db, { ...asset, identity_state: o.identity ?? "verified" } as never);
  if (o.feed !== false) {
    await db.query("INSERT INTO nav_feeds (chain_id, token_address, feed_address, symbol, description, decimals, source) VALUES (8453,$1,$2,'TESTc','Test NAV',8,'test')", [A, FEED]);
    await db.query("INSERT INTO nav_phases (chain_id, feed_address, phase_id, aggregator_address, aggregator_decimals, proxy_decimals, live_from_block, live_from_time, live_to_block, live_to_time, observed_block) VALUES (8453,$1,2,'0xF72B1eB5932800F3d2a5EeC5f99e6cD586479675',$2,8,1,'2026-08-07T18:31:47Z',NULL,NULL,1)", [FEED, o.aggDecimals === undefined ? 8 : o.aggDecimals]);
    if (o.review !== null) {
      const detail = { covered: [{ phase: o.coveredPhase ?? 2 }], stats: { p99_in_session_gap_s: o.p99 === undefined ? 3600 : o.p99 } };
      await db.query("INSERT INTO nav_reviews (review_id, chain_id, feed_address, verdict, sampled, mismatches, rounds_indexed, detail, checked_at) VALUES ('r1',8453,$1,$2,10,0,100,$3,now())", [FEED, o.review ?? "CONFIRMED", JSON.stringify(detail)]);
    }
  }
  return db;
}

async function run(o: Opts, now: Date, readRound: any, readDex: any) {
  const db = await fixture(o);
  try {
    const d: any = ((await assetCheck(db, A, now, readRound, readDex)).body as any).data;
    const by = Object.fromEntries(d.checks.map((c: any) => [c.id, c]));
    return { d, by };
  } finally { await db.close(); }
}

const healthy = () => [OPEN, roundAt(OPEN), dexAt("150.30")] as const; // gap 0.2%

test("asset check fixture: a fully healthy token in an open session is all_checks_passed (the harness can pass)", async () => {
  const { d, by } = await run({}, ...healthy());
  assert.equal(d.status, "all_checks_passed", JSON.stringify(d.checks.filter((c: any) => !["pass", "info"].includes(c.result))));
  assert.equal(by.nav_freshness.code, "nav_fresh");
  assert.equal(by.nav_dex_gap.code, "gap_within_threshold");
  assert.equal(d.missing.length, 0);
});

// each case breaks exactly one thing; [name, options, now, round reader, dex reader, expected status, check id, expected code]
const cases: [string, Opts, Date, any, any, string, string, string][] = [
  ["wrong identity (onchain does not match the registry)", { identity: "mismatch" }, OPEN, roundAt(OPEN), dexAt("150.30"), "verification_failed", "identity", "identity_mismatch"],
  ["identity not fully checked", { identity: "incomplete" }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "identity", "identity_not_checked"],
  ["no NAV feed", { feed: false }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "nav_feed", "no_nav_feed"],
  ["NAV feed never independently reviewed", { review: null }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "nav_feed", "no_nav_feed"],
  ["NAV feed review REJECTED", { review: "REJECTED" }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "nav_feed", "no_nav_feed"],
  ["NAV feed review only UNSURE", { review: "UNSURE" }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "nav_feed", "no_nav_feed"],
  ["live NAV round from a phase the review did not cover", { coveredPhase: 1 }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "nav_feed", "no_nav_feed"],
  ["aggregator decimals differ from the proxy", { aggDecimals: 6 }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "nav_feed", "no_nav_feed"],
  ["NAV unreadable (RPC down)", {}, OPEN, async () => { throw new Error("timeout"); }, dexAt("150.30"), "insufficient_information", "nav_feed", "no_nav_feed"],
  ["implausible NAV round (answer 0)", {}, OPEN, roundAt(OPEN, 0n), dexAt("150.30"), "insufficient_information", "nav_feed", "no_nav_feed"],
  ["implausible NAV round (updated in the future)", {}, OPEN, async () => ({ round_id: ((PHASE << 64n) | 9n).toString(), answer_raw: NAV_RAW.toString(), updated_unix: Math.floor(OPEN.getTime() / 1000) + 3600, read_at: OPEN.toISOString() }), dexAt("150.30"), "insufficient_information", "nav_feed", "no_nav_feed"],
  ["NAV stale during the session (no update for 2 trading days)", {}, OPEN, roundAt(new Date("2026-11-28T16:00:00Z")), dexAt("150.30"), "insufficient_information", "nav_freshness", "nav_unexpectedly_stale"],
  ["NAV update rhythm unknown", { p99: null }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "nav_freshness", "nav_freshness_unknown"],
  ["no verified DEX price", {}, OPEN, roundAt(OPEN), dexAt(null), "insufficient_information", "dex_price", "no_verified_dex_price"],
  ["DEX reader fails", {}, OPEN, roundAt(OPEN), async () => { throw new Error("rpc down"); }, "insufficient_information", "dex_price", "no_verified_dex_price"],
  ["DEX pool with no measurable depth", {}, OPEN, roundAt(OPEN), dexAt("150.30", { depth_2pct_usd: null }), "insufficient_information", "liquidity", "liquidity_unknown"],
  ["market closed (weekend)", {}, CLOSED, roundAt(new Date("2026-12-04T20:55:00Z")), dexAt("150.30"), "review_required", "market_session", "market_closed"],
  ["DEX price far from NAV (10%)", {}, OPEN, roundAt(OPEN), dexAt("165.00"), "review_required", "nav_dex_gap", "gap_over_threshold"],
  ["thin market", {}, OPEN, roundAt(OPEN), dexAt("150.30", { thin_market: true, depth_2pct_usd: 900 }), "review_required", "liquidity", "thin_market"],
];

for (const [name, o, now, rr, rd, status, id, code] of cases) {
  test(`asset check never passes: ${name}`, async () => {
    const { d, by } = await run(o, now, rr, rd);
    assert.notEqual(d.status, "all_checks_passed");
    assert.equal(d.status, status);
    assert.equal(by[id].code, code);
    // an unknown is always listed as missing, and nothing claims safety
    for (const c of d.checks.filter((x: any) => x.result === "unknown")) assert.ok(d.missing.some((m: any) => m.id === c.id), c.id);
    assert.doesNotMatch(JSON.stringify(d), /safe_to_trade|"safe"/);
  });
}

test("asset check never passes: a stale NAV withholds the NAV/DEX gap instead of computing it against an old value", async () => {
  const { by } = await run({}, OPEN, roundAt(new Date("2026-11-28T16:00:00Z")), dexAt("150.30"));
  assert.equal(by.nav_dex_gap.result, "unknown");
  assert.match(by.nav_dex_gap.detail, /nav_unexpectedly_stale/);
});

test("asset check never passes: registered but not issued, or supply not read", async () => {
  for (const [supply, status] of [["0", "verification_failed"], [null, "insufficient_information"]] as const) {
    const db = await openDb();
    try {
      await upsertAsset(db, { ...asset, total_supply_raw: supply } as never);
      const d: any = ((await assetCheck(db, A, OPEN, roundAt(OPEN) as never, dexAt("150.30") as never)).body as any).data;
      assert.equal(d.status, status, String(supply));
    } finally { await db.close(); }
  }
});

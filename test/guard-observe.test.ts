import { test } from "node:test";
import assert from "node:assert/strict";
import { navFromMarketContext, gapFromMarketContext, liquidityFromMarketContext, corporateActionsFromEvents, issuanceFromEvents, healthFromStatusHistory } from "../src/guard/observe.ts";

// Shape copied from a live /v1/assets/TSLAc/market-context answer (27 Dec 2026), trimmed.
const mc = {
  feed: "0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4",
  nav: { round_id: "36893488147419105422", updated_at: "2026-12-24T19:55:29.000Z" },
  staleness: { state: "expected_closed", extended: { state: "expected_quiet" } },
  dex: { pool: "0x7A33000372f3F028f074182CCb9d16cBEEfBF920", venue: "aerodrome_cl", depth_2pct_usd: 128362.93, depth_scope: "main_pool", depth_method: "tick_walk", thin_market: false, block: "76090286", nav_premium_pct: 0.1532, gap_reflects_market_closure: true },
};

test("market-context maps to nav, gap and liquidity inputs", () => {
  assert.deepEqual(navFromMarketContext(mc), { feed: mc.feed, round_id: mc.nav.round_id, updated_at: mc.nav.updated_at, state: "expected_closed", extended_state: "expected_quiet" });
  assert.deepEqual(gapFromMarketContext(mc), { gap_pct: 0.1532, reflects_closure: true, pool: mc.dex.pool, block: "76090286", round_id: mc.nav.round_id });
  assert.deepEqual(liquidityFromMarketContext(mc), { status: "priced", pool: mc.dex.pool, venue: "aerodrome_cl", depth: 128362.93, thin: false, block: "76090286" });
});

test("unknown or missing values fail closed (null = hold)", () => {
  assert.equal(navFromMarketContext({ ...mc, staleness: { state: "unknown" } }), null);
  assert.equal(navFromMarketContext(null), null);
  assert.equal(gapFromMarketContext({ ...mc, dex: { ...mc.dex, nav_premium_pct: null } }), null);
  assert.equal(liquidityFromMarketContext({ ...mc, dex: { ...mc.dex, depth_method: "constant_l" } }), null);
  assert.equal(liquidityFromMarketContext({ dex: { unavailable_reason: "rpc_error" } }), null);
  assert.equal(corporateActionsFromEvents({ error: "x" }), null);
  assert.equal(issuanceFromEvents(undefined), null);
  assert.equal(healthFromStatusHistory({ last_run: { run_id: "r" } }), null);
});

test("a verified no-pool answer is a real observation, not a hold", () => {
  assert.deepEqual(liquidityFromMarketContext({ dex: { price_usd: null, nav_premium_pct: null, unavailable_reason: "no_verified_pools" } }), { status: "no_usable_pool", reason: "no_verified_pools" });
  assert.equal(gapFromMarketContext({ dex: { unavailable_reason: "no_verified_pools" } }), null);
});

test("status history maps; rows without ids are dropped", () => {
  const h = healthFromStatusHistory({ last_run: { run_id: "gh-1", checked_at: "2026-12-27T17:01:10Z", system_passed: true, failed: [], log_url: "https://github.com/x" }, last_run_age_hours: 4.9, no_run_after_hours: 8 });
  assert.equal(h?.max_age_hours, 8);
  assert.equal(corporateActionsFromEvents([{ status: "predicted" }, { event_id: "a", status: "predicted" }])?.length, 1);
});

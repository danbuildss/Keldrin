import { test } from "node:test";
import assert from "node:assert/strict";
import {
  detectCorporateActions, detectNavFreshness, detectPriceGap, detectLiquidity, detectIssuance, detectSourceHealth,
  eventId, EVENT_NOTE, type Asset, type CalEvent,
} from "../src/guard/detectors.ts";

const A: Asset = { chain_id: 8453, contract: "0xB2000000000000000000001e800a7f5189430cD0", symbol: "TSLAc" };
const T = "2026-12-28T15:00:00Z";

test("eventId is stable and derived from dedupe_key", () => {
  assert.equal(eventId("x"), eventId("x"));
  assert.notEqual(eventId("x"), eventId("y"));
  assert.match(eventId("x"), /^gev_[0-9a-f]{24}$/);
});

// --- corporate actions
const cal = (o: Partial<CalEvent> = {}): CalEvent => ({
  event_id: "cal:1", event_type: "dividend", status: "predicted", expected_adjustment_date: "2027-03-10", adjusted_at: null,
  per_share: "1.99", multiplier_before_wad: null, multiplier_after_wad: null, sec_filing_url: "https://www.sec.gov/x", onchain_tx: null, ...o,
});
test("corporate actions: first read is a silent baseline", () => {
  const r = detectCorporateActions(A, null, [cal()], T);
  assert.equal(r.events.length, 0);
  assert.ok(r.state);
});
test("corporate actions: new entry -> upcoming; same again -> nothing", () => {
  const s0 = detectCorporateActions(A, null, [], T).state;
  const r1 = detectCorporateActions(A, s0, [cal()], T);
  assert.equal(r1.events.length, 1);
  assert.equal(r1.events[0].type, "corporate_action.upcoming");
  assert.equal(r1.events[0].reason, "corporate_action_new");
  assert.equal(r1.events[0].note, EVENT_NOTE);
  assert.equal(r1.events[0].evidence[0].source, "sec_filing");
  assert.equal(detectCorporateActions(A, r1.state, [cal()], T).events.length, 0);
});
test("corporate actions: date change -> upcoming changed; applied onchain -> applied", () => {
  const s = detectCorporateActions(A, null, [cal()], T).state;
  const moved = detectCorporateActions(A, s, [cal({ expected_adjustment_date: "2027-03-11" })], T);
  assert.equal(moved.events[0].reason, "corporate_action_changed");
  const ap = detectCorporateActions(A, moved.state, [cal({ status: "verified_matched", adjusted_at: T, multiplier_after_wad: "1001000000000000000", onchain_tx: "0xabc" })], T);
  assert.equal(ap.events[0].type, "corporate_action.applied");
  assert.equal(ap.events[0].severity, "info");
  const unmatched = detectCorporateActions(A, moved.state, [cal({ status: "confirmed_onchain" })], T);
  assert.equal(unmatched.events[0].severity, "review");
});
test("corporate actions: unreadable source holds state, emits nothing", () => {
  const s = detectCorporateActions(A, null, [cal()], T).state;
  const r = detectCorporateActions(A, s, null, T);
  assert.equal(r.events.length, 0);
  assert.deepEqual(r.state, s);
});

// --- NAV freshness
const nav = (state: string, extended: string | null = null, round = "1") => ({ feed: "0xfeed", round_id: round, updated_at: T, state, extended_state: extended });
test("nav: baseline, then stale, no repeat, then recovered", () => {
  let s = detectNavFreshness(A, null, nav("fresh"), T).state;
  const st = detectNavFreshness(A, s, nav("unexpectedly_stale"), T);
  assert.equal(st.events[0].type, "nav.stale");
  assert.equal(st.events[0].reason, "regular_session_stale");
  assert.equal(detectNavFreshness(A, st.state, nav("unexpectedly_stale"), T).events.length, 0);
  const rec = detectNavFreshness(A, st.state, nav("fresh", null, "2"), T);
  assert.equal(rec.events[0].type, "nav.recovered");
  assert.equal(rec.events[0].severity, "resolved");
});
test("nav: extended-hours staleness counts; unknown states hold", () => {
  const s = detectNavFreshness(A, null, nav("expected_closed", "expected_quiet"), T).state;
  const ex = detectNavFreshness(A, s, nav("expected_closed", "unexpectedly_stale"), T);
  assert.equal(ex.events[0].reason, "extended_hours_stale");
  const unk = detectNavFreshness(A, s, nav("unknown"), T);
  assert.equal(unk.events.length, 0);
  assert.deepEqual(unk.state, s);
});

// --- price gap
const gap = (g: number | null, closure = false) => ({ gap_pct: g, reflects_closure: closure, pool: "0xpool", block: "100", round_id: "9" });
test("gap: crosses 2% -> over; hysteresis keeps it over at 1.8; back at 1.4", () => {
  const s = detectPriceGap(A, null, gap(0.3), T).state;
  const o = detectPriceGap(A, s, gap(-2.4), T);
  assert.equal(o.events[0].type, "price.gap_over");
  assert.equal(detectPriceGap(A, o.state, gap(1.8), T).events.length, 0);
  const b = detectPriceGap(A, o.state, gap(1.4), T);
  assert.equal(b.events[0].type, "price.gap_back");
});
test("gap: closed market or unknown gap is not judged", () => {
  const s = detectPriceGap(A, null, gap(0.3), T).state;
  assert.equal(detectPriceGap(A, s, gap(9, true), T).events.length, 0);
  assert.equal(detectPriceGap(A, s, gap(null), T).events.length, 0);
  assert.equal(detectPriceGap(A, s, null, T).events.length, 0);
});
test("gap: customer threshold", () => {
  const s = detectPriceGap(A, null, gap(0.3), T, 1).state;
  assert.equal(detectPriceGap(A, s, gap(1.2), T, 1).events.length, 1);
});

// --- liquidity
const liq = (depth: number, thin = false, pool = "0xP") => ({ status: "priced" as const, pool, venue: "aerodrome_cl", depth, thin, block: "200" });
test("liquidity: 30% drop fires; small moves keep baseline so drift adds up", () => {
  const s = detectLiquidity(A, null, liq(100_000), T).state;
  const small = detectLiquidity(A, s, liq(85_000), T);
  assert.equal(small.events.length, 0);
  assert.deepEqual(small.state, s); // baseline unchanged
  const drift = detectLiquidity(A, small.state, liq(69_000), T);
  assert.equal(drift.events[0].reason, "depth_down");
  assert.equal(drift.events[0].before?.depth_2pct_usd, 100_000);
});
test("liquidity: thin flip, main pool change, pool lost and back", () => {
  const s = detectLiquidity(A, null, liq(100_000), T).state;
  assert.equal(detectLiquidity(A, s, liq(95_000, true), T).events[0].reason, "became_thin");
  assert.equal(detectLiquidity(A, s, liq(100_000, false, "0xQ"), T).events[0].reason, "main_pool_changed");
  const lost = detectLiquidity(A, s, { status: "no_usable_pool", reason: "below_floor" }, T);
  assert.equal(lost.events[0].reason, "no_usable_pool");
  assert.equal(lost.events[0].severity, "review");
  assert.equal(detectLiquidity(A, lost.state, liq(50_000), T).events[0].reason, "usable_pool_back");
});
test("liquidity: unreadable holds", () => {
  const s = detectLiquidity(A, null, liq(100_000), T).state;
  const r = detectLiquidity(A, s, null, T);
  assert.equal(r.events.length, 0);
  assert.deepEqual(r.state, s);
});

// --- issuance
const row = (kind: string, at: string, block: string) => ({ kind, total_supply_raw: "0", observed_block: block, detected_at: at, source: "issuance_watch" });
test("issuance: baseline then only newer rows, oldest first", () => {
  const s = detectIssuance(A, null, [row("new_contract", "2026-12-22T00:00:00Z", "1")], T).state;
  const r = detectIssuance(A, s, [row("supply_to_zero", "2026-12-29T00:00:00Z", "3"), row("first_supply", "2026-12-28T00:00:00Z", "2"), row("new_contract", "2026-12-22T00:00:00Z", "1")], T);
  assert.deepEqual(r.events.map((e) => e.reason), ["first_supply", "supply_to_zero"]);
  assert.equal(r.events[1].severity, "review");
  assert.equal(detectIssuance(A, r.state, [row("supply_to_zero", "2026-12-29T00:00:00Z", "3")], T).events.length, 0);
});

// --- source health
const h = (ok: boolean, age = 1, run = "r1") => ({ run_id: run, checked_at: T, system_passed: ok, failed: ok ? [] : ["api_freshness"], age_hours: age, max_age_hours: 8, log_url: null });
test("source health: degraded on failure or missing run, restored after", () => {
  const s = detectSourceHealth(null, h(true), T).state;
  const d = detectSourceHealth(s, h(false, 1, "r2"), T);
  assert.equal(d.events[0].type, "source.degraded");
  assert.equal(d.events[0].asset, null);
  const m = detectSourceHealth(s, h(true, 9), T);
  assert.equal(m.events[0].reason, "status_check_missing");
  assert.equal(detectSourceHealth(d.state, h(true, 1, "r3"), T).events[0].type, "source.restored");
});

test("every event has deterministic id equal to eventId(dedupe_key)", () => {
  const s = detectPriceGap(A, null, gap(0.1), T).state;
  const e = detectPriceGap(A, s, gap(5), T).events[0];
  assert.equal(e.event_id, eventId(e.dedupe_key));
  assert.equal(detectPriceGap(A, s, gap(5), T).events[0].event_id, e.event_id);
});

// Phase 1 (founder-approved 2026-12-04): Asset Check must never report all_checks_passed when something is wrong.
// A fixture token that passes every check is built first (so the harness can pass at all); then exactly one thing is
// broken at a time — wrong identity, missing or unverified NAV, stale or implausible NAV, missing price, closed
// market, wide gap, thin market — and the summary must not be a pass.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openDb, upsertAsset, insertRecord, insertReview } from "../src/db/db.ts";
import { assetCheck , liveSupply } from "../src/api/assetCheck.ts";

// hermetic: the live supply re-read (freshness plan 2026-12-18) answers "unavailable" here; test/issuance.test.ts covers it
liveSupply.read = async () => null;

const A = "0xb2000000000000000000002d0ba3164cc74f58b7";
const FEED = "0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2";
const asset = { chain_id: 8453, contract_address: A, symbol_registry: "TESTc", symbol_onchain: "TESTc", name: "Test", decimals_registry: 8, decimals_onchain: 8, isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000000000000000000", registry_multiplier_double: 1, first_mint_date: null, observed_block: "1", checks: [], identity_state: "verified" as const, total_supply_raw: "5000000000" };
const OPEN = new Date("2026-12-02T16:00:00Z"); // Wednesday 11:00 New York: regular session open
const CLOSED = new Date("2026-12-06T16:00:00Z"); // Sunday
const PHASE = 2n;
const NAV_RAW = 15_000_000_000n; // 150.00000000 with 8 decimals
const roundAt = (when: Date, answer = NAV_RAW, phase = PHASE) => async () => ({ round_id: ((phase << 64n) | 9n).toString(), answer_raw: answer.toString(), updated_unix: Math.floor(when.getTime() / 1000) - 120, read_at: when.toISOString() });
const dexAt = (price: string | null, extra: Record<string, unknown> = {}) => async () => ({ status: 200, body: { data: price === null ? { main: null, unavailable_reason: "no_verified_pools" } : { main: { venue: "uniswap_v3", pool: "0x" + "ab".repeat(20), quote: "USDC", price_usd: price, depth_2pct_usd: 250_000, thin_market: false, ...extra }, block: "65000000" } } });

const HOUR = 3_600_000;
const iso = (d: Date) => d.toISOString();
type Cal = { state: "upcoming" | "announced" | "not_observed" | "applied"; verdict?: "CONFIRMED" | "UNSURE" | "REJECTED"; date?: string | null };
type Opts = {
  identity?: "verified" | "mismatch" | "incomplete"; feed?: boolean; review?: "CONFIRMED" | "REJECTED" | "UNSURE" | null; coveredPhase?: number;
  aggDecimals?: number | null; feedDecimals?: number; p99?: number | null; p99Ext?: number | null; maxExt?: number | null; reviewAgeH?: number; assetAgeH?: number;
  calendar?: false; calendarAgeH?: number; entry?: Cal; multiplier?: string; applied?: boolean;
  calendarRun?: "complete" | "issuer_side_skipped" | "none"; partialNewer?: boolean; secScope?: string[];
};
const fx = JSON.parse(readFileSync(new URL("../fixtures/recorded/googlc-e82812a6.json", import.meta.url), "utf8"));
// every age is measured from the test's own "now", so the result never depends on the day the suite runs
let at = OPEN;
async function fixture(o: Opts = {}) {
  const db = await openDb();
  await upsertAsset(db, { ...asset, identity_state: o.identity ?? "verified", multiplier_wad: o.multiplier ?? asset.multiplier_wad } as never);
  await db.query("UPDATE assets SET updated_at=$2 WHERE lower(contract_address)=lower($1)", [A, iso(new Date(at.getTime() - (o.assetAgeH ?? 1) * HOUR))]);
  if (o.calendar !== false) {
    // the daily calendar always has entries for other tokens; this one gets an entry only when asked
    const asOf = iso(new Date(at.getTime() - (o.calendarAgeH ?? 2) * HOUR)), snap = "snap-" + asOf;
    const ins = (id: string, contract: string, c: Cal) => db.query("INSERT INTO calendar_entries (snapshot_id, entry_id, as_of, contract_address, state, payable_date, payload, review_verdict, review) VALUES ($1,$2,$3,$4,$5,NULL,$6,$7,'{}')",
      [snap, id, asOf, contract, c.state, JSON.stringify({ entry_id: id, state: c.state, token: { symbol: "X", contract_address: contract }, issuer_announcement: { description: "Cash Dividend" }, declaration: null, expected_adjustment_date: c.date ?? null }), c.verdict ?? "CONFIRMED"]);
    await ins("other", "0xb200000000000000000000000000000000000001", { state: "announced" });
    if (o.entry) await ins("mine", A, o.entry);
    // the run's completion marker, written by the robot only after every entry
    if ((o.calendarRun ?? "complete") !== "none") {
      const outcome = o.calendarRun ?? "complete";
      await db.query("INSERT INTO runs (run_id, kind, started_at, finished_at, outcome, summary) VALUES ($1,'calendar',$2,$2,$3,$4)",
        ["calendar:" + snap, asOf, outcome, JSON.stringify({ snapshot_id: snap, entries: o.entry ? 2 : 1, issuer_side_ok: outcome === "complete", sec_scope: o.secScope ?? ["TESTc"], skipped: [] })]);
    }
    if (o.partialNewer) {
      // a later run that stopped halfway: its rows exist, its marker does not
      const later = iso(new Date(at.getTime() - HOUR));
      await db.query("INSERT INTO calendar_entries (snapshot_id, entry_id, as_of, contract_address, state, payable_date, payload, review_verdict, review) VALUES ($1,'p1',$2,$3,'announced',NULL,$4,'CONFIRMED','{}')",
        ["snap-partial", later, "0xb200000000000000000000000000000000000001", JSON.stringify({ entry_id: "p1", state: "announced", token: { symbol: "X", contract_address: "0xb200000000000000000000000000000000000001" }, expected_adjustment_date: null })]);
    }
  }
  if (o.applied) {
    const r = await insertRecord(db, structuredClone(fx.record));
    await insertReview(db, { review_id: "rv-applied", record_id: fx.record.record_id, revision: 1, payload_sha256: r.hash, reviewer: "t", checked_at: "2026-11-27T10:00:00Z", verdict: "CONFIRMED", claims: [], limitations: [] });
  }
  if (o.feed !== false) {
    await db.query("INSERT INTO nav_feeds (chain_id, token_address, feed_address, symbol, description, decimals, source) VALUES (8453,$1,$2,'TESTc','Test NAV',$3,'test')", [A, FEED, o.feedDecimals ?? 8]);
    await db.query("INSERT INTO nav_phases (chain_id, feed_address, phase_id, aggregator_address, aggregator_decimals, proxy_decimals, live_from_block, live_from_time, live_to_block, live_to_time, observed_block) VALUES (8453,$1,2,'0xF72B1eB5932800F3d2a5EeC5f99e6cD586479675',$2,8,1,'2026-08-07T18:31:47Z',NULL,NULL,1)", [FEED, o.aggDecimals === undefined ? 8 : o.aggDecimals]);
    if (o.review !== null) {
      const detail = { covered: [{ phase: o.coveredPhase ?? 2 }], stats: { p99_in_session_gap_s: o.p99 === undefined ? 3600 : o.p99, ...(o.p99Ext !== undefined ? { p99_extended_gap_s: o.p99Ext, max_extended_gap_s: o.maxExt ?? null } : {}) } };
      await db.query("INSERT INTO nav_reviews (review_id, chain_id, feed_address, verdict, sampled, mismatches, rounds_indexed, detail, checked_at) VALUES ('r1',8453,$1,$2,10,0,100,$3,$4)", [FEED, o.review ?? "CONFIRMED", JSON.stringify(detail), iso(new Date(at.getTime() - (o.reviewAgeH ?? 3) * HOUR))]);
    }
  }
  return db;
}

async function run(o: Opts, now: Date, readRound: any, readDex: any) {
  at = now;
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
  assert.equal(by.corporate_action.code, "no_corporate_action_soon");
  assert.equal(by.corporate_action.evidence.sec_declarations_checked, true);
  assert.equal(by.multiplier.result, "info");
});

test("asset check fixture: a multiplier that matches the latest verified applied action still passes", async () => {
  const { d, by } = await run({ applied: true, multiplier: fx.record.action.multiplier_after_wad }, ...healthy());
  assert.equal(by.multiplier.code, "multiplier_reported");
  assert.equal(d.status, "all_checks_passed");
});

// each case breaks exactly one thing; [name, options, now, round reader, dex reader, expected status, check id, expected code]
const cases: [string, Opts, Date, any, any, string, string, string, RegExp?][] = [
  ["wrong identity (onchain does not match the registry)", { identity: "mismatch" }, OPEN, roundAt(OPEN), dexAt("150.30"), "verification_failed", "identity", "identity_mismatch"],
  ["identity not fully checked", { identity: "incomplete" }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "identity", "identity_not_checked"],
  ["no NAV feed", { feed: false }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "nav_feed", "no_nav_feed", /no_nav_feed/],
  ["NAV feed never independently reviewed", { review: null }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "nav_feed", "no_nav_feed", /feed_not_verified/],
  ["NAV feed review REJECTED", { review: "REJECTED" }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "nav_feed", "no_nav_feed", /feed_not_verified/],
  ["NAV feed review only UNSURE", { review: "UNSURE" }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "nav_feed", "no_nav_feed", /feed_not_verified/],
  ["live NAV round from a phase the review did not cover", { coveredPhase: 1 }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "nav_feed", "no_nav_feed", /phase_not_reviewed/],
  ["aggregator decimals differ from the proxy", { aggDecimals: 6 }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "nav_feed", "no_nav_feed", /aggregator_decimals_differ_from_proxy/],
  ["NAV unreadable (RPC down)", {}, OPEN, async () => { throw new Error("timeout"); }, dexAt("150.30"), "insufficient_information", "nav_feed", "no_nav_feed", /rpc_unavailable/],
  ["implausible NAV round (answer 0)", {}, OPEN, roundAt(OPEN, 0n), dexAt("150.30"), "insufficient_information", "nav_feed", "no_nav_feed", /rpc_result_invalid/],
  ["implausible NAV round (updated in the future)", {}, OPEN, async () => ({ round_id: ((PHASE << 64n) | 9n).toString(), answer_raw: NAV_RAW.toString(), updated_unix: Math.floor(OPEN.getTime() / 1000) + 3600, read_at: OPEN.toISOString() }), dexAt("150.30"), "insufficient_information", "nav_feed", "no_nav_feed", /rpc_result_invalid/],
  ["NAV stale during the session (no update for 2 trading days)", {}, OPEN, roundAt(new Date("2026-11-28T16:00:00Z")), dexAt("150.30"), "insufficient_information", "nav_freshness", "nav_unexpectedly_stale"],
  ["NAV update rhythm unknown", { p99: null }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "nav_freshness", "nav_freshness_unknown"],
  ["no verified DEX price", {}, OPEN, roundAt(OPEN), dexAt(null), "insufficient_information", "dex_price", "no_verified_dex_price"],
  ["DEX reader fails", {}, OPEN, roundAt(OPEN), async () => { throw new Error("rpc down"); }, "insufficient_information", "dex_price", "no_verified_dex_price"],
  ["DEX pool with no measurable depth", {}, OPEN, roundAt(OPEN), dexAt("150.30", { depth_2pct_usd: null }), "insufficient_information", "liquidity", "liquidity_unknown"],
  ["market closed (weekend)", {}, CLOSED, roundAt(new Date("2026-12-04T20:55:00Z")), dexAt("150.30"), "review_required", "market_session", "market_closed"],
  ["DEX price far from NAV (10%)", {}, OPEN, roundAt(OPEN), dexAt("165.00"), "review_required", "nav_dex_gap", "gap_over_threshold"],
  ["thin market", {}, OPEN, roundAt(OPEN), dexAt("150.30", { thin_market: true, depth_2pct_usd: 900 }), "review_required", "liquidity", "thin_market"],
  // added after the independent review of 2026-12-04: each of these returned all_checks_passed before the fix
  ["NAV feed review is older than the maximum age", { reviewAgeH: 80 }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "nav_feed", "no_nav_feed", /feed_review_stale/],
  ["NAV feed decimals disagree with the proxy", { feedDecimals: 6 }, OPEN, roundAt(OPEN), dexAt("15000.00"), "insufficient_information", "nav_feed", "no_nav_feed", /aggregator_decimals_differ_from_proxy/],
  ["identity record not refreshed for over 72 h", { assetAgeH: 80 }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "identity", "identity_stale"],
  ["DEX pool without a thin-market flag", {}, OPEN, roundAt(OPEN), dexAt("150.30", { thin_market: undefined }), "insufficient_information", "liquidity", "liquidity_unknown"],
  ["no corporate-action calendar at all", { calendar: false }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "corporate_action", "corporate_actions_unknown", /no completed calendar run/],
  ["calendar rows without a completion marker (run stopped halfway)", { calendarRun: "none" }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "corporate_action", "corporate_actions_unknown", /no completed calendar run/],
  ["calendar run that skipped issuer announcements", { calendarRun: "issuer_side_skipped" }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "corporate_action", "corporate_actions_unknown", /did not check issuer announcements/],
  ["SEC filings for this token not read in the latest calendar run (e.g. SEC timed out)", { secScope: [] }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "corporate_action", "corporate_actions_unknown", /SEC filings for this token were not read/],
  ["a newer half-written snapshot never hides the completed run's announced action", { entry: { state: "announced" }, partialNewer: true }, OPEN, roundAt(OPEN), dexAt("150.30"), "review_required", "corporate_action", "corporate_action_announced_undated"],
  ["corporate-action calendar older than 72 h", { calendarAgeH: 80 }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "corporate_action", "corporate_actions_unknown", /older than 72 h/],
  ["this token's calendar entry did not pass review (UNSURE)", { entry: { state: "upcoming", verdict: "UNSURE", date: "2026-12-04" } }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "corporate_action", "corporate_actions_unknown", /did not pass review/],
  ["this token's calendar entry REJECTED", { entry: { state: "upcoming", verdict: "REJECTED", date: "2026-12-04" } }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "corporate_action", "corporate_actions_unknown"],
  ["issuer-announced action with no evidenced date", { entry: { state: "announced" } }, OPEN, roundAt(OPEN), dexAt("150.30"), "review_required", "corporate_action", "corporate_action_announced_undated"],
  ["dated corporate action within 7 days", { entry: { state: "upcoming", date: "2026-12-07" } }, OPEN, roundAt(OPEN), dexAt("150.30"), "review_required", "corporate_action", "corporate_action_within_window"],
  ["declared corporate action overdue", { entry: { state: "not_observed", date: "2026-11-25" } }, OPEN, roundAt(OPEN), dexAt("150.30"), "review_required", "corporate_action", "corporate_action_overdue"],
  ["stored multiplier differs from the latest verified applied action", { applied: true }, OPEN, roundAt(OPEN), dexAt("150.30"), "insufficient_information", "multiplier", "multiplier_not_current"],
  ["US market holiday (Thanksgiving)", {}, new Date("2026-11-26T16:00:00Z"), roundAt(new Date("2026-11-25T20:55:00Z")), dexAt("150.30"), "review_required", "market_session", "market_closed"],
  ["pre-market on a trading day", {}, new Date("2026-12-02T13:00:00Z"), roundAt(new Date("2026-12-01T20:55:00Z")), dexAt("150.30"), "review_required", "market_session", "market_closed"],
  ["date outside keldrin's market calendar", {}, new Date("2028-03-01T16:00:00Z"), roundAt(new Date("2028-03-01T15:00:00Z")), dexAt("150.30"), "insufficient_information", "market_session", "market_calendar_not_covered"],
];

// phase 3: Monday 7 Dec 2026, 22:00 ET (overnight). A round at 15:30 ET is within the regular-session rhythm (30 min of
// trading time) but 6.5 h into the extended update windows, past a 1 h extended-hours threshold.
const NIGHT = new Date("2026-12-08T03:00:00Z");
cases.push(["NAV quiet past its extended-hours rhythm", { p99Ext: 1800, maxExt: 3600 }, NIGHT, roundAt(new Date("2026-12-07T20:30:00Z")), dexAt("150.30"), "review_required", "nav_freshness", "nav_stale_extended_hours"]);
for (const [name, o, now, rr, rd, status, id, code, why] of cases) {
  test(`asset check never passes: ${name}`, async () => {
    const { d, by } = await run(o, now, rr, rd);
    assert.notEqual(d.status, "all_checks_passed");
    assert.equal(d.status, status);
    assert.equal(by[id].code, code);
    // the case fails for its own reason, not a neighbouring guard
    if (why) assert.match(by[id].detail, why);
    // insufficient_information always says what is missing, and every unknown is listed
    if (status === "insufficient_information") assert.ok(d.missing.length > 0);
    assert.deepEqual(d.missing.map((m: any) => m.id).sort(), d.checks.filter((x: any) => x.result === "unknown").map((x: any) => x.id).sort());
  });
}

test("asset check fixture: a failed review of an already-applied calendar entry does not block the check", async () => {
  const { d, by } = await run({ entry: { state: "applied", verdict: "UNSURE" } }, ...healthy());
  assert.equal(by.corporate_action.code, "no_corporate_action_soon");
  assert.equal(d.status, "all_checks_passed");
});

test("asset check never passes: a stale NAV withholds the NAV/DEX gap instead of computing it against an old value", async () => {
  const { by } = await run({}, OPEN, roundAt(new Date("2026-11-28T16:00:00Z")), dexAt("150.30"));
  assert.equal(by.nav_dex_gap.result, "unknown");
  assert.match(by.nav_dex_gap.detail, /nav_unexpectedly_stale/);
  // and outside the calendar the gap is withheld too (it was computed before the 2026-12-04 review)
  const out = await run({}, new Date("2028-03-01T16:00:00Z"), roundAt(new Date("2028-03-01T15:00:00Z")), dexAt("150.30"));
  assert.equal(out.by.nav_dex_gap.result, "unknown");
  assert.equal(out.by.nav_freshness.result, "unknown");
});

test("asset check never passes: registered but not issued, or supply not read", async () => {
  for (const [supply, status] of [["0", "verification_failed"], [null, "insufficient_information"]] as const) {
    at = OPEN;
    const db = await fixture();
    try {
      await upsertAsset(db, { ...asset, total_supply_raw: supply } as never);
      await db.query("UPDATE assets SET updated_at=$2 WHERE lower(contract_address)=lower($1)", [A, iso(new Date(OPEN.getTime() - HOUR))]);
      const d: any = ((await assetCheck(db, A, OPEN, roundAt(OPEN) as never, dexAt("150.30") as never)).body as any).data;
      assert.equal(d.status, status, String(supply));
    } finally { await db.close(); }
  }
});

test("asset check (phase 3): a NAV inside both rhythms at night passes freshness, and the extended state is shown", async () => {
  const { d, by } = await run({ p99Ext: 1800, maxExt: 3600 }, NIGHT, roundAt(new Date("2026-12-08T02:30:00Z")), dexAt("150.30"));
  assert.equal(by.nav_freshness.code, "nav_held_market_closed");
  assert.equal(by.nav_freshness.result, "pass");
  assert.ok(d);
});

// speed plan (2026-12-18): the reads run side by side; the answer must stay exactly the same
test("asset check (speed): the DEX read runs alongside the NAV read and the answer is unchanged", async () => {
  const [now, readRound, readDex] = healthy();
  const ref = await run({}, now, readRound, readDex);
  let roundCalled!: () => void;
  const roundSeen = new Promise<void>((r) => { roundCalled = r; });
  let overlapped = false;
  // the DEX reader waits (up to 1 s) for the NAV read to start: only possible if the two run at the same time
  const slowDex = async (...a: any[]) => { overlapped = await Promise.race([roundSeen.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 1000))]); return (readDex as any)(...a); };
  const watchedRound = async (...a: any[]) => { roundCalled(); return (readRound as any)(...a); };
  const got = await run({}, now, watchedRound, slowDex);
  assert.equal(overlapped, true, "the NAV read started while the DEX read was still running");
  assert.equal(JSON.stringify(got.d), JSON.stringify(ref.d), "the whole answer, keys in the same order");
  assert.equal(got.d.status, "all_checks_passed");
  assert.equal(got.d.coverage_level, "full");
});

test("asset check (speed): Server-Timing lists each step's time and nothing else", async () => {
  at = OPEN;
  const db = await fixture({});
  try {
    const out = await assetCheck(db, A, OPEN, roundAt(OPEN) as any, dexAt("150.30") as any);
    const st = String(out.server_timing);
    for (const k of ["calendar", "events", "market", "coverage", "total"]) assert.match(st, new RegExp(`(^|, )${k};dur=`), k);
    assert.match(st, /^([a-z]+;dur=\d+\.\d)(, [a-z]+;dur=\d+\.\d)*$/, "names and milliseconds only");
    assert.equal(JSON.stringify(out.body).includes("dur="), false, "timings never enter the answer");
  } finally { await db.close(); }
});

test("T157 asset check: a price from one pool still passes but says so; a cross-checked price says verified", async () => {
  const one = await run({}, OPEN, roundAt(OPEN), dexAt("150.30", { single_pool: true, corroborated: false }));
  assert.equal(one.by.dex_price.result, "pass");
  assert.equal(one.by.dex_price.code, "dex_price_one_pool");
  assert.match(one.by.dex_price.detail, /rests on that pool alone/);
  assert.equal(one.by.dex_price.evidence.single_pool, true);
  assert.equal(one.by.dex_price.evidence.corroborated, false);
  assert.equal(one.d.status, "all_checks_passed", "pass is kept (founder decision 27 Dec), only the wording changes");
  const two = await run({}, OPEN, roundAt(OPEN), dexAt("150.30", { single_pool: false, corroborated: true }));
  assert.equal(two.by.dex_price.code, "dex_price_verified");
  assert.match(two.by.dex_price.detail, /matched by another verified, balance-checked pool/);
  assert.equal(two.by.dex_price.evidence.corroborated, true);
  const missing = await run({}, OPEN, roundAt(OPEN), dexAt("150.30"));
  assert.equal(missing.by.dex_price.code, "dex_price_one_pool", "no corroboration evidence → never claims a cross-check");
});

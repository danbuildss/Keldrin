import type { PGlite } from "@electric-sql/pglite";
import { marketContext, liveLatestRound, PUBLIC_RPC_URL, type DexReader, type RoundReader } from "./marketContext.ts";
import { liveDex } from "./dex.ts";
import { listEvents } from "./events.ts";
import { coverageFor, MISSING_REASONS } from "./coverage.ts";

/** totalSupply read live at one block; null when the chain could not be read. */
export type SupplyReader = (contract: string) => Promise<{ total_supply_raw: string; block: string } | null>;
const supplyCache = new Map<string, { at: number; value: { total_supply_raw: string; block: string } }>();
const rpcCall = async (method: string, params: unknown[]) => {
  const r = await fetch(PUBLIC_RPC_URL, { method: "POST", signal: AbortSignal.timeout(3000), headers: { "content-type": "application/json", "user-agent": "Keldrin-API/0.4" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = (await r.json()) as { result?: string };
  if (typeof j.result !== "string" || !/^0x[0-9a-fA-F]*$/.test(j.result)) throw new Error("rpc_unavailable");
  return j.result;
};
/** Freshness plan (2026-12-18): a token keldrin holds as not issued is re-read live (totalSupply, selector 0x18160ddd),
 *  so Asset Check cannot say "not issued" for hours after the first supply. Cached 30 s; any failure gives null. */
export const liveSupply: { read: SupplyReader } = {
  read: async (contract) => {
    const k = contract.toLowerCase();
    const hit = supplyCache.get(k);
    if (hit && Date.now() - hit.at < 30_000) return hit.value;
    try {
      const block = await rpcCall("eth_blockNumber", []);
      const raw = await rpcCall("eth_call", [{ to: contract, data: "0x18160ddd" }, block]);
      if (raw.length !== 66) return null;
      const value = { total_supply_raw: BigInt(raw).toString(), block: BigInt(block).toString() };
      supplyCache.set(k, { at: Date.now(), value });
      return value;
    } catch { return null; }
  },
};

// Asset Check (strategy v2 Phase 4, approved 2026-11-29): one call that composes keldrin's existing verified answers
// into documented checks an app or agent can run before it interacts with a tokenized stock. No new collectors.
// The answer is the list of checks; `status` is a summary computed by fixed rules. It is NOT a recommendation and never
// says a trade is safe: the caller owns its execution policy (for example, how much liquidity is enough).

/** server_timing: per-step times in Server-Timing syntax (names and milliseconds only, no data). */
type Out = { status: number; body: unknown; server_timing?: string };
export type Result = "pass" | "review" | "fail" | "unknown" | "info";
export type Check = { id: string; result: Result; code: string; detail: string; observed_at: string | null; evidence: Record<string, unknown> | null };

/** Documented thresholds (also in docs/research/ASSET_CHECK.md and /docs#asset-check). */
export const THRESHOLDS = { nav_dex_gap_review_pct: 2, corporate_action_window_days: 7, max_record_age_hours: 72 } as const;

export const CODES: Record<string, string> = {
  identity_verified: "Contract, symbol, decimals and multiplier match Coinbase's registry and the chain",
  identity_mismatch: "The token's onchain identity does not match Coinbase's registry",
  identity_not_checked: "The identity check is incomplete",
  identity_stale: "The identity record is older than the maximum record age: keldrin's daily run has not refreshed it",
  issued: "Tokens exist onchain (totalSupply > 0)",
  registered_not_issued: "Coinbase lists the contract, but no tokens have been issued: nothing can be held or traded",
  supply_unknown: "Total supply has not been read yet",
  nav_feed_verified: "An official Chainlink NAV feed exists and passed keldrin's independent check",
  no_nav_feed: "No official NAV feed is published or verified for this token",
  nav_fresh: "The NAV updated within its normal in-session rhythm",
  nav_held_market_closed: "The regular session is closed and the NAV is within its regular-session rhythm (it may update in extended hours, or be held on weekends and holidays; extended hours are checked against the feed's own extended-hours rhythm once measured, see staleness.extended)",
  nav_stale_extended_hours: "The NAV has been quiet in its extended-hours update windows for longer than this feed has ever been quiet there",
  nav_unexpectedly_stale: "The NAV should have updated during the session and has not",
  nav_freshness_unknown: "NAV freshness cannot be judged (no feed, or rhythm unknown)",
  market_open: "The US exchange regular session for the underlying stock is open (this is not venue availability)",
  market_closed: "The US exchange regular session for the underlying stock is closed (pre/after hours, overnight, weekend or holiday). This is not venue availability: DEXs and other venues may still trade. The NAV may update in extended hours or be held",
  market_calendar_not_covered: "The date is outside keldrin's NYSE calendar",
  dex_price_verified: "A live DEX price was read from an independently verified pool and matched by another verified, balance-checked pool (with at least 1,000 USD of 2% depth) within 2%",
  dex_price_one_pool: "A live DEX price was read from one independently verified pool; no other balance-checked pool with at least 1,000 USD of 2% depth agreed within 2%, so the price rests on that pool alone (the NAV vs DEX gap check compares it with the official NAV)",
  no_verified_dex_price: "No verified DEX pool gave a usable price",
  gap_within_threshold: "DEX price and NAV differ by no more than the threshold",
  gap_over_threshold: "DEX price and NAV differ by more than the threshold",
  gap_unavailable: "The gap cannot be computed (missing NAV or DEX price, or NAV withheld as stale)",
  liquidity_measured: "Main-pool 2% buy depth: USD needed to push the price up 2% in keldrin's main verified pool, walked over its real liquidity at one block. Not total liquidity or a routed quote; the caller decides what is enough",
  thin_market: "keldrin's thin-market flag is set: the main pool's 2% buy depth is below the documented floor (not total liquidity across all pools)",
  liquidity_unknown: "Depth cannot be measured (no verified pool, or the thin-market flag was not set)",
  no_corporate_action_soon: "No corporate action is expected within the window",
  corporate_action_within_window: "A corporate action is expected within the window: the multiplier may change",
  corporate_action_announced_undated: "The issuer has announced a corporate action onchain that is not applied yet, and no dated company declaration is evidenced: it may apply at any time",
  corporate_actions_unknown: "Upcoming corporate actions cannot be established (no recent calendar, or an entry for this token did not pass review)",
  corporate_action_overdue: "A declared corporate action is overdue: prices derived from the current multiplier may be stale",
  multiplier_reported: "Current multiplier (shares per token = multiplier / 1e18)",
  multiplier_not_current: "The stored multiplier differs from the latest verified applied corporate action: the record may be stale",
};

const check = (id: string, result: Result, code: string, observed_at: string | null, evidence: Record<string, unknown> | null = null, extra = ""): Check =>
  ({ id, result, code, detail: CODES[code] + (extra ? ` (${extra})` : ""), observed_at, evidence });

/** Overall status by fixed rules: fail > unknown > review > passed. Any unknown blocks a pass (2026-11-30: a token
 *  with an official NAV but no usable DEX price, gap or depth was reported as all_checks_passed). */
export function checkStatus(results: Result[], navOk: boolean, dexOk: boolean): "verification_failed" | "insufficient_information" | "review_required" | "all_checks_passed" {
  if (results.includes("fail")) return "verification_failed";
  if (results.includes("unknown") || (!navOk && !dexOk)) return "insufficient_information";
  if (results.includes("review")) return "review_required";
  return "all_checks_passed";
}

/** Evidence for the liquidity check: the number, what it measures, and only the reasons that are true for it. */
export function liquidityEvidence(dex: Record<string, any>) {
  const why: string[] = [];
  if (dex.thin_market) why.push("thin market: below the documented floor");
  if (dex.single_pool) why.push("single priced pool: no second pool to compare");
  if (dex.corroborated === false) why.push("not corroborated by a second pool within 2%");
  if (dex.depth_capped_by_balance) why.push("capped by the stock the pool really holds");
  return {
    depth_2pct_usd: Math.round(dex.depth_2pct_usd), depth_scope: "main_pool", depth_method: dex.depth_method ?? null, pool: dex.pool,
    depth_capped_by_balance: dex.depth_capped_by_balance ?? null, single_pool: dex.single_pool ?? null, corroborated: dex.corroborated ?? null,
    context: why, excluded_by_design: "hooked launch pools (Clanker, Doppler) are not counted",
  };
}

export async function assetCheck(db: PGlite, contract: string, now = new Date(), readRound: RoundReader = liveLatestRound, readDex: DexReader = liveDex, readSupply: SupplyReader = (c) => liveSupply.read(c)): Promise<Out> {
  const started = performance.now();
  const a = (await db.query<{ contract_address: string; symbol: string; identity_state: string; multiplier_wad: string; total_supply_raw: string | null; observed_block: string; updated_at: string | null }>(
    "SELECT contract_address, symbol, identity_state, multiplier_wad::text, identity->>'total_supply_raw' AS total_supply_raw, observed_block::text, to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS updated_at FROM assets WHERE lower(contract_address) = lower($1)",
    [contract],
  )).rows[0];
  if (!a) return { status: 404, body: { error: { code: "UNKNOWN_ASSET", message: `no tracked asset ${contract}`, hint: "GET /v1/assets lists tracked tokens" } } };
  const at = now.toISOString();
  // speed plan (2026-12-18): the reads run side by side and each step's time goes in a Server-Timing header.
  // The calendar snapshot is still chosen once, so the health check and the events read the same one.
  const timing: Record<string, number> = {};
  const timed = <T>(name: string, p: Promise<T>): Promise<T> => { const t0 = performance.now(); return p.finally(() => { timing[name] = performance.now() - t0; }); };
  const calEvents = timed("calendar", calendarHealth(db, a.contract_address, a.symbol).catch(() => null))
    .then(async (cal) => ({ cal, events: await timed("events", listEvents(db, { contract: a.contract_address, snapshot: cal?.snapshot_id ?? null })).catch(() => null) }));
  const [mc, c, { cal, events }] = await Promise.all([timed("market", marketContext(db, a.contract_address, now, readRound, readDex)), timed("coverage", coverageFor(db, a.contract_address)), calEvents]);
  const m = mc.status === 200 ? (mc.body as { data: Record<string, any> }).data : null;
  const checks: Check[] = [];
  const reg = { observed_block: a.observed_block, source: "Coinbase token list cross-checked against Base chain state (GET /v1/assets)" };

  // 1. identity
  const ageH = (t: string | null) => (t ? (now.getTime() - Date.parse(t)) / 3_600_000 : Infinity);
  const tooOld = (t: string | null) => !(ageH(t) <= THRESHOLDS.max_record_age_hours);
  checks.push(a.identity_state === "verified" && tooOld(a.updated_at) ? check("identity", "unknown", "identity_stale", a.updated_at, reg, `older than ${THRESHOLDS.max_record_age_hours} h`)
    : a.identity_state === "verified" ? check("identity", "pass", "identity_verified", a.updated_at, reg)
    : a.identity_state === "mismatch" ? check("identity", "fail", "identity_mismatch", a.updated_at, reg)
    : check("identity", "unknown", "identity_not_checked", a.updated_at, reg));
  // 2. issuance
  const supply = a.total_supply_raw;
  // stored as not issued: re-read live first (freshness plan 2026-12-18); the stored record is kept as evidence
  const live = supply === "0" && a.identity_state === "verified" ? await timed("supply", readSupply(a.contract_address).catch(() => null)) : null;
  const stored = { total_supply_raw: supply, observed_block: a.observed_block };
  checks.push(supply === null || supply === undefined ? check("issuance", "unknown", "supply_unknown", null)
    : live && BigInt(live.total_supply_raw) > 0n ? check("issuance", "pass", "issued", at, { total_supply_raw: live.total_supply_raw, observed_block: live.block, read: "live", stored }, "read live: keldrin's stored record still says not issued until its next refresh")
    : BigInt(supply) > 0n ? check("issuance", "pass", "issued", a.updated_at, stored)
    : live ? check("issuance", "fail", "registered_not_issued", at, { total_supply_raw: live.total_supply_raw, observed_block: live.block, read: "live", stored })
    : check("issuance", "fail", "registered_not_issued", a.updated_at, { ...stored, ...(supply === "0" && a.identity_state === "verified" ? { read: "stored", live_read: "unavailable" } : {}) }));
  // 3. official NAV feed
  const navOk = !!m?.nav && !!m?.feed;
  checks.push(navOk ? check("nav_feed", "pass", "nav_feed_verified", m!.nav.read_at ?? at, { feed: m!.feed, round_id: m!.nav.round_id, phase_id: m!.nav.phase_id })
    : check("nav_feed", "unknown", "no_nav_feed", at, null, String(m?.nav_unavailable_reason ?? (c?.missing as Record<string, string> | undefined)?.nav_history ?? "no_nav_feed")));
  // 4. NAV freshness
  const st = m?.staleness?.state;
  checks.push(!navOk || !st || st === "unknown" || st === "calendar_not_covered" ? check("nav_freshness", "unknown", "nav_freshness_unknown", at, null, st === "calendar_not_covered" ? "date outside keldrin's market calendar" : "")
    // phase 3: within the regular-session rhythm but past the extended-hours one is a review, not a pass
    : (st === "fresh" || st === "expected_closed") && m!.staleness?.extended?.state === "unexpectedly_stale" ? check("nav_freshness", "review", "nav_stale_extended_hours", at, { nav: m!.nav.nav, updated_at: m!.nav.updated_at, age_s: m!.nav.age_s, extended_threshold_s: m!.staleness.extended.threshold_s, window_seconds_since_round: m!.staleness.extended.window_seconds_since_round })
    : st === "fresh" ? check("nav_freshness", "pass", "nav_fresh", at, { nav: m!.nav.nav, updated_at: m!.nav.updated_at, age_s: m!.nav.age_s })
    : st === "expected_closed" ? check("nav_freshness", "pass", "nav_held_market_closed", at, { nav: m!.nav.nav, updated_at: m!.nav.updated_at, age_s: m!.nav.age_s })
    : st !== "unexpectedly_stale" ? check("nav_freshness", "unknown", "nav_freshness_unknown", at, null, String(st))
    : check("nav_freshness", "review", "nav_unexpectedly_stale", at, { nav: m!.nav.nav, updated_at: m!.nav.updated_at, age_s: m!.nav.age_s, threshold_s: m!.staleness.threshold_s }));
  // 5. market session
  const ses = m?.market?.session;
  checks.push(!ses ? check("market_session", "unknown", "market_calendar_not_covered", at)
    : ses === "open" ? check("market_session", "pass", "market_open", at, { session: ses, next_close: m!.market.next_close })
    : ses === "calendar_not_covered" ? check("market_session", "unknown", "market_calendar_not_covered", at, { session: ses })
    : check("market_session", "review", "market_closed", at, { session: ses, next_open: m!.market.next_open }));
  // 6. verified DEX price
  const dex = m?.dex;
  const dexOk = !!dex?.price_usd;
  // pass either way (the price is read from a verified pool, and the gap check compares it with the NAV), but say whether a
  // second pool backed it up: a verified pool is not the same as a cross-checked price
  checks.push(dexOk ? check("dex_price", "pass", dex.corroborated === true ? "dex_price_verified" : "dex_price_one_pool", at, { price_usd: dex.price_usd, venue: dex.venue, pool: dex.pool, quote: dex.quote, block: dex.block, single_pool: dex.single_pool === true, corroborated: dex.corroborated === true })
    : check("dex_price", "unknown", "no_verified_dex_price", at, null, String(dex?.unavailable_reason ?? "no_verified_pools")));
  // 7. NAV vs DEX gap
  const gap = typeof dex?.nav_premium_pct === "number" ? dex.nav_premium_pct : null;
  checks.push(gap === null ? check("nav_dex_gap", "unknown", "gap_unavailable", at, null, dex?.premium_unavailable_reason ?? "")
    : Math.abs(gap) <= THRESHOLDS.nav_dex_gap_review_pct ? check("nav_dex_gap", "pass", "gap_within_threshold", at, { gap_pct: gap, threshold_pct: THRESHOLDS.nav_dex_gap_review_pct, gap_reflects_market_closure: dex.gap_reflects_market_closure ?? null })
    : check("nav_dex_gap", "review", "gap_over_threshold", at, { gap_pct: gap, threshold_pct: THRESHOLDS.nav_dex_gap_review_pct, gap_reflects_market_closure: dex.gap_reflects_market_closure ?? null }, dex.gap_reflects_market_closure ? "the market is closed, so the gap may reflect the closure" : ""));
  // 8. liquidity: measured, never judged "enough"
  checks.push(!dexOk || typeof dex.depth_2pct_usd !== "number" || typeof dex.thin_market !== "boolean" ? check("liquidity", "unknown", "liquidity_unknown", at)
    : check("liquidity", dex.thin_market ? "review" : "info", dex.thin_market ? "thin_market" : "liquidity_measured", at, liquidityEvidence(dex)));
  // 9. corporate actions. "Nothing soon" is claimed only from a recent calendar in which no entry for this token was
  // left unreviewed; an announced action without an evidenced date may apply at any time, so it is never "not soon".
  // Limitation: the calendar lists only tokens with an entry, so a token the run missed cannot be told apart.
  if (events === null || cal === null || cal.snapshot_id === null || !cal.complete || tooOld(cal.as_of) || !cal.sec_scope || cal.unreviewed > 0) {
    const why = events === null || cal === null ? "corporate actions unavailable right now" : cal.snapshot_id === null ? "no completed calendar run" : !cal.complete ? "the latest calendar run did not check issuer announcements" : tooOld(cal.as_of) ? `latest calendar older than ${THRESHOLDS.max_record_age_hours} h` : !cal.sec_scope ? "SEC filings for this token were not read in the latest calendar run" : "an entry for this token did not pass review";
    checks.push(check("corporate_action", "unknown", "corporate_actions_unknown", cal?.as_of ?? null, null, why));
  } else {
    const today = at.slice(0, 10), until = new Date(now.getTime() + THRESHOLDS.corporate_action_window_days * 86_400_000).toISOString().slice(0, 10);
    const late = events.find((e) => e.status === "late" && !e.adjusted_at);
    const pending = events.filter((e) => e.status === "predicted");
    const soon = pending.filter((e) => e.expected_adjustment_date && e.expected_adjustment_date <= until).sort((x, y) => String(x.expected_adjustment_date).localeCompare(String(y.expected_adjustment_date)))[0];
    const undated = pending.find((e) => !e.expected_adjustment_date);
    const ev = (e: typeof soon) => e ? { event_type: e.event_type, expected_adjustment_date: e.expected_adjustment_date, per_share: e.per_share, sec_filing_url: e.sec_filing_url, status_description: e.status_description } : null;
    checks.push(late ? check("corporate_action", "review", "corporate_action_overdue", at, ev(late))
      : soon ? check("corporate_action", "review", "corporate_action_within_window", at, { ...ev(soon), window_days: THRESHOLDS.corporate_action_window_days, today })
      : undated ? check("corporate_action", "review", "corporate_action_announced_undated", at, ev(undated))
      : check("corporate_action", "pass", "no_corporate_action_soon", cal.as_of, { window_days: THRESHOLDS.corporate_action_window_days, calendar_as_of: cal.as_of, snapshot_id: cal.snapshot_id, sec_declarations_checked: cal.sec_scope }));
  }
  // 10. multiplier: reported, but never passed when it disagrees with the latest verified applied action
  const lastApplied = (events ?? []).filter((e) => e.adjusted_at && e.multiplier_after_wad).sort((x, y) => String(y.adjusted_at).localeCompare(String(x.adjusted_at)))[0];
  const mEv = { multiplier_wad: a.multiplier_wad, shares_per_token: (Number(BigInt(a.multiplier_wad) / 10n ** 9n) / 1e9).toFixed(9), observed_block: a.observed_block };
  checks.push(lastApplied && lastApplied.multiplier_after_wad !== a.multiplier_wad
    ? check("multiplier", "unknown", "multiplier_not_current", a.updated_at, { ...mEv, latest_action_multiplier_after_wad: lastApplied.multiplier_after_wad, latest_action_adjusted_at: lastApplied.adjusted_at })
    : check("multiplier", "info", "multiplier_reported", a.updated_at, mEv));

  // summary by fixed rules (documented): fail > insufficient > review > passed
  const by = (r: Result) => checks.filter((x) => x.result === r);
  const status = checkStatus(checks.map((x) => x.result), navOk, dexOk);
  timing.total = performance.now() - started;
  return {
    status: 200,
    server_timing: Object.entries(timing).map(([k, v]) => `${k};dur=${v.toFixed(1)}`).join(", "),
    body: {
      data: {
        token: a.contract_address, symbol: a.symbol, status,
        status_rule: "verification_failed if any check fails; insufficient_information if any check is unknown (keldrin could not establish it); review_required if any check needs review; all_checks_passed only when every check is pass or info",
        counts: { pass: by("pass").length, review: by("review").length, fail: by("fail").length, unknown: by("unknown").length, info: by("info").length },
        checks,
        missing: by("unknown").map((x) => ({ id: x.id, code: x.code, detail: x.detail })),
        coverage_level: c?.coverage_level ?? null,
        thresholds: THRESHOLDS,
        checked_at: at,
      },
      meta: {
        note: "Results of documented data checks on verified records, read now. Not investment advice, not a recommendation and not a statement that any trade is safe: the caller decides its own execution policy. 'unknown' means keldrin could not establish the fact, never that it is fine.",
        reason_codes: CODES,
        missing_reasons: MISSING_REASONS,
      },
    },
  };
}

/** The latest calendar run that finished (completion marker in runs): its age, whether the issuer-announced side ran,
 *  whether SEC declarations were scanned for this token, and how many of its pending entries did not pass review. */
async function calendarHealth(db: PGlite, contract: string, symbol: string): Promise<{ snapshot_id: string | null; as_of: string | null; complete: boolean; sec_scope: boolean; unreviewed: number }> {
  const run = (await db.query<{ snapshot_id: string | null; as_of: string; outcome: string | null; summary: any }>(
    "SELECT summary->>'snapshot_id' AS snapshot_id, to_char(started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS as_of, outcome, summary FROM runs WHERE kind='calendar' ORDER BY started_at DESC LIMIT 1",
  )).rows[0];
  if (!run?.snapshot_id) return { snapshot_id: null, as_of: null, complete: false, sec_scope: false, unreviewed: 0 };
  const summary = typeof run.summary === "string" ? JSON.parse(run.summary) : run.summary;
  // an entry for an action already applied is not pending, so its review does not block the check
  const unreviewed = (await db.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM calendar_entries WHERE snapshot_id=$1 AND lower(contract_address)=lower($2) AND state <> 'applied' AND review_verdict <> 'CONFIRMED'",
    [run.snapshot_id, contract],
  )).rows[0];
  const scope: unknown = summary?.sec_scope;
  return { snapshot_id: run.snapshot_id, as_of: run.as_of, complete: run.outcome === "complete" && summary?.issuer_side_ok === true, sec_scope: Array.isArray(scope) && scope.includes(symbol), unreviewed: Number(unreviewed?.n ?? 0) };
}

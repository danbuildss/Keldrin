import type { PGlite } from "@electric-sql/pglite";
import { marketContext, liveLatestRound, type DexReader, type RoundReader } from "./marketContext.ts";
import { liveDex } from "./dex.ts";
import { listEvents } from "./events.ts";
import { coverageMap, MISSING_REASONS } from "./coverage.ts";

// Asset Check (strategy v2 Phase 4, approved 2026-11-29): one call that composes keldrin's existing verified answers
// into documented checks an app or agent can run before it interacts with a tokenized stock. No new collectors.
// The answer is the list of checks; `status` is a summary computed by fixed rules. It is NOT a recommendation and never
// says a trade is safe: the caller owns its execution policy (for example, how much liquidity is enough).

type Out = { status: number; body: unknown };
export type Result = "pass" | "review" | "fail" | "unknown" | "info";
export type Check = { id: string; result: Result; code: string; detail: string; observed_at: string | null; evidence: Record<string, unknown> | null };

/** Documented thresholds (also in docs/research/ASSET_CHECK.md and /docs#asset-check). */
export const THRESHOLDS = { nav_dex_gap_review_pct: 2, corporate_action_window_days: 7 } as const;

export const CODES: Record<string, string> = {
  identity_verified: "Contract, symbol, decimals and multiplier match Coinbase's registry and the chain",
  identity_mismatch: "The token's onchain identity does not match Coinbase's registry",
  identity_not_checked: "The identity check is incomplete",
  issued: "Tokens exist onchain (totalSupply > 0)",
  registered_not_issued: "Coinbase lists the contract, but no tokens have been issued: nothing can be held or traded",
  supply_unknown: "Total supply has not been read yet",
  nav_feed_verified: "An official Chainlink NAV feed exists and passed keldrin's independent check",
  no_nav_feed: "No official NAV feed is published or verified for this token",
  nav_fresh: "The NAV updated within its normal in-session rhythm",
  nav_held_market_closed: "The market is closed; the NAV is held at its last official value, as expected",
  nav_unexpectedly_stale: "The NAV should have updated during the session and has not",
  nav_freshness_unknown: "NAV freshness cannot be judged (no feed, or rhythm unknown)",
  market_open: "The US regular session is open",
  market_closed: "The US market is closed (pre/after hours, weekend or holiday): the NAV does not move, the DEX may",
  market_calendar_not_covered: "The date is outside keldrin's NYSE calendar",
  dex_price_verified: "A live DEX price was read from an independently verified pool",
  no_verified_dex_price: "No verified DEX pool gave a usable price",
  gap_within_threshold: "DEX price and NAV differ by no more than the threshold",
  gap_over_threshold: "DEX price and NAV differ by more than the threshold",
  gap_unavailable: "The gap cannot be computed (missing NAV or DEX price, or NAV withheld as stale)",
  liquidity_measured: "Estimated depth for a 2% price move, from the verified main pool; the caller decides what is enough",
  thin_market: "keldrin's thin-market flag is set for the main pool (depth below its documented floor)",
  liquidity_unknown: "Depth cannot be measured (no verified pool)",
  no_corporate_action_soon: "No corporate action is expected within the window",
  corporate_action_within_window: "A corporate action is expected within the window: the multiplier may change",
  corporate_action_overdue: "A declared corporate action is overdue: prices derived from the current multiplier may be stale",
  multiplier_reported: "Current multiplier (shares per token = multiplier / 1e18)",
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

export async function assetCheck(db: PGlite, contract: string, now = new Date(), readRound: RoundReader = liveLatestRound, readDex: DexReader = liveDex): Promise<Out> {
  const a = (await db.query<{ contract_address: string; symbol: string; identity_state: string; multiplier_wad: string; total_supply_raw: string | null; observed_block: string; updated_at: string | null }>(
    "SELECT contract_address, symbol, identity_state, multiplier_wad::text, identity->>'total_supply_raw' AS total_supply_raw, observed_block::text, to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS updated_at FROM assets WHERE lower(contract_address) = lower($1)",
    [contract],
  )).rows[0];
  if (!a) return { status: 404, body: { error: { code: "UNKNOWN_ASSET", message: `no tracked asset ${contract}`, hint: "GET /v1/assets lists tracked tokens" } } };
  const at = now.toISOString();
  const [mc, cov, events] = await Promise.all([marketContext(db, a.contract_address, now, readRound, readDex), coverageMap(db).catch(() => null), listEvents(db, { contract: a.contract_address }).catch(() => null)]);
  const c = cov?.get(a.contract_address.toLowerCase()) ?? null;
  const m = mc.status === 200 ? (mc.body as { data: Record<string, any> }).data : null;
  const checks: Check[] = [];
  const reg = { observed_block: a.observed_block, source: "Coinbase token list cross-checked against Base chain state (GET /v1/assets)" };

  // 1. identity
  checks.push(a.identity_state === "verified" ? check("identity", "pass", "identity_verified", a.updated_at, reg)
    : a.identity_state === "mismatch" ? check("identity", "fail", "identity_mismatch", a.updated_at, reg)
    : check("identity", "unknown", "identity_not_checked", a.updated_at, reg));
  // 2. issuance
  const supply = a.total_supply_raw;
  checks.push(supply === null || supply === undefined ? check("issuance", "unknown", "supply_unknown", null)
    : BigInt(supply) > 0n ? check("issuance", "pass", "issued", a.updated_at, { total_supply_raw: supply, observed_block: a.observed_block })
    : check("issuance", "fail", "registered_not_issued", a.updated_at, { total_supply_raw: supply, observed_block: a.observed_block }));
  // 3. official NAV feed
  const navOk = !!m?.nav && !!m?.feed;
  checks.push(navOk ? check("nav_feed", "pass", "nav_feed_verified", m!.nav.read_at ?? at, { feed: m!.feed, round_id: m!.nav.round_id, phase_id: m!.nav.phase_id })
    : check("nav_feed", "unknown", "no_nav_feed", at, null, String(m?.nav_unavailable_reason ?? (c?.missing as Record<string, string> | undefined)?.nav_history ?? "no_nav_feed")));
  // 4. NAV freshness
  const st = m?.staleness?.state;
  checks.push(!navOk || !st || st === "unknown" ? check("nav_freshness", "unknown", "nav_freshness_unknown", at)
    : st === "fresh" ? check("nav_freshness", "pass", "nav_fresh", at, { nav: m!.nav.nav, updated_at: m!.nav.updated_at, age_s: m!.nav.age_s })
    : st === "expected_closed" ? check("nav_freshness", "pass", "nav_held_market_closed", at, { nav: m!.nav.nav, updated_at: m!.nav.updated_at, age_s: m!.nav.age_s })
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
  checks.push(dexOk ? check("dex_price", "pass", "dex_price_verified", at, { price_usd: dex.price_usd, venue: dex.venue, pool: dex.pool, quote: dex.quote, block: dex.block })
    : check("dex_price", "unknown", "no_verified_dex_price", at, null, String(dex?.unavailable_reason ?? "no_verified_pools")));
  // 7. NAV vs DEX gap
  const gap = typeof dex?.nav_premium_pct === "number" ? dex.nav_premium_pct : null;
  checks.push(gap === null ? check("nav_dex_gap", "unknown", "gap_unavailable", at, null, dex?.premium_unavailable_reason ?? "")
    : Math.abs(gap) <= THRESHOLDS.nav_dex_gap_review_pct ? check("nav_dex_gap", "pass", "gap_within_threshold", at, { gap_pct: gap, threshold_pct: THRESHOLDS.nav_dex_gap_review_pct, gap_reflects_market_closure: dex.gap_reflects_market_closure ?? null })
    : check("nav_dex_gap", "review", "gap_over_threshold", at, { gap_pct: gap, threshold_pct: THRESHOLDS.nav_dex_gap_review_pct, gap_reflects_market_closure: dex.gap_reflects_market_closure ?? null }, dex.gap_reflects_market_closure ? "the market is closed, so the gap may reflect the closure" : ""));
  // 8. liquidity: measured, never judged "enough"
  checks.push(!dexOk || typeof dex.depth_2pct_usd !== "number" ? check("liquidity", "unknown", "liquidity_unknown", at)
    : dex.thin_market ? check("liquidity", "review", "thin_market", at, { depth_2pct_usd: Math.round(dex.depth_2pct_usd), pool: dex.pool })
    : check("liquidity", "info", "liquidity_measured", at, { depth_2pct_usd: Math.round(dex.depth_2pct_usd), pool: dex.pool }));
  // 9. corporate actions
  if (events === null) checks.push(check("corporate_action", "unknown", "no_corporate_action_soon", null, null, "corporate actions unavailable right now"));
  else {
    const today = at.slice(0, 10), until = new Date(now.getTime() + THRESHOLDS.corporate_action_window_days * 86_400_000).toISOString().slice(0, 10);
    const late = events.find((e) => e.status === "late" && !e.adjusted_at);
    const soon = events.filter((e) => e.status === "predicted" && e.expected_adjustment_date && e.expected_adjustment_date <= until).sort((x, y) => String(x.expected_adjustment_date).localeCompare(String(y.expected_adjustment_date)))[0];
    const ev = (e: typeof soon) => e ? { event_type: e.event_type, expected_adjustment_date: e.expected_adjustment_date, per_share: e.per_share, sec_filing_url: e.sec_filing_url, status_description: e.status_description } : null;
    checks.push(late ? check("corporate_action", "review", "corporate_action_overdue", at, ev(late))
      : soon ? check("corporate_action", "review", "corporate_action_within_window", at, { ...ev(soon), window_days: THRESHOLDS.corporate_action_window_days, today })
      : check("corporate_action", "pass", "no_corporate_action_soon", at, { window_days: THRESHOLDS.corporate_action_window_days }));
  }
  // 10. multiplier
  checks.push(check("multiplier", "info", "multiplier_reported", a.updated_at, { multiplier_wad: a.multiplier_wad, shares_per_token: (Number(BigInt(a.multiplier_wad) / 10n ** 9n) / 1e9).toFixed(9), observed_block: a.observed_block }));

  // summary by fixed rules (documented): fail > insufficient > review > passed
  const by = (r: Result) => checks.filter((x) => x.result === r);
  const status = checkStatus(checks.map((x) => x.result), navOk, dexOk);
  return {
    status: 200,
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

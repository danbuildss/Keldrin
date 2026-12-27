// API versioning and compatibility (founder-approved 2026-12-19: "I approve", after Metraxia began relying on the
// response shape). The promise, in short: within /v1 keldrin only ADDS (fields, codes, endpoints). Nothing is
// removed, renamed, or changed in type or meaning without at least 90 days' notice: a changelog entry, plus
// Deprecation and Sunset headers on every affected answer. A real breaking change is /v2, and /v1 keeps working for at
// least 6 months after /v2 ships. "unknown" stays a valid answer.
// The changelog itself is public/changelog.json (served at /changelog.json and shown at /changelog); test/contract.test.ts
// fails if a field, code, endpoint or MCP tool disappears without a deprecation entry, or appears without a changelog entry.
import { CODES } from "./assetCheck.ts";
import { MISSING_REASONS } from "./coverage.ts";

/** The API contract version (semver): minor = additions, patch = fixes, major = breaking (a new /vN). */
export const API_VERSION = "1.2.0";
export const NOTICE_DAYS = 90;

/** A field, code or route that is going away. Empty today: nothing is deprecated. */
export type Deprecation = { id: string; route: RegExp; what: string; deprecated_on: string; sunset: string; replacement: string | null };
export const DEPRECATIONS: Deprecation[] = [];

/** Deprecation (RFC 9745) and Sunset (RFC 8594) headers for answers on a route with something going away. */
export function deprecationHeaders(path: string, list: Deprecation[] = DEPRECATIONS): Record<string, string> {
  const hit = list.filter((d) => d.route.test(path));
  if (!hit.length) return {};
  const first = hit.map((d) => d.sunset).sort()[0];
  const at = (day: string) => "@" + Math.floor(Date.parse(day + "T00:00:00Z") / 1000);
  return {
    deprecation: at(hit.map((d) => d.deprecated_on).sort()[0]),
    sunset: new Date(first + "T00:00:00Z").toUTCString(),
    link: '<https://usekeldrin.co/changelog>; rel="deprecation"; type="text/html"',
    "x-keldrin-deprecated": hit.map((d) => d.id).join(", ").slice(0, 500),
  };
}

/** DEX pool statuses in /v1/assets/{c}/dex (pools[].status) and the reasons a main price is withheld. */
export const POOL_STATUSES: Record<string, string> = {
  ok: "the pool was read and passed every rule",
  unreadable: "the pool could not be read at this block",
  unsupported: "the pool type is not supported for pricing",
  outlier: "the pool's price is more than 20% from the reference median (the median of balance-capped eligible pools, or of all eligible pools when none is capped)",
  too_thin: "less than 100 USD of depth for a 2% move",
  high_fee: "the pool's fee is above 1%: not a market price",
  no_eth_usd: "an ETH-quoted pool could not be converted: the DEX ETH/USD reference or Chainlink ETH/USD was unreadable or stale at this block, or the two disagreed by more than 1% (see eth_usd_check)",
};
export const DEX_UNAVAILABLE: Record<string, string> = {
  no_verified_pools: "no pool for this token has an independent review",
  pools_not_verified: "the pools' independent review did not confirm them",
  uncorroborated_uncapped_pools_only: "only pools whose stock balance cannot be checked (Uniswap v4) remain, and no balance-checked pool with at least 1,000 USD of 2% depth agrees within 2%",
  no_pool_with_usable_depth: "no pool passed every rule (for example all were too thin, outliers, high-fee or unreadable)",
  rpc_unavailable: "the chain could not be read just now",
  token_decimals_out_of_range: "the token reports decimals keldrin does not price",
};
/** Why an official NAV is not given (nav_unavailable_reason in /v1/overview, market-context, snapshot and report). */
export const NAV_UNAVAILABLE: Record<string, string> = {
  no_nav_feed: "no official Chainlink NAV feed is listed for this token",
  feed_not_verified: "a feed is listed but its independent review is not CONFIRMED",
  feed_review_stale: "the feed's independent review is older than keldrin allows",
  phase_not_reviewed: "the feed's current aggregator phase has not had an independent review yet",
  aggregator_decimals_differ_from_proxy: "the feed's aggregator and proxy report different decimals: the value is withheld",
  rpc_result_invalid: "the chain returned a value keldrin could not accept",
  rpc_unavailable: "the chain could not be read just now",
};

/** Why the DEX price vs NAV gap is withheld (dex.premium_unavailable_reason in market-context): "nav_" + the NAV freshness state. */
export const PREMIUM_UNAVAILABLE: Record<string, string> = {
  nav_unexpectedly_stale: "the NAV should have updated and has not, so a gap against it would mislead",
  nav_unknown: "the NAV's update rhythm is not measured yet",
  nav_calendar_not_covered: "the market calendar does not cover today, so NAV freshness cannot be judged",
};
/** Adoption answers (GET /v1/assets/{contract}/adoption and pair data). */
export const ADOPTION_UNAVAILABLE: Record<string, string> = {
  identity_not_verified: "unavailable_reason: the token's identity is not verified, so no adoption data is served",
  nav_not_available_now: "value_at_nav_unavailable_reason: the token has a NAV feed but no usable NAV right now",
  no_verified_nav_feed: "value_at_nav_unavailable_reason: the token has no verified NAV feed",
};

/** Corporate actions (GET /v1/assets/{contract}/corporate-actions → ui_multiplier_unavailable_reason). */
export const ACTIONS_UNAVAILABLE: Record<string, string> = {
  legacy_event_only: "the action was announced with an older onchain event that carries no UI multiplier",
  no_matching_ui_multiplier_event: "no matching UI multiplier event was found onchain for this action",
};

/** GET /v1/reason-codes: every code keldrin answers with, grouped by where it appears. Codes are never reused or renamed. */
export function reasonCodes() {
  const list = (o: Record<string, string>) => Object.entries(o).map(([code, meaning]) => ({ code, meaning }));
  return {
    data: {
      api_version: API_VERSION,
      groups: [
        { where: "GET /v1/assets/{contract}/check → data.checks[].code (and MCP check_asset)", codes: list(CODES) },
        { where: "GET /v1/assets → data[].missing.{capability} (why a capability is false or unknown)", codes: list(MISSING_REASONS) },
        { where: "GET /v1/assets/{contract}/dex → pools[].status", codes: list(POOL_STATUSES) },
        { where: "GET /v1/assets/{contract}/dex → unavailable_reason when no main price is chosen", codes: list(DEX_UNAVAILABLE) },
        { where: "nav_unavailable_reason (overview, market-context, snapshot, report)", codes: list(NAV_UNAVAILABLE) },
        { where: "GET /v1/assets/{contract}/market-context → dex.premium_unavailable_reason", codes: list(PREMIUM_UNAVAILABLE) },
        { where: "GET /v1/assets/{contract}/corporate-actions → ui_multiplier_unavailable_reason", codes: list(ACTIONS_UNAVAILABLE) },
        { where: "adoption: unavailable_reason and value_at_nav_unavailable_reason", codes: list(ADOPTION_UNAVAILABLE) },
      ],
      results: { pass: "the check passed", review: "a person or agent should look before acting", fail: "the check failed", unknown: "keldrin could not tell; never read it as fine", info: "context, not a verdict" },
      statuses: { all_checks_passed: "every documented check passed (not a statement that any trade is safe)", review_required: "at least one check needs review", insufficient_information: "key facts are unknown", verification_failed: "at least one check failed" },
      rules: `Within /v1 keldrin only adds. Nothing is removed, renamed or changed in meaning without at least ${NOTICE_DAYS} days' notice (changelog + Deprecation/Sunset headers). Unknown codes may be added: treat an unknown code as "review".`,
    },
    meta: { changelog: "https://usekeldrin.co/changelog.json" },
  };
}

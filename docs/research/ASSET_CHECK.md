# Asset Check (strategy v2 Phase 4, built 2026-11-29)

`GET /v1/assets/{contract}/check` and the MCP tool `check_asset` give one answer before an app or agent acts on a
tokenized stock. They **compose existing verified answers**:
- identity and supply from `assets`;
- NAV, freshness, session, DEX price, gap and depth from `marketContext`;
- events from `listEvents`;
- coverage from `coverageMap`.

No new collectors, tables or infrastructure.

## Checks (result, reason codes)
| id | pass | review | fail | unknown | info |
|---|---|---|---|---|---|
| identity | identity_verified | | identity_mismatch | identity_not_checked | |
| issuance | issued | | registered_not_issued | supply_unknown | |
| nav_feed | nav_feed_verified | | | no_nav_feed | |
| nav_freshness | nav_fresh, nav_held_market_closed | nav_unexpectedly_stale | | nav_freshness_unknown | |
| market_session | market_open | market_closed | | market_calendar_not_covered | |
| dex_price | dex_price_verified | | | no_verified_dex_price | |
| nav_dex_gap | gap_within_threshold (≤ 2%) | gap_over_threshold | | gap_unavailable | |
| liquidity | | thin_market | | liquidity_unknown | liquidity_measured (2% depth, USD) |
| corporate_action | no_corporate_action_soon | corporate_action_within_window (7 days), corporate_action_overdue | | (events unavailable) | |
| multiplier | | | | | multiplier_reported |

## Status (fixed rules, in order)
1. `verification_failed`: any check fails.
2. `insufficient_information`: any check is unknown (keldrin could not establish it). Changed 2026-11-30: before, a
   token with an official NAV but no usable DEX price, gap or depth (e.g. TSLAc) could reach `all_checks_passed`.
3. `review_required`: any check needs review. This includes every stock while the US market is closed, by design.
4. `all_checks_passed`: only when every check is pass or info.

## Deliberate choices
- **Checks come first.** The per-check list is the primary answer; status is a summary. A single "passed" headline
  would be read as "safe", which it is not.
- **No liquidity judgement.** keldrin reports measured depth and keeps its existing thin-market flag; "enough"
  depends on trade size, which is the caller's policy.
- **Fixed thresholds.** They are documented and returned (`thresholds`): gap 2%, corporate-action window 7 days.
- **Not cached.** Every answer is read live (about 1 s, like market-context).
- **Wording.** "Not advice" and "never a statement that a trade is safe" appear in the response note, docs, MCP
  description and skill.md. `unknown` never means fine.

## Verified on real data (2026-11-29, Sunday)
- **NVDAc:** identity verified; official NAV held over the weekend (expected); verified DEX price 1.3% from NAV (under
  the threshold); about $10,000 of 2% depth; no corporate action within 7 days. The only review item is
  `market_closed`, so the status is `review_required`.
- **MUc:** no official NAV feed, so freshness and gap are unknown; on that copy no verified price was usable, so the
  status is `insufficient_information`.

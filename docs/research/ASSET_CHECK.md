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
| identity | identity_verified | | identity_mismatch | identity_not_checked, identity_stale (record older than 72 h) | |
| issuance | issued | | registered_not_issued | supply_unknown | |
| nav_feed | nav_feed_verified | | | no_nav_feed | |
| nav_freshness | nav_fresh, nav_held_market_closed | nav_unexpectedly_stale, nav_stale_extended_hours (phase 3) | | nav_freshness_unknown | |
| market_session | market_open | market_closed | | market_calendar_not_covered | |
| dex_price | dex_price_verified, dex_price_one_pool | | | no_verified_dex_price | |
| nav_dex_gap | gap_within_threshold (≤ 2%) | gap_over_threshold | | gap_unavailable | |
| liquidity | | thin_market | | liquidity_unknown (also when the thin-market flag is missing) | liquidity_measured (2% depth, USD) |
| corporate_action | no_corporate_action_soon (only from a calendar under 72 h old) | corporate_action_within_window (7 days), corporate_action_overdue, corporate_action_announced_undated | | corporate_actions_unknown | |
| multiplier | | | | multiplier_not_current | multiplier_reported |

## Status (fixed rules, in order)
1. `verification_failed`: any check fails.
2. `insufficient_information`: any check is unknown (keldrin could not establish it). Changed 2026-11-30: before, a
   token with an official NAV but no usable DEX price, gap or depth (e.g. TSLAc) could reach `all_checks_passed`.
3. `review_required`: any check needs review. This includes every stock while the US market is closed, by design.
4. `all_checks_passed`: only when every check is pass or info.

## Fail-closed review (2026-12-04, Phase 1)
A fixture token that passes every check is broken one thing at a time in `test/asset-check-failclosed.test.ts`. An
independent review then found ways the status could still be `all_checks_passed` while something was wrong. Each is
now fixed and has a test that failed before the fix:
- **No corporate-action calendar, or an old one**, counted as "no action soon". Now `corporate_actions_unknown` unless
  the latest calendar is under 72 h old (`thresholds.max_record_age_hours`).
- **An entry for this token that did not pass review** (UNSURE/REJECTED) was dropped. Now `corporate_actions_unknown`.
- **An issuer-announced action with no evidenced date** was ignored. It may apply at any time, so it is now review
  (`corporate_action_announced_undated`). On production on 2026-12-04 this covers 42 tokens (39 cash dividends, 3
  reverse splits), which therefore show `review_required` instead of `all_checks_passed`.
- **An old NAV feed review** was trusted. A CONFIRMED review older than 72 h now gives `feed_review_stale`. This also
  applies to market context.
- **NAV feed decimals that differ from the proxy** scaled the NAV wrongly. They are now refused
  (`aggregator_decimals_differ_from_proxy`).
- **An identity record not refreshed for 72 h** passed. It is now `identity_stale`.
- **A stored multiplier that differs from the latest verified applied action** was only reported. It is now
  `multiplier_not_current`. On production on 2026-12-04 all 13 tokens with an applied action match.
- **A missing thin-market flag** read as "not thin". It is now unknown.
- **Outside keldrin's market calendar** the NAV/DEX gap was still computed. It is now withheld, and freshness is unknown.

A second independent review found two more gaps, also fixed. A calendar run that skipped the issuer-announced side (an RPC
error is logged and the run carries on) still looked complete. A run that stopped halfway left a partial snapshot that
became the "latest". The robot now writes a completion marker (a `runs` row of kind `calendar`, after every entry, with
`issuer_side_ok`, the SEC scope and the skipped list). Asset Check uses only the latest marked run, and only if its
issuer side ran; `/v1/events` uses the same snapshot. The pass now shows `sec_declarations_checked`: whether SEC
declarations were scanned for this token. Until the first marked run after deploy, corporate_action is unknown.

The 72 h limit follows the daily run (about 21:25 UTC) and allows one missed run.

SEC declarations were scanned only for tokens that already had an applied action or an issuer announcement (about 60
of 236 issued). The founder approved option c on 2026-12-04: the calendar now scans every issued token. It reuses the
CIK the earnings step stored. A timing sample of 10 random issued tokens took about 3 s per token, which adds about
10 minutes to the nightly run. The pass still reports `sec_declarations_checked` per token. A token whose company
cannot be resolved stays `false`, and its reason is in the run's skipped list.

## Deliberate choices
- **Checks come first.** The per-check list is the primary answer; status is a summary. A single "passed" headline
  would be read as "safe", which it is not.
- **No liquidity judgement.** keldrin reports measured depth and keeps its existing thin-market flag; "enough"
  depends on trade size, which is the caller's policy.
- **Fixed thresholds.** They are documented and returned (`thresholds`): gap 2%, corporate-action window 7 days, maximum record age 72 h.
- **Not cached.** Every answer is read live (about 1 s, like market-context).
- **Wording.** "Not advice" and "never a statement that a trade is safe" appear in the response note, docs, MCP
  description and skill.md. `unknown` never means fine.

## Verified on real data (2026-11-29, Sunday)
- **NVDAc:** identity verified; official NAV held over the weekend (expected); verified DEX price 1.3% from NAV (under
  the threshold); about $10,000 of 2% depth; no corporate action within 7 days. The only review item is
  `market_closed`, so the status is `review_required`.
- **MUc:** no official NAV feed, so freshness and gap are unknown; on that copy no verified price was usable, so the
  status is `insufficient_information`.

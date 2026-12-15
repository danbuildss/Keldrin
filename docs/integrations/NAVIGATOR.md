# NAVigator integration brief (P0)

Prepared 2026-12-01. Status update 2026-12-08: **integrated (in production)**, confirmed in writing by NAVigator on 2026-12-07 and counted on /v1/stats. Original status: requirements known; proposal stage. Nothing is shipped to NAVigator yet, and NAVigator's
offers (attribution in app and repo, joint announcement, Fair Swap access) are proposed, not delivered.

- Customer: Adrian Stratulat, founder of NAVigator (requested the integration, proposed shipping v1 this week).
- Repository: https://github.com/DeepFriedDog/NAVigator (MIT; read 2026-12-01 as data). App: https://navigator-stocks.up.railway.app/swap
- What NAVigator is (from its README): a fair-value LP agent and "Fair Swap" page for NVDAc, GOOGLc and SPCXc on
  **Aerodrome Slipstream** USDC pools. Fair value comes from Hyperliquid HIP-3 equity perps; the Chainlink NAV is used
  when not stale. Phase 1 is read-only; swaps are signed by users' own wallets.

## Requirements → what keldrin has today

| # | Requirement | Today | Gap |
|---|---|---|---|
| 1 | Corporate-action and multiplier-change alerts for NVDAc, GOOGLc, SPCXc | ✅ Records live for all three; pollable feed `/v1/changes?since=…&contract=…` | Freshness: records refresh with the daily research run (~21:23 UTC), so an alert can lag an onchain change by up to ~24 h. No push/webhook. |
| 2 | Independently verified Chainlink NAV with round ids, shown next to Hyperliquid | ✅ All three feeds independently confirmed (13 of 13 verified feeds); latest round read live with round id; full round history | None for the three assets. Attribution must name only the NAV (see below). |
| 3 | Aerodrome Slipstream pool coverage incl. their pool's fee mechanics | ❌ for NAVigator's pools | keldrin pins Aerodrome's original Slipstream factory `0x5e7B…809A`. NAVigator's pools come from a second CL factory `0x9cb2…7a76` that keldrin does not scan yet (details below). |

## Audit (live, 2026-12-01)

| | NVDAc | GOOGLc | SPCXc |
|---|---|---|---|
| Contract | `0xb20000000000000000000078ee7ce2fE4908108C` | `0xb2000000000000000000002D0BA3164cc74f58B7` | `0xb2000000000000000000007b9fcbd005511aCBd5` |
| Identity / issuance | verified · issued | verified · issued | verified · issued |
| Coverage level | full | full | full |
| Multiplier (WAD) | 1000537939576369481 | 1000377118676784179 | 1000000000000000000 |
| Chainlink NAV feed | `0x04689a41629776563E6822F76f2e57D148d28513` | `0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2` | `0x6A634B235903C4ad6376892180d6fF8612e3Fa68` |
| Last applied action | dividend $0.25, applied 2026-10-01 16:47:47 UTC, multiplier ×1.000537939576369481 | dividend $0.22, applied 2026-09-14 18:29:45 UTC, ×1.000377118676784179 | none recorded |
| Next action | dividend $0.25, record **2026-12-02**, payable **2026-12-23** | dividend $0.22, record **2026-12-07**, payable **2026-12-14** | none recorded (no declared dividend) |
| Main verified DEX pool today | Uniswap v3 `0x6066…d33B` | Uniswap v3 `0x1f52…73C8` | Uniswap v3 `0x127a…0431` |
| NAVigator's Slipstream pool | `0xF668e21993f0ACd7ab00BB1cFbAeD0df28A3C8EC` (not covered) | `0x16c70F04C3080a127486Cdf5a4C33c066bBF47C3` (not covered) | `0x880dB7Dda4407D99508574E680d067D1164B3cFE` (not covered) |

### Upcoming dates, independently verified against the SEC filings (2026-12-01)
- **NVIDIA** (Q3 FY27 press release, SEC accession 0001045810-26-000088): "NVIDIA will pay its next quarterly cash dividend
  of $0.25 per share on December 23, 2026, to all shareholders of record on December 2, 2026." Matches keldrin's record.
- **Alphabet** (exhibit 99.1, accession 0001652044-26-000080): Class A/B/C dividend $0.22 "payable on December 14, 2026 to
  stockholders of record … as of December 7, 2026." Matches keldrin's record.
- The **onchain adjustment date** is not in any filing. keldrin's `expected_adjustment_date` equals the payable date
  because the issuer adjusted on the payable date for 7 of 8 reconciled dividends; it is labelled a pattern, not a
  guarantee. The ex-date is set by the exchange and is not in SEC filings.
- To reconcile with Adrian: which dates did he quote, and from where?

## Slipstream findings (onchain, 2026-12-01)
- All three NAVigator pools: token0 = USDC, token1 = the stock, tickSpacing 10, EIP-1167 clones of pool implementation
  `0x1642634c8cb1c9f1b84c9a1a08534f8c3f4e89f8`, created by factory `0x9cb220581b91b0c83223012fe69688b92ad07a76`;
  `factory.getPool(USDC, stock, 10)` returns each pool exactly. Dynamic `fee()` at the time of reading: 1424 (NVDAc),
  336 (GOOGLc), 238 (SPCXc), in Slipstream fee units (pips).
- The SwapRouter NAVigator uses, `0x9Ee35Bf1bd69a03c6F0393582030fCe8Bb93D418`, reports `factory()` = that factory. The
  factory has 718 pools, `voter()` `0x382409fad8503fbcdbb27a4211551fa03e884078`, `owner()` `0x42255e3c…4ce0`.
- Not established yet: that this factory and router are Aerodrome's official deployment (no Aerodrome source checked);
- **Update 2026-12-15:** the factory is Aero's newer Slipstream deployment (dromos-labs/metadex-slipstream-public `deployment-addresses/cl-base.json` lists this clFactory, voter `0x3824…4078`, swapRouter `0x9Ee3…D418` and dynamicSwapFeeHook `0xC0ed…e434`). In the published pool source the hook only sets fees (pre-swap `fee()`, post-swap fee capped at 10% and credited to the gauge); it does not move `slot0`. keldrin now scans this factory, verifies each pool's factory and hook, and applies the 1% rule to the live `fee()` (built, awaiting merge). The hook contract's own source is not in that repo, so the post-swap fee logic is not verified.
  what the pools' `afterSwap` hook does; where the dynamic fee and the unstaked-LP fee are computed.
- Feasibility: keldrin's discovery already handles Slipstream (`getPool(token, quote, tickSpacing)`) and its verifier
  checks `factory.getPool` against the stored pool. Adding a second pinned factory, after confirming it is Aerodrome's,
  is a small change. Price from `slot0` does not depend on the fee; whether the hook alters swap amounts matters for
  depth and executable size.

## Endpoints NAVigator can use today (free, no key)
Add `?client=navigator` to every call so usage is attributed (self-declared, private).

**Alerts (poll every 5–15 min; store `meta.as_of` and send it back as `since`):**
```bash
curl -s "https://usekeldrin.co/v1/changes?since=2026-11-25T00:00:00Z&contract=0xb20000000000000000000078ee7ce2fE4908108C&client=navigator"
```
```json
{"data":[{"event_id":"cal:8453:0xb20000000000000000000078ee7ce2fe4908108c:2026-12-23:0.25","ticker":"NVDAc","event_type":"dividend",
  "status":"predicted","expected_adjustment_date":"2026-12-23","adjusted_at":null,"multiplier_before_wad":null,"multiplier_after_wad":null,
  "per_share":"0.25","record_date":"2026-12-02","payable_date":"2026-12-23",
  "sec_filing_url":"https://www.sec.gov/Archives/edgar/data/1045810/000104581026000088/q3fy27pr.htm",
  "quoted_text":"NVIDIA will pay its next quarterly cash dividend of $0.25 per share on December 23, 2026, to all shareholders of record on December 2, 2026",
  "status_description":"Announced, expected to apply on or around 2026-12-23; not yet applied onchain."}],
 "meta":{"as_of":"2026-12-01T14:29:15.914Z","served":"independently_confirmed_records_only","count":2}}
```
When the adjustment applies, the same event moves to `verified_matched` with `adjusted_at`, `multiplier_before_wad`,
`multiplier_after_wad` and the onchain tx. Overdue events become `late`.

**Verified NAV, latest round (live read):**
```bash
curl -s "https://usekeldrin.co/v1/assets/0xb20000000000000000000078ee7ce2fE4908108C/market-context?client=navigator"
```
```json
{"data":{"symbol":"NVDAc","feed":"0x04689a41629776563E6822F76f2e57D148d28513",
 "nav":{"round_id":"36893488147419105280","phase_id":2,"answer_raw":"15766977120","decimals":8,"nav":"157.6697712",
        "updated_at":"2026-12-01T14:22:47.000Z","age_s":389,"read_at":"2026-12-01T14:29:17.103Z"},
 "staleness":{"state":"expected_closed","threshold_s":26896},
 "market":{"session":"pre","next_open":"2026-12-01T14:30:00.000Z","next_close":"2026-12-01T21:00:00.000Z"}}}
```
**NAV round history (re-readable onchain with `getRoundData`):**
```bash
curl -s "https://usekeldrin.co/v1/assets/0xb2000000000000000000007b9fcbd005511aCBd5/nav/history?interval=round&from=2026-11-30&client=navigator"
```
Each point carries `round_id`, `phase_id`, `aggregator_round_id`, `aggregator`, `answer_raw`, `decimals`, `nav`,
`started_at`, `updated_at`, `answered_in_round`, `retrieved_block`.

Also available: `/v1/assets/{c}/corporate-actions`, `/v1/calendar?state=upcoming`, `/v1/assets/{c}/check`.

## Units (must match NAVigator's fair value)
The Chainlink NAV is **per token and total-return**: it already includes the multiplier. NAVigator computes
`fair = HL per-share × multiplier`, which is also per token, so the two are comparable as is. Never multiply the NAV by
the multiplier again.

## Attribution rules ("verified by keldrin")
Allowed, next to the values keldrin verified:
- "Official NAV: Chainlink, feed and rounds independently verified by keldrin"
- "Corporate actions and multiplier changes: verified by keldrin (onchain + SEC filing)"

Not allowed: anything implying keldrin verified Hyperliquid's prices or NAVigator's fair-value calculation, or that a
swap, pool, range or hedge is safe. keldrin's records are facts with provenance, not advice.

## Smallest reliable integration this week
1. **Today, no keldrin code:** NAVigator polls `/v1/changes` for the three contracts and reads NAV from
   `/market-context` (latest) or `/nav/history` (rounds), with the attribution above and `?client=navigator`.
2. **Half a day, after Adrian answers Q1–Q3:** pin the second Slipstream factory in DEX discovery and the independent
   verifier, so NAVigator's three pools are discovered, verified and priced in `/dex` and `/market-context`, with the
   live dynamic fee. Tests on recorded pool reads.
3. **Not this week:** push alerts (webhooks) and faster-than-daily corporate-action refresh. Both need new
   infrastructure; polling covers v1.

## Questions for Adrian
1. Are these the only pools you use: `0xF668…C8EC` (NVDAc), `0x16c7…47C3` (GOOGLc), `0x880d…3cFE` (SPCXc), all tickSpacing 10?
2. The fee hook: which contract is the `afterSwap` hook or fee module, how do you read the dynamic fee and
   `getUnstakedFee(pool)`, and does the hook change swap amounts or only fees?
3. Do you have Aerodrome's source (docs or repo) for factory `0x9cb2…7a76` and router `0x9Ee3…D418`?
4. How fast do alerts need to be: same day, or minutes? Is polling `/v1/changes` acceptable for v1?
5. Which NVIDIA dates did you mention, and from which source? (We verified record 2 Dec, payable 23 Dec.)
6. Where would the attribution appear in the app and repo, and can we review the exact wording before it ships?
7. Expected request volume, so we can confirm rate limits.

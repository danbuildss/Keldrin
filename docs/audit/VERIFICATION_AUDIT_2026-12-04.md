# keldrin independent verification audit — 2026-12-04

Auditor: independent context. keldrin's verifier and code were not used for any recomputation. I read src/ only to find getter names and pool addresses, and confirmed each selector with keccak (viem `toFunctionSelector`).
API snapshot: https://usekeldrin.co, fetched 2026-12-04 between 09:16 and 09:30 UTC.
Chain reads: raw JSON-RPC to https://mainnet.base.org (eth_call, eth_getTransactionReceipt, eth_getBlockByNumber). About 190 requests in total, throttled to about 4 req/s.
Raw outputs and the auditor's scripts were kept in the session's working folder and are not committed.

Selectors used: getRoundData(uint80) 0x9a6fc8f5, description() 0x7284e416, decimals() 0x313ce567, symbol() 0x95d89b41, totalSupply() 0x18160ddd, multiplier() 0x1b3ed722, uiMultiplier() 0xa60bf13d, slot0() 0x3850c7bd, token0() 0x0dfe1681, token1() 0xd21220a7, fee() 0xddca3f43. Log topic UIMultiplierUpdated = 0x2205df45…b055.

## 1. NAV

### 1a. Live rounds from GET /v1/overview, re-read with getRoundData(round_id) on the feed proxy (@latest)
Feed addresses come from /v1/assets/{c}/market-context (`feed`). /v1/nav-feeds returns 404.

| Token | Feed proxy | description() | round_id | served answer_raw / updated_at | onchain answer / updatedAt | Verdict |
|---|---|---|---|---|---|---|
| AAPLc | 0x787f13dEa48Db0897CbCDD985de77809D837F988 | "Coinbase AAPL", dec 8 | 36893488147419103907 | 34811610645 / 2026-12-04T09:03:52Z | 34811610645 / 2026-12-04T09:03:52Z | MATCH |
| AMZNc | 0x06A8E4b3aBB3B7543d8396FB2B763d22820cB295 | "Coinbase AMZN", dec 8 | 36893488147419104345 | 25461900000 / 09:01:43Z | 25461900000 / 09:01:43Z | MATCH |
| ANTc | 0xeEDc7412E991a3F2BD693eb2aC7fB0F27d4660dA | "Coinbase ANT / USD", dec 8 | 18446744073709553140 | 11738000000 / 09:13:34Z | 11738000000 / 09:13:34Z | MATCH |
| CRCLc | 0x0231cF2635D1E17bB5c2462cc7504Ba1fBd61f33 | "Coinbase CRCL", dec 8 | 36893488147419108427 | 4463292788 / 09:01:00Z | 4463292788 / 09:01:00Z | MATCH |
| GOOGLc | 0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2 | "Coinbase GOOGL", dec 8 | 36893488147419104329 | 28569770132 / 09:02:36Z | 28569770132 / 09:02:36Z | MATCH |

In every case answeredInRound equals roundId.

### 1b. Historical points from GET /v1/assets/{c}/nav/history?interval=daily&from=2026-09-01&to=2026-12-03
For each point I re-read getRoundData(round_id) on the served feed and compared answer, startedAt, updatedAt and answeredInRound. I also checked two internal properties: round_id = (phase_id << 64) + aggregator_round_id, and updated_at ≤ session_close.

| Token | Day | Feed | round_id | served answer / updated | onchain answer / updated | Verdict |
|---|---|---|---|---|---|---|
| NVDAc | 2026-09-01 | 0x04689a41…8513 | 36893488147419103509 | 21765350000 / 19:09:45Z | 21765350000 / 19:09:45Z | MATCH |
| NVDAc | 2026-10-19 | same | (served) | 21715425306 / 19:52:49Z | 21715425306 / 19:52:49Z | MATCH |
| NVDAc | 2026-12-03 | same | (served) | 15033332676 / 20:51:55Z | 15033332676 / 20:51:55Z | MATCH |
| AAPLc | 2026-09-01 | 0x787f13dE…F988 | (served) | 32440999999 / 17:41:47Z | 32440999999 / 17:41:47Z | MATCH |
| AAPLc | 2026-10-19 | same | (served) | 34389670000 / 18:31:41Z | 34389670000 / 18:31:41Z | MATCH |
| AAPLc | 2026-12-03 | same | (served) | 34628956793 / 18:12:22Z | 34628956793 / 18:12:22Z | MATCH |

startedAt and answeredInRound also matched on all 6 points. Both internal properties held on all 6.
Not checked: whether these proxy addresses are the official Coinbase/Chainlink feeds. The Chainlink directory (reference-data-directory.vercel.app) is blocked by the network proxy (HTTP 403), so I record it as "could not check: host blocked". The only feed-identity evidence I have is the onchain `description()` above.

## 2. Identity
I took 10 tokens from GET /v1/assets (478 rows), chosen by a seeded LCG (seed 20261204). I read each one onchain at latest.

| Contract | served symbol / supply_state / total_supply_raw (block 65713428) / multiplier | onchain symbol / decimals / totalSupply / multiplier() | Verdict |
|---|---|---|---|
| 0xb200…045beafafBE0Dc7664 | ABNBc / registered_not_issued / 0 / 1e18 | ABNBc / 8 / 0 / 1e18 | MATCH |
| 0xB200…3e4249C65bd6c037d9 | RIVNc / issued / 223242655743 / 1e18 | RIVNc / 8 / 223242655743 / 1e18 | MATCH |
| 0xb200…58F143099d5F79b0ec | IONQc / issued / 106000000000 / 1e18 | IONQc / 8 / 106000000000 / 1e18 | MATCH |
| 0xb200…720133EeDF525f93E2 | CBRSc / issued / 290587630 / 1e18 | CBRSc / 8 / 290587630 / 1e18 | MATCH |
| 0xb200…53d000bAC95662D1e4 | ULTAc / issued / 3890000000 / 1e18 | ULTAc / 8 / 3890000000 / 1e18 | MATCH |
| 0xB200…3EbE6a3A1Df07DB619 | FIGSc / registered_not_issued / 0 / 1e18 | FIGSc / 8 / 0 / 1e18 | MATCH |
| 0xB200…7A8a3Ab2d3b319036D | UPSTc / issued / 12000000000 / 1e18 | UPSTc / 8 / 12000000000 / 1e18 | MATCH |
| 0xb200…8a7508619c717A7106 | WMTc / registered_not_issued / 0 / 1e18 | WMTc / 8 / 0 / 1e18 | MATCH |
| 0xB200…cd7dFaef0423F1f103 | RDWc / issued / 354000000000 / 1e18 | RDWc / 8 / 354000000000 / 1e18 | MATCH |
| 0xB200…63376b142C0764B489 | VALEc / issued / 350300000000 / 1e18 | VALEc / 8 / 350300000000 / 1e18 | MATCH |

- **decimals:** /v1/assets has no `decimals` field, so there is nothing to compare. All 10 tokens return 8 onchain.
- **supply_state ⇔ totalSupply > 0:** holds for all 10. Even the raw supply is still equal today for these 10.
- **Issued count:** /v1/stats `assets_issued` = 236, and the count of supply_state=issued in /v1/assets = 236 → **MATCH**. Also tracked 478 = 478, and not_issued 242 = 242.
- **Staleness note:** supply is a snapshot from block 65713428 (2026-12-03T21:24:21Z). For high-turnover tokens it differs from today: NVDAc served 7520964240452, onchain now 7776126978311; AAPLc served 625304606230, now 626104206118. supply_state is unaffected.

## 3. Corporate actions (all 13 applied events in GET /v1/events)
GET /v1/events holds 69 events: 7 verified_matched, 5 confirmed_onchain, 1 late and 56 predicted. 13 applied equals /v1/stats `corporate_actions_applied_confirmed` = 13.

For each event I checked:
- eth_getTransactionReceipt(onchain_tx): status, `to` and the token-emitted logs;
- the block timestamp;
- multiplier() at block−1 and at the tx block, compared with multiplier_before_wad / multiplier_after_wad;
- multiplier() and uiMultiplier() at latest.

| Ticker | Status | Tx block | Receipt | to = token | Block time | adjusted_at | before / after served = onchain (B−1 / B) | Verdict |
|---|---|---|---|---|---|---|---|---|
| CAKEc | verified_matched | 61758087 | 0x1 | yes (4 token logs) | 2026-11-24T17:39:53Z | identical | 1e18 / 1001716356027849111 | MATCH |
| SNDKc | confirmed_onchain | 59674150 | 0x1 | yes (3) | 2026-11-19T21:53:25Z | 2026-11-20T05:00:00Z | at B: 1e18 / 1e18 (see note) | MATCH on substance; literal date check fails |
| INFYc | confirmed_onchain | 58281439 | 0x1 | yes (4) | 2026-11-16T16:31:03Z | identical | 1e18 / 1021642990925283286 | MATCH |
| AAPLc | verified_matched | 58271537 | 0x1 | yes (4) | 2026-11-16T15:58:03Z | identical | 1e18 / 1000500389301980219 | MATCH |
| NOKc | confirmed_onchain | 55661764 | 0x1 | yes (4) | 2026-11-10T14:58:48Z | identical | 1e18 / 1001960475625609247 | MATCH |
| MRVLc | late | 53926631 | 0x1 | yes (4) | 2026-11-06T14:35:01Z | identical | 1e18 / 1000001865048279598 | MATCH |
| SANc | confirmed_onchain | 53559803 | 0x1 | yes (4) | 2026-11-05T18:12:16Z | identical | 1e18 / 1010571078868727418 | MATCH |
| MUc | verified_matched | 53245709 | 0x1 | yes (4) | 2026-10-29T13:32:45Z | identical | 1e18 / 1000100681176479289 | MATCH |
| PMc | verified_matched | 53116034 | 0x1 | yes (4) | 2026-10-26T13:30:15Z | identical | 1e18 / 1558821201905386994 | MATCH |
| ORCLc | verified_matched | 52991540 | 0x1 | yes (4) | 2026-10-23T16:20:27Z | identical | 1e18 / 1000039988323338582 | MATCH |
| NVDAc | verified_matched | 52041960 | 0x1 | yes (4) | 2026-10-01T16:47:47Z | identical | 1e18 / 1000537939576369481 | MATCH |
| METAc | confirmed_onchain | 51910997 | 0x1 | yes (3; no UIMultiplierUpdated log) | 2026-09-28T16:02:21Z | identical | 1e18 / 1000313792289598084 | MATCH |
| GOOGLc | verified_matched | 51310619 | 0x1 | yes (3; no UIMultiplierUpdated log) | 2026-09-14T18:29:45Z | identical | 1e18 / 1000377118676784179 | MATCH |

- In every row, multiplier() and uiMultiplier() at latest still equal multiplier_after_wad.
- Where a UIMultiplierUpdated log exists (11 of 13), its data words give (old, new, effectiveAt). They equal (before, after, adjusted_at) exactly.
- **SNDKc note:** onchain_tx is the scheduling transaction. UIMultiplierUpdated in it says new = 8e18 and effectiveAt = 1795150800 (2026-11-20T05:00:00Z). I bisected multiplier() myself:
  - block 59802121 (2026-11-20T04:59:59Z) returns 1e18;
  - block 59802122 (2026-11-20T05:00:00Z) returns 8e18.

  So adjusted_at and before/after are correct. Only the literal criterion "tx block falls on adjusted_at's date" fails, because the tx is the scheduler, not the effect.
- **Issuer corroboration:** the issuer's public record at api.coinbase.com/v1/tokenized-stocks/corporate-actions/{uuid} agrees with keldrin for the 3 events I fetched:
  - PMc: "Cash Dividend", multiplier_after 1.558821201905387, applied_at 2026-10-26T13:30:15Z;
  - MRVLc: 1.0000018650482796, applied 2026-11-06T14:35:01Z;
  - SNDKc: "8-for-1 Stock Split", 8, applied_at 2026-11-20T05:00:00Z.

### SEC side
**COULD NOT CHECK: host blocked.** www.sec.gov returned HTTP 403 with the page "SEC.gov | Your Request Originates from an Undeclared Automated Tool" for the CAKEc filing https://www.sec.gov/Archives/edgar/data/887596/000110465926119176/tm2628239d1_ex99-1.htm. I sent the prescribed User-Agent "keldrin-audit research contact via usekeldrin.co/contact" and retried once with extra headers. I did not add an email address or use any other route, so no per_share, record date or payable date was confirmed against any filing. The 8 events that carry a sec_filing_url (CAKEc, AAPLc, MRVLc, MUc, PMc, ORCLc, NVDAc, GOOGLc) all remain unverified on the SEC side.

## 4. Upcoming (GET /v1/events?within_days=30: 11 predicted)
Sample: NVDAc, GOOGLc and GILDc.

| Ticker | Served per_share / record / payable / expected | SEC check | Onchain announcement (my read) |
|---|---|---|---|
| NVDAc | 0.25 / 2026-12-02 / 2026-12-23 / 2026-12-23 | COULD NOT CHECK (sec.gov 403) | tx 0x0a6c0fa3…9190: status 1, to = token, 2026-11-19T01:36:42Z, log data names uuid 4f332b80-… "Cash Dividend". The issuer API shows status ANNOUNCED, with no amount or dates. |
| GOOGLc | 0.22 / 2026-12-07 / 2026-12-14 / 2026-12-14 | COULD NOT CHECK | tx 0xf9ded54b…4e59: status 1, to = token, 2026-11-10T01:32:39Z, uuid 70925ca4-… "Cash Dividend" |
| GILDc | 0.82 / 2026-12-15 / 2026-12-30 / 2026-12-30 | COULD NOT CHECK | tx 0x71517981…5249: status 1, to = token, 2026-10-31T00:44:41Z, uuid 15d89367-… "Cash Dividend" |

The onchain announcement confirms that a cash dividend is pending. It does not confirm the amount or the dates, so per_share, record and payable dates are unverified.

## 5. DEX (GET /v1/assets/{c}/dex)
I re-read the pool at the served block: token0/token1, slot0.sqrtPriceX96 and both tokens' decimals(). I recomputed the price with my own bigint math, price = sqrtP²/2^192 · 10^(dec0−dec1), inverted when the stock is token1. For WETH quotes I also re-derived ETH/USD from pool 0xd0b53D92…F224 (token0 WETH, token1 USDC) at the same block.

| Token | Pool (venue, fee) | Block | sqrtPriceX96 | Recomputed | Served price_usd | Diff | Verdict |
|---|---|---|---|---|---|---|---|
| AAPLc | 0x97F35d1E92795327614BE000cd18cba1Be2c1931 (uniswap_v3, 3000; token0 USDC, token1 AAPLc) | 65928799 | 42485310297959628622497432298 | 347.7615624434 USDC | 347.76156244 | 1e-9 % | MATCH |
| NVDAc | 0x8e740D5Fa742B763cD82159894b9919eD57E4f70 (uniswap_v3, 3000; token0 WETH, token1 NVDAc) | 65928811 | 2594879733398308631618143 | 0.0932233487 WETH × 1543.0611813 = 143.8493305613 | 143.84933056 | 9e-10 % | MATCH |

The served eth_usd (1543.061181327280630418) equals my ETH/USD read at that block.
Not checked: whether the "main" pool is the deepest pool, and the depth_2pct figures.

## 6. Asset Check (GET /v1/assets/{c}/check)
Tokens: NVDAc, AAPLc and CAKEc. All three return status `insufficient_information`.

| Check | NVDAc | AAPLc | CAKEc | Agrees with my reads? |
|---|---|---|---|---|
| identity | pass | pass | pass | Yes. symbol() onchain = NVDAc / AAPLc / CAKEc. |
| issuance | pass (7520964240452 @65713428) | pass (625304606230) | pass (212483479) | Yes, totalSupply > 0 now: 7776126978311 / 626104206118 / 212483479. The evidence value is about 12 h old. |
| nav_feed / nav_freshness | pass, round 36893488147419105415, 144.21433728 @09:00:50Z | pass, round …103907, 348.11610645 @09:03:52Z | unknown (no feed) | Yes. NVDA round re-read onchain = 14421433728 @2026-12-04T09:00:50Z. AAPL matches §1a. |
| dex_price | 143.84933056 @65928811 | 347.76156244 @65928857 | unknown | Yes. Same values I recomputed in §5. |
| nav_dex_gap | −0.2531 % | −0.1018 % | unknown | Yes. Recomputed −0.25310 % and −0.10185 %. |
| multiplier | 1000537939576369481 | 1000500389301980219 | 1001716356027849111 | Yes, equals multiplier() at latest. |
| corporate_action | **unknown**: "no completed calendar run" | unknown | unknown | **No (internal inconsistency).** /v1/events, /v1/overview and /v1/calendar all list an NVDAc dividend expected 2026-12-23 (0.25). /v1/stats shows the last research run ok at 2026-12-03T21:26:48Z. |
| market_session | review (pre-market) | review | review | Consistent with 04:2x ET on a trading day. |

## Summary

| Area | Sampled | Match | Mismatch | Could not check |
|---|---|---|---|---|
| NAV live (overview vs getRoundData) | 5 | 5 | 0 | 0 |
| NAV history | 6 points (2 tokens) | 6 | 0 | 0 |
| Identity (symbol / supply_state / multiplier) | 10 | 10 | 0 | decimals: not served (n/a) |
| Issued count (stats vs assets) | 1 | 1 | 0 | 0 |
| Corporate actions, onchain | 13 (all applied) | 13 (SNDKc after bisection) | 0 | 0 |
| Corporate actions, SEC filings | 8 with URLs (≥4 required) | 0 | 0 | 8 (sec.gov 403) |
| Upcoming, SEC | 3 | 0 | 0 | 3 (sec.gov 403); onchain announcement exists for all 3 |
| DEX price recompute | 2 | 2 | 0 | 0 |
| Asset Check consistency | 3 tokens, about 30 checks | all except one | 1 (corporate_action unknown vs served calendar) | 0 |

No published value I could read onchain disagreed with the chain.

## Issues found
1. **Medium: "matched" says nothing about the dividend amount.** keldrin's records do not test whether the size of multiplier_delta fits the declared dividend. The multipliers are faithful to the chain and to the issuer's own API. Still, several are hard to reconcile with the dividend they are "verified_matched" to. Implied price = per_share / (delta − 1):

   | Ticker | per_share | Implied price |
   |---|---|---|
   | PMc | $1.60 | $2.86 (a 55.9 % multiplier jump) |
   | MRVLc | $0.06 | $32,171 |
   | ORCLc | $0.50 | $12,504 |
   | MUc | $0.15 | $1,490 |

   Even where a NAV exists, the ratio (delta − 1) / (per_share / NAV) is 0.50 to 0.66 rather than 1:
   - AAPLc: NAV 355.51 at the action, implied 539.58;
   - NVDAc: NAV 230.25, implied 464.74;
   - GOOGLc: NAV about 339 to 349, implied 583.37.

   keldrin's check `multiplier_increased_consistent_with_reinvestment` only tests ratio > 1. It passed PMc at 1.5588 and is recorded as "pass" with high confidence. The status label reflects a date match only. This is an interpretation/labelling risk, not a data error. The issuer itself publishes these values.
2. **Low to medium: Asset Check contradicts the calendar.** /check returns `corporate_action: unknown` ("no completed calendar run") for every sampled token, while /v1/events, /v1/overview and /v1/calendar serve upcoming actions from the 2026-12-03 run. It fails closed, but it forces every Asset Check to `insufficient_information`.
3. **Low: SNDKc `onchain_tx` points at the wrong transaction for the effect.** For the split it is the scheduling tx (2026-11-19T21:53:25Z), not the moment the multiplier changed (2026-11-20T05:00:00Z, block 59802122). A consumer who checks "tx date = adjusted date" will see a discrepancy. The field could be documented as "scheduling/announcing tx" or paired with an effective block.
4. **Info: snapshot fields are stale between runs.** total_supply_raw and observed_block in /v1/assets and /check date from 2026-12-03T21:24Z (block 65713428), about 12 h old at audit time. supply_state was unaffected in the sample.

## Limitations
- **SEC side entirely unverified.** sec.gov refused the prescribed User-Agent (403 "Undeclared Automated Tool"). per_share, record and payable dates for applied and upcoming events are unverified.
- **Feed authenticity not established.** The Chainlink directory host is blocked by the proxy. Identity rests on onchain description() strings and on keldrin's own feed list.
- **Sample sizes are small:** 5 of 13 live feeds, 6 history points, 10 of 478 tokens, 2 DEX tokens. All 13 applied events were checked onchain.
- **Single source of chain data.** All chain reads went to one public RPC (mainnet.base.org) with no second node to cross-check against.
- **Time skew.** API responses and chain reads were seconds to minutes apart. Live NAV was compared by round_id, so this does not matter there. DEX was re-read at the exact served block.
- **DEX scope.** Only the main pool's price was recomputed. Pool selection, depth figures and verification of the other pools were not audited.
- **Unverified claims.** Supply values were compared at latest, not at the served observed_block. Splits other than SNDKc and events with no SEC URL (INFYc, NOKc, SANc, METAc, SNDKc) have no primary-source declaration to check. keldrin also serves none for them.

## Follow-ups (implementation partner, 2026-12-04; proposals unless marked done)
1. **"verified_matched" means the dates match, not the amount.** The multipliers copy the chain and the issuer's own API exactly. But several jumps do not fit the matched dividend at a plausible price (PMc, MRVLc, ORCLc, MUc), and some NAV tokens show only 0.50 to 0.66 of the expected change. This is a research finding about the issuer's adjustments, not a keldrin value error.
   - Proposal: add an amount-consistency warning (implied price vs the NAV on the record date) to every applied event.
   - Proposal: state in /docs that `verified_matched` is a timing match.
   - Until then, nothing new is claimed.
2. **Asset Check corporate_action is unknown on production.** This is expected after PR #88: Asset Check trusts only calendar runs that wrote a completion marker. The first such run is the robot's next run (about 21:23 UTC, 4 Dec). Re-check after it.
3. **SNDKc `onchain_tx` is the scheduling transaction.** The split took effect at 2026-11-20T05:00:00Z, which is `adjusted_at`.
   - Proposal: document that `onchain_tx` is the issuer's transaction, which can schedule a later effective time.
   - Proposal: add an `effective_block` field.
4. **SEC side not audited.** www.sec.gov refuses automated requests without a declared contact.
   - The production robot uses its own configured SEC user agent.
   - An independent SEC re-check needs the founder's approval of a public contact string for the auditor.
5. **Feed authenticity rests on onchain `description()` only** ("Coinbase AAPL"). The Chainlink directory host was blocked from the audit environment, and only one public RPC was used. A second-provider re-read is part of keldrin's own verifier, not of this audit.

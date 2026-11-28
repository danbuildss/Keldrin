# Asset coverage audit: why 13 of 435 have full coverage (2026-11-28)

Research for CD-004 (Stanislou asked: "what's the main constraint for the others? missing NAV feeds, liquidity, or
still going through verification?"). **Nothing changed in production.** Sources: the live production API
(`/v1/assets`, `/v1/assets/{c}/earnings`), Coinbase's public lists (`/v1/tokenized-stocks`, `/nav-feeds`), and Base
chain reads at block ≈ 63,422,400. Scripts and raw outputs are in the session scratchpad and can be rerun.

## 1. Short answer

The 422 are **not** missing coverage for one reason. Per capability:

| Capability | Stocks with it | Why the others don't have it |
|---|---|---|
| Identity verified (contract, symbol, ISIN, decimals, multiplier vs chain) | **435 / 435** | — |
| Corporate actions and multiplier history | **435 / 435** | — |
| Chainlink NAV, NAV history, risk, market context | **13 / 435** | **Coinbase publishes only 14 NAV feeds.** 13 match our registry and are independently confirmed. The 14th (COINc) is fail-closed: see §2. The other 421 have **no NAV feed listed by Coinbase**, so there is nothing to verify. Not a verification backlog |
| Verified DEX price | **13 / 435** | **Our choice, not the market's.** Pool discovery only runs for NAV stocks today. A one-off scan found plain pools for **69 more stocks** (§3), not yet checked for liquidity or verified |
| Earnings releases (SEC 8-K item 2.02) | **403 / 435** | 21 are foreign companies that report results on Form 6-K, which we don't read yet; 10 are US filers with no item 2.02 8-K since 2025-01-01 in SEC's records; 1 (BRK.Bc) is a ticker-matching bug (§4) |
| Clanker v5 stock-paired launches | 53 / 435 stocks have at least one | Not served yet (`CLANKER_V5.md`) |

"Full" in our API means identity **and** a confirmed NAV feed. So full coverage is capped at the number of NAV feeds
Coinbase publishes, today 14, and we serve 13.

## 2. NAV feeds: the 14th feed (COINc)

Coinbase's `/v1/tokenized-stocks/nav-feeds` lists **14** feeds. 13 tokens are in Coinbase's token list (435 tokens,
read page by page today) and are served as full. The 14th:

- token `0xb200000000000000000000c85a31389D71F3ecfb`, onchain `symbol()` = **COINc**, `name()` = "Coinbase Global Inc.";
- feed `0x408e44f504A7371a345F03a73dDC96A4b48e8aa7`, `description()` = "Coinbase COIN", answering rounds;
- **not in Coinbase's token list**, so it is not in keldrin's verified registry. Our indexer rejects it with
  "token not in the verified registry" (`src/pipeline/navIndex.ts`). That is the designed fail-closed behaviour: we
  never serve NAV for a token whose identity we haven't verified.

It will become full automatically once Coinbase adds COINc to its token list: the next robot run verifies its
identity, then the NAV feed, then the independent check. No code change needed. Clanker's quote-token list also
names two more stock tokens that are not in Coinbase's list yet: **DKNGc** and **MTCHc**.

## 3. DEX pools for the 422 stocks without NAV

We ran our existing pool finder (`discoverPools`: Uniswap v3, Aerodrome v2 and CL, and hookless Uniswap v4 with
USDC, WETH or ETH) on every one of the 422, read-only, nothing stored:

- **69 stocks** have at least one plain pool: **342 pools** (330 Uniswap v4, 12 Uniswap v3; 313 against USDC, 29 ETH).
- Many of these pools are almost certainly unusable: v4 lets anyone create a pool with any fee, and we see fee
  tiers up to 99%. Only **14 stocks** have a pool with a fee of 1% or less: AAOIc, HIMSc, HOODc, LLYc, MUc, NFLXc,
  NOKc, ORCLc, PLTRc, RBLXc, RDDTc, TTWOc, ULc, WENc. 9 have a Uniswap v3 pool.
- **Liquidity was not measured.** Before any of these could be served, each pool needs the same depth check and
  independent verification as today's 13 (`src/verify/dexVerify.ts`), and our `thin_market` flag.
- **353 stocks** have no plain pool we can find. Their only onchain markets, if any, are hooked pools (for example
  Clanker v5), which we exclude by design because they don't price the stock (`CLANKER_V5.md`).

So the real breakdown for DEX price is: 13 verified · up to 69 with candidate pools, not yet examined · 353 with no
compatible pool. A stock with a verified pool but no NAV would get the existing `market` coverage level, which today
nobody has, only because discovery never ran for them.

## 4. Earnings: the 32 without releases

- **Foreign private issuers (21)**, which publish results on Form 6-K, not 8-K item 2.02: ARMc, BIDUc, BILIc, BUDc,
  CANc, HSAIc, INFYc, LIc, NIOc, NOKc, NVOc, OPRAc, PDDc, SANc, SAPc, SEc, SKHYc, SONYc, ULc, VALEc, WRDc.
  Reading 6-Ks is possible but they have no item codes, so "this 6-K is the results release" needs a rule we can
  verify. Not built.
- **US filers with no item 2.02 8-K since 2025-01-01 in SEC's submissions (10):** ALNTc, ANTc, BMNRc, LWLGc, NEXTc,
  NNEc, OKLOc, RRc, TRONc, XXIc. Some may announce results without item 2.02, or be recently listed. Not yet checked
  one by one; we serve an empty list, not a guess.
- **Bug (1):** BRK.Bc has no company match (SEC lists the ticker as `BRK-B`). Fixable.

## 5. Corrections to what the API says today

- `coverage_level` and `capabilities` are accurate but give no **reason**. A developer can't tell "no feed exists"
  from "not checked yet".
- Earnings are not in `capabilities`.

## 6. Proposals (6.1–6.3 approved and built 2026-11-28; 6.4 stays research)

1. **Add a reason per missing capability** in `/v1/assets` and the Explorer, from the categories above:
   `no_nav_feed_published`, `feed_token_not_in_registry`, `no_compatible_pool`, `pools_not_yet_examined`,
   `hooked_pools_only`, `foreign_filer_6k`, `no_item_202_since_2025`. Small; one session.
2. **Run DEX discovery and verification for all 435**, not only NAV stocks, with depth and `thin_market`. A stock
   with a verified liquid pool gets `market` coverage. Cost: about 1.5 s of RPC per stock per run (measured: 422
   stocks in 505 s with 4 parallel workers). One session plus review.
3. **Fix the BRK.B ticker match.** Minutes.

**Built (2026-11-28):** `missing` reasons per capability in `/v1/assets` (`meta.missing_reasons`) and on Explorer stock pages; DEX discovery and verification for every identity-verified token, batched (435 tokens in ~30 s; a local run found 758 pools on 82 tokens and the independent review CONFIRMED all 82); `secTicker` maps BRK.Bc to SEC's BRK-B.
4. **6-K results detection for foreign filers.** Research first.
5. **Prioritise by demand**, using Clanker launches and swaps (`STOCK_PAIR_INTELLIGENCE.md` §4). MUc and TTWOc have
   both v5 activity and low-fee plain pools, so they are the first candidates for `market` coverage.

What we will **not** do: show NAV for a stock without an official feed, or treat a hooked pool as a stock price.

## 7. Plain answer for Stanislou (founder's words to choose)

"The 13 are the stocks where Coinbase publishes a Chainlink NAV feed and we've verified it. Coinbase publishes 14; the
14th, COIN, isn't in their token list yet, so we hold it back until it is. The other 421 have no NAV feed at all.
Every one of the 435 has verified identity and corporate actions. For prices, we've only looked at pools for the NAV
stocks so far; 69 others have plain pools we haven't checked yet, MU and TTWO among them. Your v5 pools price the
community token in the stock, so they can't price the stock itself, but they do show which stocks builders use, and
that's what we're looking at next."

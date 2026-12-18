# ETF research (2026-12-18)

Approved scope: December build plan, item "ETFs as full assets". Step 1 research, step 2 type label. NAV only from a verified official feed.

## What Coinbase publishes
- https://api.coinbase.com/v1/tokenized-stocks (all pages, read 2026-12-18): 529 tokens. `underlying_instrument_type`: common_stock 496, etf 12, adr 21.
- The 12 ETFs: IEFAc, IAUc, IBITc, IQQc, ARTYc, TLTc, SLVc, SGOVc, IEMGc, IVVc, SOXXc, ETHBc.
- keldrin coverage on usekeldrin.co the same day: 11 issued ETFs at `market` (verified identity + DEX price, `no_nav_feed_published`); ETHBc at `identity` (registered, not issued).
- ETF corporate actions: 0 of 82 events. Coinbase says ETF distributions are reinvested, so they would appear as multiplier changes, which keldrin already verifies for every token.

## Official NAV feeds
- Coinbase NAV feed list (https://api.coinbase.com/v1/tokenized-stocks/nav-feeds): 14 entries, no ETF.
- Chainlink Base directory (reference-data-directory.vercel.app, feeds-ethereum-mainnet-base-1.json): 202 feeds, no ETF feed.
- Result: no ETF can reach `full` coverage today. Nothing is guessed or derived; the gap stays `no_nav_feed_published`.

## Side finding (not built)
8 Coinbase-named Chainlink feeds on Base are not on Coinbase's own NAV feed list: NFLX, NOW, ORCL, PLTR, AMD (type "Equities"), and 24/7 feeds for GOOGL, NVDA, TSLA (type "247Price"). Using any of them needs independent verification and a separate founder approval.

## Built (PR, awaiting merge)
`instrument_type` per token in GET /v1/assets, `?type=etf|common_stock|adr|unknown`, `meta.instrument_types`; Explorer "By type" buttons; docs, llms.txt and OpenAPI. Labels appear after the next nightly registry run (`unknown` until then).

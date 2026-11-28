# Stock pair intelligence: launches, volume and adoption per stock (2026-11-28)

Research for CD-004 / CD-005. **Proposal only; nothing is built or approved.** It extends keldrin's existing API. It is
not a separate product and not a Clanker integration. Measurements: `docs/research/CLANKER_V5.md` §2.

## 1. The question builders asked

Stanislou (Clanker) asked keldrin to support Clanker v5 and to prioritise stocks by launches and volume. Behind it are
three questions keldrin can answer from public chain data:
1. **Which stocks are used as a base asset onchain**, and how many community tokens launched on each?
2. **Is anything trading** in those pools: swaps, stock-side volume, recent activity?
3. **How does onchain adoption compare across stocks**, with a verified value where we have one?

What keldrin will **not** do: rank community tokens, say which to buy, price the stock from a v5 pool, or call any of
this an official Clanker figure.

## 2. Metrics (all from chain data, each with blocks and tx hashes)

| Metric | Definition | Source | Status |
|---|---|---|---|
| Launches | Count of v5 `Launched` events whose quote is the stock | v5 factory logs | Measured |
| Tax settings | Buy and sell tax, dividend share, sniper flag per launch | `LaunchTaxConfigured` | Measured |
| Pools traded | Launch pools with at least one `Swap` | PoolManager logs | Measured |
| Swaps (24 h, 7 d, all time) | Count of `Swap` events in those pools | PoolManager logs | Measured |
| Stock-side volume | Sum of the absolute stock delta per swap, in stock tokens | PoolManager `Swap` | Measured; **tax treatment unverified** (reconcile with hook `Trade` event first) |
| Volume valued at NAV | Stock-side volume × NAV per token at the trade's time | Above + keldrin NAV | Only for the 13 NAV stocks; labelled "valued at NAV, not a market price" |
| Unique traders | Distinct swap senders per pool | `Swap.sender` (often a router, so weak) | Not measured; may need `tx.from` |
| Locked stock in pools | Stock balance held by PoolManager for these pools | v4 pool state | Not measured; v4 holds all pools in one contract, so this needs per-pool accounting |

## 3. Proposed endpoints (read-only)

The founder's brief proposed `/v1/clanker/pools`, `/v1/clanker/overview`, `/v1/clanker/stock-pairs`,
`/v1/clanker/launches` and `/v1/assets/{contract}/adoption`. Recommendation: start with **three**, and put them under a
neutral name so nothing reads as a Clanker-endorsed product:

| Endpoint | Answers | Notes |
|---|---|---|
| `GET /v1/assets/{contract}/adoption` | For one stock: launches, pools traded, swaps 24 h / 7 d / all, stock-side volume, as_of block | The main one. Fits the existing asset pages and MCP (`get_adoption`) |
| `GET /v1/pairs?venue=clanker_v5&stock=…` | Verified stock-paired pools: token, poolId, launch tx, tax, swaps, last trade block | Paginated. Only pools whose review is CONFIRMED |
| `GET /v1/pairs/overview?venue=clanker_v5` | Totals per stock, sorted by launches or swaps | A factual table, not a ranking of tokens |

`/v1/clanker/launches` is covered by `/v1/pairs` sorted by launch block. Naming the routes after Clanker can come
later if Clanker asks for it and the founder approves.

## 4. Demand-led coverage priorities

Stocks with onchain demand but no full keldrin coverage:

| Stock | Launches | Swaps | Gap | What would close it |
|---|---|---|---|---|
| MUc | 23 | 2,364 (most of any stock) | No Chainlink NAV feed from Coinbase | Not in our control. Adoption data can be served in stock-token units without NAV |
| TTWOc | 96 | 393 | No NAV feed | Same |
| GMEc | 8 | 0 | No NAV feed | Same; launches only |

So the first version should **not** require NAV: launches, swaps and stock-side volume work for all 435 stocks.
NAV adds a dollar value where it exists. `ASSET_COVERAGE_AUDIT.md` lists what else is missing per stock.

## 5. Plan and cost

Follows `CLANKER_V5.md` §3 (indexer → independent verifier → endpoints → Explorer section). 2–3 sessions after
approval; running cost within the current RPC plan (to confirm on the Alchemy dashboard). Acceptance criteria:
`CLANKER_V5.md` §4.

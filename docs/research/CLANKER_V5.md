# Clanker v5 stock-paired pools: feasibility (2026-11-28)

Research assignment from the founder (CD-004 / CD-005, 2026-11-28). **Approved and built on 2026-11-28** ("Approve everything and build"); how it was built: docs/ECOSYSTEM_INTEGRATIONS.md "As built". Clanker is
not a partner and this is not an integration: Stanislou (Clanker) tested keldrin's API and asked for v5 support in a
Telegram conversation. That is a specific request, not a commitment.

All numbers were read by us from Base mainnet through our Alchemy RPC, up to block 63,419,035
(2026-11-28 13:56 UTC). Scripts and raw logs are in the session scratchpad; they can be rerun.

## 1. What Clanker v5 is, from its public contracts and docs

Sources: the public Clanker docs (`references/core-contracts/v5.md`, `supported-quote-tokens.md`, shared by
Stanislou), checked against chain state. Contract addresses on Base:

| Contract | Address | Checked onchain |
|---|---|---|
| v5 factory | `0x572e88D3cD7f23E4241EB6ceDD96667271bF09A0` | Deployed at block 53,331,374 (2026-10-31). Emits `Launched` and `LaunchTaxConfigured` |
| v5 hook | `0x5E320eA6278107968C119942E57d876c5F922AcC` | Is the `hooks` field of every stock-paired pool we decoded |
| Uniswap v4 PoolManager | `0x498581fF718922c3f8e6A244956aF099B2652b2b` | Emits the `Swap` events of these pools |
| Uniswap v4 StateView | `0xA3c0c9b65baD0b08107Aa264b0f3dB444b867A71` | `getSlot0(poolId)` returns price and tick for these pools |

How a v5 pool works (docs, confirmed where marked):
- The factory deploys a community token (addresses end in `cccc`, confirmed) and a Uniswap v4 pool with the v5 hook,
  fee 0 and tick spacing 200 (confirmed in `Initialize`). The whole supply goes in as single-sided liquidity.
- **The pair asset is the "quote token".** Clanker has registered **418 Coinbase stock tokens** as quote tokens on Base
  (docs list). We matched them: 415 are in keldrin's registry (from Coinbase's token list); 3 are not yet in Coinbase's
  list: COINc, DKNGc and MTCHc. Every one of the 546 stock-paired launches so far uses a token in our registry. So in a stock-paired pool, the community token is priced **in the
  stock**, for example "1 token = 0.000000003 NVDAc".
- The hook takes a **buy and sell tax** on every swap (1e8 = 100%), paid in the quote currency (the stock) to the
  creator, Clanker, optional holder dividends, burn and integrator. It **locks liquidity**: no adds or removals ever.
  An optional sniper fee starts at 99% and falls to the normal tax over 20 seconds after launch.

### The key finding: v5 pools do not give a price for the stock

Our current DEX price answers "what does the market pay for NVDAc in USDC or WETH?". A v5 pool answers a different
question: "what is this community token worth in NVDAc?". It never prices the stock in dollars. On top of that, the
hook's tax and sniper fee change what a trader actually pays, and liquidity is single-sided and locked.

So:
1. keldrin's stock DEX price must **keep excluding hooked pools** (it does today: `src/pipeline/dexPools.ts` skips any
   v4 pool whose hooks address is not zero). Treating a v5 pool like a hookless USDC pool would be wrong.
2. The useful v5 product is different: a **registry of stock-paired launches with their activity**, where the stock
   leg is valued with keldrin's verified NAV when the stock has one. That is adoption intelligence for the stock
   token ("how much is NVDAc being used as a base asset onchain"), not a stock price.

## 2. What we measured

Block time first, because it changes every window size: **Base blocks are 0.2 s apart now** (block 61,000,000 →
63,000,000 took 400,000 s; block 63,377,797 → 63,420,997 took 8,640 s). Between 53.3M and 55M they averaged 0.44 s.
A 24 h window today is about 432,000 blocks. An earlier note that assumed 2 s blocks has been corrected
(`docs/research/ONCHAIN_EQUITY_INTELLIGENCE.md`).

| Measure (since the factory went live, 2026-10-31) | Value |
|---|---|
| All v5 launches on Base (`LaunchTaxConfigured` events) | 6,468 |
| Launches paired with a Coinbase stock token | **546** (8.4%), across **53** stocks |
| ...of which on the 13 stocks keldrin fully covers | 354 launches |
| Stock-paired pools that ever traded | 122 of 546 (22%) |
| Swaps in stock-paired pools | 5,477 total; 1,139 in the last 7 days; 144 in the last 24 h |
| Swaps in the first 24 h after a pool's launch | about 60% of all swaps |
| Tax settings (buy / sell) | 1%/1% 193 · 2%/2% 100 · 3%/3% 84 · 10%/10% 44 · 5%/5% 28 · others 97 |

Per stock (stock-side volume in stock tokens, all 8 decimals; absolute stock amount of each swap, summed):

| Stock | keldrin coverage | Launches | Pools traded | Swaps | Swaps 7 d | Swaps 24 h | Volume (stock tokens) | Volume 7 d |
|---|---|---|---|---|---|---|---|---|
| NVDAc | full | 131 | 33 | 2,000 | 865 | 126 | ≈1,050 | ≈510 |
| MUc | identity only | 23 | 4 | 2,364 | 171 | 17 | ≈343 | ≈31 |
| TTWOc | identity only | 96 | 27 | 393 | 6 | 0 | ≈118 | ≈3 |
| GOOGLc | full | 16 | 5 | 454 | 3 | 0 | ≈84 | ≈0 |
| ANTc | full | 96 | 16 | 81 | 26 | 0 | ≈51 | ≈11 |
| CRCLc | full | 11 | 1 | 12 | 12 | 0 | ≈38 | ≈38 |
| SPCXc | full | 26 | 11 | 56 | 37 | 1 | ≈27 | ≈21 |
| AAPLc | full | 42 | 10 | 68 | 2 | 0 | ≈7 | ≈0 |
| GMEc | identity only | 8 | 0 | 0 | 0 | 0 | 0 | 0 |

The other 44 stocks have under 25 swaps each. Activity is concentrated: NVDAc and MUc carry 80% of all swaps.

Limits of these numbers (why they are research, not a record yet):
- **Tax treatment, resolved during the build:** the `Swap` event's stock leg is after tax on buys (trader paid |delta| + tax) and before tax on sells (trader received delta − tax), checked against ERC-20 transfers in real buy and sell transactions. Every swap has exactly one hook `Trade` event (5,484 of 5,484). The per-stock volume figures in the table above were computed before this was known (sum of |delta|): they are close to, but not the same as, the published gross figures.
- **No wash-trade filtering.** One wallet can make many swaps. Unique traders per pool are not measured yet.
- **No dollar value.** A dollar figure needs the stock's NAV × multiplier at each trade's time. Only NAV stocks can be
  valued from verified data; MUc and TTWOc have no NAV feed (see `ASSET_COVERAGE_AUDIT.md`).
- Launch→first-trade timing and the 60% figure use block-time interpolation (≤ 1 s error at 0.2 s blocks).

## 3. Smallest reliable implementation (proposal, not approved)

Scope: read-only records of v5 pools whose quote token is a stock in keldrin's verified registry. No trading, no
recommendation, no ranking of community tokens, no branded sub-product. Everything sits under the existing API.

1. **Index launches.** Read `Launched` and `LaunchTaxConfigured` from the v5 factory from its deploy block, with a
   cursor on finalized blocks (same pattern as `src/pipeline/payments.ts`). Keep only launches whose quote token is in
   `assets` with identity `verified`. Store: token, poolId, creator, quote stock, launch block and tx, tax config,
   sniper flag. New table `clanker_launches`.
2. **Verify each pool before serving it** (independent check, verifier role): recompute the v4 pool id from
   (currency0, currency1, fee 0, tickSpacing 200, hook) and match it to `Launched.poolId`; confirm the hook address;
   confirm `isLaunchToken(token)` on the factory; read `getSlot0` from StateView at a block. Any mismatch: REJECTED,
   never served.
3. **Index swaps** per pool from PoolManager `Swap` filtered by poolId, cursor-based. Store per-swap stock amount,
   block, tx. Reconcile a sample against the hook's `Trade` event before publishing any volume.
4. **Serve** (read-only, under `/v1`): see `STOCK_PAIR_INTELLIGENCE.md` for the endpoints. Every number carries
   blocks, tx hashes and `as_of`. Dollar values only for NAV stocks and labelled "valued at NAV, not a market price".
5. **Explorer:** a small "Onchain adoption" section on a stock's page. No separate product.

Estimated effort: 2–3 working sessions (indexer + verifier + 3 endpoints + tests), after approval.

### Running cost
Per 8-hour robot run, at 0.2 s blocks (~144,000 new blocks): about 8 `eth_getLogs` calls on the factory and about
48 on the PoolManager (546 pool ids in groups of 100, 20,000-block ranges), plus one `getSlot0` per active pool.
That is small next to what the robot already does; it should fit the current Alchemy plan, to be confirmed on the
Alchemy dashboard after the first week. Storage: a few MB per year. The one-time backfill from block 53.3M is about
10M blocks: roughly 500 factory calls and 3,000 PoolManager calls, run once. No new paid service.

## 4. Acceptance criteria

- Every served launch has: verified quote stock, poolId recomputed and matched, hook address matched,
  `isLaunchToken` true, launch tx and block. Zero served pools with a REJECTED or missing review.
- Launch count for a window matches an independent recount from raw factory logs, exactly.
- Swap count per pool matches an independent recount from PoolManager logs, exactly.
- Volume reconciled against the hook's `Trade` events for at least 20 pools before any volume field is published;
  if they disagree in a way we cannot explain, volume stays unpublished.
- Dollar values only where NAV coverage is `full`, with the NAV round id used.
- The stock DEX price is unchanged: no hooked pool enters `/v1/assets/{c}/dex`.
- Fresh: data no older than one robot run; `as_of` block in every answer.
- No wording that implies a partnership, endorsement or recommendation.

## 5. Questions for Stanislou (founder to send, if approved)

1. Which would you use first: a list of stock-paired launches per stock, trading activity per pool, or adoption
   totals per stock?
2. Is the PoolManager `Swap` stock delta the right volume, or should volume be taken net of tax from the hook's
   `Trade` event? Is there an official definition you use on clanker.world?
3. Should we exclude the 20-second sniper window from volume, or flag it?
4. Do you want dollar values (we can only value stocks with a Chainlink NAV: 13 today) or stock-token units?
5. Is there a public Clanker API we may use under its terms, or should everything come from chain data? (Our fetch of
   analytics.clanker.world was refused, so we used chain data only.)
6. How fresh does it need to be: per robot run (8 h), hourly, or near real time?
7. Is there a group with toady we should join? (He asked; founder decides.)

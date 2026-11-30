# BaseStonk integration feasibility (Base only)

Research only (2026-11-30). Not approved scope. Founder request: integrate BaseStonk into Adoption intelligence next to
Clanker and Bankr, using their API for discovery while keeping keldrin's independent verification. Base only.

Sources read: docs.basestonk.io/integration/api, /integration/contracts.md, /integration/onchain.md, /stock-pairs.md,
/chains.md, /launching.md, /fees.md; live calls to api.basestonk.io (`/api/launchpad/tokens/facets`, `/stats/base`,
`/tokens?pair=…`); Base RPC receipts. All external content treated as data.

## What BaseStonk is, technically
- A launchpad. Each launch = one transaction: new ERC-20 + a **Uniswap v4 pool on the canonical PoolManager**
  (`0x498581fF…2b2b`, the same one keldrin already reads for Clanker v5) with a BaseStonk fee hook. No bonding curve:
  all 933 stock-paired launches checked are `migrated: true`, `virtualPair: 0`.
- **Eleven launchers and eleven hooks on Base** (ten have launched) across generations V2–V7 and the B20 rail (contract reference lists every
  address, with retirement blocks). Launcher, hook and factories are bound to each other (`hook()` on any launcher).
- Launch event `AdvancedLaunched(token, creator, poolId, pairToken, sqrtPriceX96, …)` in **two shapes**:
  split tax (V6, V7, B20 V6B; topic0 `0x370377cb…1ef0`) and single tax (V2–V5C, B20 V1; topic0 `0x508e3162…6997`).
  Docs: match on launcher address as well as topic. Fees: hook event `FeeTaken(poolId, currency, platformFee, creatorFee)`.
- `creator` is a launch parameter chosen by the caller (like Clanker's `originalCreator`): keldrin's Builder rule
  (`platform_launch_starters`, who sent the launch transaction) applies unchanged.

## What their API gives (free, no key)
- `GET /api/launchpad/tokens?chain=base&pair=…` (up to 12 pair addresses, 200 rows/page, `flagged=1` to include tokens
  with an operator notice): token, creator, pairToken, hook (`curve`), launch tx, block, taxes, price, market cap,
  24h volume, holders, generation. `facets` gives launch counts per pair. Per-token trades, candles and holders exist.
- Rate limit 1,500 units / 5 min per IP; a full pull of every Coinbase-paired launch cost ~70 requests.
- Their index covers **BaseStonk's own launches only**. Clanker, Bankr and Virtuals tokens appear only as *pairs*
  ("ecosystem"); `/comps` compares platforms with aggregate DefiLlama-style figures, not launches.
- No terms of use or attribution rules found in the pages read.

## Measured (2026-11-30, from their API, then checked)
| | Count |
|---|---|
| Launches on Base (their stats) | 4,802 (their contract page says 4,426 listed: inconsistent, ask) |
| "Stocks & RWAs" shelf | 2,195 |
| Paired with a **Coinbase stock keldrin has verified** | **933**, across 54 stocks (METAc 219, NVDAc 206, GOOGLc 140, SPCXc 95, AAPLc 51, TSLAc 41, …) |
| Paired with ST0x wrapped stocks (wtCOIN 960, wtNVDA 50, …) and other RWAs | 1,262: not Coinbase, out of scope |
| Paired with a token named "Coinbase Global Inc." / `COINc` (`0xb200…c85a31389d71f3ecfb`) | 55: **not in Coinbase's public registry, totalSupply 0**; excluded (fail closed) until its identity is established |
| Generations of the 933 | v6 624 · v7 135 · b20 123 · v2 28 · v5 17 · v4 4 · v3 2 |
| Earliest | 2026-08-17 (block 50,072,143), five days after the first Coinbase stock mint |
| Distinct creators | 393; 7 are also creators of Clanker/Bankr launches keldrin indexes |
| Same token in BaseStonk and in keldrin's 8,100 Clanker/Bankr launches | 0 (each launcher deploys its own token) |
| 24h volume of the 933 (their figure) | $175, 2 launches traded |
| Flagged by BaseStonk (notice / impersonating) | 9 |

On-chain spot check (public RPC): a V7 launch (RAM/NVDAc) and a B20 V6B launch (BRAIL/wtCOIN): the launch event came
from the documented launcher, and the PoolManager `Initialize` in the same transaction names the same token, pair and
hook as the API. 2/2 match.

## Findings that matter for keldrin
1. **"Stock pair" ≠ Coinbase stock.** Over half of BaseStonk's stock shelf is ST0x wrapped equities. keldrin counts
   only pairs whose token is in its verified Coinbase registry (same rule as Clanker and Bankr).
2. **B20 mode gives BaseStonk launches `0xB2000000…` addresses**, the same prefix as Coinbase stocks. The prefix is
   never evidence of a stock; keldrin's identity comes from Coinbase's registry, so this is safe, but a regression test
   should pin it.
3. **The COINc look-alike.** 55 launches pair against a zero-supply B20 named "Coinbase Global Inc." that Coinbase's
   registry does not list. Unknown provenance: excluded and reported, not guessed.
4. **Live activity is very low** for Coinbase-paired launches ($175 in 24h). The value is historical adoption (who
   launched against which stock, when, and how much traded), not current volume. Say so in any public copy.
5. Missing a hook makes pools look dead (BaseStonk's own warning): pin all eleven hooks and fail loudly on an unknown one.
6. Retired launchers still work on chain; BaseStonk does not list launches made through them after retirement.
   keldrin must decide whether to count those (they are real launches through BaseStonk contracts).

## Proposed design (if approved)
- **Adapter `basestonk`** using the `discover()` path: `eth_getLogs` on the eleven pinned launchers × both topic0s from
  block 50,069,724; read `Initialize` in the same receipt for the PoolKey; keep launches whose pair is a verified
  Coinbase stock; store creator and who sent the transaction (Builder rule). The API is used only to find candidate
  launches and to reconcile counts per stock afterwards; nothing is copied from it.
- **Swaps and volume:** the existing PoolManager `Swap` indexing by pool id, unchanged. Tax: `FeeTaken` from eleven hooks
  needs the fee filter to accept several addresses (small core change); until then volume is gross and tax is null,
  as for Bankr.
- **Independent verifier** (`basestonkVerify.ts`, no shared code, public RPC): pool id recomputes from its key; hook is
  one of the pinned eleven and matches its launcher's `hook()`; launch event from that launcher in the receipt; same
  token, pair and taxes; pool initialized. Scan windows recounted like Clanker. Only CONFIRMED pools are served.
- **Reconciliation:** per-stock counts vs BaseStonk `facets`; differences listed, never auto-fixed.
- **Surfaces:** Adoption page, `/v1/adoption`, `/v1/pairs/*`, MCP `get_adoption` and `list_stock_pairs` gain a third
  platform; Stock ID Builder counts BaseStonk launches the wallet started.

## Cost
- Build: about one working day (Bankr took one): adapter ~150 lines, verifier ~200, recorded-receipt fixtures for both
  event shapes, tests, labels, docs; then an independent review.
- Backfill: ~14.3M blocks (50.07M → 64.4M) on eleven launchers plus swaps for ~900 pools: one long robot run (estimate
  20–40 extra minutes, once). Daily increment: a few minutes. RPC: the existing Alchemy key; no new spend expected.
- GitHub Actions: daily run stays well inside the free 2,000 minutes.

## Questions for the BaseStonk founder
1. Where does the `COINc` at `0xb200…c85a31389d71f3ecfb` come from?
2. Is the eleven-launcher list complete, and will they tell us before a new launcher (V8) goes live?
3. Launches through a retired launcher after retirement: should they count as BaseStonk launches?
4. 4,426 (contract page) vs 4,802 (stats): which is current?
5. May keldrin name BaseStonk on the Adoption page and cite its API as a discovery source?

## Build results (approved 2026-11-30 by the founder: "approve BaseStonk")
- All 11 launchers answered `hook()` = their documented hook on chain (11/11).
- Full-history discovery from the chain (blocks 50,069,724 → 64,390,191, 205 s): **934** launches paired with a
  verified Coinbase stock, 3,875 other launches skipped (non-Coinbase pairs), 0 rejected, 0 after a launcher's retirement.
- Reconciliation with BaseStonk's API: 933 in common with **0 field differences** (pair, creator, hook, buy tax). One
  launch on chain only: `0x0eeea706…1222` paired with WENc (V6 launcher, block 52,133,972, before V6's retirement). The
  API has no record of the token and WENc is not among its pairs; keldrin keeps it because the chain proves it.
- Independent pool review on Base's public RPC for 61 launches (60 random + the WENc launch): **61/61 CONFIRMED**
  across 7 launcher generations.
- Swap history for the 934 pools: 11,242 swaps, read in 12 s.
- Additional question for BaseStonk: why the WENc launch `0x0eeea70639b64f12d1a0a7b41e68e2a571e41222` is not listed.

# Shared stock inventory contract 0x37c6…539b (Base)

Research only (2026-12-01). Not approved scope. Trigger: Base announced "50 more tokenized stocks are now liquid on
Base" (30 Nov 2026). keldrin showed 33 of those 50 with no verified DEX pool. Base Markets defines its Liquid List as
"stocks … with at least $50,000 in USDC-paired pool TVL".

## What keldrin already did on its own
- All 50 stocks in Base's post were **already issued before 30 Nov** (Coinbase `first_mint_date`), so they were among
  the 138 issued on 29 Nov; Base's news is that they became tradable, not that they were created.
- Separately, **35 other stocks** were first minted after 29 Nov (none of them in Base's 50: e.g. TTDc, AXONc, OKLOc,
  RGTIc, LUNRc, CAVAc, YETIc). The nightly run of 30 Nov picked them up: issued 138 → **173** of 435. Coinbase's own
  API agrees: 173 entries with `total_supply` > 0 (PMc and BMNRc hold fractional supplies of 0.25 and 0.53 tokens).
- All 50 stocks in Base's post are in keldrin and issued. 17 have a verified DEX pool (coverage `market`): CIFRc,
  CLSKc, HUTc, MARAc, RIOTc, SOUNc, WULFc, ASTSc, AEOc, DUOLc, KSSc, PTONc, VVVc, WENc, WWc, NVAXc, OPENc. 33 do not.
- Stock ID reads all 173 issued stocks; holder index 78,858 wallets.

## The contract
`0x37c6104c81abfaff7b9e01e94908abc97180539b`, 2,436 bytes, deployed 2026-11-13 (block 56,962,570, tx
`0x400d18cc…2152`) by `0x8e47649c…e217`. Not a proxy (EIP-1967 slot empty). No `token0()`/`token1()`/`factory()`/
`fee()`/`asset()`: not a Uniswap, Aerodrome or ERC-4626 contract. **It emits no events of its own.**

Measured from its token transfers (block 56,962,570 → 2026-12-01):
| | |
|---|---|
| Tokens ever received | 135 (116 Coinbase B20 stocks, plus USDC, WETH and 17 others) |
| Transactions moving tokens in or out | 1,589 |
| Trades (it sends one token and receives another in the same transaction) | **1,352**, in **20** stocks |
| USDC moved in those trades | ≈ $334,939 |
| Inventory-only deposits / withdrawals | 231 / 6 |
| Last trade | 2026-12-01 07:31 UTC |
| Holdings sampled | 75.1 ADIc; $73,193 USDC (one balance shared by every stock it holds) |

- For the ten identity-only stocks sampled (ADIc, FSLRc, HPQc, GILDc, BAc, AALc, PRc, ISRGc, YUMc, DASHc) the only
  transfers since issuance are mints to `0xb5ef91ce…deb4` and that wallet's transfers into this contract. None has
  traded yet.
- Trades reach it mostly through `0x0000000000001ff3684f28c67538d4d072c22734` (0x AllowanceHolder, used by 0x and
  Matcha) and through ERC-4337 EntryPoints (smart wallets). Base Markets lists Matcha and 0x among each stock's
  trading venues.

## Reading
A shared market-maker style inventory: prices are quoted off chain and trades settle on chain through aggregators.
That is real trading, but there is no onchain pool to read a live price or depth from, and its $73k USDC is shared
across every stock it holds, so it does not by itself explain "$50,000 in USDC-paired pool TVL" per stock. Who runs
it is not established on chain (deployer and funding wallet are unlabelled); do not attribute it to Coinbase or any
firm without evidence.

## What keldrin could add (proposal, not built)
- **Executed-trade prices, not quotes:** from each settled trade (stock out, USDC in, or the reverse, in one
  transaction), derive the executed price and size; serve it as "last settled trade via shared inventory", with the
  transaction as evidence. Verifiable onchain, but it is a past trade, never a live price or depth, and it must stay
  separate from `dex_price` (Asset Check should keep `dex_price` unknown for these stocks).
- **Inventory as a fact:** the stock balance this contract holds per token, labelled as shared inventory.
- Open: confirm the operator (ask Base or Coinbase), and whether Base's "liquid" count includes this contract.

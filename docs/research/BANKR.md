# Bankr: what keldrin integrates (research and build, 2026-11-28)

The founder asked (2026-11-28) to research adding Bankr next to Clanker. **Built 2026-11-28** after the founder's approval: Bankr is the second platform on the Adoption page (`src/pipeline/platforms/bankr.ts`, verifier `src/verify/bankrVerify.ts`).
Bankr is a hackathon sponsor, already hosts keldrin's paid x402 calls, and is prospect CD-002. It is **not** a partner.

Sources: Bankr's public skill docs on GitHub (`BankrBot/skills`, `bankr/references/tokenized-stocks.md` and
`token-deployment.md`, read through raw.githubusercontent.com) and Base mainnet reads through our Alchemy RPC up to
block ≈ 63.45M. docs.bankr.bot and bankr.bot are not reachable from this environment, so their docs and OpenAPI file
were not read.

## 1. What Bankr does with tokenized stocks (from its docs)
- **Trading:** users and agents buy and sell tokenized stocks by prompt. On Base it trades the **13 Coinbase B20 stocks** (exactly keldrin's 13 NAV stocks), and it "prices B20s off the equity × an on-chain multiplier that moves on corporate actions". keldrin serves exactly that multiplier and its corporate actions, verified, with dates.
- **Other venues:** Robinhood Chain (190+ stocks, "Robinhood Stock Tokens"), xStocks on Solana, Avantis perps on Base, Hyperliquid.
- **Token launches:** on Base through **Doppler** (a Uniswap v4 launch protocol with a hook), with 100 billion supply, a 0.7% pool fee plus hook fees (1.75% of volume all-in). A launch can be paired with **"Coinbase B20 stocks"** (`pairedStockAddress`), or on Robinhood Chain with Robinhood stocks.

## 2. What the chain shows
Uniswap v4 pools on Base with a Coinbase stock as one currency: **24,430 pools, run by many hooks.** Clanker v5 is one hook with 547.

| Hook | Pools with a stock | Stocks | What it is |
|---|---|---|---|
| `0xbdf938…6544` | **11,920** | 58 | **Doppler.** Launches go through `0x660eaaed…8d12`, which emits Doppler's `Create(asset, numeraire, initializer, poolOrHook)`; the stock is the numeraire (pair) in 150 of 150 sampled launches |
| `0x1f91c9…2acc`, `0x3b2b97…eacc`, `0x9c7155…6acc` | 2,010 / 1,856 / 703 | 93 / 4 / 60 | Launchers that mint new **B20-standard** community tokens (through the B20 factory) paired with stocks. Not identified yet |
| `0x588c68…25dc`, `0x7c672f…6044`, others | 1,227 / 625 / … | 7 / 18 / … | Not identified |
| `0xbb7784…adc0` | 710 | 24 | Doppler as well (same launch contract), with a different integrator and 1B supply |
| `0x5e320e…2acc` | 547 | 53 | **Clanker v5** (live in keldrin) |
| no hook | 3,189 | 238 | Plain pools (keldrin's DEX price uses the USDC/WETH/ETH ones) |

**Attribution to Bankr is likely but not proven.**
- Doppler's launch contract records an **integrator** per launch: `getAssetData(asset)`, last field.
- In 150 sampled launches on the main Doppler hook, **114 (76%)** name integrator `0xf60633d0…163e`, and all 114 have a supply of exactly **100,000,000,000**, which is Bankr's documented launch size.
- The other launches name other integrators, with 1B supply.
- Matching supply is circumstantial: only Bankr (or Bankr's docs, which we could not read) can confirm that `0xf606…163e` is Bankr.

Doppler stock launches by stock (main hook, since block 49.47M, about mid-October):
NVDAc 5,382 · AAPLc 1,150 · METAc 1,014 · GOOGLc 832 · SPCXc 711 · ANTc 335 · MSTRc 322 · TSLAc 300 · MSFTc 212 ·
PLTRc 211 · TTWOc 206 · RDDTc 173 · NFLXc 154 · AMZNc 135 · GMEc 113.
That is about **20 times** Clanker v5's count. Trading activity in these pools is **not measured yet**.

## 3. What is worth adding (recommendation, in order)
1. **A Doppler adapter**, in the same platform framework as Clanker (docs/ECOSYSTEM_INTEGRATIONS.md). It shows launches and trading per stock across all Doppler launchers, with the integrator recorded.
   - Present it as "Doppler" until Bankr confirms its integrator address. After that, label Bankr's share as Bankr.
   - It would be the largest stock-adoption dataset on Base.
   - Same verification:
     - each pool's id re-derived;
     - the launch contract's `getAssetData` read independently;
     - every window recounted.
   - Doppler's hook fee and tax semantics must be checked against real buys and sells first, as we did for Clanker.
2. **Make keldrin the multiplier and corporate-action source for Bankr's B20 trading.** Their docs say they price B20s off the equity × multiplier. keldrin's `/v1/events`, `/v1/calendar` and `/v1/changes` already serve that verified, with the next adjustment dates. This is the clearest value for them and needs no new build. It's a conversation (CD-002 asked for exactly this).
3. **Later, Robinhood Chain** (ROADMAP Phase 7 pilot). Bankr trades 190+ Robinhood stocks and lets launches pair with them; the same adapters would extend there.
4. **Identify the other launchers** (the B20-token launchers above) before any wider "launch platform" claims.

## 4. Questions for Bankr (founder sends, if approved)
1. Is `0xf60633d02690e2a15a54ab919925f3d038df163e` Bankr's Doppler integrator on Base? Are there others?
2. For the Base B20 stocks you trade, where do you get the multiplier today, and would a verified feed with upcoming adjustment dates (keldrin `/v1/calendar`) help?
3. How do you count volume for Doppler launches: pool swap amounts, or including the hook fees?
4. Would you want keldrin to show "launched via Bankr" figures per stock, and under which name?

## 5. Cost and effort if approved
- A Doppler adapter is about 2 sessions, reusing the Clanker core.
- Its first backfill covers about 12,000 pools: launches by integrator first, swaps second. It needs the faster robot (PR #39) and a one-time backfill run.
- Daily cost fits the once-a-day schedule. To be measured on the first run.

## 6. As built (2026-11-28)
- **Attribution confirmed:** Bankr's public API (`GET api.bankr.bot/token-launches/{token}/vesting`, no key) answered 200 for 6 of 6 launches with integrator `0xf606…163e` and 404 for 17 of 17 launches of other integrators. The robot labels launches from the chain alone (Doppler's `getAssetData(token).integrator`); no Bankr API at runtime.
- **Real-chain run (local, blocks 49,466,539..63,481,973):** 7,526 Bankr launches paired with 37 stocks, 132,557 swaps; all 7,526 pools CONFIRMED by the verifier (pool id, Doppler's record of numeraire, hook and integrator, initialized); the window recount matched exactly (7,526 launches, 132,557 swaps, summed stock leg equal). Recount 3.5 min.
- **Volume:** gross stock volume only. On buys the trader pays the logged stock amount (Bankr's hook takes its fee in the token); on sells the pool releases the logged amount and the hook keeps ~1.5% in stock, not emitted as a plain number. Net and fee are served as null for Bankr.
- **Not covered:** other Doppler launchers (other integrators) and the unidentified B20-token launchers; activity before block 49,466,539 (none with a stock numeraire).

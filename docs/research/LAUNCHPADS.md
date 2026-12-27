# Base Stocks Maxxing launch partners: identification and integration (2026-12-01)

**Status:** Feel.cash, o1 Exchange and Sento approved and built (founder: "approve the launchpad adapters", 2026-12-01). **o1 Exchange is switched off** (founder, 2026-12-04: "Let's not add O1 yet because it's a big exchange"): its adapter and verifier stay in the code but it is not indexed or served.
Hydropump (Hydrex) and Stonks Exchange are not identified yet. Listing a project here is not a partnership claim.

Every platform is read from the Base chain. A project's own docs or API are used to identify its contracts and to
cross-check counts, never as the record. Only launches paired with a Coinbase tokenized stock in keldrin's verified
registry count.

## Summary

| Partner | Identified from | How keldrin finds a launch | Adapter | Stock-paired launches (dry run, finalized block 64,735,803) |
|---|---|---|---|---|
| Clanker | (already integrated) | Clanker v5 factory and hook | `clanker:v5` | see /adoption |
| Bankr | (already integrated) | Doppler `Create` + `getAssetData().integrator` = Bankr | `bankr:doppler` | see /adoption |
| BaseStonk | (already integrated) | 11 documented launchers and hooks | `basestonk:launchers` | see /adoption |
| **Feel.cash** | docs.feel.cash, *Contracts and protocol* | Doppler `Create` + integrator = `0x3879…6699` | `feelcash:doppler` | 4,000 |
| **o1 Exchange** | docs.o1.exchange, *Production contracts* and `launch-contract-suites.json` | `Launched` from 6 suite factories + `Initialize` with the suite's hook | `o1:launchpad` | 4,608 |
| **Sento** | contracts stated by the Sento team | Launchpad `TokenLaunched` with a single stock quote | `sento:launchpad` | 629 |
| Hydropump (Hydrex) | not found | — | — | unknown |
| Stonks Exchange | not found | — | — | unknown |

Dry-run counts are from each adapter's `discover()` over its whole history, before the independent verifier. The
numbers served on the site are only those whose pools and scan windows the verifier CONFIRMED.

## Feel.cash
- Docs (read 2026-12-01): "Feel.cash launches through Doppler's Airlock contracts." Base Airlock
  `0x660e…8d12` (the same Airlock Bankr uses), production integrator `0x3879B1Ee8389FfeFb7afd51b1bafb9fAF23d6699`.
  The docs warn that the integrator is "an attribution value rather than a permissioned signature" and that test or
  pre-rebrand records can carry it, and recommend reconciling with the API flag `officialFeelLaunch`.
- Cross-check: an 80-launch spread sample of the 4,000 stock-paired launches against `api.feel.cash/v1/launches/base/{token}`:
  **80 of 80** `officialFeelLaunch: true`, same integrator, same creation transaction. All 4,000 token addresses end in
  `fee1` (Feel.cash's documented vanity suffix; not used as evidence on its own).
- Built as a second instance of the Doppler adapter (`dopplerAdapter(FEELCASH_DOPPLER)`), with the Doppler verifier
  parameterised by integrator (`DOPPLER_APPS.feelcash`). Each app's verifier rejects the other's launches. Because the
  integrator alone can be set by anyone, the Feel.cash verifier also requires the documented `fee1` address ending
  (a second, separate signal; residual risk: someone could mine a `fee1` address and set Feel.cash's integrator).
- 2026-12-27: Feel.cash's contracts page (updated 2026-12-23) adds that partner launches can use the partner's ending:
  "Agent Launchpad coins end in a1a1". 4 a1a1 pools rejected on 23 and 26 Dec all returned `officialFeelLaunch: true` in
  Feel.cash's API. The verifier now accepts `fee1` or `a1a1`, and suffix-only rejections written by the old
  single-ending rule get one more review (matched on the old claim wording, so it stops once the new code runs).
- Volume: gross only, as for Bankr (the fee sits inside the swap).
- Note: Feel.cash also offers its own tokenized-stocks API and MCP, so it is partly a competitor of keldrin.

## o1 Exchange
- o1's suite registry (`launch-contract-suites.json`, last updated 2026-11-10) lists 9 Base suites. "Historical
  factories are not selected for new creation, but tokens and pools created through them remain valid o1 Launchpad
  markets. Indexers must retain the original identities."
- Every suite that can pair a stock emits the same `Launched(token indexed, poolId indexed, creator indexed, quote,
  supply, tickSpacing)` (topic `0x207384e8…`), read on chain from all six. Stock-paired launches by suite:
  current Standard (`launchpad-v4-minimal`) 2,018 · Tax v2 724 · Launchpad of Launchpads 1 · historical managed stock
  v4 1,856 · v3 7 · Tax v1 2.
- Left out: the $O suite (pairs only with wstO) and the two oldest Standard suites (no stock-paired pool on chain).
- Cross-check by a different route: PoolManager `Initialize` logs with a stock currency and an o1 hook gave the same
  **4,608** pools as the factory route, 0 rejected. The verifier's scan recount uses that second route.
- Volume: net, fee and gross, as for Clanker. Each suite's hook emits `Trade(poolId, executor, referrer, quoteCurrency,
  quoteFeeAmount, comment)` (topic `0x94828ef2…`, the same event as Clanker's hook) right after the swap. The Swap logs a
  buy after the fee and a sell before it: on 8 sampled trades, swap + fee = what the buyer paid and swap − fee = what the
  seller received; on 36 sampled trades over all six suites the `Trade` followed its swap with the fee in the stock
  (2026-12-04). Found by the independent review; before the fix, buy volume was undercounted by the fee (about 1%).

## Sento
- Contracts stated by the Sento team: Launchpad `0x0b23…d6e0`, Hook `0xe778…cc8cc`, Migrator, FeeDistributor, Router;
  from block 55,114,700. sento.fun is behind Cloudflare and its docs could not be read (see SENTO.md), so the rules
  below were read from the chain and checked against token transfers.
- Launch: the token mints its whole supply to the Launchpad and the Launchpad emits `TokenLaunched(token, creator, …,
  address[] quotes, uint256[] weightsBps)`. All 6,095 launches so far have exactly one quote at 10,000 bps; anything
  else is refused, never guessed. 631 used a verified stock (629 up to the finalized block of the dry run), over 20
  stocks, from 13 creator wallets.
- Trading is on the Launchpad's bonding curve. Buy log: `quoteIn, tokensOut, fee`, and the buyer's stock transfer
  equals quoteIn + fee. Sell log: `tokensIn, quoteOut, fee`, and the seller receives quoteOut while the fee distributor
  receives fee. So Sento's **net volume and fee are exact**.
- Graduated markets move to a Uniswap v4 pool with Sento's hook (2 stock-paired pools as of 2026-11-29). Swaps after
  graduation are **not indexed yet**; the API says so.

## Not yet identified
- **Hydropump (Hydrex):** docs.hydrex.fi describes Hydrex as "a DEX & Liquidity Hub purpose-built for Base"; no launch
  contracts were found, and www.hydrex.fi is a single-page app outside the research allowlist. Needed: the Hydropump
  page, docs or contract addresses.
- **Stonks Exchange:** `stonks.exchange` does not resolve. Needed: the real site or X account.

## Other stock-paired launch systems seen on chain (not partners, not attributed)
Doppler integrators `0xae47…0db5` (712 stock-paired creates), `0xb345…c6c8` (365), `0x21e2…7a66` (80); v4 hooks
`0x588c…` (1,227 pools), `0xbb77…` (714), `0x84bb…` (115), stonkpot.fun `0xde2f…` (29), "Pangea Stocks" `0x15e5…` (38).

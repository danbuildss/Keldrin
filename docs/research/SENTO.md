# SENTO integration: feasibility research (2026-11-29)

**Status:** research only. The founder decides scope before anything is built. SENTO asked to be included and offered
help; this is an integration opportunity, **not a partnership**.

## 1. What SENTO said (relayed by the founder)
> "Would love to have SENTO in there too. Our API already has data endpoints for token info, prices and quote assets,
> so plugging those in first is probably the fastest way: https://sento.fun/docs/api. Happy to help if you need anything!"

## 2. What could and could not be checked
- **SENTO's API docs could not be read from keldrin's research environment.** `sento.fun` was added to the network
  allowlist (a malformed entry `sento.fun.docs.api` was removed). Every request then got **Cloudflare 403 "Sorry,
  you have been blocked"**, from both plain HTTP and a real browser; datacenter addresses appear to be blocked. We did
  not try to get around it.
- So we have **no first-hand knowledge yet** of:
  - SENTO's endpoints, response schemas, authentication, rate limits or terms;
  - its contracts, launch mechanism or fees.

  Nothing below about SENTO's API is assumed.
- **Consequence for production:** the production robot runs on GitHub Actions. That is also a datacenter, so it is
  likely blocked by the same Cloudflare rule. An integration that depends on SENTO's API needs an endpoint that
  allows server-to-server calls (or an allowlist or key from SENTO).

## 3. Independent onchain survey (done without SENTO's API)
Every Uniswap v4 pool initialised on Base with a Coinbase tokenized stock as one currency, from block 40,000,000 to
63,781,198 (data: `v4_stock_pool_hooks_2026-11-29.json`):
- **24,476 pools**, grouped by hook (the launch contract attached to the pool) and by the contract the launch
  transaction called.

| Hook | Pools | Stocks | Launch contract called | Active blocks | Identified as |
|---|---|---|---|---|---|
| 0xbdf9…6544 | 11,947 | 58 | 0x660e…8d12 (Doppler Airlock) | 49.47M–63.78M | Doppler: **Bankr** (7,526 by Bankr's integrator) and other Doppler integrators |
| none (hookless) | 3,190 | 238 | various | 49.94M–63.56M | Plain v4 pools (DEX liquidity; already in keldrin's DEX coverage) |
| 0x1f91…2acc | 2,013 | 93 | 0x1176…63dc | 50.60M–63.59M | **Unidentified, active** |
| 0x3b2b…eacc | 1,856 | 4 | 0xff70…d1f4 | 50.14M–50.62M | Unidentified, inactive since block 50.6M |
| 0x588c…25dc | 1,227 | 7 | 0x29b3…6bb8 | 50.28M–62.71M | Unidentified |
| 0xbb77…adc0 | 714 | 24 | ERC-4337 EntryPoint (smart wallets) | 50.12M–63.71M | Unidentified (users' smart wallets launching through some app) |
| 0x9c71…6acc | 709 | 60 | 0x53c5…81ee | 51.79M–63.58M | **Unidentified, active** |
| 0x7c67…6044 | 625 | 18 | 0x8045…f1fa | 50.66M–52.13M | Unidentified, inactive |
| 0x5e32…2acc | 551 | 53 | 0x572e…09a0 (Clanker v5 factory) | 53.62M–63.72M | **Clanker v5** (live in keldrin) |
| 0x5c99…e044 | 133 | 40 | 0x4bc0…7af7 | 52.14M–62.58M | Unidentified |

**Findings:**
- **Coverage:** Bankr + Clanker (8,073 launches) cover about a third of stock-paired v4 pools. There is a large
  unattributed ecosystem: about 7,000 pools behind other launchers.
- **SENTO:** one of the active unidentified launchers may be SENTO. We will not label any of them SENTO until SENTO
  confirms its contract addresses and the chain confirms them (the factory's own records name the pool, as with
  Clanker's `isLaunchToken` and Doppler's `getAssetData`).
- **Scope of the survey:** only Uniswap v4 was surveyed. If SENTO uses its own bonding curve, a v3 or Aerodrome pool,
  or another chain, it would not appear above.

## 4. How SENTO would fit keldrin (same standard as Clanker and Bankr)
- **Source of record: the chain.**
  - Launches come from SENTO's factory or launch events.
  - Pools come from the factory record plus the v4 `Initialize` (or that venue's pool-created event).
  - Trades come from pool `Swap` events.
  - SENTO's API can save work (token names, logos, quote-asset lists, discovery hints, a cross-check of counts),
    but **API values are never served as verified facts**.
- **Verifier:** an independent recount on its own code path and database login:
  - pool id recomputed from its key;
  - hook and factory pinned;
  - the factory's own record of the token;
  - stock in our verified registry;
  - exact window recount;
  - receipt spot checks.
- **No double counting:**
  - A pool belongs to exactly one platform, keyed by `pool_ref`. Launches are keyed by `(platform, community_token)`.
  - If SENTO launches through Doppler or Clanker's contracts, attribution must come from an onchain field (as Bankr's
    integrator does), and a pool already attributed to another platform is rejected with a reason.
  - A uniqueness check on `pool_ref` across platforms would be added to the verifier.
- **Adapter fit:** `PlatformAdapter` already supports both shapes:
  - launch-event decoding (Clanker style);
  - `discover()` (Bankr style).
  - SENTO is one new adapter file plus one verifier file. No core, table or endpoint changes.
  - It would then appear automatically in `/v1/pairs?platform=sento`, `/v1/pairs/overview`, `/v1/adoption/leaderboard`,
    `/v1/assets/{c}/adoption`, the MCP tools `get_adoption` / `list_stock_pairs`, the Adoption page (with a "SENTO"
    label), the Explorer and the Transparency counts.
- **Volume semantics:** these depend on SENTO's fee mechanics (in the token or in the stock, on buys or sells). We
  must check them on real swaps, as we did for Clanker (tax after on buys, before on sells) and Bankr (gross only).

## 5. Smallest useful integration (recommended)
- **Step 0: attribution (no code).**
  1. SENTO sends its Base contract addresses and confirms which launches pair with stocks.
  2. We verify them onchain against the survey above.
  3. We ask for API docs in a form we can read (section 6).
- **Step 1 (about one build session once step 0 is done):**
  - SENTO adapter plus verifier, the same as Bankr;
  - labelled "SENTO" on Adoption, the API and MCP;
  - backfill from SENTO's first stock launch;
  - transparency counts.
  - SENTO's API is used only for display metadata and a count cross-check, and only if reachable server to server.
- **Not in scope:** serving SENTO's prices as keldrin prices.
  - SENTO prices would be prices of community tokens, not stock prices.
  - keldrin's DEX prices stay limited to verified plain pools.

## 6. Questions for SENTO
1. What are SENTO's contract addresses on Base (factory or launcher, hook, locker, fee collector)? Is it one of these:
   `0x1176122eb77ad6a2339322cda7c4d7ea9bfa63dc`, `0x53c59d8d335681d58f564cf62073fa3c57cf81ee`,
   `0x4bc0e8c2caab145612956652a5668864ffcc7af7`, or a launch through Doppler or Clanker contracts?
2. Can SENTO tokens be paired with Coinbase tokenized stocks (for example NVDAc) as the quote asset? Since when (date
   or block)?
3. Is there an onchain field that proves a launch is SENTO's (a factory record, integrator address or event)?
4. Fees: on a trade, is SENTO's fee taken in the launched token or in the quote asset, before or after the swap? Is it
   emitted as an event?
5. Your API is behind Cloudflare and blocks our servers (403). Could you share the API docs as text or an OpenAPI file
   (or a GitHub link), and tell us whether server-to-server calls are allowed, whether a key is needed, and the rate
   limits and terms of use?
6. Is there historical launch and trade data in the API, and from when?

## 7. Expected operating cost
- **RPC:** one more adapter in the daily robot run. If SENTO is about 700–2,000 pools (the size of the candidates
  above), the first backfill is a few minutes and later daily runs take seconds to a minute on the existing Alchemy
  provider. That is likely within current usage, but it should be checked against the plan's limits after the first
  run.
- **Database:**
  - about 1 row per launch, 1 per swap, and per-window review rows;
  - for 2,000 pools with 20,000 swaps, about 25,000 rows, small next to Bankr's 132,000 swaps;
  - no new tables.
- **API calls to SENTO:** none needed for correctness; optional metadata only.
- **Run time:** Bankr added about 12 minutes to the first run and then about 3 minutes; SENTO should be similar or
  smaller. Current runs take about 23 minutes against a 60-minute limit.
- **Money:** none expected beyond current plans; nothing is bought.

## 8. Limitations
- SENTO's docs are unread (Cloudflare block).
- The survey covers Uniswap v4 on Base only.
- The unidentified launchers are not attributed.
- No SENTO volume semantics are known yet.

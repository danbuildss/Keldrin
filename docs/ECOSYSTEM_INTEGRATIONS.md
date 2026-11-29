# Ecosystem integrations (approved and built 2026-11-28)

The founder's strategy (2026-11-28): build Clanker v5 support so it can become the first of several ecosystem
integrations (later possibly Bankr, Feel.cash, Sento, o1 Exchange, BaseStonk), giving one-to-many distribution to
developers building with tokenized stocks. Approved by the founder on 2026-11-28 ("Approve everything and build", DECISIONS.md) and built for Clanker v5 (see "As built" below). Clanker v5 must be complete and independently verified before any other platform is started.

## Words we use
- **Integration (technical):** keldrin reads a platform's public contracts and serves verified records about it.
  We can build this on our own, from public chain data.
- **Partnership:** both sides have explicitly agreed to work together. **None exists today.** Clanker is at
  "tested the API" (CUSTOMER_DISCOVERY.md CD-004/005). Nothing may be announced as a partnership, or as "official" or
  "supported by Clanker", until both parties confirm it in writing and the founder approves the announcement.

## What keldrin would serve for each platform
Per stock: how many tokens launched against it, on which platform and version, which pools exist, whether each pool
is verified, trades and stock-side volume over time, and where the stock has a NAV, a value at NAV. Every number
carries its block, transaction and verification status. Nothing ranks or recommends community tokens.

## Standard data model (platform-neutral)

| Record | Fields | Notes |
|---|---|---|
| `platforms` | platform_id (`clanker`), name, protocol (`uniswap_v4`), version (`v5`), chain_id, contracts (factory, hook, pool manager, …), docs_url, added_at | One row per platform version. Contracts are pinned; a new version is a new row |
| `platform_launches` | platform_id, community_token, stock_token, pool_ref, creator, launch_block, launch_tx, launch_time, config (JSON: tax, sniper, dividends, …), source | `stock_token` must be in `assets` with verified identity, or the launch is not stored |
| `platform_pools` | platform_id, pool_ref, currency0, currency1, stock_side (0/1), fee, tick_spacing, hooks, liquidity_model (`locked_single_sided`, `standard`, …) | `hooks` and `liquidity_model` are explicit: a hooked pool is never treated as a plain market |
| `pool_activity` | pool_ref, window (block range), swaps, stock_volume_raw, stock_decimals, observed_block, source (logs filter + sha256) | Append-only; each row covers a block range, never overlapping, so nothing is double-counted |
| `pool_reviews` | pool_ref, verdict (CONFIRMED / REJECTED / UNSURE), checks (JSON), checked_block, reviewer role | Written only by the verifier role. Only CONFIRMED pools are served |
| `platform_scans` | platform_id, kind, from_block, to_block, finalized, completed_at | Cursor; restarts resume from the last finalized block |

Valuation is not stored per platform: it is computed at request time from `pool_activity` and keldrin's verified
NAV (only for stocks with full coverage), labelled "valued at NAV, not a market price".

## Adapter boundary
Each platform is one small adapter module. It knows only that platform's contracts and events:

```
PlatformAdapter {
  platform: { id, protocol, version, contracts }
  launches(fromBlock, toBlock)      -> normalized launches  (reads the platform's factory events)
  poolKey(launch)                   -> pool fields          (currencies, fee, hooks, liquidity model)
  activityFilter(poolRefs, range)   -> log filter           (e.g. PoolManager Swap by pool id)
  stockAmount(log, pool)            -> raw stock delta      (handles token order and tax treatment)
  checks(launch, block)             -> independent checks   (run by the verifier, see below)
}
```

The **core** stays shared and unchanged per platform: block cursors on finalized blocks, the append-only store,
identity matching against `assets`, the verifier framework and its separate database role, NAV valuation, the API,
MCP, Explorer and the robot schedule. Adding a platform means one adapter, its checks, tests, and a row in
`platforms`; no change to the core tables or endpoints.

## Verification (same rule for every platform)
A pool is served only after the verifier, on its own code path and database login, re-reads chain state and confirms:
the pool id recomputes from its key; the hook and factory match the pinned contracts; the factory says the token is
one of its launches; the stock token is in our verified registry; and the activity counts match an independent recount
of the logs. Platform-specific checks (for Clanker: `isLaunchToken`, tax config) live in the adapter. Any mismatch:
REJECTED, never served.

## API shape (platform-neutral)
- `GET /v1/assets/{contract}/adoption`: per stock, totals across platforms and per platform.
- `GET /v1/pairs?platform=clanker&version=v5&stock=…`: verified pools.
- `GET /v1/pairs/overview?platform=…`: totals per stock.
Platform is a filter, not a route prefix, so new platforms don't need new endpoints.

## Pipeline of platforms (all hypotheses until checked)

| Platform | What it might contribute | What we know | Status |
|---|---|---|---|
| Clanker v5 | Stock-paired token launches and trades | Built 2026-11-28 (docs/research/CLANKER_V5.md) | **Live on the Adoption page, labelled Clanker** |
| Bankr | Stock-paired token launches on Doppler (by Bankr's onchain integrator); B20 trading | Built 2026-11-28 (docs/research/BANKR.md) | **Live on the Adoption page, labelled Bankr** |
| SENTO | Stock-paired launches (to confirm) | SENTO asked to be included (CD-009); docs unreadable from our servers (Cloudflare); onchain survey found ~7,000 stock-paired v4 pools behind unidentified launchers (docs/research/SENTO.md) | **Research; awaiting SENTO contract addresses and docs** |
| Feel.cash, o1 Exchange, BaseStonk | Unknown | Named as Stocks Maxxing partners | Not investigated; no contact |

## Order of work
1. Founder approves the Clanker v5 build (CLANKER_V5.md §3, STOCK_PAIR_INTELLIGENCE.md).
2. Build the core tables and the Clanker adapter together, behind the boundary above.
3. Independent review, tests, acceptance criteria (CLANKER_V5.md §4), then the founder decides on going live.
4. Only then research a second platform, starting with whichever builder asks.

## As built (2026-11-28)
- **Platforms are defined in code, not data:** `src/pipeline/platforms/clanker.ts` pins the Clanker v5 contracts and events; `ADAPTERS` lists every adapter. A reviewed code change is the only way to add a platform or change a pinned address.
- **Tables** (`src/db/migrations/013_platforms.sql`, grants in `supabase/017`): `platform_launches`, `platform_swaps` (each swap with its own paired tax, `tax_raw`), `platform_trades` (raw tax events, for the recount), `platform_scans` (cursor, plus the verified stock set used), `platform_pool_reviews`, `platform_scan_reviews`. All append-only.
- **Core** (`src/pipeline/platforms/core.ts`): finalized blocks only; a REJECTED or thrice-UNSURE window is re-scanned; a newly verified stock triggers one full re-scan; the newest scan per start block wins.
- **Verifier** (`src/verify/platformVerify.ts`, no shared code with the indexer): per pool on Base's public RPC (pool id, pinned hook, factory `isLaunchToken`, the hook's own `poolConfig` token, stock and frozen tax, launch receipt); per window an exact recount of launches, swaps, tax events, tax pairing and gross volume (logs read through the indexer's provider, because the public RPC refuses large log reads), plus receipt spot checks on the public RPC.
- **Volume semantics, checked on mainnet:** in a Clanker v5 pool the swap's stock leg is AFTER tax on buys and BEFORE tax on sells. Gross = trade size including tax; net = excluding it; gross = net + tax for every swap.
- **Served** only for CONFIRMED pools and blocks inside the contiguous run of CONFIRMED windows (`verified_through_block`).
- **API:** `/v1/assets/{c}/adoption`, `/v1/pairs`, `/v1/pairs/overview` (platform is a filter); MCP `get_adoption`, `list_stock_pairs`; website `/adoption` and an Explorer section.
- **Known limits:** no wash-trade filtering; unique traders not measured; dollar values only for NAV stocks, at the latest official NAV close (an estimate); pool liquidity not measured (locked single-sided liquidity is not comparable to a normal pool).
- **Second platform (2026-11-28): Bankr.** Adapters may find launches themselves (`discover()`), because a Doppler launch log does not name its pool: launches come from Doppler's `Create` logs with a stock numeraire, are kept when Doppler's own `getAssetData` names Bankr's integrator, and are joined to their pool by the Uniswap v4 `Initialize` in the same transaction. Each adapter has a `label` shown on the website.

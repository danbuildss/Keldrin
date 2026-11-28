-- Ecosystem integrations (approved 2026-11-28, docs/ECOSYSTEM_INTEGRATIONS.md): platform-neutral, append-only records
-- of launch platforms whose pools pair a community token with a verified stock token. The first platform is
-- Clanker v5 (Uniswap v4 + the Clanker hook). Platforms and their pinned contracts are defined in code
-- (src/pipeline/platforms/*), never in data. These pools are NEVER used for the stock's DEX price (dex_pools).

-- One row per launch whose quote (pair) token is a verified stock in `assets`.
CREATE TABLE IF NOT EXISTS platform_launches (
  chain_id integer NOT NULL,
  platform text NOT NULL,             -- e.g. 'clanker'
  version text NOT NULL,              -- e.g. 'v5'
  pool_ref text NOT NULL,             -- Uniswap v4 pool id (bytes32)
  community_token text NOT NULL,
  stock_token text NOT NULL,
  creator text NOT NULL,
  currency0 text NOT NULL,
  currency1 text NOT NULL,
  fee integer NOT NULL,
  tick_spacing integer NOT NULL,
  hooks text NOT NULL,
  liquidity_model text NOT NULL,      -- e.g. 'locked_single_sided'
  launch_supply_raw numeric NOT NULL,
  launch_block bigint NOT NULL,
  launch_tx text NOT NULL,
  launch_time timestamptz NOT NULL,
  config jsonb NOT NULL,              -- platform-specific (Clanker: buy/sell tax, shares, sniper flag)
  source text NOT NULL,
  found_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chain_id, platform, pool_ref)
);
CREATE INDEX IF NOT EXISTS platform_launches_stock ON platform_launches (stock_token);

-- One row per pool swap (PoolManager Swap log). Primary key = log identity, so a swap can never be counted twice.
-- stock_delta_raw / token_delta_raw: the pool's signed amounts as logged (negative = the trader paid it in).
-- tax_raw: the platform tax of THIS swap in the stock (Clanker v5: the hook Trade event that follows the swap in the
-- same transaction and pool), NULL if none was found. For Clanker v5 the logged stock leg is AFTER tax on buys (the
-- trader paid |delta| + tax) and BEFORE tax on sells (the trader received delta - tax); checked on mainnet 2026-11-28.
CREATE TABLE IF NOT EXISTS platform_swaps (
  chain_id integer NOT NULL,
  platform text NOT NULL,
  pool_ref text NOT NULL,
  tx_hash text NOT NULL,
  log_index integer NOT NULL,
  block_number bigint NOT NULL,
  block_time timestamptz NOT NULL,
  stock_delta_raw numeric NOT NULL,
  token_delta_raw numeric NOT NULL,
  sender text NOT NULL,
  tax_raw numeric,
  found_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chain_id, tx_hash, log_index)
);
CREATE INDEX IF NOT EXISTS platform_swaps_pool ON platform_swaps (pool_ref, block_number);

-- Platform fee/tax events per swap (Clanker v5 hook Trade: quoteCurrency, quoteFeeAmount).
CREATE TABLE IF NOT EXISTS platform_trades (
  chain_id integer NOT NULL,
  platform text NOT NULL,
  pool_ref text NOT NULL,
  tx_hash text NOT NULL,
  log_index integer NOT NULL,
  block_number bigint NOT NULL,
  block_time timestamptz NOT NULL,
  quote_currency text NOT NULL,
  quote_fee_raw numeric NOT NULL,
  found_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chain_id, tx_hash, log_index)
);
CREATE INDEX IF NOT EXISTS platform_trades_pool ON platform_trades (pool_ref, block_number);

-- One row per completed indexer scan of [from_block, to_block] (finalized blocks only). The cursor is max(to_block).
CREATE TABLE IF NOT EXISTS platform_scans (
  scan_id text PRIMARY KEY,
  chain_id integer NOT NULL,
  platform text NOT NULL,
  version text NOT NULL,
  from_block bigint NOT NULL,
  to_block bigint NOT NULL,
  to_block_time timestamptz NOT NULL,
  launches integer NOT NULL,
  swaps integer NOT NULL,
  trades integer NOT NULL,
  rejected jsonb NOT NULL DEFAULT '[]'::jsonb, -- launches with a verified stock that failed the adapter's checks (not stored)
  stocks jsonb NOT NULL DEFAULT '[]'::jsonb,   -- the verified stock set this scan filtered launches with (the verifier recounts with the same set)
  rpc_host text NOT NULL,
  scanned_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_scans_cursor ON platform_scans (platform, version, to_block);

-- Independent verifier reviews: structure of each pool, and a recount of each indexer scan window.
CREATE TABLE IF NOT EXISTS platform_pool_reviews (
  review_id text PRIMARY KEY,
  chain_id integer NOT NULL,
  platform text NOT NULL,
  pool_ref text NOT NULL,
  verdict text NOT NULL CHECK (verdict IN ('CONFIRMED', 'REJECTED', 'UNSURE')),
  detail jsonb NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_pool_reviews_pool ON platform_pool_reviews (pool_ref, checked_at);
CREATE TABLE IF NOT EXISTS platform_scan_reviews (
  review_id text PRIMARY KEY,
  chain_id integer NOT NULL,
  platform text NOT NULL,
  scan_id text NOT NULL,
  verdict text NOT NULL CHECK (verdict IN ('CONFIRMED', 'REJECTED', 'UNSURE')),
  detail jsonb NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_scan_reviews_scan ON platform_scan_reviews (scan_id, checked_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['platform_launches','platform_swaps','platform_trades','platform_scans','platform_pool_reviews','platform_scan_reviews'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_append_only', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION keldrin_append_only()', t || '_append_only', t);
  END LOOP;
END $$;

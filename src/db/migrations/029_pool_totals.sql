-- Per-pool trading totals (2026-12-04). The adoption endpoints summed every stored swap on each request; with o1
-- Exchange (~600k swaps) that passes the reader's 8 s limit. The daily robot now runs refresh_pool_totals() once
-- per platform, after the independent review, with the platform's verified-through block and time. The API reads
-- these rows only when the run's block AND time equal the current verified-through point; otherwise it falls back
-- to the live sum. Same semantics as the live query (src/api/adoption.ts): per swap, a buy (stock paid in,
-- delta < 0) counts -delta, a sell counts delta - fee; the fee is tax_raw (0 when unknown). Rows cover every pool of
-- the platform version; the API still keeps only pools whose latest review is CONFIRMED. Derived data, rebuilt
-- whole each run (not a record and not append-only); nothing else writes it.
CREATE TABLE IF NOT EXISTS platform_pool_totals (
  chain_id integer NOT NULL,
  platform text NOT NULL,
  version text NOT NULL,
  pool_ref text NOT NULL,
  swaps integer NOT NULL,
  swaps_7d integer NOT NULL,
  swaps_24h integer NOT NULL,
  vol numeric NOT NULL,
  vol_7d numeric NOT NULL,
  vol_24h numeric NOT NULL,
  tax numeric NOT NULL,
  tax_7d numeric NOT NULL,
  tax_24h numeric NOT NULL,
  last_trade_block bigint,
  last_trade_time timestamptz,
  PRIMARY KEY (chain_id, platform, version, pool_ref)
);
CREATE TABLE IF NOT EXISTS platform_totals_runs (
  chain_id integer NOT NULL,
  platform text NOT NULL,
  version text NOT NULL,
  through_block bigint NOT NULL,
  through_time timestamptz NOT NULL,
  pools integer NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chain_id, platform, version)
);
CREATE OR REPLACE FUNCTION refresh_pool_totals(p_chain integer, p_platform text, p_version text, p_block bigint, p_time timestamptz) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  -- only for a point the independent verifier confirmed: a stored scan window ending exactly there whose latest review
  -- is CONFIRMED (a scan row is written after its swaps, so totals can never be taken before the window is complete)
  IF NOT EXISTS (
    SELECT 1 FROM platform_scans sc
     WHERE sc.chain_id = p_chain AND sc.platform = p_platform AND sc.version = p_version AND sc.to_block = p_block AND sc.to_block_time = p_time
       AND (SELECT r.verdict FROM platform_scan_reviews r WHERE r.scan_id = sc.scan_id ORDER BY r.checked_at DESC LIMIT 1) = 'CONFIRMED') THEN
    RAISE EXCEPTION 'refresh_pool_totals: % % % has no CONFIRMED scan window ending at block % (%)', p_chain, p_platform, p_version, p_block, p_time;
  END IF;
  DELETE FROM platform_pool_totals WHERE chain_id = p_chain AND platform = p_platform AND version = p_version;
  INSERT INTO platform_pool_totals
  SELECT p_chain, p_platform, p_version, s.pool_ref,
         count(*)::int,
         (count(*) FILTER (WHERE s.block_time > p_time - interval '7 days'))::int,
         (count(*) FILTER (WHERE s.block_time > p_time - interval '24 hours'))::int,
         sum(x.v), COALESCE(sum(x.v) FILTER (WHERE s.block_time > p_time - interval '7 days'), 0),
         COALESCE(sum(x.v) FILTER (WHERE s.block_time > p_time - interval '24 hours'), 0),
         sum(x.f), COALESCE(sum(x.f) FILTER (WHERE s.block_time > p_time - interval '7 days'), 0),
         COALESCE(sum(x.f) FILTER (WHERE s.block_time > p_time - interval '24 hours'), 0),
         max(s.block_number), max(s.block_time)
    FROM platform_swaps s
    CROSS JOIN LATERAL (SELECT CASE WHEN s.stock_delta_raw < 0 THEN -s.stock_delta_raw ELSE s.stock_delta_raw - COALESCE(s.tax_raw, 0) END AS v,
                               COALESCE(s.tax_raw, 0) AS f) x
   WHERE s.chain_id = p_chain AND s.block_number <= p_block -- joined by pool_ref only, exactly as the live sum
     AND s.pool_ref IN (SELECT l.pool_ref FROM platform_launches l WHERE l.chain_id = p_chain AND l.platform = p_platform AND l.version = p_version)
   GROUP BY s.pool_ref;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO platform_totals_runs (chain_id, platform, version, through_block, through_time, pools, computed_at)
  VALUES (p_chain, p_platform, p_version, p_block, p_time, n, now())
  ON CONFLICT (chain_id, platform, version) DO UPDATE SET through_block = EXCLUDED.through_block, through_time = EXCLUDED.through_time, pools = EXCLUDED.pools, computed_at = EXCLUDED.computed_at;
  RETURN n;
END $$;
-- Planner statistics. After a large load (the o1 backfill: 600k swaps) the tables' statistics are stale until
-- autovacuum catches up; with stale ones the planner guessed 1 o1 launch instead of 4,608 and the pool list took
-- ~11 s instead of ~0.2 s (measured on a full copy, 2026-12-04). The robot refreshes them right after the review.
CREATE OR REPLACE FUNCTION analyze_platform_tables() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  ANALYZE platform_launches;
  ANALYZE platform_swaps;
  ANALYZE platform_trades;
  ANALYZE platform_scans;
  ANALYZE platform_pool_reviews;
  ANALYZE platform_scan_reviews;
  ANALYZE platform_launch_starters;
  ANALYZE platform_pool_totals;
END $$;

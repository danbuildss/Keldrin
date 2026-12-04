-- Per-pool totals (029): readers and the verifier read them; only refresh_pool_totals() writes them. The function
-- runs as its owner (SECURITY DEFINER, fixed search_path) and only the robot's login (keldrin_writer) may call it, so
-- the robot gets no direct write on the tables. The function recomputes from platform_swaps, which the robot already
-- writes, so this adds no new trust; the API uses a run only when it matches the independently verified point.
REVOKE ALL ON keldrin.platform_pool_totals, keldrin.platform_totals_runs FROM PUBLIC, anon, authenticated;
ALTER TABLE keldrin.platform_pool_totals ENABLE ROW LEVEL SECURITY;
ALTER TABLE keldrin.platform_totals_runs ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON keldrin.platform_pool_totals, keldrin.platform_totals_runs TO keldrin_reader, keldrin_writer, keldrin_verifier;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['platform_pool_totals','platform_totals_runs'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename=t AND policyname='read_all') THEN
      EXECUTE format('CREATE POLICY read_all ON keldrin.%I FOR SELECT TO keldrin_reader, keldrin_writer, keldrin_verifier USING (true)', t);
    END IF;
  END LOOP;
END $$;
ALTER FUNCTION keldrin.refresh_pool_totals(integer, text, text, bigint, timestamptz) SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.refresh_pool_totals(integer, text, text, bigint, timestamptz) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.refresh_pool_totals(integer, text, text, bigint, timestamptz) TO keldrin_writer;
ALTER FUNCTION keldrin.analyze_platform_tables() SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.analyze_platform_tables() FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.analyze_platform_tables() TO keldrin_writer;

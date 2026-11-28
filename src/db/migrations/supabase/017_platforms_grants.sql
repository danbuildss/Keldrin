-- Ecosystem integrations (approved 2026-11-28): same boundaries as the other research tables.
-- Reader: SELECT. Writer (indexer): SELECT + INSERT (append-only). Verifier: SELECT on the platform tables and the
-- tables it cross-checks; INSERT only on the two platform review tables. The writer keeps INSERT on the review
-- tables only until the verifier login is live (ROADMAP 1.5 step 2 revokes it, like the other review tables).
REVOKE ALL ON keldrin.platform_launches, keldrin.platform_swaps, keldrin.platform_trades, keldrin.platform_scans,
  keldrin.platform_pool_reviews, keldrin.platform_scan_reviews FROM PUBLIC, anon, authenticated;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['platform_launches','platform_swaps','platform_trades','platform_scans','platform_pool_reviews','platform_scan_reviews'] LOOP
    EXECUTE format('ALTER TABLE keldrin.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('GRANT SELECT ON keldrin.%I TO keldrin_reader', t);
    EXECUTE format('GRANT SELECT, INSERT ON keldrin.%I TO keldrin_writer', t);
    EXECUTE format('GRANT SELECT ON keldrin.%I TO keldrin_verifier', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename=t AND policyname='reader_select') THEN
      EXECUTE format('CREATE POLICY reader_select ON keldrin.%I FOR SELECT TO keldrin_reader USING (true)', t);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename=t AND policyname='writer_select') THEN
      EXECUTE format('CREATE POLICY writer_select ON keldrin.%I FOR SELECT TO keldrin_writer USING (true)', t);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename=t AND policyname='writer_insert') THEN
      EXECUTE format('CREATE POLICY writer_insert ON keldrin.%I FOR INSERT TO keldrin_writer WITH CHECK (true)', t);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename=t AND policyname='verifier_select') THEN
      EXECUTE format('CREATE POLICY verifier_select ON keldrin.%I FOR SELECT TO keldrin_verifier USING (true)', t);
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['platform_pool_reviews','platform_scan_reviews'] LOOP
    EXECUTE format('GRANT INSERT ON keldrin.%I TO keldrin_verifier', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename=t AND policyname='verifier_insert') THEN
      EXECUTE format('CREATE POLICY verifier_insert ON keldrin.%I FOR INSERT TO keldrin_verifier WITH CHECK (true)', t);
    END IF;
  END LOOP;
END $$;

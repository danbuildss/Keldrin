-- ROADMAP 1.5 step 2 (approved 2026-11-28, "finish separating the checker from the robot"): the indexer login
-- (keldrin_writer) can no longer append independent reviews; only keldrin_verifier can. Apply ONLY after a robot run
-- has shown "verifier: using its own login" with the verify steps succeeding.
REVOKE INSERT ON keldrin.nav_reviews, keldrin.dex_reviews, keldrin.earnings_reviews,
  keldrin.platform_pool_reviews, keldrin.platform_scan_reviews FROM keldrin_writer;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['nav_reviews','dex_reviews','earnings_reviews','platform_pool_reviews','platform_scan_reviews'] LOOP
    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename=t AND policyname='writer_insert') THEN
      EXECUTE format('DROP POLICY writer_insert ON keldrin.%I', t);
    END IF;
  END LOOP;
END $$;

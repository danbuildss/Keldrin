-- Strategy v2 Phase 1 (audit M2): corporate-action reviews move to the independent verifier's own login.
-- Step 1 of 2: the verifier may read records and reviews and append reviews. Step 2 (revoking INSERT on reviews from
-- keldrin_writer) is a separate migration, applied only after a robot run shows the discover step writing reviews as
-- keldrin_verifier (same staging as 016 → 018).
GRANT SELECT ON keldrin.records, keldrin.reviews TO keldrin_verifier;
GRANT INSERT ON keldrin.reviews TO keldrin_verifier;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='records' AND policyname='verifier_select') THEN
    CREATE POLICY verifier_select ON keldrin.records FOR SELECT TO keldrin_verifier USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='reviews' AND policyname='verifier_select') THEN
    CREATE POLICY verifier_select ON keldrin.reviews FOR SELECT TO keldrin_verifier USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='reviews' AND policyname='verifier_insert') THEN
    CREATE POLICY verifier_insert ON keldrin.reviews FOR INSERT TO keldrin_verifier WITH CHECK (true);
  END IF;
END $$;

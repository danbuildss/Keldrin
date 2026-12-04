-- Step 2 of 023 (audit M2; founder-approved 2026-12-04, "checker loophole"): only the independent verifier's login may
-- append corporate-action reviews. Precondition met: the robot run of 2026-12-03 21:23 UTC wrote every discover
-- review as keldrin_verifier ("verifier: using its own login", 13 CONFIRMED). The five other review tables were
-- separated by 018 (checked live 2026-12-04: the robot's login has no INSERT on them).
REVOKE INSERT ON keldrin.reviews FROM keldrin_writer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='reviews' AND policyname='writer_insert') THEN
    DROP POLICY writer_insert ON keldrin.reviews;
  END IF;
END $$;

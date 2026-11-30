-- platform_launch_starters: same boundaries as platform_launches (reader SELECT; writer SELECT + INSERT, append-only; verifier SELECT).
REVOKE ALL ON keldrin.platform_launch_starters FROM PUBLIC, anon, authenticated;
ALTER TABLE keldrin.platform_launch_starters ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON keldrin.platform_launch_starters TO keldrin_reader, keldrin_verifier;
GRANT SELECT, INSERT ON keldrin.platform_launch_starters TO keldrin_writer;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='platform_launch_starters' AND policyname='read_all') THEN
    CREATE POLICY read_all ON keldrin.platform_launch_starters FOR SELECT TO keldrin_reader, keldrin_writer, keldrin_verifier USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='platform_launch_starters' AND policyname='writer_insert') THEN
    CREATE POLICY writer_insert ON keldrin.platform_launch_starters FOR INSERT TO keldrin_writer WITH CHECK (true);
  END IF;
END $$;

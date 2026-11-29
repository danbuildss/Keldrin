-- report_publications: reader SELECT (served publicly); no INSERT for reader/writer/verifier (admin only, on the founder's word).
-- report_previews: reader SELECT (preview route), writer SELECT + INSERT (the robot creates a token per draft).
REVOKE ALL ON keldrin.report_publications, keldrin.report_previews FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier;
ALTER TABLE keldrin.report_publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE keldrin.report_previews ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON keldrin.report_publications TO keldrin_reader, keldrin_writer;
GRANT SELECT ON keldrin.report_previews TO keldrin_reader;
GRANT SELECT, INSERT ON keldrin.report_previews TO keldrin_writer;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='report_publications' AND policyname='read_all') THEN
    CREATE POLICY read_all ON keldrin.report_publications FOR SELECT TO keldrin_reader, keldrin_writer USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='report_previews' AND policyname='read_all') THEN
    CREATE POLICY read_all ON keldrin.report_previews FOR SELECT TO keldrin_reader, keldrin_writer USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='report_previews' AND policyname='writer_insert') THEN
    CREATE POLICY writer_insert ON keldrin.report_previews FOR INSERT TO keldrin_writer WITH CHECK (true);
  END IF;
END $$;

-- report_skips (040): the API (reader) only reads it for the private Founder inbox; no INSERT/UPDATE/DELETE for
-- reader/writer/verifier (admin only, on the founder's word).
REVOKE ALL ON keldrin.report_skips FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier;
ALTER TABLE keldrin.report_skips ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON keldrin.report_skips TO keldrin_reader;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='report_skips' AND policyname='read_all') THEN
    CREATE POLICY read_all ON keldrin.report_skips FOR SELECT TO keldrin_reader USING (true);
  END IF;
END $$;

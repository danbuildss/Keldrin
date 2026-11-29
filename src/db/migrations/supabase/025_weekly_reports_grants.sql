-- Weekly reports: reader SELECT (served publicly), writer SELECT + INSERT (the robot), append-only by trigger.
REVOKE ALL ON keldrin.weekly_reports FROM PUBLIC, anon, authenticated;
ALTER TABLE keldrin.weekly_reports ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON keldrin.weekly_reports TO keldrin_reader;
GRANT SELECT, INSERT ON keldrin.weekly_reports TO keldrin_writer;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='weekly_reports' AND policyname='reader_select') THEN
    CREATE POLICY reader_select ON keldrin.weekly_reports FOR SELECT TO keldrin_reader USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='weekly_reports' AND policyname='writer_select') THEN
    CREATE POLICY writer_select ON keldrin.weekly_reports FOR SELECT TO keldrin_writer USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='weekly_reports' AND policyname='writer_insert') THEN
    CREATE POLICY writer_insert ON keldrin.weekly_reports FOR INSERT TO keldrin_writer WITH CHECK (true);
  END IF;
END $$;

ALTER TABLE keldrin.holder_balances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON keldrin.holder_balances FROM PUBLIC, anon, authenticated;
GRANT SELECT ON keldrin.holder_balances TO keldrin_reader;
GRANT SELECT, INSERT, UPDATE ON keldrin.holder_balances TO keldrin_writer;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='holder_balances' AND policyname='reader_select') THEN
    CREATE POLICY reader_select ON keldrin.holder_balances FOR SELECT TO keldrin_reader USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='holder_balances' AND policyname='writer_all') THEN
    CREATE POLICY writer_all ON keldrin.holder_balances FOR ALL TO keldrin_writer USING (true) WITH CHECK (true);
  END IF;
END $$;

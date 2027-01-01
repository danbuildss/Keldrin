-- vAPI integration (founder approved 2027-01-01): same boundaries as x402_payments (013_payments_grants.sql).
-- Reader: SELECT. Writer: SELECT + INSERT (append-only).
REVOKE ALL ON keldrin.x402_payment_codes FROM PUBLIC, anon, authenticated;
ALTER TABLE keldrin.x402_payment_codes ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON keldrin.x402_payment_codes TO keldrin_reader;
GRANT SELECT, INSERT ON keldrin.x402_payment_codes TO keldrin_writer;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='x402_payment_codes' AND policyname='reader_select') THEN
    CREATE POLICY reader_select ON keldrin.x402_payment_codes FOR SELECT TO keldrin_reader USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='x402_payment_codes' AND policyname='writer_select') THEN
    CREATE POLICY writer_select ON keldrin.x402_payment_codes FOR SELECT TO keldrin_writer USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='x402_payment_codes' AND policyname='writer_insert') THEN
    CREATE POLICY writer_insert ON keldrin.x402_payment_codes FOR INSERT TO keldrin_writer WITH CHECK (true);
  END IF;
END $$;

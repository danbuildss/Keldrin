-- Guard wallet top-ups (048; founder approved 2027-01-02). Same least privilege as 051/053:
--  * nobody reads or writes guard_wallets or guard_wallet_credits directly; the API login only calls the definer
--    functions to connect, list and remove wallets and to credit a checked transaction;
--  * the research robot (keldrin_writer) appends the treasury count (treasury_transfers, treasury_transfer_scans) and
--    reads only those; nobody else touches them except through the definer reconcile;
--  * guard_topup_reconcile was dropped and made again in 048, so its REVOKE is applied again here.
REVOKE ALL ON keldrin.guard_wallets FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
REVOKE ALL ON SEQUENCE keldrin.guard_wallets_id_seq FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
ALTER TABLE keldrin.guard_wallets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON keldrin.guard_wallet_credits FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
REVOKE ALL ON SEQUENCE keldrin.guard_wallet_credits_id_seq FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
ALTER TABLE keldrin.guard_wallet_credits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON keldrin.treasury_transfers FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
REVOKE ALL ON keldrin.treasury_transfer_scans FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
ALTER TABLE keldrin.treasury_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE keldrin.treasury_transfer_scans ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON keldrin.treasury_transfers TO keldrin_writer;
GRANT SELECT, INSERT ON keldrin.treasury_transfer_scans TO keldrin_writer;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='treasury_transfers' AND policyname='writer_select') THEN
    CREATE POLICY writer_select ON keldrin.treasury_transfers FOR SELECT TO keldrin_writer USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='treasury_transfers' AND policyname='writer_insert') THEN
    CREATE POLICY writer_insert ON keldrin.treasury_transfers FOR INSERT TO keldrin_writer WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='treasury_transfer_scans' AND policyname='writer_select') THEN
    CREATE POLICY writer_select ON keldrin.treasury_transfer_scans FOR SELECT TO keldrin_writer USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='treasury_transfer_scans' AND policyname='writer_insert') THEN
    CREATE POLICY writer_insert ON keldrin.treasury_transfer_scans FOR INSERT TO keldrin_writer WITH CHECK (true);
  END IF;
END $$;
-- internal
ALTER FUNCTION keldrin.guard_topup_reconcile(text) SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.guard_topup_reconcile(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
-- the API login
ALTER FUNCTION keldrin.guard_wallet_add(text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_wallet_add(text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_wallet_add(text, text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_wallet_list(text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_wallet_list(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_wallet_list(text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_wallet_remove(text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_wallet_remove(text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_wallet_remove(text, text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_wallet_credit(text, text, text, bigint, bigint, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_wallet_credit(text, text, text, bigint, bigint, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_wallet_credit(text, text, text, bigint, bigint, text) TO keldrin_reader;
-- founder admin (replaced in 048, so made definer and granted again)
ALTER FUNCTION keldrin.guard_admin_topups(text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_admin_topups(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_admin_topups(text) TO keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_admin_topup_dismiss(text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_admin_topup_dismiss(text, text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_admin_topup_dismiss(text, text, text) TO keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_admin_credit_paid(text, text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_admin_credit_paid(text, text, text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_admin_credit_paid(text, text, text, text) TO keldrin_guard_admin;

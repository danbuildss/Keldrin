-- Status check results (030). Readers may read them (public uptime on /v1/analytics). Nobody gets a direct write on
-- this table: keldrin_writer (the research robot's login, which keeps its other grants from 006) may only call
-- status_check_record(), which runs as its owner with a fixed search_path, stamps the database's own time and caps
-- rows per hour, plus status_check_last_value() for history.
REVOKE ALL ON keldrin.status_checks FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE keldrin.status_checks_id_seq FROM PUBLIC, anon, authenticated;
ALTER TABLE keldrin.status_checks ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON keldrin.status_checks TO keldrin_reader, keldrin_verifier;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='status_checks' AND policyname='read_all') THEN
    CREATE POLICY read_all ON keldrin.status_checks FOR SELECT TO keldrin_reader, keldrin_verifier USING (true);
  END IF;
END $$;
ALTER FUNCTION keldrin.status_check_record(text, text, text, boolean, text, numeric) SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.status_check_record(text, text, text, boolean, text, numeric) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.status_check_record(text, text, text, boolean, text, numeric) TO keldrin_writer;
ALTER FUNCTION keldrin.status_check_last_value(text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.status_check_last_value(text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.status_check_last_value(text, text) TO keldrin_writer;

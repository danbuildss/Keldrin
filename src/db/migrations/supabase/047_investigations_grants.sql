-- keldrin Investigations (041, founder-approved 2026-12-24). The API (reader) reads both tables (it filters what is
-- public itself) and writes only through investigation_submit() (public, rate limited) and investigation_moderate()
-- (admin key checked by the API). Nobody updates or deletes (no grant, and the append-only triggers).
REVOKE ALL ON keldrin.investigations, keldrin.investigation_events FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier;
REVOKE ALL ON SEQUENCE keldrin.investigations_id_seq, keldrin.investigation_events_id_seq FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier;
ALTER TABLE keldrin.investigations ENABLE ROW LEVEL SECURITY;
ALTER TABLE keldrin.investigation_events ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON keldrin.investigations, keldrin.investigation_events TO keldrin_reader;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='investigations' AND policyname='read_all') THEN
    CREATE POLICY read_all ON keldrin.investigations FOR SELECT TO keldrin_reader USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='investigation_events' AND policyname='read_all') THEN
    CREATE POLICY read_all ON keldrin.investigation_events FOR SELECT TO keldrin_reader USING (true);
  END IF;
END $$;
ALTER FUNCTION keldrin.investigation_status(bigint) SET search_path = keldrin, pg_temp;
GRANT EXECUTE ON FUNCTION keldrin.investigation_status(bigint) TO keldrin_reader;
ALTER FUNCTION keldrin.investigation_submit(text, text, text, text, text, text, text, boolean, text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.investigation_submit(text, text, text, text, text, text, text, boolean, text, text, text) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.investigation_submit(text, text, text, text, text, text, text, boolean, text, text, text) TO keldrin_reader;
ALTER FUNCTION keldrin.investigation_moderate(text, text, text, text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.investigation_moderate(text, text, text, text, text, text) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.investigation_moderate(text, text, text, text, text, text) TO keldrin_reader;

-- Issuance events (034, freshness plan, founder-approved 2026-12-18). The research robot's writer login may read and
-- append (the 15-minute issuance watch and the nightly run); readers may read (GET /v1/issuance/events, /health, the
-- founder inbox). Nobody may update or delete (no grant, and the append-only trigger). Same shape as 006/036.
REVOKE ALL ON keldrin.issuance_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE keldrin.issuance_events_id_seq FROM PUBLIC, anon, authenticated;
ALTER TABLE keldrin.issuance_events ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON keldrin.issuance_events TO keldrin_reader, keldrin_verifier;
GRANT SELECT, INSERT ON keldrin.issuance_events TO keldrin_writer;
GRANT USAGE ON SEQUENCE keldrin.issuance_events_id_seq TO keldrin_writer;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='issuance_events' AND policyname='read_all') THEN
    CREATE POLICY read_all ON keldrin.issuance_events FOR SELECT TO keldrin_reader, keldrin_verifier, keldrin_writer USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='issuance_events' AND policyname='writer_insert') THEN
    CREATE POLICY writer_insert ON keldrin.issuance_events FOR INSERT TO keldrin_writer WITH CHECK (true);
  END IF;
END $$;

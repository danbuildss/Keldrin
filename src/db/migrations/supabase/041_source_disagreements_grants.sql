-- Source comparison log (035, comparison plan, founder-approved 2026-12-18). The research robot's writer login may read and
-- append (the comparison inside the 15-minute watch); readers may read (GET /v1/comparisons, the
-- founder inbox). Nobody may update or delete (no grant, and the append-only trigger). Same shape as 006/036.
REVOKE ALL ON keldrin.source_disagreements FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE keldrin.source_disagreements_id_seq FROM PUBLIC, anon, authenticated;
ALTER TABLE keldrin.source_disagreements ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON keldrin.source_disagreements TO keldrin_reader, keldrin_verifier;
GRANT SELECT, INSERT ON keldrin.source_disagreements TO keldrin_writer;
GRANT USAGE ON SEQUENCE keldrin.source_disagreements_id_seq TO keldrin_writer;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='source_disagreements' AND policyname='read_all') THEN
    CREATE POLICY read_all ON keldrin.source_disagreements FOR SELECT TO keldrin_reader, keldrin_verifier, keldrin_writer USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='source_disagreements' AND policyname='writer_insert') THEN
    CREATE POLICY writer_insert ON keldrin.source_disagreements FOR INSERT TO keldrin_writer WITH CHECK (true);
  END IF;
END $$;

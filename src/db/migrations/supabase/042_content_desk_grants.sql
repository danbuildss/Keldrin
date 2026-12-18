-- Content Desk (036, founder-approved 2026-12-18). The API (reader) records the founder's choice only through
-- content_desk_mark() and reads the choices back for /admin (admin key checked by the API). Nobody updates or deletes
-- (no grant, and the append-only trigger).
REVOKE ALL ON keldrin.content_desk_marks FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
REVOKE ALL ON SEQUENCE keldrin.content_desk_marks_id_seq FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
ALTER TABLE keldrin.content_desk_marks ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON keldrin.content_desk_marks TO keldrin_reader;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='content_desk_marks' AND policyname='read_all') THEN
    CREATE POLICY read_all ON keldrin.content_desk_marks FOR SELECT TO keldrin_reader USING (true);
  END IF;
END $$;
ALTER FUNCTION keldrin.content_desk_mark(text, text, text, text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.content_desk_mark(text, text, text, text, text, text) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.content_desk_mark(text, text, text, text, text, text) TO keldrin_reader;

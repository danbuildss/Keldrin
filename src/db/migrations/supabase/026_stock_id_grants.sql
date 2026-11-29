-- Stock ID: the holder index is public chain data (reader SELECT; writer maintains it daily). Campaign counters are
-- written only through stockid_event (reader) and never readable row by row.
ALTER TABLE keldrin.holder_index ENABLE ROW LEVEL SECURITY;
ALTER TABLE keldrin.holder_index_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE keldrin.stockid_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON keldrin.holder_index, keldrin.holder_index_runs, keldrin.stockid_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON keldrin.holder_index, keldrin.holder_index_runs TO keldrin_reader;
GRANT SELECT, INSERT, UPDATE ON keldrin.holder_index TO keldrin_writer;
GRANT SELECT, INSERT ON keldrin.holder_index_runs TO keldrin_writer;
GRANT USAGE ON SEQUENCE keldrin.holder_index_runs_run_id_seq TO keldrin_writer;
REVOKE ALL ON keldrin.stockid_events FROM keldrin_reader, keldrin_writer, keldrin_verifier;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['holder_index','holder_index_runs'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename=t AND policyname='reader_select') THEN
      EXECUTE format('CREATE POLICY reader_select ON keldrin.%I FOR SELECT TO keldrin_reader USING (true)', t);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename=t AND policyname='writer_all') THEN
      EXECUTE format('CREATE POLICY writer_all ON keldrin.%I FOR ALL TO keldrin_writer USING (true) WITH CHECK (true)', t);
    END IF;
  END LOOP;
END $$;
ALTER FUNCTION keldrin.stockid_event(text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.stockid_event(text, text, text) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.stockid_event(text, text, text) TO keldrin_reader;

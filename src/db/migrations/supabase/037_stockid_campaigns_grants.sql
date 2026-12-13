-- Stock ID campaign checks: the API (reader) reads campaign settings and writes answers only through
-- stockid_campaign_log; it can never read the answers back row by row. Campaign settings are written by the operator.
ALTER TABLE keldrin.stockid_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE keldrin.stockid_campaign_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON keldrin.stockid_campaigns, keldrin.stockid_campaign_checks FROM PUBLIC, anon, authenticated;
REVOKE ALL ON keldrin.stockid_campaign_checks FROM keldrin_reader, keldrin_writer, keldrin_verifier;
GRANT SELECT ON keldrin.stockid_campaigns TO keldrin_reader;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename='stockid_campaigns' AND policyname='reader_select') THEN
    CREATE POLICY reader_select ON keldrin.stockid_campaigns FOR SELECT TO keldrin_reader USING (true);
  END IF;
END $$;
ALTER FUNCTION keldrin.stockid_campaign_log(text, text, text, text, boolean, jsonb) SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.stockid_campaign_log(text, text, text, text, boolean, jsonb) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.stockid_campaign_log(text, text, text, text, boolean, jsonb) TO keldrin_reader;

ALTER TABLE keldrin.campaign_periods ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON keldrin.campaign_periods FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier;
-- stockid_stats() is SECURITY DEFINER (027); re-assert after CREATE OR REPLACE so the reader can still call it
ALTER FUNCTION keldrin.stockid_stats() SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.stockid_stats() FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.stockid_stats() TO keldrin_reader;

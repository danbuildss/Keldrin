-- Founder inbox campaign totals (033): counts only, run with the owner's rights so the reader never gets row access.
ALTER FUNCTION keldrin.stockid_campaign_summary() SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.stockid_campaign_summary() FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.stockid_campaign_summary() TO keldrin_reader;

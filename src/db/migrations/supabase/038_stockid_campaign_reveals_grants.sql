-- Stock ID campaign reveals: the API (reader) records a reveal and asks "was this address revealed in this campaign?"
-- only through the two functions; it can never list the stored addresses.
ALTER TABLE keldrin.stockid_campaign_reveals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON keldrin.stockid_campaign_reveals FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier;
ALTER FUNCTION keldrin.stockid_campaign_reveal(text) SECURITY DEFINER SET search_path = keldrin, pg_temp;
ALTER FUNCTION keldrin.stockid_campaign_revealed(text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.stockid_campaign_reveal(text) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
REVOKE ALL ON FUNCTION keldrin.stockid_campaign_revealed(text, text) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.stockid_campaign_reveal(text) TO keldrin_reader;
GRANT EXECUTE ON FUNCTION keldrin.stockid_campaign_revealed(text, text) TO keldrin_reader;

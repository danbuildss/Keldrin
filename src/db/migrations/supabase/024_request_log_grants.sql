-- The API's reader login may append to the request log and read aggregates, only through these functions.
-- No role can read api_requests rows directly except the owner.
ALTER TABLE keldrin.api_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON keldrin.api_requests FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier;
REVOKE ALL ON SEQUENCE keldrin.api_requests_id_seq FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier;
ALTER FUNCTION keldrin.request_log(text, text, integer, integer, text, text, text, text, boolean) SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.request_log(text, text, integer, integer, text, text, text, text, boolean) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.request_log(text, text, integer, integer, text, text, text, text, boolean) TO keldrin_reader;
ALTER FUNCTION keldrin.usage_summary(integer, boolean) SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.usage_summary(integer, boolean) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.usage_summary(integer, boolean) TO keldrin_reader;

-- 037 added a 13-argument request_log and replaced usage_summary (CREATE OR REPLACE drops SECURITY DEFINER and its
-- search_path), so apply 024's settings to both. The reader still cannot read api_requests rows directly.
ALTER FUNCTION keldrin.request_log(text, text, integer, integer, text, text, text, text, boolean, text, text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.request_log(text, text, integer, integer, text, text, text, text, boolean, text, text, text, text) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.request_log(text, text, integer, integer, text, text, text, text, boolean, text, text, text, text) TO keldrin_reader;
ALTER FUNCTION keldrin.usage_summary(integer, boolean) SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.usage_summary(integer, boolean) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.usage_summary(integer, boolean) TO keldrin_reader;

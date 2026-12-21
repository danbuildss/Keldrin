-- Paste together with 038 in ONE run: 038's CREATE OR REPLACE drops SECURITY DEFINER from request_log, so logging
-- stops until these lines run. Every function also gets TimeZone = 'UTC', so days are UTC days.
-- 038: the daily totals table is readable and writable only through the security-definer functions; the reader may
-- call usage_all_time() (counts only). request_log (both) was replaced, so re-apply 024/043's settings.
ALTER TABLE keldrin.usage_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON keldrin.usage_daily FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier;
ALTER FUNCTION keldrin.usage_day(date) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.usage_day(date) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier;
ALTER FUNCTION keldrin.usage_rollup(integer) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.usage_rollup(integer) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier;
ALTER FUNCTION keldrin.usage_all_time() SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.usage_all_time() FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.usage_all_time() TO keldrin_reader;
ALTER FUNCTION keldrin.request_log(text, text, integer, integer, text, text, text, text, boolean) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.request_log(text, text, integer, integer, text, text, text, text, boolean) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.request_log(text, text, integer, integer, text, text, text, text, boolean) TO keldrin_reader;
ALTER FUNCTION keldrin.request_log(text, text, integer, integer, text, text, text, text, boolean, text, text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.request_log(text, text, integer, integer, text, text, text, text, boolean, text, text, text, text) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.request_log(text, text, integer, integer, text, text, text, text, boolean, text, text, text, text) TO keldrin_reader;
-- store every finished day now (backfill from the first logged day)
SELECT keldrin.usage_rollup(100000) AS days_stored_now;

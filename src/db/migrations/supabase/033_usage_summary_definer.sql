-- 028 replaced usage_summary; CREATE OR REPLACE drops SECURITY DEFINER and its search_path, so re-apply 024's settings.
ALTER FUNCTION keldrin.usage_summary(integer, boolean) SECURITY DEFINER SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.usage_summary(integer, boolean) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.usage_summary(integer, boolean) TO keldrin_reader;

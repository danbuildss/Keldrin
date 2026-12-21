-- 039: the reader may call usage_weekly() (counts only); weeks are UTC weeks.
ALTER FUNCTION keldrin.usage_weekly(integer) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.usage_weekly(integer) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.usage_weekly(integer) TO keldrin_reader;

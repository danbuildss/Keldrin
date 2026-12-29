-- 043: the reader may call usage_teams() (counts and self-declared names only); weeks are UTC weeks.
ALTER FUNCTION keldrin.usage_teams(integer, text[], boolean) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.usage_teams(integer, text[], boolean) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.usage_teams(integer, text[], boolean) TO keldrin_reader;

-- 043: the reader may call usage_teams() (counts and self-declared names only); weeks are UTC weeks.
ALTER FUNCTION keldrin.usage_teams(integer, text[]) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.usage_teams(integer, text[]) FROM PUBLIC, anon, authenticated, keldrin_writer, keldrin_verifier;
GRANT EXECUTE ON FUNCTION keldrin.usage_teams(integer, text[]) TO keldrin_reader;

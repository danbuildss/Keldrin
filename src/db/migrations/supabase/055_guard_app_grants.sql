-- keldrin app for Guard teams (049; founder approved 2027-01-02). Same least privilege as 051/053/054: the API login
-- only calls these definer functions; nobody gets new table access.
ALTER FUNCTION keldrin.guard_app_session(text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_app_session(text, text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_app_session(text, text, text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_keys_list(text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_keys_list(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_keys_list(text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_key_create(text, text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_key_create(text, text, text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_key_create(text, text, text, text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_key_revoke(text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_key_revoke(text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_key_revoke(text, text) TO keldrin_reader;

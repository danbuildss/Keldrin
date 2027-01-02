-- keldrin Guard instant test alerts (051). Only the API login calls these, for its own account's test deliveries.
ALTER FUNCTION keldrin.guard_test_claim(text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_test_claim(text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_test_claim(text, text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_test_result(text, text, boolean, integer, text, integer) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_test_result(text, text, boolean, integer, text, integer) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_test_result(text, text, boolean, integer, text, integer) TO keldrin_reader;

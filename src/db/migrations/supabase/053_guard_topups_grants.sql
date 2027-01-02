-- Guard USDC top-ups (047; founder approved 2027-01-02). Same least privilege as 051:
--  * nobody reads or writes guard_topup_links directly; the API login (keldrin_reader) only calls the definer
--    functions for links, claims, closes, credits and the health counts;
--  * the reconcile helper is internal; the admin list and the manual credit belong to keldrin_guard_admin alone.
REVOKE ALL ON keldrin.guard_topup_links FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
REVOKE ALL ON SEQUENCE keldrin.guard_topup_links_id_seq FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
ALTER TABLE keldrin.guard_topup_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON keldrin.guard_topup_dismissals FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
REVOKE ALL ON SEQUENCE keldrin.guard_topup_dismissals_id_seq FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
ALTER TABLE keldrin.guard_topup_dismissals ENABLE ROW LEVEL SECURITY;
ALTER FUNCTION keldrin.guard_topup_reconcile(text) SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.guard_topup_reconcile(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
-- the API login
ALTER FUNCTION keldrin.guard_topup_link_create(text, text, bigint) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_topup_link_create(text, text, bigint) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_topup_link_create(text, text, bigint) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_topup_claim(text, bigint, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_topup_claim(text, bigint, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_topup_claim(text, bigint, text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_topup_hold(text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_topup_hold(text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_topup_hold(text, text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_topup_credit(text, text, text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_topup_credit(text, text, text, text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_topup_credit(text, text, text, text, text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_topup_health(text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_topup_health(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_topup_health(text) TO keldrin_reader;
-- founder admin
ALTER FUNCTION keldrin.guard_admin_topups(text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_admin_topups(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_admin_topups(text) TO keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_admin_credit_paid(text, text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_admin_credit_paid(text, text, text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_admin_credit_paid(text, text, text, text) TO keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_admin_topup_dismiss(text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_admin_topup_dismiss(text, text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_admin_topup_dismiss(text, text, text) TO keldrin_guard_admin;

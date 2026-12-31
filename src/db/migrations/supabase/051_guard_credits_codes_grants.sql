-- Guard beta codes, logins and credits (045; founder approvals 2026-12-29 and 2026-12-31). Same least privilege as 050:
--  * nobody reads these tables directly: the API login (keldrin_reader) gets no table access, only the definer
--    functions below; the admin functions belong to keldrin_guard_admin alone.
--  * credit lots and spends are append-only for everyone (trigger in 045); the cleanup job never touches them.
REVOKE ALL ON keldrin.guard_beta_codes, keldrin.guard_logins, keldrin.guard_code_attempts, keldrin.guard_credit_lots, keldrin.guard_credit_spends FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
REVOKE ALL ON SEQUENCE keldrin.guard_beta_codes_id_seq, keldrin.guard_logins_id_seq, keldrin.guard_credit_lots_id_seq, keldrin.guard_credit_spends_id_seq FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
ALTER TABLE keldrin.guard_beta_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE keldrin.guard_logins ENABLE ROW LEVEL SECURITY;
ALTER TABLE keldrin.guard_code_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE keldrin.guard_credit_lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE keldrin.guard_credit_spends ENABLE ROW LEVEL SECURITY;
-- guard_cleanup (definer, owner) deletes a closed account 30 days later: its logins go with it (cascade), its used
-- codes keep their row without the account link (set null)
-- helpers: called only from inside the definer functions
ALTER FUNCTION keldrin.guard_credits_protect() SET search_path = keldrin, pg_temp;
ALTER FUNCTION keldrin.guard_credit_spend_check() SET search_path = keldrin, pg_temp;
ALTER FUNCTION keldrin.guard_usd(bigint) SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.guard_usd(bigint) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_credit_left(bigint) SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.guard_credit_left(bigint) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_credits_json(bigint, boolean) SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.guard_credits_json(bigint, boolean) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
-- charging: no role may call it yet (the monthly charge job comes with the G3 prices)
ALTER FUNCTION keldrin.guard_credit_charge(bigint, bigint, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_credit_charge(bigint, bigint, text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
-- the API login: customer credits, and the app's sign-in functions
ALTER FUNCTION keldrin.guard_credits_get(text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_credits_get(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_credits_get(text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_code_redeem(text, text, text, text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_code_redeem(text, text, text, text, text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_code_redeem(text, text, text, text, text, text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_login_account(text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_login_account(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_login_account(text) TO keldrin_reader;
-- founder admin: keldrin_guard_admin only
ALTER FUNCTION keldrin.guard_admin_code_create(text, text, text, text, bigint, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_admin_code_create(text, text, text, text, bigint, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_admin_code_create(text, text, text, text, bigint, text) TO keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_admin_code_revoke(text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_admin_code_revoke(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_admin_code_revoke(text) TO keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_admin_codes() SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_admin_codes() FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_admin_codes() TO keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_admin_credit_gift(text, text, bigint, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_admin_credit_gift(text, text, bigint, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_admin_credit_gift(text, text, bigint, text) TO keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_admin_credits(text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_admin_credits(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_admin_credits(text) TO keldrin_guard_admin;

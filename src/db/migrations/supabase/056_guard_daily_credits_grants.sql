-- keldrin Guard daily credits (050; founder decision 2027-01-02). Same least privilege as 051/053/054/055: the settings
-- table is private; the Guard job (writer) only calls guard_credits_daily; the founder's admin login only calls the two
-- admin functions; the API login gets no new access (it reads usage through guard_credits_json inside its functions).
REVOKE ALL ON keldrin.guard_settings FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
ALTER TABLE keldrin.guard_settings ENABLE ROW LEVEL SECURITY;
-- internal helpers: no one calls them directly
ALTER FUNCTION keldrin.guard_daily_price() SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.guard_daily_price() FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_stocks_watched(bigint) SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.guard_stocks_watched(bigint) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_credit_usage_json(bigint) SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.guard_credit_usage_json(bigint) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_credits_json(bigint, boolean) SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.guard_credits_json(bigint, boolean) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
-- the Guard job: the daily charge and credit state
ALTER FUNCTION keldrin.guard_credits_daily(date) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_credits_daily(date) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_credits_daily(date) TO keldrin_writer;
-- the founder's admin login
ALTER FUNCTION keldrin.guard_admin_daily_price_set(bigint) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_admin_daily_price_set(bigint) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_admin_daily_price_set(bigint) TO keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_admin_billing() SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_admin_billing() FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_admin_billing() TO keldrin_guard_admin;

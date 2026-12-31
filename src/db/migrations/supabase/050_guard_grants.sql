-- keldrin_guard_admin: the founder's Guard admin login (independent re-review 2026-12-29, G2 blocker). It can only run
-- the guard_admin_* functions: no table, no other function. NOLOGIN until the founder gives it a password; the website
-- reaches it as GUARD_ADMIN_DATABASE_URL. The website's API login (keldrin_reader) cannot run admin functions.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'keldrin_guard_admin') THEN CREATE ROLE keldrin_guard_admin NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA keldrin TO keldrin_guard_admin;
-- functions created later in this schema are not callable by everyone by default; each grants what it needs
ALTER DEFAULT PRIVILEGES IN SCHEMA keldrin REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER ROLE keldrin_guard_admin SET search_path = keldrin, public;
ALTER ROLE keldrin_guard_admin SET statement_timeout = '8s';
ALTER ROLE keldrin_guard_admin SET idle_in_transaction_session_timeout = '10s';
-- keldrin Guard (044, G1 founder-approved 2026-12-29). Least privilege:
--  * the API login (keldrin_reader) gets NO table access and no admin function. Every customer action goes through a SECURITY DEFINER
--    guard_* function that finds the account from the API key's fingerprint itself, so a caller can never name another
--    account. The admin functions belong to keldrin_guard_admin alone (called after the admin token check).
--  * the Guard job (keldrin_writer) reads watchlists/endpoints and writes state, events, inbox, deliveries and usage.
--    It can update only the columns it needs; nobody can update or delete an event (append-only trigger in 044).
--  * keldrin_verifier and the Supabase client roles get nothing.
REVOKE ALL ON keldrin.guard_accounts, keldrin.guard_api_keys, keldrin.guard_watchlists, keldrin.guard_endpoints, keldrin.guard_state, keldrin.guard_events, keldrin.guard_inbox, keldrin.guard_deliveries, keldrin.guard_usage, keldrin.guard_test_hook FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
REVOKE ALL ON SEQUENCE keldrin.guard_accounts_id_seq, keldrin.guard_api_keys_id_seq, keldrin.guard_deliveries_id_seq, keldrin.guard_endpoints_id_seq, keldrin.guard_events_id_seq, keldrin.guard_watchlists_id_seq, keldrin.guard_test_hook_id_seq FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
ALTER TABLE keldrin.guard_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE keldrin.guard_api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE keldrin.guard_watchlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE keldrin.guard_endpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE keldrin.guard_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE keldrin.guard_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE keldrin.guard_inbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE keldrin.guard_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE keldrin.guard_usage ENABLE ROW LEVEL SECURITY;
-- the Guard job (writer): RLS policies limited to the writer role
GRANT SELECT ON keldrin.guard_accounts, keldrin.guard_watchlists, keldrin.guard_endpoints, keldrin.guard_state, keldrin.guard_events, keldrin.guard_deliveries, keldrin.guard_usage TO keldrin_writer;
GRANT INSERT ON keldrin.guard_state, keldrin.guard_events, keldrin.guard_inbox, keldrin.guard_deliveries, keldrin.guard_usage TO keldrin_writer;
GRANT UPDATE (value, observed_at) ON keldrin.guard_state TO keldrin_writer;
GRANT UPDATE (status, attempts, last_status_code, last_error, last_latency_ms, next_attempt_at, delivered_at) ON keldrin.guard_deliveries TO keldrin_writer;
GRANT UPDATE (failing_since, active, disabled_reason) ON keldrin.guard_endpoints TO keldrin_writer;
GRANT UPDATE (events, deliveries) ON keldrin.guard_usage TO keldrin_writer;
GRANT USAGE ON SEQUENCE keldrin.guard_events_id_seq, keldrin.guard_deliveries_id_seq TO keldrin_writer;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['guard_accounts','guard_watchlists','guard_endpoints','guard_state','guard_events','guard_inbox','guard_deliveries','guard_usage'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='keldrin' AND tablename=t AND policyname='guard_job') THEN
      EXECUTE format('CREATE POLICY guard_job ON keldrin.%I FOR ALL TO keldrin_writer USING (true) WITH CHECK (true)', t);
    END IF;
  END LOOP;
END $$;
-- helpers: called only from inside the definer functions
ALTER FUNCTION keldrin.guard_account_of(text) SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.guard_account_of(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_limits(text) SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.guard_limits(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_endpoint_json(keldrin.guard_endpoints) SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.guard_endpoint_json(keldrin.guard_endpoints) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_watchlist_json(keldrin.guard_watchlists) SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.guard_watchlist_json(keldrin.guard_watchlists) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_events_protect() SET search_path = keldrin, pg_temp;
-- retention (founder-approved 2026-12-29): only the Guard job may run the cleanup; it is the only way rows are deleted
ALTER FUNCTION keldrin.guard_cleanup() SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_cleanup() FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_cleanup() TO keldrin_writer;
-- the API (reader): customer functions; admin functions: keldrin_guard_admin only
ALTER FUNCTION keldrin.guard_auth(text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_auth(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_auth(text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_delivery_replay(text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_delivery_replay(text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_delivery_replay(text, text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_endpoint_create(text, text, text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_endpoint_create(text, text, text, text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_endpoint_create(text, text, text, text, text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_endpoint_delete(text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_endpoint_delete(text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_endpoint_delete(text, text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_endpoint_set_active(text, text, boolean) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_endpoint_set_active(text, text, boolean) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_endpoint_set_active(text, text, boolean) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_endpoint_test(text, text, text, text, jsonb) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_endpoint_test(text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_endpoint_test(text, text, text, text, jsonb) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_endpoints_list(text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_endpoints_list(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_endpoints_list(text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_event_get(text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_event_get(text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_event_get(text, text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_events_list(text, text, text, timestamptz, text, integer) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_events_list(text, text, text, timestamptz, text, integer) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_events_list(text, text, text, timestamptz, text, integer) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_usage_get(text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_usage_get(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_usage_get(text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_watchlist_delete(text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_watchlist_delete(text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_watchlist_delete(text, text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_watchlist_put(text, text, text, text, text[], text[], jsonb, boolean) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_watchlist_put(text, text, text, text, text[], text[], jsonb, boolean) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_watchlist_put(text, text, text, text, text[], text[], jsonb, boolean) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_watchlists_list(text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_watchlists_list(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_watchlists_list(text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_admin_account_create(text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_admin_account_create(text, text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_admin_account_create(text, text, text) TO keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_admin_key_create(text, text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_admin_key_create(text, text, text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_admin_key_create(text, text, text, text) TO keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_admin_key_revoke(text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_admin_key_revoke(text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_admin_key_revoke(text, text) TO keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_admin_overview() SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_admin_overview() FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_admin_overview() TO keldrin_guard_admin;
ALTER FUNCTION keldrin.guard_admin_account_close(text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_admin_account_close(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_admin_account_close(text) TO keldrin_guard_admin;

-- keldrin's own test receiver (G2 plan, 2026-12-29): the API login may read the encrypted secret of a test endpoint only,
-- record what the receiver got, and read counts for /health. The table itself stays closed to every login.
ALTER TABLE keldrin.guard_test_hook ENABLE ROW LEVEL SECURITY;
ALTER FUNCTION keldrin.guard_test_hook_secret(text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_test_hook_secret(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_test_hook_secret(text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_test_hook_record(text, text, text, boolean, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_test_hook_record(text, text, text, boolean, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_test_hook_record(text, text, text, boolean, text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_test_hook_summary() SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_test_hook_summary() FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_test_hook_summary() TO keldrin_reader;
ALTER FUNCTION keldrin.guard_admin_test_setup(text, text, text, text, text, text[]) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_admin_test_setup(text, text, text, text, text, text[]) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_admin_test_setup(text, text, text, text, text, text[]) TO keldrin_guard_admin;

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
-- Telegram and Discord alerts (founder 2027-01-02): the link table is private; the API login only calls the functions
REVOKE ALL ON keldrin.guard_telegram_links FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
ALTER TABLE keldrin.guard_telegram_links ENABLE ROW LEVEL SECURITY;
ALTER FUNCTION keldrin.guard_channel_discord(text, text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_channel_discord(text, text, text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_channel_discord(text, text, text, text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_endpoint_types(text, text, text[]) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_endpoint_types(text, text, text[]) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_endpoint_types(text, text, text[]) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_telegram_link_create(text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_telegram_link_create(text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_telegram_link_create(text, text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_telegram_link_use(text, text, text, text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_telegram_link_use(text, text, text, text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_telegram_link_use(text, text, text, text, text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_endpoint_delete(text, text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_endpoint_delete(text, text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_endpoint_delete(text, text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_endpoint_json(keldrin.guard_endpoints) SET search_path = keldrin, pg_temp;
REVOKE ALL ON FUNCTION keldrin.guard_endpoint_json(keldrin.guard_endpoints) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;

-- replaced in 049 (app calls exempt from the daily limit; closing wipes Telegram details): settings and grants again
ALTER FUNCTION keldrin.guard_auth(text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_auth(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_auth(text) TO keldrin_reader;
ALTER FUNCTION keldrin.guard_admin_account_close(text) SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC';
REVOKE ALL ON FUNCTION keldrin.guard_admin_account_close(text) FROM PUBLIC, anon, authenticated, keldrin_reader, keldrin_writer, keldrin_verifier, keldrin_guard_admin;
GRANT EXECUTE ON FUNCTION keldrin.guard_admin_account_close(text) TO keldrin_guard_admin;

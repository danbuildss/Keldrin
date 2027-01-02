// Every SQL statement the Guard customer API runs. src/db/pg.ts allows exactly these through its write path (the API login is
// read-only by default; guard_auth counts the call and the customer functions save changes).
export const GUARD_SQL = {
  auth: "SELECT guard_auth($1) AS r",
  usage_get: "SELECT guard_usage_get($1) AS r",
  watchlists_list: "SELECT guard_watchlists_list($1) AS r",
  watchlist_create: "SELECT guard_watchlist_put($1, NULL, $2, $3, $4, $5, $6, $7) AS r",
  watchlist_replace: "SELECT guard_watchlist_put($1, $2, NULL, $3, $4, $5, $6, $7) AS r",
  watchlist_delete: "SELECT guard_watchlist_delete($1, $2) AS r",
  events_list: "SELECT guard_events_list($1, $2, $3, $4::timestamptz, $5, $6) AS r",
  event_get: "SELECT guard_event_get($1, $2) AS r",
  endpoints_list: "SELECT guard_endpoints_list($1) AS r",
  endpoint_create: "SELECT guard_endpoint_create($1, $2, $3, $4, $5) AS r",
  endpoint_delete: "SELECT guard_endpoint_delete($1, $2) AS r",
  endpoint_set_active: "SELECT guard_endpoint_set_active($1, $2, $3) AS r",
  endpoint_test: "SELECT guard_endpoint_test($1, $2, $3, $4, $5) AS r",
  test_claim: "SELECT guard_test_claim($1, $2) AS r",
  test_result: "SELECT guard_test_result($1, $2, $3, $4, $5, $6) AS r",
  delivery_replay: "SELECT guard_delivery_replay($1, $2) AS r",
  // keldrin's own test receiver (G2 plan, 2026-12-29)
  test_hook_secret: "SELECT guard_test_hook_secret($1) AS r",
  test_hook_record: "SELECT guard_test_hook_record($1, $2, $3, $4, $5) AS r",
  test_hook_summary: "SELECT guard_test_hook_summary() AS r",
  // credits and the app's sign-in (045; founder approvals 2026-12-29 and 2026-12-31)
  credits_get: "SELECT guard_credits_get($1) AS r",
  code_redeem: "SELECT guard_code_redeem($1, $2, $3, $4, $5, $6) AS r",
  login_account: "SELECT guard_login_account($1) AS r",
  // USDC top-ups (047; founder approved 2027-01-02)
  topup_link_create: "SELECT guard_topup_link_create($1, $2, $3) AS r",
  topup_claim: "SELECT guard_topup_claim($1, $2, $3) AS r",
  topup_hold: "SELECT guard_topup_hold($1, $2) AS r",
  topup_credit: "SELECT guard_topup_credit($1, $2, $3, $4, $5) AS r",
  topup_health: "SELECT guard_topup_health($1) AS r",
  wallet_add: "SELECT guard_wallet_add($1, $2) AS r",
  wallet_list: "SELECT guard_wallet_list($1) AS r",
  wallet_remove: "SELECT guard_wallet_remove($1, $2) AS r",
  wallet_credit: "SELECT guard_wallet_credit($1, $2, $3, $4, $5, $6) AS r",
  // the keldrin app (049; founder approved 2027-01-02)
  app_session: "SELECT guard_app_session($1, $2, $3) AS r",
  keys_list: "SELECT guard_keys_list($1) AS r",
  key_create: "SELECT guard_key_create($1, $2, $3, $4) AS r",
  key_revoke: "SELECT guard_key_revoke($1, $2) AS r",
  channel_discord: "SELECT guard_channel_discord($1, $2, $3, $4) AS r",
  endpoint_types: "SELECT guard_endpoint_types($1, $2, $3::text[]) AS r",
  telegram_link_create: "SELECT guard_telegram_link_create($1, $2) AS r",
  telegram_link_use: "SELECT guard_telegram_link_use($1, $2, $3, $4, $5) AS r",
} as const;
export const GUARD_SQL_SET: ReadonlySet<string> = new Set(Object.values(GUARD_SQL));

// The founder admin statements. They run only on the separate Guard admin login (src/guard/adminDb.ts), never on the
// website's API login (independent re-review 2026-12-29, G2 blocker).
export const GUARD_ADMIN_SQL = {
  admin_overview: "SELECT guard_admin_overview() AS r",
  admin_account_create: "SELECT guard_admin_account_create($1, $2, $3) AS r",
  admin_key_create: "SELECT guard_admin_key_create($1, $2, $3, $4) AS r",
  admin_key_revoke: "SELECT guard_admin_key_revoke($1, $2) AS r",
  admin_account_close: "SELECT guard_admin_account_close($1) AS r",
  admin_test_setup: "SELECT guard_admin_test_setup($1, $2, $3, $4, $5, $6) AS r",
  admin_code_create: "SELECT guard_admin_code_create($1, $2, $3, $4, $5, $6) AS r",
  admin_code_revoke: "SELECT guard_admin_code_revoke($1) AS r",
  admin_codes: "SELECT guard_admin_codes() AS r",
  admin_credit_gift: "SELECT guard_admin_credit_gift($1, $2, $3, $4) AS r",
  admin_credits: "SELECT guard_admin_credits($1) AS r",
  admin_topups: "SELECT guard_admin_topups($1) AS r",
  admin_topup_dismiss: "SELECT guard_admin_topup_dismiss($1, $2, $3) AS r",
  admin_credit_paid: "SELECT guard_admin_credit_paid($1, $2, $3, $4) AS r",
  admin_billing: "SELECT guard_admin_billing() AS r",
  admin_daily_price_set: "SELECT guard_admin_daily_price_set($1) AS r",
} as const;
export const GUARD_ADMIN_SQL_SET: ReadonlySet<string> = new Set(Object.values(GUARD_ADMIN_SQL));

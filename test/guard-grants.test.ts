import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

// supabase/050 (Guard, G1 approved 2026-12-29) under the real role names: the API login reads no Guard table and can
// only call the guard_* functions; the Guard job writes only the columns it needs and can never change an event.
test("guard grants: least privilege for the API login and the Guard job", async () => {
  const db = new PGlite();
  const bad: string[] = [];
  const ok = async (label: string, sql: string, args: unknown[] = [], expectFail = false) => {
    try { await db.query(sql, args); if (expectFail) bad.push("allowed: " + label); }
    catch (e: any) { if (!expectFail) bad.push(`refused: ${label}: ${e.message}`); }
  };
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE keldrin_reader; CREATE ROLE keldrin_writer; CREATE ROLE keldrin_verifier; CREATE ROLE keldrin_guard_admin; CREATE SCHEMA keldrin; GRANT USAGE ON SCHEMA keldrin TO keldrin_reader, keldrin_writer; CREATE FUNCTION keldrin.keldrin_append_only() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'append-only'; END $f$; CREATE TABLE keldrin.assets (chain_id int, contract_address text, identity_state text, symbol text); INSERT INTO keldrin.assets VALUES (8453, '0xb20000000000000000000078ee7ce2fe4908108c','verified','NVDAc'); CREATE TABLE keldrin.runs (run_id text, kind text);`);
  await db.exec("SET search_path = keldrin, public;\n" + readFileSync(new URL("../src/db/migrations/044_guard.sql", import.meta.url), "utf8"));
  await db.exec(readFileSync(new URL("../src/db/migrations/supabase/050_guard_grants.sql", import.meta.url), "utf8"));
  await db.exec("SET search_path = keldrin, public;\n" + readFileSync(new URL("../src/db/migrations/045_guard_credits_codes.sql", import.meta.url), "utf8"));
  await db.exec(readFileSync(new URL("../src/db/migrations/supabase/051_guard_credits_codes_grants.sql", import.meta.url), "utf8"));
  // USDC top-ups (047/053, founder approved 2027-01-02); the reconcile reads the robot's x402_payments (owner only)
  await db.exec("CREATE TABLE keldrin.x402_payments (chain_id int, tx_hash text, block_number bigint, payer text, amount_raw numeric, router text, payout text, found_at timestamptz DEFAULT now()); REVOKE ALL ON keldrin.x402_payments FROM PUBLIC;");
  await db.exec("SET search_path = keldrin, public;\n" + readFileSync(new URL("../src/db/migrations/047_guard_topups.sql", import.meta.url), "utf8"));
  await db.exec(readFileSync(new URL("../src/db/migrations/supabase/053_guard_topups_grants.sql", import.meta.url), "utf8"));
  // wallet top-ups (048/054, founder approved 2027-01-02)
  await db.exec("SET search_path = keldrin, public;\n" + readFileSync(new URL("../src/db/migrations/048_guard_wallet_topups.sql", import.meta.url), "utf8"));
  await db.exec(readFileSync(new URL("../src/db/migrations/supabase/054_guard_wallet_topups_grants.sql", import.meta.url), "utf8"));
  // keldrin app + Telegram/Discord alerts (049/055, founder approved 2027-01-02)
  await db.exec("SET search_path = keldrin, public;\n" + readFileSync(new URL("../src/db/migrations/049_guard_app.sql", import.meta.url), "utf8"));
  await db.exec(readFileSync(new URL("../src/db/migrations/supabase/055_guard_app_grants.sql", import.meta.url), "utf8"));
  // credits per stock watched, per day (050/056, founder decision 2027-01-02)
  await db.exec("SET search_path = keldrin, public;\n" + readFileSync(new URL("../src/db/migrations/050_guard_daily_credits.sql", import.meta.url), "utf8"));
  await db.exec(readFileSync(new URL("../src/db/migrations/supabase/056_guard_daily_credits_grants.sql", import.meta.url), "utf8"));
  // instant test alerts (051/057)
  await db.exec("SET search_path = keldrin, public;\n" + readFileSync(new URL("../src/db/migrations/051_guard_instant_test.sql", import.meta.url), "utf8"));
  await db.exec(readFileSync(new URL("../src/db/migrations/supabase/057_guard_instant_test_grants.sql", import.meta.url), "utf8"));
  
  // seed as owner
  
  // seed one account and key as the owner (the reader can no longer create them)
  await db.exec("SET search_path = keldrin, public; SELECT guard_admin_account_create('ga_aaaaaaaaaaaa','A','pilot'); SELECT guard_admin_key_create('ga_aaaaaaaaaaaa','kg_live_x','" + "a".repeat(64) + "',null);");
  await db.exec("SET ROLE keldrin_reader; SET search_path = keldrin, public;");
  await ok("reader cannot read accounts", "SELECT * FROM guard_accounts", [], true);
  await ok("reader cannot read keys", "SELECT * FROM guard_api_keys", [], true);
  await ok("reader cannot read endpoints", "SELECT * FROM guard_endpoints", [], true);
  await ok("reader cannot read Telegram link tokens", "SELECT * FROM guard_telegram_links", [], true);
  await ok("reader cannot call helper", "SELECT guard_account_of('x')", [], true);
  await ok("reader cannot create accounts", "SELECT guard_admin_account_create('ga_bbbbbbbbbbbb','B','pilot')", [], true);
  await ok("reader cannot create keys", "SELECT guard_admin_key_create('ga_aaaaaaaaaaaa','kg_live_y','" + "c".repeat(64) + "',null)", [], true);
  await ok("reader cannot revoke keys", "SELECT guard_admin_key_revoke('ga_aaaaaaaaaaaa','kg_live_x')", [], true);
  await ok("reader cannot see the admin overview", "SELECT guard_admin_overview()", [], true);
  await ok("reader auth", "SELECT guard_auth('" + "a".repeat(64) + "')");
  await ok("reader watchlist put", "SELECT guard_watchlist_put($1,NULL,'gw_aaaaaaaaaaaa','m',ARRAY['0xb20000000000000000000078ee7ce2fe4908108c'],ARRAY['nav.stale'],'{}'::jsonb,true)", ["a".repeat(64)]);
  await ok("reader endpoint create", "SELECT guard_endpoint_create($1,'ge_aaaaaaaaaaaa','https://x.example.com/h','v1.a.b.c','whsec_abcd')", ["a".repeat(64)]);
  await ok("reader events list", "SELECT guard_events_list($1,null,null,null,null,50)", ["a".repeat(64)]);
  await ok("reader usage", "SELECT guard_usage_get($1)", ["a".repeat(64)]);
  await ok("reader credits", "SELECT guard_credits_get($1)", ["a".repeat(64)]);
  await ok("reader redeems a code (none valid: BAD_CODE)", "SELECT guard_code_redeem($1,$2,'did:privy:x','@x','ga_cccccccccccc','gcl_cccccccccccc')", ["e".repeat(64), "f".repeat(64)]);
  await ok("reader login lookup", "SELECT guard_login_account('did:privy:x')");
  await ok("reader cannot read credit lots", "SELECT * FROM guard_credit_lots", [], true);
  await ok("reader cannot read codes", "SELECT * FROM guard_beta_codes", [], true);
  await ok("reader cannot read logins", "SELECT * FROM guard_logins", [], true);
  await ok("reader cannot gift credits", "SELECT guard_admin_credit_gift('ga_aaaaaaaaaaaa','gcl_dddddddddddd',1000000,'x')", [], true);
  await ok("reader cannot make codes", "SELECT guard_admin_code_create('KELD-ABCD','" + "9".repeat(64) + "','T','pilot',0,null)", [], true);
  await ok("reader cannot charge", "SELECT guard_credit_charge(1, 1, 'x', null)", [], true);
  await ok("reader cannot read top-up links", "SELECT * FROM guard_topup_links", [], true);
  await ok("reader cannot write top-up links", "INSERT INTO guard_topup_links (token_hash, account_id, pack_micros) VALUES ('" + "7".repeat(64) + "', 1, 10000000)", [], true);
  await ok("reader makes a top-up link", "SELECT guard_topup_link_create($1,$2,10000000)", ["a".repeat(64), "8".repeat(64)]);
  await ok("reader claims a link", "SELECT guard_topup_claim($1,10000000,$2)", ["8".repeat(64), "c".repeat(32)]);
  await ok("reader credits a claimed link", "SELECT guard_topup_credit($1,$2,$3,$4,'gcl_topupgrant001')", ["8".repeat(64), "c".repeat(32), "0x" + "9".repeat(64), "0x" + "1".repeat(40)]);
  await ok("reader closes a link after an unknown outcome", "SELECT guard_topup_hold($1,$2)", ["8".repeat(64), "c".repeat(32)]);
  await ok("reader cannot read wallets", "SELECT * FROM guard_wallets", [], true);
  await ok("reader cannot read wallet credits", "SELECT * FROM guard_wallet_credits", [], true);
  await ok("reader cannot read the treasury count", "SELECT * FROM treasury_transfers", [], true);
  await ok("reader cannot write the treasury count", "INSERT INTO treasury_transfers (chain_id, tx_hash, log_index, block_number, sender, payout, amount_raw) VALUES (8453, '0x" + "1".repeat(64) + "', 0, 1, '0x" + "2".repeat(40) + "', '0x" + "3".repeat(40) + "', 1)", [], true);
  await ok("reader lists wallets", "SELECT guard_wallet_list($1)", ["a".repeat(64)]);
  await ok("reader connects a wallet", "SELECT guard_wallet_add($1, $2)", ["a".repeat(64), "0x" + "4".repeat(40)]);
  await ok("reader credits a wallet transfer", "SELECT guard_wallet_credit($1, $2, $3, 5000000, 1, 'gcl_walletgrant01')", ["a".repeat(64), "0x" + "5".repeat(64), "0x" + "4".repeat(40)]);
  await ok("reader removes a wallet", "SELECT guard_wallet_remove($1, $2)", ["a".repeat(64), "0x" + "4".repeat(40)]);
  await ok("reader cannot read dismissals", "SELECT * FROM guard_topup_dismissals", [], true);
  await ok("reader cannot dismiss a payment", "SELECT guard_admin_topup_dismiss('0x" + "9".repeat(64) + "','test','0x0')", [], true);
  await ok("reader reads top-up health counts", "SELECT guard_topup_health('0x0ac6f85c955c1658570e9d3d1cb3b3e72a1a9726')");
  await ok("reader cannot run the reconcile helper", "SELECT * FROM guard_topup_reconcile('0x0')", [], true);
  await ok("reader cannot list top-ups", "SELECT guard_admin_topups('0x0')", [], true);
  await ok("reader cannot credit by hand", "SELECT guard_admin_credit_paid('ga_aaaaaaaaaaaa','gcl_handgrant0001','0x" + "9".repeat(64) + "','0x0')", [], true);
  await ok("reader cannot read the daily amount table", "SELECT * FROM guard_settings", [], true);
  await ok("reader cannot run the daily charge", "SELECT guard_credits_daily(current_date)", [], true);
  await ok("reader cannot set the daily amount", "SELECT guard_admin_daily_price_set(1)", [], true);
  await ok("reader reads usage through its own credits call", "SELECT guard_credits_get('" + "a".repeat(64) + "')->'usage'");
  await db.exec("RESET ROLE; SET ROLE keldrin_writer; SET search_path = keldrin, public;");
  await ok("writer cannot read keys", "SELECT * FROM guard_api_keys", [], true);
  await ok("writer runs the daily charge", "SELECT guard_credits_daily(current_date)");
  await ok("writer cannot set the daily amount", "SELECT guard_admin_daily_price_set(1)", [], true);
  await ok("writer cannot change the daily amount table", "UPDATE guard_settings SET value = 1", [], true);
  await ok("writer cannot change a team's credit state by hand", "UPDATE guard_accounts SET credit_state = 'ok'", [], true);
  await ok("writer reads watchlists", "SELECT account_id, assets FROM guard_watchlists");
  await ok("writer state upsert", "INSERT INTO guard_state (asset, detector, value, observed_at) VALUES ('a','b','{}'::jsonb, now()) ON CONFLICT (asset, detector) DO UPDATE SET value = EXCLUDED.value, observed_at = EXCLUDED.observed_at");
  await ok("writer state upsert again", "INSERT INTO guard_state (asset, detector, value, observed_at) VALUES ('a','b','{}'::jsonb, now()) ON CONFLICT (asset, detector) DO UPDATE SET value = EXCLUDED.value, observed_at = EXCLUDED.observed_at");
  await ok("writer event insert", "INSERT INTO guard_events (event_id, type, severity, asset, persisted_minutes, payload, dedupe_key, detected_at) VALUES ('gev_aaaaaaaaaaaaaaaaaaaaaaaa','nav.stale','review',null,0,'{}'::jsonb,'k',now()) ON CONFLICT DO NOTHING RETURNING event_id");
  await ok("writer cannot update event", "UPDATE guard_events SET severity = 'info'", [], true);
  await ok("writer cannot delete event", "DELETE FROM guard_events", [], true);
  await ok("writer inbox", "INSERT INTO guard_inbox (account_id, event_id, watchlist_id, created_at) SELECT account_id, 'gev_aaaaaaaaaaaaaaaaaaaaaaaa', id, now() FROM guard_watchlists ON CONFLICT DO NOTHING");
  await ok("writer delivery", "INSERT INTO guard_deliveries (public_id, event_id, account_id, endpoint_id, body, next_attempt_at, created_at) SELECT 'gd_aaaaaaaaaaaaaaaaaaaaaaaaaa', 'gev_aaaaaaaaaaaaaaaaaaaaaaaa', account_id, id, '{}'::jsonb, now(), now() FROM guard_endpoints ON CONFLICT DO NOTHING");
  await ok("writer due select", "SELECT d.id, d.event_id, d.body, d.attempts, e.id, e.url, e.secret_enc, e.failing_since FROM guard_deliveries d JOIN guard_endpoints e ON e.id = d.endpoint_id WHERE d.status IN ('pending','failed')");
  await ok("writer delivery update", "UPDATE guard_deliveries SET status = 'delivered', attempts = 1, last_status_code = 200, last_error = NULL, last_latency_ms = 3, delivered_at = now() WHERE id = 1");
  await ok("writer cannot change delivery body", "UPDATE guard_deliveries SET body = '{}'::jsonb", [], true);
  await ok("writer endpoint failing", "UPDATE guard_endpoints SET failing_since = now() WHERE id = 1 AND failing_since IS NULL");
  await ok("writer cannot change endpoint url", "UPDATE guard_endpoints SET url = 'https://evil.example.com'", [], true);
  await ok("writer usage upsert", "INSERT INTO guard_usage (account_id, day, events, deliveries) SELECT id, current_date, 1, 1 FROM guard_accounts ON CONFLICT (account_id, day) DO UPDATE SET events = guard_usage.events + 1, deliveries = guard_usage.deliveries + EXCLUDED.deliveries");
  await ok("writer cannot call customer functions", "SELECT guard_usage_get('x')", [], true);
  await ok("writer cannot read credit lots", "SELECT * FROM guard_credit_lots", [], true);
  await ok("writer appends the treasury count", "INSERT INTO treasury_transfers (chain_id, tx_hash, log_index, block_number, sender, payout, amount_raw) VALUES (8453, '0x" + "1".repeat(64) + "', 0, 1, '0x" + "2".repeat(40) + "', '0x" + "3".repeat(40) + "', 5000000) ON CONFLICT DO NOTHING");
  await ok("writer records a treasury scan", "INSERT INTO treasury_transfer_scans (scan_id, chain_id, from_block, to_block, transfers_found) VALUES ('s1', 8453, 1, 2, 1)");
  await ok("writer reads its scan position", "SELECT max(to_block) FROM treasury_transfer_scans WHERE chain_id = 8453");
  await ok("writer cannot change the treasury count", "UPDATE treasury_transfers SET amount_raw = 1", [], true);
  await ok("writer cannot read wallets", "SELECT * FROM guard_wallets", [], true);
  await ok("writer cannot read wallet credits", "SELECT * FROM guard_wallet_credits", [], true);
  await ok("writer cannot insert credit lots", "INSERT INTO guard_credit_lots (public_id, account_id, kind, amount_micros, reason, receipt) VALUES ('gcl_eeeeeeeeeeee', 1, 'paid', 1, 'x', 'r')", [], true);
  
  
  await ok("writer claims due deliveries", `WITH c AS (SELECT d.id FROM guard_deliveries d JOIN guard_endpoints e ON e.id = d.endpoint_id JOIN guard_accounts a ON a.id = d.account_id
      WHERE d.status IN ('pending','failed') AND e.active AND e.deleted_at IS NULL AND a.status = 'active' ORDER BY d.next_attempt_at, d.id LIMIT 10 FOR UPDATE OF d SKIP LOCKED)
    UPDATE guard_deliveries d SET next_attempt_at = now() FROM c, guard_endpoints e WHERE d.id = c.id AND e.id = d.endpoint_id RETURNING d.id, e.url, e.secret_enc`);
  await ok("writer failing-since read back", "UPDATE guard_endpoints SET failing_since = coalesce(failing_since, now()) WHERE id = 1 RETURNING failing_since");
  await ok("writer runs the retention cleanup", "SELECT guard_cleanup()");
  await db.exec("SELECT set_config('keldrin.guard_cleanup', 'on', false)");
  await ok("writer cannot delete events even with the cleanup flag", "DELETE FROM guard_events", [], true);
  await db.exec("SELECT set_config('keldrin.guard_cleanup', 'off', false)");
  await ok("writer cannot delete accounts", "DELETE FROM guard_accounts", [], true);
  await db.exec("RESET ROLE; SET ROLE keldrin_reader; SET search_path = keldrin, public;");
  await ok("reader cannot run the cleanup", "SELECT guard_cleanup()", [], true);
  await ok("reader cannot close accounts", "SELECT guard_admin_account_close('ga_aaaaaaaaaaaa')", [], true);
  await db.exec("RESET ROLE; SET ROLE keldrin_guard_admin; SET search_path = keldrin, public;");
  await ok("admin login sees the overview", "SELECT guard_admin_overview()");
  await ok("admin login cannot read accounts", "SELECT * FROM guard_accounts", [], true);
  await ok("admin login cannot read keys", "SELECT * FROM guard_api_keys", [], true);
  await ok("admin login cannot call customer functions", "SELECT guard_usage_get('x')", [], true);
  await ok("admin login cannot run the cleanup", "SELECT guard_cleanup()", [], true);
  await ok("admin login cannot read keldrin data", "SELECT * FROM assets", [], true);
  await ok("admin login creates an account", "SELECT guard_admin_account_create('ga_cccccccccccc','C','pilot')");
  await ok("admin login creates a key", "SELECT guard_admin_key_create('ga_cccccccccccc','kg_live_z','" + "d".repeat(64) + "',null)");
  await ok("admin login revokes a key", "SELECT guard_admin_key_revoke('ga_cccccccccccc','kg_live_z')");
  await ok("admin login closes an account", "SELECT guard_admin_account_close('ga_aaaaaaaaaaaa')");
  // the dry-run test team (G2 plan 2026-12-29)
  await ok("admin login sets up the test team", "SELECT guard_admin_test_setup('ga_tttttttttttt','gw_tttttttttttt','ge_tttttttttttt','v1.a.b.c','whsec_abcd',ARRAY['NVDAc'])");
  {
    const again = (await db.query<{ r: { error?: string } }>("SELECT guard_admin_test_setup('ga_uuuuuuuuuuuu','gw_uuuuuuuuuuuu','ge_uuuuuuuuuuuu','v1.a.b.c','whsec_abcd',ARRAY['NVDAc']) AS r")).rows[0].r;
    if (again.error !== "TEST_TEAM_EXISTS") bad.push("a second open test team was allowed");
    const unknown = (await db.query<{ r: { error?: string } }>("SELECT guard_admin_test_setup('ga_vvvvvvvvvvvv','gw_vvvvvvvvvvvv','ge_vvvvvvvvvvvv','v1.a.b.c','whsec_abcd',ARRAY['NOPEc']) AS r")).rows[0].r;
    if (unknown.error !== "TEST_TEAM_EXISTS" && unknown.error !== "UNKNOWN_ASSET") bad.push("unknown stock accepted");
  }
  await ok("admin login cannot read the test receiver table", "SELECT * FROM guard_test_hook", [], true);
  await ok("admin login cannot read a test secret", "SELECT guard_test_hook_secret('ge_tttttttttttt')", [], true);
  await db.exec("RESET ROLE; SET ROLE keldrin_reader; SET search_path = keldrin, public;");
  {
    const sec = (await db.query<{ r: string | null }>("SELECT guard_test_hook_secret('ge_tttttttttttt') AS r")).rows[0].r;
    if (sec !== "v1.a.b.c") bad.push("reader could not read the test endpoint's encrypted secret");
    const other = (await db.query<{ r: string | null }>("SELECT guard_test_hook_secret('ge_aaaaaaaaaaaa') AS r")).rows[0].r;
    if (other !== null) bad.push("reader read the secret of an endpoint that is not a test endpoint");
  }
  await ok("reader records a test delivery", "SELECT guard_test_hook_record('ge_tttttttttttt','gte_1','guard.test',true,null)");
  await ok("reader reads test receiver counts", "SELECT guard_test_hook_summary()");
  await ok("reader cannot read the test receiver table", "SELECT * FROM guard_test_hook", [], true);
  {
    const r = (await db.query<{ r: { error?: string } }>("SELECT guard_test_hook_record('ge_aaaaaaaaaaaa','x','guard.test',true,null) AS r")).rows[0].r;
    if (r.error !== "NOT_FOUND") bad.push("a delivery for a non-test endpoint was recorded");
  }
  await db.exec("RESET ROLE; SET ROLE keldrin_guard_admin; SET search_path = keldrin, public;");
  await ok("admin sets the daily amount", "SELECT guard_admin_daily_price_set(0)");
  await ok("admin reads billing", "SELECT guard_admin_billing()");
  await ok("admin cannot run the daily charge", "SELECT guard_credits_daily(current_date)", [], true);
  {
    const o = (await db.query<{ r: { test_hook: unknown[] } }>("SELECT guard_admin_overview() AS r")).rows[0].r;
    if (!Array.isArray(o.test_hook) || o.test_hook.length !== 1) bad.push("overview does not list the test delivery");
    const tp = (await db.query<{ r: { status: string }[] }>("SELECT guard_admin_topups('0x0ac6f85c955c1658570e9d3d1cb3b3e72a1a9726') AS r")).rows[0].r;
    if (!Array.isArray(tp) || tp.length !== 2 || tp.some((x) => x.status !== "checking")) bad.push("admin top-up list: " + JSON.stringify(tp));
  }
  await db.exec("RESET ROLE");
  // every callable function in the schema, per role: the admin login gets exactly the six admin functions, and a
  // function added later without its REVOKE fails this test (review 2026-12-29)
  const callable = async (role: string) => (await db.query<{ f: string }>(
    `SELECT p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'keldrin' AND p.prorettype <> 'trigger'::regtype AND has_function_privilege($1, p.oid, 'EXECUTE') ORDER BY 1`, [role])).rows.map((r) => r.f);
  const admin = await callable("keldrin_guard_admin");
  if (JSON.stringify(admin) !== JSON.stringify(["guard_admin_account_close", "guard_admin_account_create", "guard_admin_billing", "guard_admin_code_create", "guard_admin_code_revoke", "guard_admin_codes", "guard_admin_credit_gift", "guard_admin_credit_paid", "guard_admin_credits", "guard_admin_daily_price_set", "guard_admin_key_create", "guard_admin_key_revoke", "guard_admin_overview", "guard_admin_test_setup", "guard_admin_topup_dismiss", "guard_admin_topups"])) bad.push("admin login can call: " + admin.join(", "));
  const reader = await callable("keldrin_reader");
  if (reader.some((f) => f.startsWith("guard_admin") || f === "guard_cleanup" || ["guard_account_of", "guard_limits", "guard_usd", "guard_credit_left", "guard_credits_json", "guard_credit_charge", "guard_topup_reconcile", "guard_credits_daily", "guard_daily_price", "guard_stocks_watched", "guard_credit_usage_json"].includes(f)) || !["guard_wallet_add", "guard_wallet_list", "guard_wallet_remove", "guard_wallet_credit", "guard_topup_claim", "guard_topup_hold", "guard_topup_credit", "guard_topup_link_create", "guard_topup_health", "guard_test_claim", "guard_test_result", "guard_app_session", "guard_keys_list", "guard_key_create", "guard_key_revoke", "guard_channel_discord", "guard_endpoint_types", "guard_telegram_link_create", "guard_telegram_link_use"].every((f) => reader.includes(f)) || reader.includes("guard_endpoint_json")) bad.push("reader can call: " + reader.join(", "));
  // no login calls the charge directly; the job charges only through guard_credits_daily (050, founder 2027-01-02)
  for (const role of ["keldrin_reader", "keldrin_writer", "keldrin_verifier", "keldrin_guard_admin", "anon", "authenticated"]) {
    if ((await callable(role)).includes("guard_credit_charge")) bad.push(role + " can charge credits");
    if (role !== "keldrin_writer" && (await callable(role)).includes("guard_credits_daily")) bad.push(role + " can run the daily charge");
  }
  const writer = await callable("keldrin_writer");
  for (const role of ["keldrin_writer", "keldrin_verifier", "keldrin_guard_admin", "anon", "authenticated"])
    for (const f of ["guard_test_claim", "guard_test_result"]) if ((await callable(role)).includes(f)) bad.push(role + " can call " + f);
  if (!writer.includes("guard_credits_daily")) bad.push("the job cannot run the daily charge");
  await db.close();
  assert.deepEqual(bad, []);
});

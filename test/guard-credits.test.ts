import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { openDb } from "../src/db/db.ts";
import { handle } from "../src/api/server.ts";
import { guardConfig, keyHash, newBetaCode, normaliseBetaCode } from "../src/guard/crypto.ts";
import { usdMicros } from "../src/guard/api.ts";

// Guard beta codes and credits (045; app plan decision C 2026-12-29; credits rules approved 2026-12-31)
const ENV = { GUARD_KEY_PEPPER: "p".repeat(40), GUARD_SECRET_KEY: Buffer.alloc(32, 7).toString("base64") };
const ADMIN = "a".repeat(32);
const WHO = "b".repeat(64), WHO2 = "c".repeat(64);

async function setup() {
  const db = await openDb();
  const prev = { ...process.env };
  Object.assign(process.env, ENV, { KELDRIN_ADMIN_TOKEN: ADMIN });
  const srv = createServer((q, s) => void handle(db, q, s));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, key: string | null, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: (await r.json()) as any };
  };
  const admin = (body: unknown) => call("POST", "/v1/internal/guard", ADMIN, body);
  const q = async (sql: string, args: unknown[] = []) => (await db.query<{ r: any }>(sql, args)).rows[0]?.r;
  const done = async () => { srv.close(); for (const k of ["GUARD_KEY_PEPPER", "GUARD_SECRET_KEY", "KELDRIN_ADMIN_TOKEN"]) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; } await db.close(); };
  const cfg = guardConfig(ENV)!;
  const redeem = (code: string, who = WHO, user = "did:privy:alice", n = 1) =>
    q("SELECT guard_code_redeem($1,$2,$3,$4,$5,$6) AS r", [keyHash(cfg, normaliseBetaCode(code) ?? code), who, user, "@alice", `ga_redeem${String(n).padStart(8, "0")}`, `gcl_redeem${String(n).padStart(8, "0")}`]);
  return { db, call, admin, q, done, redeem };
}

test("beta code format: no look-alike characters, normalised from what people type", () => {
  for (let i = 0; i < 200; i++) {
    const c = newBetaCode();
    assert.match(c.code, /^KELD-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
    assert.equal(c.prefix, c.code.slice(0, 9));
    assert.equal(normaliseBetaCode(c.code.toLowerCase().replace(/-/g, " ")), c.code);
  }
  assert.equal(normaliseBetaCode("KELD-0000-0000-0000"), null, "0 is not in the alphabet");
  assert.equal(normaliseBetaCode("KELD-ABCD-EFGH"), null);
  assert.equal(normaliseBetaCode(42), null);
});

test("usd amounts: at most 2 decimals, above 0, under the cap", () => {
  assert.equal(usdMicros(25, 1000), 25_000_000);
  assert.equal(usdMicros("12.5", 1000), 12_500_000);
  assert.equal(usdMicros("0.01", 1000), 10_000);
  for (const bad of [0, "0", -5, "1.234", "1e3", "abc", 1001, "", null, NaN]) assert.equal(usdMicros(bad, 1000), null, String(bad));
  assert.equal(usdMicros(0, 1000, true), 0);
});

test("beta codes: shown once, single use, makes the team with its gift; wrong codes are limited", async () => {
  const t = await setup();
  try {
    assert.equal((await t.call("POST", "/v1/internal/guard", "wrong", { action: "create_code", team: "Othelio" })).status, 401);
    assert.equal((await t.admin({ action: "create_code", team: "" })).status, 400);
    assert.equal((await t.admin({ action: "create_code", team: "X", gift_usd: 5000 })).status, 400, "gift over the typo cap");
    const c = await t.admin({ action: "create_code", team: "Othelio", gift_usd: 25, note: "pilot from the 31 Dec call" });
    assert.equal(c.status, 201);
    assert.equal(c.json.meta.code_shown_once, true);
    const code: string = c.json.data.code;
    assert.equal(c.json.data.prefix, code.slice(0, 9));
    assert.equal(c.json.data.gift_usd, "25.00");
    // the code itself is never stored
    const stored = (await t.db.query<{ s: string }>("SELECT row_to_json(c)::text AS s FROM guard_beta_codes c")).rows[0].s;
    assert.ok(!stored.includes(code.slice(10)), "only the fingerprint and the prefix are stored");
    const list = await t.admin({ action: "list_codes" });
    assert.equal(list.json.data[0].status, "open");
    assert.equal(list.json.data[0].code, undefined);

    const r = await t.redeem(code.toLowerCase());
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(r.ok.name, "Othelio");
    assert.equal(r.ok.plan, "pilot");
    assert.equal(r.ok.credits.balance_usd, "25.00");
    assert.equal(r.ok.credits.gift_usd, "25.00");
    assert.equal((await t.q("SELECT guard_login_account('did:privy:alice') AS r")).name, "Othelio");
    // single use, and one team per login
    assert.equal((await t.redeem(code, WHO2, "did:privy:bob", 2)).error, "BAD_CODE");
    assert.equal((await t.redeem(code, WHO, "did:privy:alice", 3)).error, "ALREADY_MEMBER");
    assert.equal((await t.admin({ action: "list_codes" })).json.data[0].status, "used");
    assert.equal((await t.admin({ action: "revoke_code", prefix: code.slice(0, 9) })).status, 404, "a used code cannot be revoked");

    // revoked and expired codes answer the same as unknown ones
    const c2 = (await t.admin({ action: "create_code", team: "Two" })).json.data;
    assert.equal((await t.admin({ action: "revoke_code", prefix: c2.prefix })).status, 200);
    const r2 = await t.redeem(c2.code, WHO2, "did:privy:bob", 4);
    assert.equal(r2.error, "BAD_CODE");
    const c3 = (await t.admin({ action: "create_code", team: "Three" })).json.data;
    await t.db.query("UPDATE guard_beta_codes SET expires_at = now() - interval '1 second' WHERE prefix = $1", [c3.prefix]);
    assert.equal((await t.redeem(c3.code, WHO2, "did:privy:bob", 5)).error, "BAD_CODE");
    assert.equal((await t.admin({ action: "list_codes" })).json.data.find((x: any) => x.prefix === c3.prefix).status, "expired");

    // 5 wrong codes an hour per login, then even a right code waits
    const good = (await t.admin({ action: "create_code", team: "Four" })).json.data;
    const who3 = "d".repeat(64);
    for (let i = 0; i < 5; i++) assert.equal((await t.redeem("KELD-2222-2222-2222", who3, "did:privy:carol", 10 + i)).error, "BAD_CODE");
    assert.equal((await t.redeem(good.code, who3, "did:privy:carol", 20)).error, "RATE_LIMITED");
    await t.db.query("UPDATE guard_code_attempts SET window_start = now() - interval '61 minutes' WHERE who = $1", [who3]);
    assert.ok((await t.redeem(good.code, who3, "did:privy:carol", 21)).ok, "the limit resets after the hour");
    assert.equal((await t.q("SELECT count(*)::int AS r FROM guard_code_attempts WHERE who = $1", [who3])), 0, "a right code clears the count");
    // a code without a gift makes a team with no credits
    assert.equal((await t.q("SELECT guard_login_account('did:privy:carol') AS r")).name, "Four");
  } finally { await t.done(); }
});

test("credits: gifts first, then paid; all or nothing; append-only; one charge per ref", async () => {
  const t = await setup();
  try {
    const a = (await t.admin({ action: "create_account", name: "Credits team", plan: "pilot" })).json.data.account;
    const k = (await t.admin({ action: "create_key", account: a, label: "t" })).json.data.key;
    const empty = await t.call("GET", "/v1/guard/credits", k);
    assert.equal(empty.status, 200);
    assert.equal(empty.json.data.balance_usd, "0.00");
    assert.equal((await t.call("GET", "/v1/guard/credits", null)).status, 401);
    assert.equal((await t.call("POST", "/v1/guard/credits", k)).status, 405);

    assert.equal((await t.admin({ action: "gift_credits", account: a, usd: 10 })).status, 400, "a reason is required");
    assert.equal((await t.admin({ action: "gift_credits", account: a, usd: 0, reason: "x" })).status, 400);
    assert.equal((await t.admin({ action: "gift_credits", account: "ga_nosuchaccount1", usd: 5, reason: "x" })).status, 404);
    const g = await t.admin({ action: "gift_credits", account: a, usd: "10.50", reason: "pilot: Credits team" });
    assert.equal(g.status, 200);
    assert.equal(g.json.data.credits.gift_usd, "10.50");
    // a paid top-up (the USDC flow comes next; the row shape is what it will write)
    const acc = await t.q("SELECT id AS r FROM guard_accounts WHERE public_id = $1", [a]);
    await t.db.query("INSERT INTO guard_credit_lots (public_id, account_id, kind, amount_micros, reason, receipt) VALUES ('gcl_paid00000001', $1, 'paid', 50000000, 'top-up 50 USDC', '0xabc')", [acc]);
    assert.equal((await t.call("GET", "/v1/guard/credits", k)).json.data.balance_usd, "60.50");
    // a paid lot needs a receipt, a gift needs an expiry; receipts are used once
    await assert.rejects(t.db.query("INSERT INTO guard_credit_lots (public_id, account_id, kind, amount_micros, reason) VALUES ('gcl_paid00000002', $1, 'paid', 1, 'x')", [acc]));
    await assert.rejects(t.db.query("INSERT INTO guard_credit_lots (public_id, account_id, kind, amount_micros, reason, receipt) VALUES ('gcl_paid00000003', $1, 'paid', 1, 'x', '0xabc')", [acc]));

    // charge 15: 10.50 from the gift, 4.50 from paid
    const ch = await t.q("SELECT guard_credit_charge($1, 15000000, 'Guard pilot month', 'guard_monthly:2027-01') AS r", [acc]);
    assert.ok(ch.ok, JSON.stringify(ch));
    assert.equal(ch.ok.credits.gift_usd, "0.00");
    assert.equal(ch.ok.credits.paid_usd, "45.50");
    const spends = (await t.db.query<{ kind: string; amount_micros: string }>("SELECT l.kind, s.amount_micros::text FROM guard_credit_spends s JOIN guard_credit_lots l ON l.id = s.lot_id ORDER BY s.id")).rows;
    assert.deepEqual(spends.map((s) => [s.kind, s.amount_micros]), [["gift", "10500000"], ["paid", "4500000"]]);
    assert.equal((await t.q("SELECT guard_credit_charge($1, 1000000, 'again', 'guard_monthly:2027-01') AS r", [acc])).error, "ALREADY_CHARGED");
    // all or nothing
    const tooMuch = await t.q("SELECT guard_credit_charge($1, 46000000, 'too much', 'guard_monthly:2027-02') AS r", [acc]);
    assert.equal(tooMuch.error, "INSUFFICIENT_CREDITS");
    assert.equal((await t.call("GET", "/v1/guard/credits", k)).json.data.balance_usd, "45.50", "nothing taken");
    // nobody can change or delete a money record
    await assert.rejects(t.db.query("UPDATE guard_credit_lots SET amount_micros = 999999999"), /append-only/);
    await assert.rejects(t.db.query("DELETE FROM guard_credit_spends"), /append-only/);

    // an expired gift no longer counts and shows as an "expired" line; paid credits never expire
    await t.admin({ action: "gift_credits", account: a, usd: 5, reason: "second gift" });
    assert.equal((await t.call("GET", "/v1/guard/credits", k)).json.data.balance_usd, "50.50");
    await t.db.query("ALTER TABLE guard_credit_lots DISABLE TRIGGER guard_credit_lots_append_only");
    await t.db.query("UPDATE guard_credit_lots SET expires_at = now() - interval '1 minute' WHERE reason = 'second gift'");
    await t.db.query("ALTER TABLE guard_credit_lots ENABLE TRIGGER guard_credit_lots_append_only");
    const after = (await t.call("GET", "/v1/guard/credits", k)).json.data;
    assert.equal(after.balance_usd, "45.50");
    assert.ok(after.lines.some((l: any) => l.kind === "expired" && l.usd === "-5.00"));
    assert.ok(after.lines.some((l: any) => l.kind === "charge" && l.usd === "-4.50"));
    assert.equal((await t.admin({ action: "credits", account: a })).json.data.balance_usd, "45.50");

    // another account sees only its own credits
    const b = (await t.admin({ action: "create_account", name: "Other", plan: "pilot" })).json.data.account;
    const kb = (await t.admin({ action: "create_key", account: b, label: "t" })).json.data.key;
    assert.equal((await t.call("GET", "/v1/guard/credits", kb)).json.data.balance_usd, "0.00");

    // closing and removing an account keeps the money records (no name in them) and removes the login links
    await t.admin({ action: "close_account", account: a });
    await t.db.query("UPDATE guard_accounts SET closed_at = now() - interval '31 days' WHERE public_id = $1", [a]);
    await t.q("SELECT guard_cleanup() AS r");
    assert.equal(await t.q("SELECT count(*)::int AS r FROM guard_accounts WHERE public_id = $1", [a]), 0);
    assert.equal(await t.q("SELECT count(*)::int AS r FROM guard_credit_lots WHERE account_id = $1", [acc]), 3);
  } finally { await t.done(); }
});

test("closing a team that used a beta code removes its login link 30 days later", async () => {
  const t = await setup();
  try {
    const c = (await t.admin({ action: "create_code", team: "Gone soon", gift_usd: 5 })).json.data;
    const r = await t.redeem(c.code);
    assert.ok(r.ok);
    await t.admin({ action: "close_account", account: r.ok.account });
    assert.equal(await t.q("SELECT guard_login_account('did:privy:alice') AS r"), null, "a closed team no longer signs in");
    await t.db.query("UPDATE guard_accounts SET closed_at = now() - interval '31 days' WHERE public_id = $1", [r.ok.account]);
    await t.q("SELECT guard_cleanup() AS r");
    assert.equal(await t.q("SELECT count(*)::int AS r FROM guard_logins"), 0);
    assert.equal((await t.admin({ action: "list_codes" })).json.data[0].status, "used", "the code row stays, without the account");
  } finally { await t.done(); }
});

test("review fixes: money rules hold in the database itself; a second code for the same login stays unused", async () => {
  const t = await setup();
  try {
    const a = (await t.admin({ action: "create_account", name: "R", plan: "pilot" })).json.data.account;
    const b = (await t.admin({ action: "create_account", name: "S", plan: "pilot" })).json.data.account;
    await t.admin({ action: "gift_credits", account: a, usd: 10, reason: "internal note: pilot" });
    const k = (await t.admin({ action: "create_key", account: a, label: "t" })).json.data.key;
    // teams never see the founder's gift reason
    const lines = (await t.call("GET", "/v1/guard/credits", k)).json.data.lines;
    assert.equal(lines[0].reason, "credits from keldrin");
    assert.equal((await t.admin({ action: "credits", account: a })).json.data.lines[0].reason, "internal note: pilot");
    const ida = await t.q("SELECT id AS r FROM guard_accounts WHERE public_id = $1", [a]);
    const idb = await t.q("SELECT id AS r FROM guard_accounts WHERE public_id = $1", [b]);
    const lot = await t.q("SELECT id AS r FROM guard_credit_lots WHERE account_id = $1", [ida]);
    await assert.rejects(t.db.query("INSERT INTO guard_credit_spends (lot_id, account_id, amount_micros, reason, ref) VALUES ($1, $2, 1, 'x', 'r1')", [lot, idb]), /another account/);
    await assert.rejects(t.db.query("INSERT INTO guard_credit_spends (lot_id, account_id, amount_micros, reason, ref) VALUES ($1, $2, 10000001, 'x', 'r2')", [lot, ida]), /more than is left/);
    await assert.rejects(t.db.query("INSERT INTO guard_credit_spends (lot_id, account_id, amount_micros, reason) VALUES ($1, $2, 1, 'x')", [lot, ida]));
    await assert.rejects(t.db.query("TRUNCATE guard_credit_spends"), /append-only/);
    await assert.rejects(t.db.query("TRUNCATE guard_credit_lots CASCADE"), /append-only/);
    assert.equal((await t.q("SELECT guard_credit_charge($1, 1000000, 'x', NULL) AS r", [ida])).error, "BAD_PARAM", "a charge needs a ref");
    await t.admin({ action: "close_account", account: a });
    assert.equal((await t.q("SELECT guard_credit_charge($1, 1000000, 'x', 'm1') AS r", [ida])).error, "NOT_FOUND", "closed accounts are not charged");
    // one login, two good codes: the second answers ALREADY_MEMBER and leaves no extra team or used code (the same
    // answer comes from the guarded insert if two calls race past the early check)
    const c1 = (await t.admin({ action: "create_code", team: "One" })).json.data, c2 = (await t.admin({ action: "create_code", team: "Two" })).json.data;
    assert.ok((await t.redeem(c1.code, WHO, "did:privy:dan", 30)).ok);
    const before = await t.q("SELECT count(*)::int AS r FROM guard_accounts");
    const r2 = await t.redeem(c2.code, WHO2, "did:privy:dan", 31);
    assert.equal(r2.error, "ALREADY_MEMBER");
    assert.equal(await t.q("SELECT count(*)::int AS r FROM guard_accounts"), before, "no extra team");
    assert.equal((await t.admin({ action: "list_codes" })).json.data.find((x: any) => x.prefix === c2.prefix).status, "open", "the code is still usable");
  } finally { await t.done(); }
});

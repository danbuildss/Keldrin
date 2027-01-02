import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, upsertAsset } from "../src/db/db.ts";
import { guardPass, creditsPass, creditNotice, type Reader } from "../src/guard/tick.ts";
import { alertText, ALERT_KINDS } from "../src/guard/channels.ts";

// Credits per stock watched, per day (050, founder decision 2027-01-02): no plans, alerts included, gifts first,
// low balance -> 3 days' grace -> alerts pause (events still recorded) -> a top-up restarts alerts.
const NV = "0xb20000000000000000000078ee7ce2fe4908108c", TS = "0xb20000000000000000000000000000000000000a";
const asset = (c: string, s: string) => ({ chain_id: 8453, contract_address: c, symbol_registry: s, symbol_onchain: s, name: s, decimals_registry: 18, decimals_onchain: 18, isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000000000000000000", registry_multiplier_double: 1, first_mint_date: null, observed_block: "1", checks: [], identity_state: "verified" });
const J = (v: any) => (typeof v === "string" ? JSON.parse(v) : v);

function fakeApi(depth: Record<string, number>, block = { n: 100 }): Reader {
  return async (path) => {
    if (path.startsWith("/v1/status/history")) return { last_run: { run_id: "r1", checked_at: "2027-01-02T12:00:00Z", system_passed: true, failed: [] }, last_run_age_hours: 1, no_run_after_hours: 13 };
    const m = path.match(/^\/v1\/assets\/(0x[0-9a-f]{40})\/market-context$/);
    if (m) return { token: m[1], symbol: m[1] === NV ? "NVDAc" : "TSLAc", feed: "0xfeed", nav: { round_id: "7", updated_at: "2027-01-02T12:00:00Z" }, staleness: { state: "fresh" },
      dex: { depth_2pct_usd: depth[m[1]], pool: "0xpool" + m[1].slice(-4), venue: "uniswap_v3", block: String(block.n++), depth_method: "tick_walk", depth_scope: "main_pool", thin_market: false, nav_premium_pct: 0.4 } };
    if (path.startsWith("/v1/events") || path.startsWith("/v1/issuance/events")) return [];
    return null;
  };
}

async function setup() {
  const db = await openDb();
  await upsertAsset(db, asset(NV, "NVDAc") as never);
  await upsertAsset(db, asset(TS, "TSLAc") as never);
  const hash = "d".repeat(64);
  const a = J((await db.query<any>("SELECT guard_admin_account_create('ga_credteam0000', 'Cred team', 'pilot') r")).rows[0].r);
  await db.query("SELECT guard_admin_key_create($1, 'kg_live_x', $2, null)", [a.account, hash]);
  const w = J((await db.query<any>("SELECT guard_watchlist_put($1, NULL, 'gw_credteam0000', 'main', $2, ARRAY['liquidity.changed'], $3, true) r",
    [hash, [NV, TS], JSON.stringify({ liquidity_change_pct: 30, liquidity_persist_minutes: 0 })])).rows[0].r);
  assert.ok(w.ok, JSON.stringify(w));
  const d = J((await db.query<any>("SELECT guard_channel_discord($1, 'ge_credteam0000', 'https://discord.com/api/webhooks/123456/abcdefghijklmnopqrstuvwxyz', 'enc') r", [hash])).rows[0].r);
  assert.ok(d.ok, JSON.stringify(d));
  const id = (await db.query<any>("SELECT id FROM guard_accounts WHERE public_id = $1", [a.account])).rows[0].id as number;
  const credits = async () => J((await db.query<any>("SELECT guard_credits_json($1) r", [id])).rows[0].r);
  const notices = async () => (await db.query<any>("SELECT body FROM guard_deliveries WHERE account_id = $1 AND event_id LIKE 'gcn_%' ORDER BY id", [id])).rows.map((r) => J(r.body));
  const gift = (usd: number, lot: string) => db.query("SELECT guard_admin_credit_gift($1, $2, $3, 'test')", [a.account, lot, Math.round(usd * 1e6)]);
  return { db, id, account: a.account as string, hash, credits, notices, gift };
}

test("daily credits: $0 until G3 charges nothing; usage shows in every credits answer", async () => {
  const { db, credits, notices } = await setup();
  try {
    const r = await creditsPass(db);
    assert.equal(r.charged, 0);
    const c = await credits();
    assert.equal(c.usage.stocks_watched, 2);
    assert.equal(c.usage.per_day_usd, "0.00");
    assert.equal(c.usage.days_left, null, "no daily amount: no countdown");
    assert.equal(c.usage.state, "ok");
    assert.equal((await notices()).length, 0);
    assert.match(c.rules, /per stock watched, per day/);
  } finally { await db.close(); }
});

test("daily credits: gifts pay per stock per day, once a day; low balance messages once", async () => {
  const { db, credits, notices, gift } = await setup();
  try {
    await db.query("SELECT guard_admin_daily_price_set(100000)"); // $0.10 per stock per day
    await gift(1, "gcl_credteam00001");
    const r = await creditsPass(db);
    assert.equal(r.charged, 1);
    let c = await credits();
    assert.equal(c.balance_usd, "0.80", "2 stocks x $0.10 taken");
    assert.equal(c.usage.per_day_usd, "0.20");
    assert.equal(c.usage.days_left, 4);
    assert.equal(c.usage.state, "low", "fewer than 7 days left");
    assert.equal(c.usage.charged_today, true);
    assert.ok(c.lines.some((l: any) => l.kind === "charge" && /2 stocks watched on/.test(l.reason)));
    const n = await notices();
    assert.equal(n.length, 1);
    assert.equal(n[0].type, "guard.credits");
    assert.match(n[0].reason, /running low: \$0\.80 left, about 4 day/);
    // the job runs every 5 minutes: no second charge, no second message
    const r2 = await creditsPass(db);
    assert.equal(r2.charged, 0);
    assert.equal((await credits()).balance_usd, "0.80");
    assert.equal((await notices()).length, 1);
  } finally { await db.close(); }
});

test("daily credits: out of credits -> 3 days' grace -> alerts pause (events kept) -> top-up restarts", async () => {
  const { db, id, hash, credits, notices, gift } = await setup();
  try {
    await db.query("SELECT guard_admin_daily_price_set(1000000)"); // $1 per stock per day
    await gift(1, "gcl_credteam00001"); // covers 1 of 2 stocks: all or nothing, so nothing is taken
    await creditsPass(db);
    let c = await credits();
    assert.equal(c.balance_usd, "1.00", "a charge is all or nothing");
    assert.equal(c.usage.state, "grace");
    assert.ok(Date.parse(c.usage.grace_until) - Date.now() > 71 * 3600_000, "3 days");
    assert.match((await notices()).at(-1).reason, /Out of credits: today's \$2\.00 could not be paid/);
    // still in grace: alerts keep flowing
    const depth: Record<string, number> = { [NV]: 100_000, [TS]: 50_000 };
    const api = fakeApi(depth);
    await guardPass(db, api, new Date("2027-01-02T15:00:00Z"));
    depth[NV] = 10_000;
    const g = await guardPass(db, api, new Date("2027-01-02T15:05:00Z"));
    assert.equal(g.deliveries, 1, "grace: alert sent");
    // the 3 days pass (set by hand here)
    await db.query("UPDATE guard_accounts SET grace_until = now() - interval '1 minute' WHERE id = $1", [id]);
    await creditsPass(db);
    c = await credits();
    assert.equal(c.usage.state, "paused");
    assert.match((await notices()).at(-1).reason, /Alerts are paused/);
    depth[NV] = 100_000;
    const p = await guardPass(db, api, new Date("2027-01-02T15:10:00Z"));
    assert.equal(p.inbox, 1, "paused: the event is still recorded for the team");
    assert.equal(p.deliveries, 0, "paused: no alert sent");
    // switching the watchlist off for a run (nothing to pay) must not end the pause (review 2027-01-02)
    const put = (on: boolean) => db.query("SELECT guard_watchlist_put($1, 'gw_credteam0000', NULL, 'main', $2, ARRAY['liquidity.changed'], $3, $4) r",
      [hash, [NV, TS], JSON.stringify({ liquidity_change_pct: 30, liquidity_persist_minutes: 0 }), on]);
    await put(false);
    assert.equal((await creditsPass(db)).changes, 0);
    assert.equal((await credits()).usage.state, "paused", "0 stocks: still paused");
    await put(true);
    assert.equal((await creditsPass(db)).changes, 0, "no fresh grace either");
    assert.equal((await credits()).usage.state, "paused");
    // a top-up: the next run pays today and restarts alerts
    await gift(20, "gcl_credteam00002");
    await creditsPass(db);
    c = await credits();
    assert.equal(c.usage.state, "ok");
    assert.equal(c.balance_usd, "19.00", "21 - 2");
    assert.match((await notices()).at(-1).reason, /Alerts are running again/);
    depth[NV] = 10_000;
    const back = await guardPass(db, api, new Date("2027-01-02T15:15:00Z"));
    assert.equal(back.deliveries, 1, "alerts flow again");
  } finally { await db.close(); }
});

test("daily credits: admin view, price limits, day limits, message text", async () => {
  const { db, account } = await setup();
  try {
    assert.equal(J((await db.query<any>("SELECT guard_admin_daily_price_set(-1) r")).rows[0].r).error, "BAD_PARAM");
    assert.equal(J((await db.query<any>("SELECT guard_admin_daily_price_set(100000001) r")).rows[0].r).error, "BAD_PARAM");
    await db.query("SELECT guard_admin_daily_price_set(50000)");
    const b = J((await db.query<any>("SELECT guard_admin_billing() r")).rows[0].r);
    assert.equal(b.per_stock_per_day_usd, "0.05");
    const t = b.teams.find((x: any) => x.account === account);
    assert.equal(t.state, "ok");
    assert.equal(t.per_day_usd, "0.10");
    assert.equal(J((await db.query<any>("SELECT guard_credits_daily('2020-01-01') r")).rows[0].r).error, "BAD_PARAM", "no charging old days");
    assert.equal(J((await db.query<any>("SELECT guard_credits_daily((now() AT TIME ZONE 'UTC')::date - 1) r")).rows[0].r).error, "BAD_PARAM", "today only");
    assert.equal(creditNotice({ account_id: 1, from: "low", to: "ok", grace_until: null, credits: {} }), null, "low -> ok is silent");
    const text = alertText(JSON.stringify({ type: "guard.credits", reason: "Alerts are paused: no credits left.", event_id: "gcn_x" }));
    assert.match(text, /keldrin Guard: Credits/);
    assert.doesNotMatch(text, /trading signal/, "about credits, not a stock");
    assert.ok(!ALERT_KINDS.includes("guard.credits"), "credit messages can't be switched off per channel");
  } finally { await db.close(); }
});

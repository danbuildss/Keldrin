import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { openDb } from "../src/db/db.ts";
import { handle } from "../src/api/server.ts";
import { resetX402Server, useFacilitator, X402_PAY_TO } from "../src/api/x402.ts";
import { stats } from "../src/api/stats.ts";
import { guardHealth } from "../src/guard/health.ts";
import { newTopupToken, TOPUP_PACKS, TOPUP_PATHS, TOPUP_TOKEN } from "../src/guard/topup.ts";
import { DIRECT_PAY_TO, DIRECT_PRICES_RAW } from "../src/pipeline/payments.ts";

// Guard USDC top-ups (047; founder approved 2027-01-02, plans/2027-01-02-guard-usdc-topups-plan.md)
const ENV = { GUARD_KEY_PEPPER: "p".repeat(40), GUARD_SECRET_KEY: Buffer.alloc(32, 7).toString("base64"), CDP_API_KEY_ID: "test-id", CDP_API_KEY_SECRET: "test-secret" };
const ADMIN = "a".repeat(32);
const PAYER = "0x000000000000000000000000000000000000dead";

function fakeFacilitator(opts: { failSettle?: boolean; throwSettle?: boolean } = {}) {
  const calls = { verify: 0, settle: 0 };
  let n = 0;
  return {
    calls,
    async getSupported() { return { kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }], extensions: [], signers: {} }; },
    async verify() { calls.verify++; return { isValid: true, payer: PAYER }; },
    async settle(_p: unknown, r: { network: string }) {
      if (opts.throwSettle) throw new Error("facilitator timed out");
      if (opts.failSettle) return { success: false, errorReason: "insufficient_funds", transaction: "", network: r.network };
      calls.settle++; n++;
      return { success: true, transaction: "0x" + n.toString(16).padStart(64, "a").toUpperCase(), network: r.network, payer: PAYER };
    },
  };
}

async function setup(fac: ReturnType<typeof fakeFacilitator>) {
  const db = await openDb();
  const prev = { ...process.env };
  Object.assign(process.env, ENV, { KELDRIN_ADMIN_TOKEN: ADMIN });
  resetX402Server();
  useFacilitator(fac);
  const srv = createServer((q, s) => void handle(db, q, s));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, key: string | null, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: (await r.json()) as any };
  };
  const admin = (body: unknown) => call("POST", "/v1/internal/guard", ADMIN, body);
  const decode = (h: string | null) => JSON.parse(Buffer.from(h ?? "", "base64").toString("utf8"));
  /** GET the paid URL: first the 402 terms, then pay them (the fake facilitator accepts any payload). */
  const pay = async (url: string) => {
    const u = url.replace("https://usekeldrin.co", base);
    const r = await fetch(u);
    assert.equal(r.status, 402);
    const pr = decode(r.headers.get("payment-required"));
    const sig = Buffer.from(JSON.stringify({ x402Version: 2, resource: pr.resource, accepted: pr.accepts[0], payload: { signature: "0x00", authorization: {} }, extensions: pr.extensions })).toString("base64");
    const p = await fetch(u, { headers: { "payment-signature": sig } });
    return { status: p.status, json: (await p.json()) as any, terms: pr };
  };
  const team = async (name = "Top-up team") => {
    const a = (await admin({ action: "create_account", name, plan: "pilot" })).json.data.account as string;
    const k = (await admin({ action: "create_key", account: a, label: "t" })).json.data.key as string;
    return { a, k };
  };
  const done = async () => {
    srv.close(); resetX402Server();
    for (const k of [...Object.keys(ENV), "KELDRIN_ADMIN_TOKEN"]) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; }
    await db.close();
  };
  return { db, base, call, admin, pay, team, done };
}

test("packs: one list for the code, the database, the payment robot and the paid paths", () => {
  const sql = readFileSync(new URL("../src/db/migrations/047_guard_topups.sql", import.meta.url), "utf8");
  const m = /pack_micros IN \(([^)]+)\)/.exec(sql);
  assert.deepEqual(m?.[1].split(",").map((x) => Number(x.trim())), Object.values(TOPUP_PACKS));
  for (const v of Object.values(TOPUP_PACKS)) assert.ok(DIRECT_PRICES_RAW.includes(BigInt(v)), `the robot counts a $${v / 1e6} pack payment`);
  assert.deepEqual(Object.keys(TOPUP_PATHS), ["/x402/guard/topup/10", "/x402/guard/topup/50", "/x402/guard/topup/200"]);
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) { const t = newTopupToken(); assert.match(t, TOPUP_TOKEN); seen.add(t); }
  assert.equal(seen.size, 200);
});

test("top-up: link with the key, pay it once, credit lands only after settlement; the link can't be reused", async () => {
  const fac = fakeFacilitator();
  const t = await setup(fac);
  try {
    const { a, k } = await t.team();
    assert.equal((await t.call("POST", "/v1/guard/credits/topup", null, { pack: 10 })).status, 401);
    assert.equal((await t.call("GET", "/v1/guard/credits/topup", k)).status, 405);
    for (const bad of [5, "abc", null, 100]) assert.equal((await t.call("POST", "/v1/guard/credits/topup", k, { pack: bad })).status, 400, String(bad));
    const link = await t.call("POST", "/v1/guard/credits/topup", k, { pack: 10 });
    assert.equal(link.status, 200);
    assert.match(link.json.data.pay_url, /^https:\/\/usekeldrin\.co\/x402\/guard\/topup\/10\?t=gtu_[0-9a-z]{32}$/);
    assert.equal(link.json.data.pack_usd, "10.00");
    const token = link.json.data.pay_url.split("t=")[1];
    assert.equal((await t.db.query("SELECT count(*)::int AS n FROM guard_topup_links WHERE token_hash LIKE $1", ["%" + token + "%"])).rows[0].n, 0, "only the keyed hash is stored");

    // the 402 terms: exactly $10 in USDC to keldrin's payout address, never declared for catalog discovery
    const bare = await fetch(t.base + "/x402/guard/topup/10");
    assert.equal(bare.status, 402);
    const terms = JSON.parse(Buffer.from(bare.headers.get("payment-required") ?? "", "base64").toString("utf8"));
    assert.equal(terms.accepts[0].amount, "10000000");
    assert.equal(terms.accepts[0].payTo, X402_PAY_TO);
    assert.equal(terms.extensions?.bazaar, undefined);
    assert.equal((await t.call("GET", "/.well-known/x402", null)).json.resources.some((u: string) => u.includes("/guard/")), false, "not in the public list of paid routes");
    const oa = await t.call("GET", "/openapi.json", null);
    assert.equal(Object.keys(oa.json.paths).some((k) => k.includes("/guard/topup")), false, "not in OpenAPI");
    const { X402_ROUTES } = await import("../src/api/x402.ts");
    assert.equal(Object.keys(X402_ROUTES).some((k) => k.includes("/guard/")), false, "not a listed x402 data route");

    // a payment without a link, or with an unknown link, is refused and nothing settles
    const noLink = await fetch(t.base + "/x402/guard/topup/10", { headers: { "payment-signature": "e30=" } });
    assert.equal(noLink.status, 400);
    const unknown = await t.pay("https://usekeldrin.co/x402/guard/topup/10?t=" + newTopupToken());
    assert.equal(unknown.status, 400);
    assert.equal(unknown.json.error.code, "BAD_LINK");
    // the right link on the wrong pack is refused too
    assert.equal((await t.pay(link.json.data.pay_url.replace("/topup/10", "/topup/50"))).status, 400);
    assert.equal(fac.calls.settle, 0, "nothing settled so far");
    assert.equal((await t.call("GET", "/v1/guard/credits", k)).json.data.balance_usd, "0.00");

    const paid = await t.pay(link.json.data.pay_url);
    assert.equal(paid.status, 200);
    assert.equal(paid.json.data.credited_usd, "10.00");
    assert.match(paid.json.data.receipt, /^0x[0-9a-f]{64}$/, "the receipt is the settlement transaction, lower case");
    assert.equal(fac.calls.settle, 1);
    const c = (await t.call("GET", "/v1/guard/credits", k)).json.data;
    assert.equal(c.balance_usd, "10.00");
    assert.equal(c.paid_usd, "10.00");
    assert.equal(c.lines[0].kind, "top_up");

    // the same link again: refused before settlement, nothing charged twice
    const again = await t.pay(link.json.data.pay_url);
    assert.equal(again.status, 400);
    assert.equal(fac.calls.settle, 1);
    const lot = (await t.db.query<{ receipt: string; payer: string }>("SELECT l.receipt, k.payer FROM guard_credit_lots l JOIN guard_topup_links k ON k.lot_id = l.id")).rows[0];
    assert.equal(lot.payer, PAYER);
    // money records stay append-only
    await assert.rejects(t.db.query("UPDATE guard_credit_lots SET amount_micros = 1"));

    // admin sees it as "checking" until the robot has counted the payment onchain, then "matched"
    let list = (await t.admin({ action: "topups" })).json.data;
    assert.equal(list[0].status, "checking");
    assert.equal(list[0].account, a);
    await t.db.query("INSERT INTO x402_payments (chain_id, tx_hash, block_number, payer, amount_raw, router, payout) VALUES (8453, $1, 1, $2, 10000000, 'x402-direct', $3)", [lot.receipt, PAYER, DIRECT_PAY_TO.toLowerCase()]);
    list = (await t.admin({ action: "topups" })).json.data;
    assert.equal(list[0].status, "matched");
  } finally { await t.done(); }
});

test("top-up: a settlement that fails closes the link (it may have been a timeout); at most 5 open links per team", async () => {
  const fac = fakeFacilitator({ failSettle: true });
  const t = await setup(fac);
  try {
    const { k } = await t.team();
    const link = (await t.call("POST", "/v1/guard/credits/topup", k, { pack: 50 })).json.data.pay_url;
    const r = await t.pay(link);
    assert.notEqual(r.status, 200);
    assert.equal((await t.call("GET", "/v1/guard/credits", k)).json.data.balance_usd, "0.00", "no credit without settlement");
    const row = (await t.db.query<{ u: string | null; lot: string | null }>("SELECT used_at::text AS u, lot_id::text AS lot FROM guard_topup_links")).rows[0];
    assert.ok(row.u, "closed: a retry needs a new link");
    assert.equal(row.lot, null, "no credit");
    assert.equal((await t.pay(link)).status, 400);
    for (let i = 0; i < 5; i++) assert.equal((await t.call("POST", "/v1/guard/credits/topup", k, { pack: 10 })).status, 200);
    const sixth = await t.call("POST", "/v1/guard/credits/topup", k, { pack: 10 });
    assert.equal(sixth.status, 400);
    assert.equal(sixth.json.error.code, "TOO_MANY_LINKS");
  } finally { await t.done(); }
});

test("top-up: credit write without a live claim, or a reused receipt, is refused in the database", async () => {
  const t = await setup(fakeFacilitator());
  try {
    const { k } = await t.team();
    await t.call("POST", "/v1/guard/credits/topup", k, { pack: 10 });
    const h = (await t.db.query<{ h: string }>("SELECT token_hash AS h FROM guard_topup_links")).rows[0].h;
    const one = async (sql: string, args: unknown[]) => (await t.db.query<{ r: any }>(sql, args)).rows[0].r;
    const A = "a".repeat(32), B = "b".repeat(32);
    assert.equal((await one("SELECT guard_topup_credit($1,$2,$3,$4,$5) AS r", [h, A, "0x" + "1".repeat(64), PAYER, "gcl_manualtest0001"])).error, "BAD_LINK", "no verified payment holds the link");
    assert.equal((await one("SELECT guard_topup_claim($1,$2,$3) AS r", [h, 50_000_000, A])).error, "BAD_LINK", "wrong pack");
    assert.ok((await one("SELECT guard_topup_claim($1,$2,$3) AS r", [h, 10_000_000, A])).ok);
    assert.equal((await one("SELECT guard_topup_claim($1,$2,$3) AS r", [h, 10_000_000, B])).error, "BUSY", "one payment at a time");
    // payment A's settlement stalls past its 10 minutes; payment B takes the link
    await t.db.query("UPDATE guard_topup_links SET claimed_until = now() - interval '1 minute'");
    assert.ok((await one("SELECT guard_topup_claim($1,$2,$3) AS r", [h, 10_000_000, B])).ok);
    assert.equal((await one("SELECT guard_topup_hold($1,$2) AS r", [h, A])), null, "A's late failure can't close B's link");
    assert.equal((await one("SELECT guard_topup_credit($1,$2,$3,$4,$5) AS r", [h, A, "0x" + "1".repeat(64), PAYER, "gcl_manualtest0005"])).error, "BAD_LINK", "A's late success can't use B's claim");
    assert.equal((await one("SELECT guard_topup_credit($1,$2,$3,$4,$5) AS r", [h, B, "not-a-tx", PAYER, "gcl_manualtest0002"])).error, "BAD_RECEIPT");
    await t.db.query("INSERT INTO guard_credit_lots (public_id, account_id, kind, amount_micros, reason, receipt) SELECT 'gcl_manualtest0003', account_id, 'paid', 1, 'x', $1 FROM guard_topup_links", ["0x" + "2".repeat(64)]);
    assert.equal((await one("SELECT guard_topup_credit($1,$2,$3,$4,$5) AS r", [h, B, "0x" + "2".repeat(64), PAYER, "gcl_manualtest0004"])).error, "RECEIPT_USED");
    // a team closed while B settled gets no automatic credit
    await t.db.query("UPDATE guard_accounts SET status = 'closed'");
    assert.equal((await one("SELECT guard_topup_credit($1,$2,$3,$4,$5) AS r", [h, B, "0x" + "3".repeat(64), PAYER, "gcl_manualtest0007"])).error, "TEAM_CLOSED");
    await t.db.query("UPDATE guard_accounts SET status = 'active'");
    // B's claim ran out while settling, but nobody else took the link: its credit still lands
    await t.db.query("UPDATE guard_topup_links SET claimed_until = now() - interval '1 minute'");
    assert.equal((await one("SELECT guard_topup_credit($1,$2,$3,$4,$5) AS r", [h, B, "0x" + "3".repeat(64), PAYER, "gcl_manualtest0006"])).ok.credited_usd, "10.00");
  } finally { await t.done(); }
});

test("reconcile: a lot never seen onchain turns red after 36 h; a pack payment with no credit is flagged and can be credited by hand once", async () => {
  const t = await setup(fakeFacilitator());
  try {
    const { a, k } = await t.team();
    const acc = (await t.db.query<{ id: number }>("SELECT id FROM guard_accounts WHERE public_id = $1", [a])).rows[0].id;
    // a paid lot with no onchain payment, 2 days old (a bug or a forged lot)
    await t.db.query("INSERT INTO guard_credit_lots (public_id, account_id, kind, amount_micros, reason, receipt, created_at) VALUES ('gcl_forged0000001', $1, 'paid', 10000000, 'x', $2, now() - interval '2 days')", [acc, "0x" + "3".repeat(64)]);
    // a $50 pack payment that arrived but was never credited
    const tx = "0x" + "4".repeat(64);
    await t.db.query("INSERT INTO x402_payments (chain_id, tx_hash, block_number, payer, amount_raw, router, payout) VALUES (8453, $1, 2, $2, 50000000, 'x402-direct', $3)", [tx, PAYER, DIRECT_PAY_TO.toLowerCase()]);
    // an ordinary $0.001 API payment is not a top-up
    await t.db.query("INSERT INTO x402_payments (chain_id, tx_hash, block_number, payer, amount_raw, router, payout) VALUES (8453, $1, 3, $2, 1000, 'x402-direct', $3)", ["0x" + "5".repeat(64), PAYER, DIRECT_PAY_TO.toLowerCase()]);
    const statuses = (await t.admin({ action: "topups" })).json.data.map((r: any) => r.status).sort();
    assert.deepEqual(statuses, ["mismatch", "paid_not_credited"]);
    const h = await guardHealth(t.db as never);
    assert.deepEqual(h.topups, { mismatch: 1, paid_not_credited: 1 });

    assert.equal((await t.admin({ action: "credit_paid", account: a, receipt: "0x" + "6".repeat(64) })).json.error.code, "NO_PAYMENT", "only a payment the robot has seen");
    assert.equal((await t.admin({ action: "credit_paid", account: a, receipt: "0x" + "5".repeat(64) })).json.error.code, "NO_PAYMENT", "an API payment is not a pack");
    const hand = await t.admin({ action: "credit_paid", account: a, receipt: tx.toUpperCase().replace("0X", "0x") });
    assert.equal(hand.status, 200);
    assert.equal(hand.json.data.credited_usd, "50.00", "the amount is the onchain amount");
    assert.equal((await t.admin({ action: "credit_paid", account: a, receipt: tx })).json.error.code, "RECEIPT_USED");
    assert.equal((await t.call("GET", "/v1/guard/credits", k)).json.data.balance_usd, "60.00");
    assert.deepEqual((await guardHealth(t.db as never)).topups, { mismatch: 1, paid_not_credited: 0 });
    // a pack-sized payment that was keldrin's own test is dismissed with a reason, not credited
    const test = "0x" + "8".repeat(64);
    await t.db.query("INSERT INTO x402_payments (chain_id, tx_hash, block_number, payer, amount_raw, router, payout) VALUES (8453, $1, 4, $2, 10000000, 'x402-direct', $3)", [test, PAYER, DIRECT_PAY_TO.toLowerCase()]);
    assert.equal((await guardHealth(t.db as never)).topups.paid_not_credited, 1);
    assert.equal((await t.admin({ action: "dismiss_topup", receipt: test })).status, 400, "a reason is required");
    assert.equal((await t.admin({ action: "dismiss_topup", receipt: tx, reason: "test" })).json.error.code, "RECEIPT_USED", "a credited payment can't be dismissed");
    assert.equal((await t.admin({ action: "dismiss_topup", receipt: test, reason: "keldrin's own test" })).status, 200);
    assert.equal((await t.admin({ action: "dismiss_topup", receipt: test, reason: "again" })).json.error.code, "ALREADY_DISMISSED");
    assert.equal((await t.admin({ action: "credit_paid", account: a, receipt: test })).json.error.code, "DISMISSED");
    assert.deepEqual((await guardHealth(t.db as never)).topups, { mismatch: 1, paid_not_credited: 0 });
    await assert.rejects(t.db.query("DELETE FROM guard_topup_dismissals"), "dismissals are kept");
    // the check fails closed when it can't run
    await t.db.query("ALTER FUNCTION guard_topup_health(text) RENAME TO guard_topup_health_off");
    assert.ok("error" in (await guardHealth(t.db as never)).topups);
    await t.db.query("ALTER FUNCTION guard_topup_health_off(text) RENAME TO guard_topup_health");

    // /v1/stats keeps credit packs apart from API-call revenue
    await t.db.query("INSERT INTO x402_payment_scans (scan_id, chain_id, from_block, to_block, payments_found, rpc_host) VALUES ('s1', 8453, 1, 10, 2, 'test')");
    const p = ((await stats(t.db)).body as any).data.x402_payments;
    assert.equal(p.credit_top_ups.payments, 2);
    assert.equal(p.credit_top_ups.usdc, "60.000000");
    assert.equal(p.external_revenue_usdc, "0.001000", "API revenue without the $50 pack");
  } finally { await t.done(); }
});

test("top-up: an unknown settlement outcome, or paid-but-not-credited, closes the link so a retry can't charge twice", async () => {
  const thrown = await setup(fakeFacilitator({ throwSettle: true }));
  try {
    const { k } = await thrown.team();
    const link = (await thrown.call("POST", "/v1/guard/credits/topup", k, { pack: 10 })).json.data.pay_url;
    const r = await thrown.pay(link);
    assert.notEqual(r.status, 200, "a facilitator error is not a success");
    assert.equal((await thrown.pay(link)).status, 400, "the link is closed");
    assert.equal((await thrown.call("GET", "/v1/guard/credits", k)).json.data.balance_usd, "0.00");
  } finally { await thrown.done(); }

  const fac = fakeFacilitator();
  const t = await setup(fac);
  try {
    const { k } = await t.team();
    const link = (await t.call("POST", "/v1/guard/credits/topup", k, { pack: 10 })).json.data.pay_url;
    // the settlement transaction is already a receipt (as if a credit raced it): settles, then the credit write is refused
    await t.db.query("INSERT INTO guard_credit_lots (public_id, account_id, kind, amount_micros, reason, receipt) SELECT 'gcl_collide000001', account_id, 'paid', 1, 'x', $1 FROM guard_topup_links", ["0x" + "1".padStart(64, "a")]);
    const errLog = console.error; console.error = () => {};
    let r; try { r = await t.pay(link); } finally { console.error = errLog; }
    assert.equal(r.status, 202);
    assert.equal(r.json.error.code, "PAID_NOT_CREDITED");
    assert.match(r.json.error.message, /0x[0-9a-f]{64}/, "names the transaction");
    assert.equal(fac.calls.settle, 1);
    assert.equal((await t.pay(link)).status, 400, "the link is closed: no second charge");
    assert.equal(fac.calls.settle, 1);
  } finally { await t.done(); }
});

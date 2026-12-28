// Stock ID campaign check (first_stock_v1, and first_stock_v2 = never held OR Stock ID revealed): a partner campaign's API task asks whether a wallet may enter a "first
// stock" campaign. keldrin answers only from chain data + its holder index, fails closed on anything unknown, records
// every answer with evidence, and keeps these calls out of the public usage log.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { encodeFunctionResult, parseAbi } from "viem";
import { openDb, upsertAsset } from "../src/db/db.ts";
import { campaignCheck, signedByPartner, message, recordReveal, RULE_VERSION, RULE_VERSION_V2, REVEAL_HINT } from "../src/api/campaignCheck.ts";
// @ts-ignore bundled handler
import { createHandler } from "../api/index.mjs";

const MC = parseAbi(["function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[])"]);
const T = ["0xb2000000000000000000002d0ba3164cc74f58b7", "0xb20000000000000000000078ee7ce2fe4908108c"];
const W = (n: number) => "0x" + n.toString(16).padStart(40, "0");
const word = (v: bigint) => "0x" + v.toString(16).padStart(64, "0");
const HEAD = 70_000_000n, INDEX = 69_990_000n, CUT = 67_000_000n;
const EP = "0x0000000071727de22e5e9d8baf0edac6f37da032";
const KEY = "k".repeat(32);
const NOW_S = Date.parse("2026-12-12T12:00:00Z") / 1000; // index run at 2026-12-12T00:00Z, 12 h earlier

type Chain = { headTime?: number; balances?: bigint[]; nonceThen?: bigint; nonceNow?: bigint; codeThen?: boolean; codeNow?: "eoa" | "4337" | "4337fake" | "7702" | "app"; epNonce?: bigint; epNonceXchain?: bigint; logsAfterIndex?: boolean; fail?: string; head?: bigint };
function fakeRpc(c: Chain) {
  const head = c.head ?? HEAD;
  return async (method: string, params: any[]) => {
    if (c.fail === method) throw new Error("rpc_unavailable");
    if (method === "eth_blockNumber") return "0x" + head.toString(16);
    if (method === "eth_getBlockByNumber") return { timestamp: "0x" + (c.headTime ?? NOW_S).toString(16) };
    if (method === "eth_getCode") {
      const atCut = BigInt(params[1]) === CUT;
      if (atCut) return c.codeThen ? "0x6080" : "0x";
      if (c.codeNow === "7702") return "0xef0100" + "ab".repeat(20);
      return c.codeNow === "4337" || c.codeNow === "4337fake" || c.codeNow === "app" ? "0x6080" : "0x";
    }
    if (method === "eth_getTransactionCount") return "0x" + (BigInt(params[1]) === CUT ? c.nonceThen ?? 0n : c.nonceNow ?? 0n).toString(16);
    if (method === "eth_getLogs") return c.logsAfterIndex && BigInt(params[0].fromBlock) <= INDEX + 5n ? [{ data: word(1n) }] : [];
    if (method === "eth_call") {
      const { to, data } = params[0];
      if (data.startsWith("0x82ad56cb")) return encodeFunctionResult({ abi: MC, functionName: "aggregate3", result: (c.balances ?? T.map(() => 0n)).map((b) => ({ success: true, returnData: word(b) as `0x${string}` })) as never });
      if (data === "0xb0d691fe") { if (c.codeNow === "4337") return word(BigInt(EP)); if (c.codeNow === "4337fake") return word(BigInt(W(0xee))); throw new Error("revert"); }
      if (data.startsWith("0x35567e1a") && to === EP) {
        const key = BigInt("0x" + data.slice(-64));
        return word(key === 8453n ? (8453n << 64n) + (c.epNonceXchain ?? 0n) : c.epNonce ?? 0n); // the key sits in the high 192 bits
      }
      throw new Error("revert");
    }
    throw new Error(method);
  };
}

async function seeded(opts: { status?: string; rule?: string } = {}) {
  const db = await openDb();
  for (const [i, t] of T.entries()) await upsertAsset(db, { chain_id: 8453, contract_address: t, symbol_registry: i ? "NVDAc" : "GOOGLc", symbol_onchain: i ? "NVDAc" : "GOOGLc", name: "x", decimals_registry: 8, decimals_onchain: 8, isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000000000000000000", registry_multiplier_double: 1, first_mint_date: null, observed_block: "1", checks: [], identity_state: "verified", total_supply_raw: "100" } as never);
  await db.query("INSERT INTO holder_index (address, first_block, first_time, first_token, is_contract, stocks_now, indexed_block) VALUES ($1, 60000000, '2026-10-01T00:00:00Z', $2, false, 0, $3)", [W(3), T[1], INDEX.toString()]);
  await db.query("INSERT INTO holder_index_runs (from_block, to_block, to_time, transfers, addresses, wallets_ever, wallets_now, contracts) VALUES (49874556, $1, '2026-12-12T00:00:00Z', 1, 1, 1, 0, 0)", [INDEX.toString()]);
  await db.query(`INSERT INTO stockid_campaigns (code, provider, partner_slug, title, rule_version, active_block, active_label, min_tx, starts_at, ends_at, status)
    VALUES ('xmas26', 'giftedstock', 'keldrin', 'My First Stock', $1, $2, '1 Nov 2026', 10, '2026-12-25T00:00:00Z', '2026-12-27T00:00:00Z', $3)`, [opts.rule ?? RULE_VERSION, CUT.toString(), opts.status ?? "live"]);
  return db;
}
const body = (wallet: string, extra: Record<string, unknown> = {}) => JSON.stringify({ userId: wallet, communityId: "keldrin", subdomain: "keldrin", questId: "412", requestId: "r-" + Math.random().toString(36).slice(2), accounts: { wallet }, blockchain: "base", chainId: 8453, campaignId: "xmas26", ...extra });
const DURING = new Date("2026-12-25T12:00:00Z");
const run = (db: any, chain: Chain, wallet: string, extra: Record<string, unknown> = {}, now = DURING) => campaignCheck(db, fakeRpc(chain) as never, body(wallet, extra), { now });
const ACTIVE: Chain = { nonceThen: 4n, nonceNow: 25n };

test("campaign check: the partner signature (key, fresh timestamp, HMAC of the raw body) is required", () => {
  const raw = body(W(1));
  const ts = 1_800_000_000;
  const sign = (k: string, t: number, b: string) => createHmac("sha256", k).update(`${t}.${b}`).digest("hex");
  const h = (o: Record<string, string>) => ({ "x-api-key": KEY, "x-giftedstock-timestamp": String(ts), "x-giftedstock-signature": sign(KEY, ts, raw), ...o });
  assert.equal(signedByPartner(h({}), raw, KEY, ts), true);
  assert.equal(signedByPartner(h({}), raw + " ", KEY, ts), false, "a changed body fails");
  assert.equal(signedByPartner(h({ "x-giftedstock-signature": sign("x".repeat(32), ts, raw) }), raw, KEY, ts), false, "another key fails");
  assert.equal(signedByPartner(h({}), raw, KEY, ts + 301), false, "older than 5 minutes fails");
  assert.equal(signedByPartner(h({ "x-api-key": "y".repeat(32) }), raw, KEY, ts), false, "wrong x-api-key fails");
  assert.equal(signedByPartner({ "x-api-key": KEY }, raw, KEY, ts), false, "unsigned fails");
  assert.equal(signedByPartner(h({}), raw, "short", ts), false, "a short server key never passes");
});

test("campaign check: an established wallet that never held a stock is eligible (200) and the answer is recorded", async () => {
  const db = await seeded();
  try {
    const r = await run(db, ACTIVE, W(1));
    assert.equal(r.status, 200);
    const row: any = (await db.query("SELECT campaign, wallet, result, is_test, evidence FROM stockid_campaign_checks")).rows[0];
    assert.equal(row.result, "eligible");
    assert.equal(row.campaign, "xmas26");
    assert.equal(row.is_test, false);
    assert.equal(row.wallet, W(1));
    assert.equal(row.evidence.tx_count, "25");
    assert.equal(row.evidence.index_block, INDEX.toString());
  } finally { await db.close(); }
});

test("campaign check: holders, past holders, fresh wallets, thin wallets and app contracts are refused (400 with a message)", async () => {
  const db = await seeded();
  try {
    const cases: [Chain, string, string][] = [
      [{ ...ACTIVE, balances: [0n, 7n] }, W(1), "holds_now"],
      [ACTIVE, W(3), "held_before"],
      [{ ...ACTIVE, logsAfterIndex: true }, W(1), "held_before"],
      [{ nonceThen: 0n, nonceNow: 40n }, W(1), "not_active_before"],
      [{ nonceThen: 2n, nonceNow: 5n }, W(1), "too_few_tx"],
      [{ ...ACTIVE, codeNow: "app" }, W(1), "contract"],
    ];
    for (const [chain, w, want] of cases) {
      const r = await run(db, chain, w);
      assert.equal(r.status, 400, want);
      assert.equal((r.body as any).message, message(want as never, { active_label: "1 Nov 2026", min_tx: 10 }));
      assert.ok(String((r.body as any).message).length <= 200);
    }
    const results = (await db.query<{ result: string }>("SELECT result FROM stockid_campaign_checks ORDER BY id")).rows.map((r) => r.result);
    assert.deepEqual(results, cases.map((c) => c[2]));
  } finally { await db.close(); }
});

test("campaign check: a smart wallet deployed before the cut-off counts its EntryPoint nonce", async () => {
  const db = await seeded();
  try {
    assert.equal((await run(db, { codeNow: "4337", codeThen: true, epNonce: 12n }, W(5))).status, 200);
    assert.equal((await run(db, { codeNow: "4337", codeThen: true, epNonce: 3n }, W(5))).status, 400);
    assert.equal((await run(db, { codeNow: "4337", codeThen: false, epNonce: 50n }, W(5))).status, 400, "deployed after the cut-off");
    assert.equal((await run(db, { codeNow: "4337", codeThen: true, epNonce: 6n, epNonceXchain: 4n }, W(5))).status, 200, "cross-chain key 8453 counts, by sequence only");
    assert.equal((await run(db, { codeNow: "4337fake", codeThen: true, epNonce: 99n, nonceThen: 4n, nonceNow: 99n }, W(5))).status, 400, "a non-canonical EntryPoint is an app contract");
    const fake: any = (await db.query("SELECT result FROM stockid_campaign_checks ORDER BY id DESC LIMIT 1")).rows[0];
    assert.equal(fake.result, "contract");
    // an EIP-7702 account is an EOA: its own nonce counts, nothing its code reports
    assert.equal((await run(db, { codeNow: "7702", nonceThen: 4n, nonceNow: 25n }, W(6))).status, 200);
    assert.equal((await run(db, { codeNow: "7702", nonceThen: 4n, nonceNow: 3n, epNonce: 99n }, W(6))).status, 400);
  } finally { await db.close(); }
});

test("campaign check: unknown never passes (stale index, RPC failure, timeout → 503, recorded as unknown)", async () => {
  const db = await seeded();
  try {
    assert.equal((await run(db, { ...ACTIVE, headTime: NOW_S + 2 * 86_400 }, W(1))).status, 503, "index 2.5 days old");
    assert.equal((await run(db, { ...ACTIVE, fail: "eth_getLogs" }, W(1))).status, 503);
    assert.equal((await run(db, { ...ACTIVE, fail: "eth_getTransactionCount" }, W(1))).status, 503);
    const slow = async () => new Promise(() => {});
    const r = await campaignCheck(db as never, slow as never, body(W(1)), { now: DURING, timeoutMs: 50 });
    assert.equal(r.status, 503);
    const rows = (await db.query<{ result: string }>("SELECT result FROM stockid_campaign_checks")).rows;
    assert.ok(rows.length === 4 && rows.every((x) => x.result === "unknown"));
  } finally { await db.close(); }
});

test("campaign check: closed campaigns, wrong chain and the partner's test button", async () => {
  const db = await seeded({ status: "draft" });
  try {
    const closed = await run(db, ACTIVE, W(1));
    assert.equal(closed.status, 400);
    assert.equal((closed.body as any).message, "This campaign is not open right now.");
    const before = await seeded();
    try { assert.equal((await run(before, ACTIVE, W(1), {}, new Date("2026-12-24T23:59:00Z"))).status, 400, "before the start"); } finally { await before.close(); }
    assert.equal((await run(db, ACTIVE, W(1), { chainId: 1, blockchain: "ethereum", campaignId: "test", questId: "test" })).status, 400);
    const t = await run(db, ACTIVE, W(1), { campaignId: "test", questId: "test" });
    assert.equal(t.status, 200, "the test button uses the draft campaign's rules");
    const rows: any[] = (await db.query("SELECT campaign, is_test FROM stockid_campaign_checks WHERE result = 'eligible'")).rows;
    assert.deepEqual(rows.map((r) => [r.campaign, r.is_test]), [["test", true]]);
    assert.equal((await campaignCheck(db as never, fakeRpc(ACTIVE) as never, body(W(1), { campaignId: "nope" }), { now: DURING })).status, 503, "unknown campaign");
    assert.equal((await campaignCheck(db as never, fakeRpc(ACTIVE) as never, body(W(1), { campaignId: "xmas26", questId: "test" }), { now: DURING })).status, 400, "questId test never opens a closed campaign");
    assert.equal((await campaignCheck(db as never, fakeRpc(ACTIVE) as never, body("0x123", { campaignId: "test" }), { now: DURING })).status, 422, "bad wallet");
  } finally { await db.close(); }
});

test("campaign check: lenient on the partner's ids and chain format; a retried request keeps its latest answer", async () => {
  const db = await seeded();
  try {
    assert.equal((await run(db, ACTIVE, W(1), { userId: "user-81", chainId: "8453", blockchain: "Base" })).status, 200);
    const again = body(W(1), { requestId: "same-1" });
    assert.equal((await campaignCheck(db as never, fakeRpc({ ...ACTIVE, fail: "eth_getLogs" }) as never, again, { now: DURING })).status, 503);
    assert.equal((await campaignCheck(db as never, fakeRpc(ACTIVE) as never, again, { now: DURING })).status, 200);
    const rows: any[] = (await db.query("SELECT result FROM stockid_campaign_checks WHERE request_id = 'same-1'")).rows;
    assert.deepEqual(rows.map((r) => r.result), ["eligible"]);
  } finally { await db.close(); }
});

test("campaign check: an eligible answer that could not be recorded is not given (503)", async () => {
  const db = await seeded();
  try {
    const broken = { query: (sql: string, a?: unknown[]) => (sql.includes("stockid_campaign_log") ? Promise.reject(new Error("db down")) : db.query(sql, a as never)) };
    assert.equal((await campaignCheck(broken as never, fakeRpc(ACTIVE) as never, body(W(1)), { now: DURING })).status, 503);
  } finally { await db.close(); }
});

test("campaign check route: off without a key, 401 unsigned, signed calls answered, never in the public usage log", async () => {
  const db = await seeded();
  const handler = createHandler(db);
  const srv = createServer((req, res) => void handler(req, res));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/v1/stockid/campaign-check`;
  const prev = process.env.STOCKID_CAMPAIGN_KEY, prevRpc = process.env.CAMPAIGN_RPC_URL;
  try {
    delete process.env.STOCKID_CAMPAIGN_KEY;
    const raw = body(W(1), { campaignId: "nope" });
    assert.equal((await fetch(url, { method: "POST", body: raw, headers: { "content-type": "application/json" } })).status, 503, "not switched on");
    process.env.STOCKID_CAMPAIGN_KEY = KEY;
    delete process.env.CAMPAIGN_RPC_URL;
    assert.equal((await fetch(url, { method: "POST", body: raw })).status, 503, "no campaign RPC: not switched on");
    process.env.CAMPAIGN_RPC_URL = "http://127.0.0.1:9"; // never reached: unknown campaigns answer before the chain
    assert.equal((await fetch(url, { method: "POST", body: raw, headers: { "content-type": "application/json" } })).status, 401);
    assert.equal((await fetch(url)).status, 405);
    const ts = Math.floor(Date.now() / 1000);
    const signed = await fetch(url, { method: "POST", body: raw, headers: { "content-type": "application/json", "x-api-key": KEY, "x-giftedstock-timestamp": String(ts), "x-giftedstock-signature": createHmac("sha256", KEY).update(`${ts}.${raw}`).digest("hex") } });
    assert.equal(signed.status, 503, "signed, unknown campaign: answered without touching the chain");
    const spaced = JSON.stringify(JSON.parse(raw), null, 2); // the signature covers the bytes as sent, not a re-serialisation
    const s2 = await fetch(url, { method: "POST", body: spaced, headers: { "content-type": "application/json", "x-api-key": KEY, "x-giftedstock-timestamp": String(ts), "x-giftedstock-signature": createHmac("sha256", KEY).update(`${ts}.${spaced}`).digest("hex") } });
    assert.equal(s2.status, 503, "pretty-printed JSON verifies too");
    await new Promise((r) => setTimeout(r, 300));
    const logged = (await db.query<{ n: number }>("SELECT count(*)::int n FROM api_requests WHERE route LIKE '%campaign%'")).rows[0].n;
    assert.equal(logged, 0, "kept out of the public usage log");
  } finally {
    if (prev === undefined) delete process.env.STOCKID_CAMPAIGN_KEY; else process.env.STOCKID_CAMPAIGN_KEY = prev;
    if (prevRpc === undefined) delete process.env.CAMPAIGN_RPC_URL; else process.env.CAMPAIGN_RPC_URL = prevRpc;
    srv.close(); await db.close();
  }
});

// ---- first_stock_v2: never held OR Stock ID revealed while the campaign was open (founder, 2026-12-14) ----
const reveal = async (db: any, a: string, at: string) => {
  await db.query("SET TIME ZONE 'UTC'");
  // the function stamps now(); tests set the stored time directly to place the reveal inside or outside the window
  await db.query("INSERT INTO stockid_campaign_reveals (campaign, address, first_at, last_at) VALUES ('xmas26', $1, $2, $2)", [a, at]);
};

test("v2: a holder whose Stock ID was revealed during the campaign is eligible; without a reveal it is told to reveal", async () => {
  const db = await seeded({ rule: RULE_VERSION_V2 });
  try {
    const holder: Chain = { ...ACTIVE, balances: [0n, 7n] };
    const before = await run(db, holder, W(1));
    assert.equal(before.status, 400);
    assert.equal((before.body as any).message, REVEAL_HINT);
    assert.ok(REVEAL_HINT.length <= 200);
    const past = await run(db, ACTIVE, W(3));
    assert.equal((past.body as any).message, REVEAL_HINT);
    await reveal(db, W(1), "2026-12-25T06:00:00Z");
    const after = await run(db, holder, W(1));
    assert.equal(after.status, 200);
    const row: any = (await db.query("SELECT result, evidence FROM stockid_campaign_checks ORDER BY id DESC LIMIT 1")).rows[0];
    assert.equal(row.result, "eligible");
    assert.equal(row.evidence.eligible_by, "stockid_revealed");
    assert.equal(row.evidence.rule_version, RULE_VERSION_V2);
  } finally { await db.close(); }
});

test("v2: a never-held wallet is still eligible without a reveal; the anti-bot rules apply to revealed wallets too", async () => {
  const db = await seeded({ rule: RULE_VERSION_V2 });
  try {
    const r = await run(db, ACTIVE, W(1));
    assert.equal(r.status, 200);
    const row: any = (await db.query("SELECT evidence FROM stockid_campaign_checks ORDER BY id DESC LIMIT 1")).rows[0];
    assert.equal(row.evidence.eligible_by, "first_stock");
    await reveal(db, W(2), "2026-12-25T06:00:00Z");
    for (const [chain, want] of [[{ nonceThen: 0n, nonceNow: 40n }, "not_active_before"], [{ nonceThen: 2n, nonceNow: 5n }, "too_few_tx"], [{ ...ACTIVE, codeNow: "app" }, "contract"]] as [Chain, string][]) {
      const x = await run(db, chain, W(2));
      assert.equal(x.status, 400, want);
      assert.equal((x.body as any).message, message(want as never, { active_label: "1 Nov 2026", min_tx: 10 }));
    }
  } finally { await db.close(); }
});

test("v2: a reveal again after a campaign was re-dated counts (latest time is kept)", async () => {
  const db = await seeded({ rule: RULE_VERSION_V2 });
  try {
    await db.query("INSERT INTO stockid_campaign_reveals (campaign, address, first_at, last_at) VALUES ('xmas26', $1, '2026-12-20T00:00:00Z', '2026-12-25T08:00:00Z')", [W(1)]);
    assert.equal((await run(db, { ...ACTIVE, balances: [1n, 0n] }, W(1))).status, 200);
  } finally { await db.close(); }
});

test("v2: a reveal before the campaign opened does not count; a v1 campaign ignores reveals", async () => {
  const db = await seeded({ rule: RULE_VERSION_V2 });
  try {
    await reveal(db, W(1), "2026-12-20T00:00:00Z");
    const r = await run(db, { ...ACTIVE, balances: [1n, 0n] }, W(1));
    assert.equal(r.status, 400);
  } finally { await db.close(); }
  const db1 = await seeded();
  try {
    await reveal(db1, W(1), "2026-12-25T06:00:00Z");
    const r = await run(db1, { ...ACTIVE, balances: [1n, 0n] }, W(1));
    assert.equal(r.status, 400);
    assert.equal((r.body as any).message, message("holds_now"));
  } finally { await db1.close(); }
});

test("reveal recorder: stores only while a live v2 campaign is open, once per address, never otherwise", async () => {
  const db = await seeded({ rule: RULE_VERSION_V2 });
  try {
    const count = async () => Number((await db.query<{ n: number }>("SELECT count(*)::int n FROM stockid_campaign_reveals")).rows[0].n);
    // outside the campaign window nothing is stored (window set in the past, so the test never depends on today's date)
    await db.query("UPDATE stockid_campaigns SET starts_at = now() - interval '3 days', ends_at = now() - interval '2 days'");
    await recordReveal(db as never, W(5));
    assert.equal(await count(), 0);
    await db.query("UPDATE stockid_campaigns SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour'");
    await recordReveal(db as never, W(5).toUpperCase().replace("0X", "0x"));
    await recordReveal(db as never, W(5));
    await recordReveal(db as never, "not-an-address");
    assert.equal(await count(), 1);
    await db.query("UPDATE stockid_campaigns SET status = 'draft'");
    await recordReveal(db as never, W(6));
    assert.equal(await count(), 1, "a draft campaign stores nothing");
    await db.query("UPDATE stockid_campaigns SET status = 'live', rule_version = $1", [RULE_VERSION]);
    await recordReveal(db as never, W(6));
    assert.equal(await count(), 1, "a v1 campaign stores nothing");
  } finally { await db.close(); }
});

test("reveal route: 400 for a bad address, 200 otherwise, never in the public usage log", async () => {
  const db = await seeded({ rule: RULE_VERSION_V2 });
  await db.query("UPDATE stockid_campaigns SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour'");
  const handler = createHandler(db);
  const srv = createServer((req, res) => void handler(req, res));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  try {
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const post = (b: unknown) => fetch(base + "/v1/stockid/reveal", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
    assert.equal((await post({ address: "nope" })).status, 400);
    assert.equal((await post({ address: W(7) })).status, 200);
    assert.equal((await fetch(base + "/v1/stockid/reveal")).status, 405);
    await new Promise((r) => setTimeout(r, 300));
    const stored = (await db.query<{ address: string }>("SELECT address FROM stockid_campaign_reveals")).rows.map((r) => r.address);
    assert.deepEqual(stored, [W(7)]);
    const logged = (await db.query<{ n: number }>("SELECT count(*)::int n FROM api_requests WHERE route LIKE '%reveal%'")).rows[0].n;
    assert.equal(logged, 0, "kept out of the public usage log");
  } finally { srv.close(); await db.close(); }
});

test("Christmas banner: /v1/stockid/stats shows a live campaign only with a known GiftedStock https link", async () => {
  const { CAMPAIGN_LINKS, campaignLink } = await import("../src/api/stockid.ts");
  assert.equal(campaignLink("xmas26"), null, "no link, no banner");
  CAMPAIGN_LINKS.xmas26 = "http://giftedstock.app/c/x";
  assert.equal(campaignLink("xmas26"), null, "http refused");
  CAMPAIGN_LINKS.xmas26 = "https://evil.example/c/x";
  assert.equal(campaignLink("xmas26"), null, "other hosts refused");
  CAMPAIGN_LINKS.xmas26 = "https://giftedstock.app/c/x";
  assert.equal(campaignLink("xmas26"), "https://giftedstock.app/c/x");
  delete CAMPAIGN_LINKS.xmas26;
  const db = await seeded();
  const handler = createHandler(db);
  const srv = createServer((req, res) => void handler(req, res));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  try {
    await db.query("UPDATE stockid_campaigns SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour'");
    const j = await (await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/v1/stockid/stats`)).json();
    assert.ok("live_campaign" in j.data);
    assert.equal(j.data.live_campaign, null, "live but no link configured: no banner");
    const html = readFileSync(new URL("../public/stockid.html", import.meta.url), "utf8");
    assert.match(html, /id="xb"/); assert.match(html, /id="xn"/);
    assert.match(html, /lc && \/\^https:/, "the page only links https");
  } finally { srv.close(); await db.close(); }
});

test("Christmas banner: the live khot3 campaign links to its GiftedStock page", async () => {
  const { campaignLink } = await import("../src/api/stockid.ts");
  assert.equal(campaignLink("khot3"), "https://www.giftedstock.com/campaign/keldrin/khot3");
});

// ---- "check in for 2027" (founder approved 2026-12-28): checked_new_v1 / checked_holder_v1 + the /newyear steps ----
import { newyearPreflight, NO_CHECK_HINT, HOLDER_HINT, NEW_HINT, RULE_CHECKED_NEW, RULE_CHECKED_HOLDER } from "../src/api/campaignCheck.ts";
import { cardFacts, recordAssetCheck, campaignEvent, newyearCardSvg } from "../src/api/newyear.ts";

/** Two live campaigns around the real clock (the database functions use now()), plus the seeded registry and index. */
async function seededNy(opts: { open?: boolean } = {}) {
  const db = await seeded({ status: "ended" });
  const [s, e] = opts.open === false ? ["now() - interval '3 hours'", "now() - interval '1 hour'"] : ["now() - interval '1 hour'", "now() + interval '1 hour'"];
  for (const [code, rule] of [["ny27new", RULE_CHECKED_NEW], ["ny27hold", RULE_CHECKED_HOLDER]])
    await db.query(`INSERT INTO stockid_campaigns (code, provider, partner_slug, title, rule_version, active_block, active_label, min_tx, starts_at, ends_at, status)
      VALUES ($1, 'giftedstock', 'keldrin', 'check in for 2027', $2, $3, '1 Nov 2026', 10, ${s}, ${e}, 'live')`, [code, rule, CUT.toString()]);
  return db;
}
const NOW = () => new Date();
const CHECKS = [{ id: "identity", result: "pass" }, { id: "nav_feed", result: "pass" }, { id: "nav_freshness", result: "pass" }, { id: "market_session", result: "review" }, { id: "nav_dex_gap", result: "pass" }];
const runNy = (db: any, chain: Chain, wallet: string, code: string) => campaignCheck(db, fakeRpc(chain) as never, body(wallet, { campaignId: code }), { now: NOW() });

test("new year: no check → told to run one first (400); after a server-run check, first-timer and holder each pass only their own campaign", async () => {
  const db = await seededNy();
  try {
    let r = await runNy(db, ACTIVE, W(1), "ny27new");
    assert.equal(r.status, 400); assert.equal(r.body.message, NO_CHECK_HINT);
    assert.equal(await recordAssetCheck(db as never, W(1), T[1], "NVDAc", "review_required", CHECKS), true);
    assert.equal(await recordAssetCheck(db as never, W(3), T[1], "NVDAc", "review_required", CHECKS), true);
    r = await runNy(db, ACTIVE, W(1), "ny27hold");
    assert.equal(r.status, 400); assert.equal(r.body.message, NEW_HINT, "a checked first-timer is pointed away from the holders campaign");
    r = await runNy(db, ACTIVE, W(1), "ny27new");
    assert.equal(r.status, 200, "…and enters the first-timers campaign");
    r = await runNy(db, ACTIVE, W(3), "ny27new");
    assert.equal(r.status, 400); assert.equal(r.body.message, HOLDER_HINT, "a past holder is pointed to the holders campaign");
    r = await runNy(db, ACTIVE, W(3), "ny27hold");
    assert.equal(r.status, 200, "a checked past holder enters the holders campaign");
    const rows: any[] = (await db.query("SELECT campaign, wallet, result, evidence->>'eligible_by' AS by FROM stockid_campaign_checks ORDER BY id")).rows;
    assert.deepEqual(rows.map((x) => x.result), ["no_check", "never_held", "eligible", "held_before", "eligible"]);
    assert.deepEqual(rows.filter((x) => x.result === "eligible").map((x) => x.by), ["checked_first_time", "checked_holder"]);
  } finally { await db.close(); }
});

test("new year: anti-bot rules still come first, and unknown never passes", async () => {
  const db = await seededNy();
  try {
    await recordAssetCheck(db as never, W(1), T[1], "NVDAc", "review_required", CHECKS);
    let r = await runNy(db, { nonceThen: 0n, nonceNow: 40n }, W(1), "ny27new");
    assert.equal(r.status, 400); assert.match(String(r.body.message), /not active on Base/);
    r = await runNy(db, { ...ACTIVE, codeNow: "app" }, W(1), "ny27hold");
    assert.equal(r.status, 400); assert.match(String(r.body.message), /app contract/);
    r = await runNy(db, { ...ACTIVE, fail: "eth_call" }, W(1), "ny27new");
    assert.equal(r.status, 503, "a balance that cannot be read is never a yes");
  } finally { await db.close(); }
});

test("new year: checks and events are stored only while a checked campaign is open; a check from before it does not count", async () => {
  const closed = await seededNy({ open: false });
  try {
    assert.equal(await recordAssetCheck(closed as never, W(1), T[1], "NVDAc", "review_required", CHECKS), false);
    assert.equal(await campaignEvent(closed as never, "page_view", null, "", "1.2.3.4"), false);
    assert.equal((await closed.query("SELECT count(*)::int n FROM campaign_asset_checks")).rows[0].n, 0);
  } finally { await closed.close(); }
  const db = await seededNy();
  try {
    await db.query("INSERT INTO campaign_asset_checks (at, address, contract, symbol, status) VALUES (now() - interval '2 hours', $1, $2, 'NVDAc', 'review_required')", [W(1), T[1]]);
    const r = await runNy(db, ACTIVE, W(1), "ny27new");
    assert.equal(r.status, 400, "a check before the campaign opened does not count");
    assert.equal(await campaignEvent(db as never, "page_view", null, "", "1.2.3.4"), true);
    assert.equal(await campaignEvent(db as never, "not_a_kind", null, "", "1.2.3.4"), false);
    assert.equal(await campaignEvent(db as never, "card_made", "0xnope", "", "1.2.3.4"), false);
    const ev: any = (await db.query("SELECT kind, address, client_hash FROM campaign_events")).rows[0];
    assert.equal(ev.address, null); assert.notEqual(ev.client_hash, "1.2.3.4", "no IP address is stored");
  } finally { await db.close(); }
});

test("new year: the step-1 preflight says which campaign fits; closed and fresh wallets are refused", async () => {
  const db = await seededNy();
  try {
    let p = await newyearPreflight(db as never, fakeRpc(ACTIVE) as never, W(1));
    assert.deepEqual([p.ok, p.first_timer, p.campaign], [true, true, "ny27new"]);
    p = await newyearPreflight(db as never, fakeRpc(ACTIVE) as never, W(3));
    assert.deepEqual([p.ok, p.first_timer, p.campaign], [true, false, "ny27hold"]);
    p = await newyearPreflight(db as never, fakeRpc({ nonceThen: 0n, nonceNow: 40n }) as never, W(1));
    assert.deepEqual([p.ok, p.reason], [false, "not_active_before"]);
    p = await newyearPreflight(db as never, fakeRpc({ ...ACTIVE, fail: "eth_blockNumber" }) as never, W(1));
    assert.deepEqual([p.ok, p.reason], [false, "unknown"]);
  } finally { await db.close(); }
  const closed = await seededNy({ open: false });
  try {
    const p = await newyearPreflight(closed as never, fakeRpc(ACTIVE) as never, W(1));
    assert.deepEqual([p.ok, p.reason], [false, "closed"]);
  } finally { await closed.close(); }
});

test("new year card: names only what passed, says market closed as a fact, flags failures, never says verified or free", () => {
  const ok = cardFacts("review_required", CHECKS.map((c) => `${c.id}:${c.result}`));
  assert.deepEqual(ok.lines, ["real token ✓", "NAV fresh ✓", "DEX near NAV ✓", "market closed"]);
  const bad = cardFacts("verification_failed", ["identity:fail", "nav_feed:pass"]);
  assert.equal(bad.flagged, true); assert.deepEqual(bad.lines, ["keldrin flagged something on this token"]);
  assert.deepEqual(cardFacts("insufficient_information", ["identity:unknown"]).lines, ["checked with keldrin"]);
  const svg = newyearCardSvg({ title: "Specialist", address_short: "0x12…34" }, { symbol: "NVDAc", status: "review_required", results: CHECKS.map((c) => `${c.id}:${c.result}`) });
  assert.match(svg, /FIRST CHECK OF 2027/); assert.match(svg, /NVDAc/);
  for (const bannedWord of [/\bverified\b/i, /\bfree\b/i, /\bsafe\b/i, /partner/i]) assert.doesNotMatch(svg, bannedWord);
});

test("new year routes: config from the campaigns table, page events, card only after a check, admin view behind the key, none in the usage log", async () => {
  const db = await seededNy();
  const handler = createHandler(db);
  const srv = createServer((req, res) => void handler(req, res));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const post = (p: string, b: unknown) => fetch(base + p, { method: "POST", body: JSON.stringify(b), headers: { "content-type": "application/json" } });
  const prevRpc = process.env.CAMPAIGN_RPC_URL, prevAdmin = process.env.KELDRIN_ADMIN_TOKEN;
  try {
    const cfg: any = await (await fetch(base + "/v1/newyear/config")).json();
    assert.equal(cfg.data.open, true);
    assert.deepEqual(cfg.data.campaigns.map((c: any) => c.for).sort(), ["first_timers", "holders"]);
    assert.equal((await post("/v1/newyear/event", { kind: "page_view" })).status, 200);
    assert.equal((await post("/v1/newyear/event", { kind: "wallet_pass", address: W(1) })).status, 400, "the page cannot report a wallet pass itself");
    assert.equal((await post("/v1/newyear/event", { kind: "check_run", address: W(1) })).status, 400, "…or a check");
    assert.equal((await fetch(base + "/v1/newyear/event")).status, 405);
    delete process.env.CAMPAIGN_RPC_URL;
    assert.equal((await post("/v1/newyear/start", { address: W(1) })).status, 503, "no campaign RPC: not switched on");
    assert.equal((await post("/v1/newyear/start", { address: "0x12" })).status, 400);
    assert.equal((await post("/v1/newyear/check", { address: W(1), token: "NOPEc" })).status, 400);
    assert.equal((await fetch(`${base}/newyear/card/${W(1)}.png`)).status, 404, "no card without a check");
    await recordAssetCheck(db as never, W(1), T[1], "NVDAc", "review_required", CHECKS);
    const card = await fetch(`${base}/newyear/card/${W(1)}.png`);
    assert.equal(card.status, 200); assert.equal(card.headers.get("content-type"), "image/png");
    process.env.KELDRIN_ADMIN_TOKEN = "a".repeat(32);
    assert.equal((await fetch(base + "/v1/internal/newyear")).status, 401);
    const adm: any = await (await fetch(base + "/v1/internal/newyear?format=export", { headers: { authorization: "Bearer " + "a".repeat(32) } })).json();
    assert.equal(adm.data.summary.page_views, 1);
    assert.equal(adm.data.summary.checks_run, 1);
    assert.equal(adm.data.checks[0].symbol, "NVDAc");
    assert.ok("before" in adm.data.comparison && "window" in adm.data.comparison);
    await new Promise((r) => setTimeout(r, 300));
    const logged = (await db.query<{ n: number }>("SELECT count(*)::int n FROM api_requests WHERE route LIKE '%/v1/newyear/%' AND route <> '/v1/newyear/config'")).rows[0].n;
    assert.equal(logged, 0, "campaign steps are kept out of the public usage log");
  } finally {
    if (prevRpc === undefined) delete process.env.CAMPAIGN_RPC_URL; else process.env.CAMPAIGN_RPC_URL = prevRpc;
    if (prevAdmin === undefined) delete process.env.KELDRIN_ADMIN_TOKEN; else process.env.KELDRIN_ADMIN_TOKEN = prevAdmin;
    srv.close(); await db.close();
  }
});

test("new year: one box per wallet across both campaigns — a first-timer who then receives a stock is refused by the holders campaign", async () => {
  const db = await seededNy();
  try {
    await recordAssetCheck(db as never, W(1), T[1], "NVDAc", "review_required", CHECKS);
    assert.equal((await runNy(db, ACTIVE, W(1), "ny27new")).status, 200);
    const r = await runNy(db, { ...ACTIVE, balances: [0n, 5n] }, W(1), "ny27hold"); // it now holds its box
    assert.equal(r.status, 400); assert.match(String(r.body.message), /One box per wallet/);
    assert.equal((await runNy(db, ACTIVE, W(1), "ny27new")).status, 200, "a retry in its own campaign still answers yes");
  } finally { await db.close(); }
});

test("new year: visitor hash changes daily, differs from the usage log's, and is empty on rows with an address", async () => {
  const { visitorHash } = await import("../src/api/newyear.ts");
  const { clientHash } = await import("../src/api/trial.ts");
  const d1 = new Date("2027-01-02T10:00:00Z"), d2 = new Date("2027-01-03T10:00:00Z");
  assert.notEqual(visitorHash("1.2.3.4", d1), visitorHash("1.2.3.4", d2));
  assert.notEqual(visitorHash("1.2.3.4", d1), clientHash("1.2.3.4"));
  const db = await seededNy();
  try {
    await campaignEvent(db as never, "card_made", W(1), "NVDAc", "1.2.3.4");
    assert.equal((await db.query<any>("SELECT client_hash FROM campaign_events")).rows[0].client_hash, "");
  } finally { await db.close(); }
});

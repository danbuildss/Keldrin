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
import { campaignCheck, signedByPartner, message, recordReveal, RULE_VERSION, RULE_VERSION_V2, RULE_VERSION_V3, REVEAL_HINT } from "../src/api/campaignCheck.ts";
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

// ---- Part 2 (founder chose "mostly first-timers", 2026-12-25): first_stock_v3 + one box per wallet ----
test("v3: a never-held wallet must also reveal its Stock ID; holders are refused even after revealing", async () => {
  const db = await seeded({ rule: RULE_VERSION_V3 });
  try {
    const before = await run(db, ACTIVE, W(1));
    assert.equal(before.status, 400);
    assert.equal((before.body as any).message, message("needs_reveal"));
    await reveal(db, W(1), "2026-12-25T06:00:00Z");
    const after = await run(db, ACTIVE, W(1));
    assert.equal(after.status, 200);
    const row: any = (await db.query("SELECT result, evidence FROM stockid_campaign_checks ORDER BY id DESC LIMIT 1")).rows[0];
    assert.equal(row.result, "eligible");
    assert.equal(row.evidence.eligible_by, "first_stock_and_revealed");
    // a holder that revealed: v3 is for first-timers only
    await reveal(db, W(2), "2026-12-25T06:00:00Z");
    const holder = await run(db, { ...ACTIVE, balances: [0n, 7n] }, W(2));
    assert.equal((holder.body as any).message, message("holds_now"));
    await reveal(db, W(3), "2026-12-25T06:00:00Z"); // W(3) is in the holder index
    assert.equal(((await run(db, ACTIVE, W(3))).body as any).message, message("held_before"));
    // a reveal before the window does not count; fresh wallets still fail first
    await reveal(db, W(4), "2026-12-20T06:00:00Z");
    assert.equal(((await run(db, ACTIVE, W(4))).body as any).message, message("needs_reveal"));
    await reveal(db, W(5), "2026-12-25T06:00:00Z");
    assert.equal(((await run(db, { nonceThen: 0n, nonceNow: 40n }, W(5))).body as any).message, message("not_active_before", { active_label: "1 Nov 2026", min_tx: 10 }));
  } finally { await db.close(); }
});

test("one box per wallet: a campaign with exclusive_with refuses a wallet that passed in the sibling; tests do not count", async () => {
  const db = await seeded({ rule: RULE_VERSION_V2 });
  try {
    await db.query("UPDATE stockid_campaigns SET exclusive_with = 'first26' WHERE code = 'xmas26'");
    await db.query("INSERT INTO stockid_campaign_checks (campaign, request_id, wallet, result, is_test, evidence) VALUES ('first26', 'a1', $1, 'eligible', false, '{}'), ('first26', 'a2', $2, 'eligible', true, '{}'), ('first26', 'a3', $3, 'needs_reveal', false, '{}')", [W(1), W(2), W(6)]);
    const r = await run(db, ACTIVE, W(1));
    assert.equal(r.status, 400);
    assert.equal((r.body as any).message, message("claimed_elsewhere"));
    const row: any = (await db.query("SELECT result, evidence FROM stockid_campaign_checks ORDER BY id DESC LIMIT 1")).rows[0];
    assert.equal(row.result, "claimed_elsewhere");
    assert.equal(row.evidence.exclusive_with, "first26");
    assert.equal((await run(db, ACTIVE, W(2))).status, 200); // only a test check in the sibling
    assert.equal((await run(db, ACTIVE, W(6))).status, 200); // checked there but did not pass
    for (const m of [message("needs_reveal"), message("claimed_elsewhere")]) assert.ok(m.length > 0 && m.length <= 200);
  } finally { await db.close(); }
});

test("reveal recorder: a live v3 campaign stores reveals too", async () => {
  const db = await seeded({ rule: RULE_VERSION_V3 });
  try {
    await db.query("UPDATE stockid_campaigns SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour'");
    await recordReveal(db as never, W(7));
    assert.equal((await db.query("SELECT 1 FROM stockid_campaign_reveals WHERE address = $1", [W(7)])).rows.length, 1);
  } finally { await db.close(); }
});

test("Part 2 banner: first-timer campaigns are listed first, unknown links dropped; the endpoint serves the list", async () => {
  const { liveCampaignList } = await import("../src/api/stockid.ts");
  const links: Record<string, string> = { a: "https://www.giftedstock.com/campaign/keldrin/a", b: "https://www.giftedstock.com/campaign/keldrin/b" };
  const rows = [{ code: "a", title: "Stock ID holders", ends_at: "x", rule_version: "first_stock_v2" }, { code: "c", title: "no link", ends_at: "x", rule_version: "first_stock_v3" }, { code: "b", title: "Your First Stock", ends_at: "x", rule_version: "first_stock_v3" }];
  assert.deepEqual(liveCampaignList(rows, (c) => links[c] ?? null).map((x) => [x.audience, x.title]), [["first_time", "Your First Stock"], ["anyone", "Stock ID holders"]]);
  // the endpoint, with the real khot3 link: live_campaigns lists it, live_campaign stays as before (no audience field)
  const db = await seeded({ rule: RULE_VERSION_V2 });
  await db.query("UPDATE stockid_campaigns SET code = 'khot3', starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour'");
  const handler = createHandler(db);
  const srv = createServer((req, res) => void handler(req, res));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  try {
    const j = await (await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/v1/stockid/stats`)).json();
    assert.equal(j.data.live_campaigns.length, 1);
    assert.equal(j.data.live_campaigns[0].audience, "anyone");
    assert.equal(j.data.live_campaign.url, "https://www.giftedstock.com/campaign/keldrin/khot3");
    assert.ok(!("audience" in j.data.live_campaign));
    const page = readFileSync(new URL("../public/stockid.html", import.meta.url), "utf8");
    assert.match(page, /Claim your first stock/); assert.match(page, /One box per wallet/);
  } finally { srv.close(); await db.close(); }
});

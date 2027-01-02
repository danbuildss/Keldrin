import { readFileSync } from "node:fs";
// Public product experience: /v1/stats counts from real tables and payments counted onchain (fake chain here).
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, upsertAsset } from "../src/db/db.ts";
import { stats } from "../src/api/stats.ts";
import { indexPayments, scanPayments } from "../src/pipeline/payments.ts";

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const pad = (a: string) => "0x" + a.toLowerCase().replace(/^0x/, "").padStart(64, "0");
const ROUTER = "0x8aee621035d93deb3c0c1177fac252dc2dd501a0";
const PAYOUT = "0xb98f0de777eea8c481b64e33d3e0066cea38fa91";
const BUYER = "0x1111111111111111111111111111111111111111";
const amt = (n: number) => "0x" + n.toString(16).padStart(64, "0");

function fakeChain() {
  // tx A: an external buyer pays keldrin (50000); tx B: a Breakra payment (20000) to the same router/payout
  const receipts: Record<string, unknown> = {
    "0xa": { blockNumber: "0x3c2a000", status: "0x1", logs: [{ address: USDC, topics: [TRANSFER, pad(BUYER), pad(ROUTER)], data: amt(50000) }, { address: USDC, topics: [TRANSFER, pad(ROUTER), pad(PAYOUT)], data: amt(47500) }] },
    "0xb": { blockNumber: "0x3c2a001", status: "0x1", logs: [{ address: USDC, topics: [TRANSFER, pad(PAYOUT), pad(ROUTER)], data: amt(20000) }, { address: USDC, topics: [TRANSFER, pad(ROUTER), pad(PAYOUT)], data: amt(19000) }] },
  };
  return async (method: string, params: any[]) => {
    if (method === "eth_blockNumber") return "0x" + (63_085_000).toString(16);
    if (method === "eth_getBlockByNumber") return { number: "0x" + (63_085_000).toString(16) };
    if (method === "eth_getLogs") return [{ transactionHash: "0xa", topics: [], data: "0x" }, { transactionHash: "0xb", topics: [], data: "0x" }];
    if (method === "eth_getTransactionReceipt") return receipts[params[0]];
    throw new Error("unexpected " + method);
  };
}

test("payments: only $0.05 transfers to Bankr's router that were forwarded to the payout wallet count; the owner is not external", async () => {
  const p = await scanPayments(fakeChain(), 63_080_000n, 63_085_000n);
  assert.deepEqual(p.map((x) => x.tx_hash), ["0xa"]);
  assert.equal(p[0].payer, BUYER);
});

test("stats: counts come from the tables; a failed onchain read is reported, never invented", async () => {
  const db = await openDb();
  try {
    await upsertAsset(db, { chain_id: 8453, contract_address: "0xb20000000000000000000078ee7ce2fE4908108C", symbol_registry: "NVDAc", symbol_onchain: "NVDAc", name: "NVIDIA", decimals_registry: 18, decimals_onchain: 18, isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000000000000000000", registry_multiplier_double: 1, first_mint_date: null, observed_block: "1", checks: [], identity_state: "verified" });
    const before: any = await stats(db);
    assert.equal(before.body.data.x402_payments, null, "no scan yet: nothing shown rather than a guess");
    assert.match(before.body.data.x402_payments_unavailable_reason, /not counted yet/);
    const run = await indexPayments(db, fakeChain(), "test");
    assert.equal(run.found, 1);
    await db.query("INSERT INTO dex_pools (chain_id, token_address, venue, pool_ref, currency0, currency1, quote, fee, tick_spacing, hooks, stable, source, discovered_block) VALUES (8453,$1,'uniswap_v3','0xp1','a','b','USDC',3000,null,null,null,'factory','1'),(8453,$1,'uniswap_v3','0xp2','a','b','USDC',500,null,null,null,'factory','1')", ["0xb20000000000000000000078ee7ce2fE4908108C"]);
    await db.query("INSERT INTO dex_reviews (review_id, chain_id, token_address, verdict, pools_checked, detail, checked_at) VALUES ('r1',8453,$1,'CONFIRMED',2,$2,now())", ["0xb20000000000000000000078ee7ce2fE4908108C", JSON.stringify({ covered: ["uniswap_v3:0xp1"] })]);
    const ok: any = await stats(db);
    assert.equal(ok.body.data.dex_pools_verified.count, 1, "only pools in the latest CONFIRMED review are 'verified'");
    assert.equal(ok.body.data.dex_pools_verified.discovered, 2);
    assert.equal(ok.body.data.assets_tracked, 1);
    assert.equal(ok.body.data.x402_payments.payments, 1);
    assert.deepEqual(ok.body.data.confirmed_external_integrations.map((i: { name: string }) => i.name), ["NAVigator", "Sotano", "Metraxia", "agentSTAQ", "ZEUS", "Agent Launchpad", "ChipWorks", "r0", "Bibbvy"]);
    for (const i of ok.body.data.confirmed_external_integrations) assert.match(i.evidence, /^Confirmed in writing/);
    assert.equal(ok.body.data.x402_payments.external_paying_wallets, 1);
    assert.ok(ok.body.data.x402_payments.to_block);
  } finally {
    await db.close();
  }
});

test("payments: the robot scans incrementally from its last scanned block and never re-adds a payment", async () => {
  const db = await openDb();
  try {
    let head = 63_085_000;
    const ranges: string[] = [];
    const base = fakeChain();
    const rpc = async (m: string, p: any[]) => {
      if (m === "eth_getBlockByNumber") return { number: "0x" + head.toString(16) };
      if (m === "eth_getLogs") { if (p[0].topics[1] !== null) ranges.push(p[0].fromBlock); return base(m, p); } // Bankr scan only
      return base(m, p);
    };
    const first = await indexPayments(db, rpc, "test");
    assert.equal(first.found, 1);
    const full = ranges.length;
    head += 50;
    const second = await indexPayments(db, rpc, "test");
    assert.equal(ranges.length, full + 1, "only the new blocks are scanned");
    assert.equal(BigInt(ranges.at(-1)!), first.to + 1n);
    assert.equal(second.found, 1, "the fake chain returns the same tx again");
    const n = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM x402_payments")).rows[0].n;
    assert.equal(n, 1, "ON CONFLICT DO NOTHING: one payment stays one row");
    assert.equal((await indexPayments(db, rpc, "test")).skipped, true, "head unchanged: nothing to scan");
  } finally {
    await db.close();
  }
});

test("payments: the robot only scans up to the finalized block, and a missing receipt fails the run instead of skipping a payment", async () => {
  const db = await openDb();
  try {
    const base = fakeChain();
    const asked: string[] = [];
    const rpc = async (m: string, p: any[]) => {
      if (m === "eth_getBlockByNumber") { asked.push(p[0]); return { number: "0x" + (63_084_000).toString(16) }; }
      if (m === "eth_getTransactionReceipt") return null;
      return base(m, p);
    };
    await assert.rejects(indexPayments(db, rpc, "test"), /receipt unavailable/);
    assert.deepEqual(asked, ["finalized"]);
    assert.equal((await db.query<{ n: number }>("SELECT count(*)::int AS n FROM x402_payment_scans")).rows[0].n, 0, "no scan row: the blocks are retried next run");
  } finally {
    await db.close();
  }
});

test("direct x402 payments (Coinbase CDP): only an EIP-3009 transfer of $0.05 or $0.001 into the direct payout counts; internal and external are separated", async () => {
  const { scanDirectPayments, DIRECT_PAY_TO } = await import("../src/pipeline/payments.ts");
  const AUTH = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
  const FOUNDER = "0x2222222222222222222222222222222222222222";
  const pay = (from: string, n: number, auth = true) => ({ blockNumber: "0x3c2a010", status: "0x1", logs: [...(auth ? [{ address: USDC, topics: [AUTH, pad(from), "0x" + "77".repeat(32)], data: "0x" }] : []), { address: USDC, topics: [TRANSFER, pad(from), pad(DIRECT_PAY_TO)], data: amt(n) }] });
  const receipts: Record<string, unknown> = {
    "0xc1": pay(BUYER, 1000), // external, $0.001
    "0xc2": pay(BUYER, 50000), // external, $0.05
    "0xc3": pay(FOUNDER, 1000), // founder's own test payment
    "0xc4": pay(BUYER, 1000, false), // plain transfer, not an x402 settlement
    "0xc5": pay(BUYER, 7000), // other amount
    "0xc6": { ...pay(BUYER, 1000), status: "0x0" }, // reverted
    "0xc8": pay(BUYER, 10_000_000), // a $10 Guard credit pack (2027-01-02): counted, then shown apart in /v1/stats
    "0xc9": pay(FOUNDER, 50_000_000), // the founder's own $50 pack test
    "0xc7": { blockNumber: "0x3c2a010", status: "0x1", logs: [{ address: USDC, topics: [AUTH, pad(FOUNDER), "0x" + "77".repeat(32)], data: "0x" }, { address: USDC, topics: [TRANSFER, pad(BUYER), pad(DIRECT_PAY_TO)], data: amt(1000) }] }, // authorization by someone else
  };
  const rpc = async (m: string, p: any[]) => {
    if (m === "eth_getBlockByNumber") return { number: "0x" + (63_085_000).toString(16) };
    if (m === "eth_getLogs") return p[0].topics[1] === null ? Object.keys(receipts).map((h) => ({ transactionHash: h, topics: [], data: "0x" })) : [];
    if (m === "eth_getTransactionReceipt") return receipts[p[0]];
    throw new Error("unexpected " + m);
  };
  const found = await scanDirectPayments(rpc, 63_080_000n, 63_085_000n);
  assert.deepEqual(found.map((x) => [x.tx_hash, x.amount_raw]), [["0xc1", 1000n], ["0xc2", 50000n], ["0xc3", 1000n], ["0xc8", 10_000_000n], ["0xc9", 50_000_000n]]);
  const prev = process.env.KELDRIN_INTERNAL_WALLETS;
  process.env.KELDRIN_INTERNAL_WALLETS = FOUNDER;
  const db = await openDb();
  try {
    await indexPayments(db, rpc, "test");
    const s = (await stats(db)).body as any;
    const x = s.data.x402_payments;
    assert.equal(x.payments, 3);
    assert.equal(x.internal_test_payments, 1);
    assert.equal(x.external_payments, 2);
    assert.equal(x.external_revenue_usdc, "0.051000");
    assert.deepEqual([x.credit_top_ups.payments, x.credit_top_ups.usdc, x.credit_top_ups.internal_test_payments], [1, "10.000000", 1], "packs are counted apart from API revenue; the founder's own pack only as a test");
    assert.equal(x.internal_test_usdc, "0.001000");
    assert.deepEqual(x.by_rail, { all: { bankr: 0, direct: 3 }, external: { bankr: 0, direct: 2 } });
  } finally {
    await db.close();
    if (prev === undefined) delete process.env.KELDRIN_INTERNAL_WALLETS; else process.env.KELDRIN_INTERNAL_WALLETS = prev;
  }
});

test("usage all-time (2026-12-25): /v1/stats carries all_time totals and /analytics shows them only when present", () => {
  const st = readFileSync(new URL("../src/api/stats.ts", import.meta.url), "utf8");
  assert.match(st, /const at = usage \? await usageAllTime\(db as never\) : null;/);
  assert.match(st, /usage: usage \? \{ \.\.\.usage, all_time,/);
  assert.match(readFileSync(new URL("../src/api/analytics.ts", import.meta.url), "utf8"), /all_time: u\.all_time \?\? null/);
  const page = readFileSync(new URL("../public/analytics.html", import.meta.url), "utf8");
  assert.match(page, /\.\.\.\(us\.all_time \? \[card\(\{ label: `External API requests since/);
  assert.match(page, /CDN-cached answers are not counted, so the real number is higher/);
});

test("vAPI channel (2027-01-01): the robot reads builder codes once per payment and /v1/stats splits outside payments by channel", async () => {
  const { DIRECT_PAY_TO, fillPaymentCodes } = await import("../src/pipeline/payments.ts");
  const AUTH = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
  const MARK = "80218021802180218021802180218021";
  const hx = (s: string) => Buffer.from(s, "latin1").toString("hex");
  const map = "a2" + "6161" + "6b" + hx("bc_51yh7k8a") + "6173" + "81" + "64" + hx("vapi");
  const VAPI_INPUT = "0xe3ee160e" + map + (map.length / 2).toString(16).padStart(4, "0") + "02" + MARK;
  const pay = (from: string, block: number) => ({ blockNumber: "0x" + block.toString(16), status: "0x1", logs: [{ address: USDC, topics: [AUTH, pad(from), "0x" + "77".repeat(32)], data: "0x" }, { address: USDC, topics: [TRANSFER, pad(from), pad(DIRECT_PAY_TO)], data: amt(1000) }] });
  const OTHER = "0x3333333333333333333333333333333333333333";
  const receipts: Record<string, unknown> = {
    "0xd1": pay(BUYER, 63_081_000), // through vAPI, day 1
    "0xd2": pay(BUYER, 63_081_000 + 43_200), // through vAPI again, the next day: BUYER is returning
    "0xd3": pay(OTHER, 63_081_100), // no suffix: direct, no channel code
  };
  const inputs: Record<string, string> = { "0xd1": VAPI_INPUT, "0xd2": VAPI_INPUT, "0xd3": "0xe3ee160e" + "00".repeat(32) };
  let txReads = 0;
  const rpc = async (m: string, p: any[]) => {
    if (m === "eth_getBlockByNumber") return { number: "0x" + (63_200_000).toString(16) };
    if (m === "eth_getLogs") return p[0].topics[1] === null ? Object.keys(receipts).map((h) => ({ transactionHash: h, topics: [], data: "0x" })) : [];
    if (m === "eth_getTransactionReceipt") return receipts[p[0]];
    if (m === "eth_getTransactionByHash") { txReads++; return { input: inputs[p[0]] }; }
    throw new Error("unexpected " + m);
  };
  const db = await openDb();
  try {
    await indexPayments(db, rpc, "test");
    assert.equal(txReads, 3, "each payment's transaction read once");
    assert.equal(await fillPaymentCodes(db, rpc), 0, "nothing left to read: no second read");
    const codes = (await db.query<{ tx_hash: string; services: string[]; schema_id: number | null }>("SELECT tx_hash, services, schema_id FROM x402_payment_codes ORDER BY tx_hash")).rows;
    assert.deepEqual(codes.map((c) => [c.tx_hash, c.services, c.schema_id]), [["0xd1", ["vapi"], 2], ["0xd2", ["vapi"], 2], ["0xd3", [], null]]);
    await assert.rejects(db.query("UPDATE x402_payment_codes SET services = '{}'"), "append-only");
    const x = ((await stats(db)).body as any).data.x402_payments;
    assert.deepEqual(x.external_by_channel, {
      vapi: { payments: 2, revenue_usdc: "0.002000", paying_wallets: 1, returning_wallets: 1 },
      direct: { payments: 1, revenue_usdc: "0.001000", paying_wallets: 1, returning_wallets: 0 },
    });
  } finally {
    await db.close();
  }
});

test("vAPI channel: a transaction that can't be read is retried next run, and the payment count never fails for it", async () => {
  const { DIRECT_PAY_TO } = await import("../src/pipeline/payments.ts");
  const AUTH = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
  const receipts: Record<string, unknown> = { "0xe1": { blockNumber: "0x3c2a010", status: "0x1", logs: [{ address: USDC, topics: [AUTH, pad(BUYER), "0x" + "77".repeat(32)], data: "0x" }, { address: USDC, topics: [TRANSFER, pad(BUYER), pad(DIRECT_PAY_TO)], data: amt(1000) }] } };
  const rpc = async (m: string, p: any[]) => {
    if (m === "eth_getBlockByNumber") return { number: "0x" + (63_085_000).toString(16) };
    if (m === "eth_getLogs") return p[0].topics[1] === null ? [{ transactionHash: "0xe1", topics: [], data: "0x" }] : [];
    if (m === "eth_getTransactionReceipt") return receipts[p[0]];
    if (m === "eth_getTransactionByHash") throw new Error("rpc down");
    throw new Error("unexpected " + m);
  };
  const db = await openDb();
  try {
    const r = await indexPayments(db, rpc, "test");
    assert.equal(r.found, 1, "the payment is still counted");
    assert.equal((await db.query<{ n: number }>("SELECT count(*)::int AS n FROM x402_payment_codes")).rows[0].n, 0, "no row written for an unread transaction");
    assert.deepEqual(((await stats(db)).body as any).data.x402_payments.external_by_channel, { not_read_yet: { payments: 1, revenue_usdc: "0.001000", paying_wallets: 1, returning_wallets: 0 } });
  } finally {
    await db.close();
  }
});

test("vAPI channel: a marker with a suffix that can't be decoded writes no row, so the payment stays unknown, not 'direct'", async () => {
  const { DIRECT_PAY_TO } = await import("../src/pipeline/payments.ts");
  const AUTH = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
  const receipts: Record<string, unknown> = { "0xf1": { blockNumber: "0x3c2a010", status: "0x1", logs: [{ address: USDC, topics: [AUTH, pad(BUYER), "0x" + "77".repeat(32)], data: "0x" }, { address: USDC, topics: [TRANSFER, pad(BUYER), pad(DIRECT_PAY_TO)], data: amt(1000) }] } };
  const rpc = async (m: string, p: any[]) => {
    if (m === "eth_getBlockByNumber") return { number: "0x" + (63_085_000).toString(16) };
    if (m === "eth_getLogs") return p[0].topics[1] === null ? [{ transactionHash: "0xf1", topics: [], data: "0x" }] : [];
    if (m === "eth_getTransactionReceipt") return receipts[p[0]];
    if (m === "eth_getTransactionByHash") return { input: "0xe3ee160e" + "ff" + "0001" + "02" + "80218021802180218021802180218021" };
    throw new Error("unexpected " + m);
  };
  const db = await openDb();
  try {
    await indexPayments(db, rpc, "test");
    assert.equal((await db.query<{ n: number }>("SELECT count(*)::int AS n FROM x402_payment_codes")).rows[0].n, 0);
    assert.deepEqual(Object.keys(((await stats(db)).body as any).data.x402_payments.external_by_channel), ["not_read_yet"]);
  } finally {
    await db.close();
  }
});

// Ecosystem integrations (approved 2026-11-28): Clanker v5 adapter, shared indexer, independent verifier, adoption API.
// Uses a real Base mainnet receipt (fixtures/recorded/clanker-v5-launch.json) and a fake RPC over its logs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openDb } from "../src/db/db.ts";
import { clankerV5, CLANKER_V5 } from "../src/pipeline/platforms/clanker.ts";
import { indexPlatform, pairFees, walkScans } from "../src/pipeline/platforms/core.ts";
import { judgePool, verifyPools, verifyScans } from "../src/verify/platformVerify.ts";
import { assetAdoption, contiguousThrough, pairs, pairsOverview } from "../src/api/adoption.ts";
import { coverageMap } from "../src/api/coverage.ts";

const fx = JSON.parse(readFileSync(new URL("../fixtures/recorded/clanker-v5-launch.json", import.meta.url), "utf8"));
const STOCK = "0xb2000000000000000000007b9fcbd005511acbd5";
const TOKEN = "0xf582cdb9090c27b0ec9e5896966060176f82cccc";
const POOL = "0x40fea2f3c0ddfd54032b3ee8fe622ef937235b51f4f921b8f91c330501cca930";
const TX_BLOCK = BigInt(fx.blockNumber);
const TS = 1795800000;

function fakeRpc(logs = fx.logs, extra: Record<string, (p: any[]) => any> = {}) {
  return async (method: string, params: any[]) => {
    if (extra[method]) return extra[method](params);
    if (method === "eth_getBlockByNumber") {
      const n = params[0] === "finalized" ? TX_BLOCK + 1000n : BigInt(params[0]);
      return { number: "0x" + n.toString(16), timestamp: "0x" + (TS + Number(n - TX_BLOCK) / 5).toString(16) };
    }
    if (method === "eth_getTransactionReceipt") return { status: "0x1", blockNumber: fx.blockNumber, from: "0x2695a03acf8dd54d433275f65ca443abd7c4549d", logs }; // sender of the recorded launch tx (checked on chain 2026-11-30)
    if (method === "eth_getLogs") {
      const f = params[0];
      const from = BigInt(f.fromBlock), to = BigInt(f.toBlock);
      return logs.filter((l: any) => l.address.toLowerCase() === f.address.toLowerCase() && l.topics[0] === f.topics[0]
        && (!f.topics[1] || (f.topics[1] as string[]).map((x) => x.toLowerCase()).includes(l.topics[1].toLowerCase()))
        && BigInt(l.blockNumber) >= from && BigInt(l.blockNumber) <= to);
    }
    throw new Error("unexpected " + method);
  };
}

async function seededDb() {
  const db = await openDb();
  await db.query("INSERT INTO assets (chain_id, contract_address, symbol, name, isin, identity_state, multiplier_wad, observed_block, identity, updated_at) VALUES (8453,$1,'TESTc','Test stock',null,'verified','1000000000000000000','1',$2,now())", [STOCK, JSON.stringify({ decimals_onchain: 8 })]);
  return db;
}

test("clanker adapter: decodes the real launch (pool key, hook, stock as quote, tax settings)", () => {
  const L = fx.logs.find((l: any) => l.topics[0] === "0x207384e895174175cc774fe7f7457b37c382f27ebf53d37d5257b862f80eaf9c");
  const b = clankerV5.decodeLaunch(L)!;
  assert.equal(b.community_token, TOKEN);
  assert.equal(b.quote, STOCK);
  assert.equal(b.pool_ref, POOL);
  const d = clankerV5.completeLaunch(b, fx.logs);
  assert.equal(d.hooks, CLANKER_V5.hook);
  assert.equal(d.fee, 0);
  assert.equal(d.tick_spacing, 200);
  assert.deepEqual([d.currency0, d.currency1], [STOCK, TOKEN], "stock sorts first (0xb2… < 0xf5…)");
  assert.equal(d.config.buy_tax_pct, 2);
  assert.equal(d.config.sell_tax_pct, 3);
  assert.equal(d.config.anti_snipe_enabled, true);
  // a pool with another hook is not a v5 pool
  const bad = fx.logs.map((l: any) => (l.topics[0] === "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438" ? { ...l, data: l.data.replace(CLANKER_V5.hook.slice(2), "1".repeat(40)) } : l));
  assert.throws(() => clankerV5.completeLaunch(b, bad), /not the v5 hook/);
});

test("clanker adapter: the swap's stock leg is after tax; the hook Trade event carries the tax", () => {
  const sw = clankerV5.decodeSwap(fx.logs.find((l: any) => l.topics[0] === "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f"));
  const fee = clankerV5.decodeFee(fx.logs.find((l: any) => l.topics[0] === "0x94828ef2a4522ef87a2b6e4888550121212246d1a5b67ae9e967ce88210742ea"));
  assert.equal(sw.pool_ref, POOL);
  assert.equal(fee.quote_currency, STOCK);
  // stock actually sent to the PoolManager in this tx (ERC-20 Transfer) = net swap leg + tax
  const transferIn = fx.logs.find((l: any) => l.address.toLowerCase() === STOCK && l.topics[0].startsWith("0xddf252ad") && l.topics[2].endsWith(CLANKER_V5.poolManager.slice(2)));
  assert.equal(-sw.amount0 + fee.fee_raw, BigInt(transferIn.data));
});

test("clanker v5 sell (real receipt): the swap logs the stock BEFORE tax; the trader receives swap - tax", () => {
  const sell = JSON.parse(readFileSync(new URL("../fixtures/recorded/clanker-v5-sell.json", import.meta.url), "utf8"));
  const sl = sell.logs.filter((l: any) => l.topics[0] === "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f" && l.address.toLowerCase() === CLANKER_V5.poolManager);
  const tl = sell.logs.filter((l: any) => l.topics[0] === "0x94828ef2a4522ef87a2b6e4888550121212246d1a5b67ae9e967ce88210742ea" && l.address.toLowerCase() === CLANKER_V5.hook);
  const f = clankerV5.decodeFee(tl[0]);
  const mine = sl.filter((l: any) => l.topics[1].toLowerCase() === f.pool_ref);
  assert.equal(mine.length, 1, "one swap in the stock-paired pool (the trade also hops through other pools)");
  const s = clankerV5.decodeSwap(mine[0]);
  const stock = f.quote_currency;
  // the stock leaves the PoolManager (this trade routes through several hops; one transfer is this pool's payout)
  const out = sell.logs.filter((l: any) => l.address.toLowerCase() === stock && l.topics[0].startsWith("0xddf252ad") && l.topics[1].endsWith(CLANKER_V5.poolManager.slice(2)));
  assert.ok(out.length >= 1);
  const leg = [s.amount0, s.amount1].find((x) => x > 0n && out.some((o: any) => x - f.fee_raw === BigInt(o.data)));
  assert.ok(leg !== undefined, "positive stock leg minus tax = what the pool paid out");
  // pairing: the Trade belongs to the swap before it in the same tx and pool
  const sw = [{ tx: "t", pool: s.pool_ref, index: Number(BigInt(mine[0].logIndex)) }];
  const m = pairFees(sw, [{ tx: "t", pool: f.pool_ref, index: Number(BigInt(tl[0].logIndex)), fee: f.fee_raw }]);
  assert.equal(m.get(sw[0]), f.fee_raw);
});

test("pairFees: two swaps in one tx and pool each get their own following tax", () => {
  const a = { tx: "x", pool: "p", index: 1 }, b = { tx: "x", pool: "p", index: 5 };
  const m = pairFees([a, b], [{ tx: "x", pool: "p", index: 3, fee: 10n }, { tx: "x", pool: "p", index: 7, fee: 20n }]);
  assert.equal(m.get(a), 10n);
  assert.equal(m.get(b), 20n);
});

test("walkScans: a rejected window is re-scanned, a re-scan replaces it, overlaps don't stop the chain", () => {
  const sc = (from: string, to: string, verdict: string | null, at: string, unsure = 0) => ({ scan_id: from + at, from_block: from, to_block: to, to_time: "t", scanned_at: at, verdict, unsure, stocks: [] });
  assert.equal(walkScans(100n, [sc("100", "199", "CONFIRMED", "1"), sc("200", "299", "REJECTED", "2")]).next, 200n, "re-scan the rejected window");
  assert.equal(walkScans(100n, [sc("100", "199", "CONFIRMED", "1"), sc("200", "299", "UNSURE", "2", 3)]).next, 200n, "thrice unsure: re-scan");
  assert.equal(walkScans(100n, [sc("100", "199", "CONFIRMED", "1"), sc("200", "299", "UNSURE", "2", 1)]).next, 300n, "still retrying the review: move on");
  const w = walkScans(100n, [sc("100", "199", "CONFIRMED", "1"), sc("200", "299", "REJECTED", "2"), sc("200", "399", "CONFIRMED", "3")]);
  assert.equal(w.next, 400n);
  assert.equal(w.chain.length, 2, "the newer re-scan of 200.. replaced the rejected one");
});

test("indexer: stores the launch, swap and tax once; a rerun adds nothing; unknown stocks are ignored", async () => {
  const db = await seededDb();
  try {
    const r = await indexPlatform(db, clankerV5, fakeRpc(), "test");
    assert.equal(r.launches, 1);
    assert.equal(r.swaps, 1);
    assert.equal(r.trades, 1);
    assert.equal(r.from, CLANKER_V5.deployBlock);
    const again = await indexPlatform(db, clankerV5, fakeRpc(), "test");
    assert.equal(again.skipped, true, "cursor: nothing new below the finalized block");
    const rows = (await db.query<{ stock_delta_raw: string }>("SELECT stock_delta_raw::text FROM platform_swaps")).rows;
    assert.equal(rows.length, 1);
    assert.ok(BigInt(rows[0].stock_delta_raw) < 0n, "the trader paid stock into the pool");
  } finally {
    await db.close();
  }
  const empty = await openDb(); // no verified stock: nothing stored
  try {
    const r = await indexPlatform(empty, clankerV5, fakeRpc(), "test");
    assert.equal(r.launches, 0);
  } finally {
    await empty.close();
  }
});

const goodChain = (cfg: string) => ({
  stockVerified: true,
  isLaunchToken: "0x" + "0".repeat(63) + "1",
  poolConfig: cfg,
  slot0: "0x" + "0".repeat(60) + "abcd" + "0".repeat(64),
  receipt: { logs: fx.logs, blockNumber: fx.blockNumber },
});
// hook poolConfig(poolId): word 2 token, word 3 stock, words 16/17 frozen buy/sell tax (1e8 = 100%), as read on mainnet
const word = (v: bigint) => v.toString(16).padStart(64, "0");
const cfgWords = "0x" + [0n, 0n, BigInt(TOKEN), BigInt(STOCK), ...Array(12).fill(0n), 2_000_000n, 3_000_000n, 100_000_000n].map(word).join("");

test("verifier: a correct pool is CONFIRMED; a wrong hook, stock or tax is REJECTED", () => {
  const p = { pool_ref: POOL, community_token: TOKEN, stock_token: STOCK, currency0: STOCK, currency1: TOKEN, fee: 0, tick_spacing: 200, hooks: CLANKER_V5.hook, launch_block: TX_BLOCK.toString(), launch_tx: fx.transactionHash, config: { buy_tax_pct: 2, sell_tax_pct: 3 } };
  const ok = judgePool(p, goodChain(cfgWords));
  assert.ok(ok.every((c) => c.verdict === "CONFIRMED"), JSON.stringify(ok.filter((c) => c.verdict !== "CONFIRMED")));
  assert.ok(judgePool({ ...p, hooks: "0x" + "1".repeat(40) }, goodChain(cfgWords)).some((c) => c.verdict === "REJECTED"));
  assert.ok(judgePool({ ...p, config: { buy_tax_pct: 1, sell_tax_pct: 3 } }, goodChain(cfgWords)).some((c) => c.verdict === "REJECTED" && /tax/.test(c.claim)));
  const otherStock = "0x" + [0n, 0n, BigInt(TOKEN), BigInt("0x" + "c".repeat(40)), ...Array(12).fill(0n), 2_000_000n, 3_000_000n].map(word).join("");
  assert.ok(judgePool(p, goodChain(otherStock)).some((c) => c.verdict === "REJECTED" && /poolConfig/.test(c.claim)));
  assert.ok(judgePool(p, { ...goodChain(cfgWords), isLaunchToken: null }).some((c) => c.verdict === "UNSURE"), "unreadable is UNSURE, never CONFIRMED");
});

async function indexedAndReviewed(tamper?: (logs: any[]) => any[]) {
  const db = await seededDb();
  await indexPlatform(db, clankerV5, fakeRpc(), "test");
  const calls: Record<string, string> = { [CLANKER_V5.factory]: "0x" + "0".repeat(63) + "1", [CLANKER_V5.hook]: cfgWords, [CLANKER_V5.stateView]: "0x" + "0".repeat(60) + "abcd" + "0".repeat(64) };
  const pub = fakeRpc(fx.logs, { eth_call: (p) => calls[p[0].to.toLowerCase()] });
  const pools = await verifyPools(db, pub);
  const scans = await verifyScans(db, fakeRpc(tamper ? tamper(fx.logs) : fx.logs), pub);
  return { db, pools, scans };
}

test("verifier: the recount matches the stored window and the receipt spot check passes", async () => {
  const { db, pools, scans } = await indexedAndReviewed();
  try {
    assert.deepEqual(pools, { CONFIRMED: 1 });
    assert.deepEqual(scans, { CONFIRMED: 1 });
    assert.deepEqual(await verifyPools(db), {}, "final reviews are not repeated");
  } finally {
    await db.close();
  }
});

test("verifier: a swap the indexer missed makes the window REJECTED", async () => {
  const extraSwap = (logs: any[]) => {
    const s = logs.find((l) => l.topics[0] === "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f");
    return [...logs, { ...s, logIndex: "0x99", transactionHash: "0x" + "ab".repeat(32) }];
  };
  const { db, scans } = await indexedAndReviewed(extraSwap);
  try {
    assert.deepEqual(scans, { REJECTED: 1 });
  } finally {
    await db.close();
  }
});

test("adoption: served only after both reviews; contiguous verified windows only", async () => {
  assert.equal(contiguousThrough(100n, [{ from_block: "100", to_block: "199", to_time: "t1", verdict: "CONFIRMED" }, { from_block: "200", to_block: "299", to_time: "t2", verdict: "UNSURE" }, { from_block: "300", to_block: "399", to_time: "t3", verdict: "CONFIRMED" }])?.block, "199");
  assert.equal(contiguousThrough(100n, [{ from_block: "150", to_block: "199", to_time: "t", verdict: "CONFIRMED" }]), null, "must start at the platform's first block");

  const db = await seededDb();
  try {
    await indexPlatform(db, clankerV5, fakeRpc(), "test");
    const before = (await assetAdoption(db, STOCK)).body as any;
    assert.equal(before.data.launches, 0, "nothing served before the independent reviews");
    await db.close();
  } catch (e) {
    await db.close();
    throw e;
  }
  const { db: d2 } = await indexedAndReviewed();
  try {
    const a = (await assetAdoption(d2, STOCK)).body as any;
    assert.equal(a.data.launches, 1);
    const p = a.data.by_platform[0];
    assert.equal(p.platform, "clanker");
    assert.equal(p.swaps.all, 1);
    assert.equal(p.pools_traded, 1);
    // net 0.02678626 + tax 0.00054665 = gross 0.02733291 stock tokens (8 decimals)
    assert.equal(p.stock_volume_net.all, "0.02678626");
    assert.equal(p.platform_tax_in_stock.all, "0.00054665");
    assert.equal(p.stock_volume_gross.all, "0.02733291");
    assert.equal(p.value_at_nav, null);
    assert.equal(p.value_at_nav_unavailable_reason, "no_verified_nav_feed");
    assert.match(a.meta.semantics, /NOT a price for the stock/);
    const ov = (await pairsOverview(d2, new URLSearchParams())).body as any;
    assert.equal(ov.meta.totals.launches, 1);
    assert.equal(ov.data[0].symbol, "TESTc");
    const pl = (await pairs(d2, new URLSearchParams({ stock: STOCK }))).body as any;
    assert.equal(pl.data[0].pool_ref, POOL);
    assert.equal(pl.data[0].buy_tax_pct, 2);
    assert.equal((await pairsOverview(d2, new URLSearchParams({ platform: "nope" }))).status, 400);
    const cov = (await coverageMap(d2))!.get(STOCK)!;
    assert.equal(cov.capabilities.onchain_adoption, true);
  } finally {
    await d2.close();
  }
});

// Bankr (Doppler) — attribution and pool checks, with words laid out as the chain returns them
import { decodeAssetData, decodeCreate, BANKR } from "../src/pipeline/platforms/bankr.ts";
import { judgeBankrPool } from "../src/verify/bankrVerify.ts";
import { v4PoolId } from "../src/verify/dexVerify.ts";

const hw = (v: bigint | string) => (typeof v === "string" ? v.toLowerCase().replace(/^0x/, "") : v.toString(16)).padStart(64, "0");
const BK_TOKEN = "0xa230ff490cd38b79d600319155433ead665dcba3", BK_STOCK = "0xb200000000000000000000c2e324d24d7eecd1fb", BK_HOOK = "0xbdf938149ac6a781f94faa0ed45e6a0e984c6544";
const assetData = (integrator: string, numeraire = BK_STOCK, init = BK_HOOK) => "0x" + [numeraire, "0xdead", "0xdead", "0x6ddfed58d238ca3195e49d8ac3d4cea6386e5c33", init, BK_TOKEN, "0xdead"].map(hw).join("") + hw(10n ** 27n) + hw(10n ** 29n) + hw(integrator);

test("bankr: Doppler Create log and getAssetData decode; Bankr's integrator is pinned", () => {
  const c = decodeCreate({ address: BANKR.airlock, topics: ["0x68ff1cfcdcf76864161555fc0de1878d8f83ec6949bf351df74d8a4a1a2679ab", "0x" + hw(BK_STOCK)], data: "0x" + hw(BK_TOKEN) + hw(BK_HOOK) + hw(BK_TOKEN), blockNumber: "0x10", transactionHash: "0xab", logIndex: "0x1", blockTimestamp: "0x6b000000" })!;
  assert.equal(c.asset, BK_TOKEN);
  assert.equal(c.numeraire, BK_STOCK);
  assert.equal(c.initializer, BK_HOOK);
  const d = decodeAssetData(assetData(BANKR.integrator))!;
  assert.equal(d.integrator, BANKR.integrator);
  assert.equal(d.totalSupply, 10n ** 29n, "100 billion tokens, Bankr's documented launch size");
  assert.equal(decodeAssetData("0x1234"), null);
});

test("bankr verifier: a Bankr pool is CONFIRMED; another integrator, stock or hook is REJECTED", () => {
  const [c0, c1] = [BK_TOKEN, BK_STOCK].sort();
  const id = v4PoolId({ currency0: c0, currency1: c1, fee: 8388608, tickSpacing: 200, hooks: BK_HOOK });
  const p = { pool_ref: id, community_token: BK_TOKEN, stock_token: BK_STOCK, currency0: c0, currency1: c1, fee: 8388608, tick_spacing: 200, hooks: BK_HOOK, stock_ok: true };
  const slot0 = "0x" + hw(123n) + hw(0n);
  assert.ok(judgeBankrPool(p, assetData(BANKR.integrator), slot0).every((c) => c.verdict === "CONFIRMED"));
  assert.ok(judgeBankrPool(p, assetData("0x3879b1ee8389ffefb7afd51b1bafb9faf23d6699"), slot0).some((c) => c.verdict === "REJECTED" && /integrator/.test(c.claim)));
  assert.ok(judgeBankrPool(p, assetData(BANKR.integrator, "0x" + "c".repeat(40)), slot0).some((c) => c.verdict === "REJECTED" && /numeraire/.test(c.claim)));
  assert.ok(judgeBankrPool({ ...p, tick_spacing: 60 }, assetData(BANKR.integrator), slot0).some((c) => c.verdict === "REJECTED" && /pool id/.test(c.claim)));
  assert.ok(judgeBankrPool(p, null, slot0).some((c) => c.verdict === "UNSURE"), "unreadable is UNSURE, never CONFIRMED");
});

test("feel.cash: same Doppler rails, its own integrator; each app's verifier rejects the other's launches", async () => {
  const { FEELCASH_DOPPLER, feelcashDoppler, bankrDoppler } = await import("../src/pipeline/platforms/bankr.ts");
  const { DOPPLER_APPS } = await import("../src/verify/bankrVerify.ts");
  const { ADAPTERS } = await import("../src/pipeline/platforms/registry.ts");
  assert.equal(ADAPTERS["feelcash:doppler"], feelcashDoppler);
  assert.equal(feelcashDoppler.platform, "feelcash");
  assert.equal(bankrDoppler.contracts.bankr_integrator, BANKR.integrator, "Bankr's pinned contracts unchanged");
  // the indexer's pin and the verifier's own pin agree, and match Feel.cash's documented integrator
  assert.equal(FEELCASH_DOPPLER.integrator, "0x3879b1ee8389ffefb7afd51b1bafb9faf23d6699");
  assert.equal(DOPPLER_APPS.feelcash.integrator, FEELCASH_DOPPLER.integrator);
  // a token with Feel.cash's documented "fee1" vanity ending (the Bankr fixture token with its last 4 hex digits replaced)
  const FEEL_TOKEN = BK_TOKEN.slice(0, -4) + "fee1";
  const pool = (token: string) => {
    const [c0, c1] = [token, BK_STOCK].sort();
    return { pool_ref: v4PoolId({ currency0: c0, currency1: c1, fee: 8388608, tickSpacing: 200, hooks: BK_HOOK }), community_token: token, stock_token: BK_STOCK, currency0: c0, currency1: c1, fee: 8388608, tick_spacing: 200, hooks: BK_HOOK, stock_ok: true };
  };
  const slot0 = "0x" + hw(123n) + hw(0n);
  assert.ok(judgeBankrPool(pool(FEEL_TOKEN), assetData(FEELCASH_DOPPLER.integrator), slot0, DOPPLER_APPS.feelcash).every((c) => c.verdict === "CONFIRMED"));
  assert.ok(judgeBankrPool(pool(FEEL_TOKEN), assetData(BANKR.integrator), slot0, DOPPLER_APPS.feelcash).some((c) => c.verdict === "REJECTED" && /Feel\.cash's integrator/.test(c.claim)));
  // Feel.cash's documented partner ending: Agent Launchpad coins end in a1a1 (docs updated 2026-12-23)
  assert.ok(judgeBankrPool(pool(BK_TOKEN.slice(0, -4) + "a1a1"), assetData(FEELCASH_DOPPLER.integrator), slot0, DOPPLER_APPS.feelcash).every((c) => c.verdict === "CONFIRMED"));
  // Feel.cash's integrator on a token without a documented ending is not enough: the integrator is an attribution value anyone can set
  assert.ok(!/(fee1|a1a1)$/.test(BK_TOKEN));
  assert.ok(judgeBankrPool(pool(BK_TOKEN), assetData(FEELCASH_DOPPLER.integrator), slot0, DOPPLER_APPS.feelcash).some((c) => c.verdict === "REJECTED" && /suffix/.test(c.claim)));
  // Bankr has no such rule
  assert.ok(!judgeBankrPool(pool(BK_TOKEN), assetData(BANKR.integrator), slot0).some((c) => /suffix/.test(c.claim)));
});

test("adoption overview: sort=7d ranks by the last 7 days and reports launches_7d", async () => {
  const { db } = await indexedAndReviewed();
  try {
    const ov = (await pairsOverview(db, new URLSearchParams({ sort: "7d" }))).body as any;
    assert.equal(ov.data[0].symbol, "TESTc");
    assert.equal(typeof ov.data[0].launches_7d, "number");
  } finally {
    await db.close();
  }
});

test("creatorStarted: the creator must send the launch itself or through its own smart wallet", async () => {
  const { creatorStarted, USER_OP_EVENT } = await import("../src/pipeline/platforms/core.ts");
  const c = "0x" + "ab".repeat(20), other = "0x" + "cd".repeat(20);
  const pad = (a: string) => "0x" + a.slice(2).padStart(64, "0");
  assert.equal(creatorStarted(c, c.toUpperCase().replace("0X", "0x"), []), true, "sent it directly");
  assert.equal(creatorStarted(c, other, []), false, "another wallet named it");
  assert.equal(creatorStarted(c, other, [{ address: "0xentry", topics: [USER_OP_EVENT, pad("0x01"), pad(c), pad("0x0")], data: "0x" } as never]), true, "its own smart wallet");
  assert.equal(creatorStarted(c, other, [{ address: "0xentry", topics: [USER_OP_EVENT, pad("0x01"), pad(other), pad("0x0")], data: "0x" } as never]), false, "someone else's smart wallet");
  assert.equal(creatorStarted("", c, []), false, "no creator recorded");
});

test("recordStarters: stores who started each launch once, insert-only", async () => {
  const { recordStarters } = await import("../src/pipeline/platforms/core.ts");
  const db = await openDb();
  try {
    const c = "0x" + "ab".repeat(20), other = "0x" + "cd".repeat(20);
    for (const [i, cr] of [[1, c], [2, c]] as const) await db.query(
      `INSERT INTO platform_launches (chain_id, platform, version, pool_ref, community_token, stock_token, creator, currency0, currency1, fee, tick_spacing, hooks, liquidity_model, launch_supply_raw, launch_block, launch_tx, launch_time, config, source)
       VALUES (8453,'clanker','v5',$1,'0xt','0xs',$2,'0xs','0xt',0,200,'0xh','locked_single_sided',1,$3,$4,now(),'{}','test')`, ["0xpool" + i, cr, i, "0xtx" + i]);
    const rpc = async (_m: string, p: any[]) => ({ from: p[0] === "0xtx1" ? c : other, logs: [] });
    assert.deepEqual(await recordStarters(db as never, { chainId: 8453, platform: "clanker", version: "v5" }, rpc), { checked: 2, started: 1 });
    assert.deepEqual(await recordStarters(db as never, { chainId: 8453, platform: "clanker", version: "v5" }, rpc), { checked: 0, started: 0 }, "already recorded");
    const rows = (await db.query<any>("SELECT pool_ref, creator_started FROM platform_launch_starters ORDER BY pool_ref")).rows;
    assert.deepEqual(rows.map((r) => r.creator_started), [true, false]);
    await assert.rejects(db.query("UPDATE platform_launch_starters SET creator_started = true"), /append-only/);
  } finally { await db.close(); }
});

test("pool totals: the robot's per-pool totals give exactly the live answer, and are used only for the same verified point", async () => {
  const { db } = await indexedAndReviewed();
  try {
    const { verifiedThrough, totalsReady } = await import("../src/api/adoption.ts");
    const answers = async () => ({
      asset: ((await assetAdoption(db, STOCK)).body as any).data,
      overview: ((await pairsOverview(db, new URLSearchParams())).body as any).data,
      overview7d: ((await pairsOverview(db, new URLSearchParams({ sort: "7d" }))).body as any).data,
      pairs: ((await pairs(db, new URLSearchParams({ sort: "swaps" }))).body as any).data,
      pairsStock: ((await pairs(db, new URLSearchParams({ stock: STOCK }))).body as any).data,
    });
    const live = await answers();
    const v = (await verifiedThrough(db, "clanker", "v5"))!;
    assert.equal(await totalsReady(db, v), false, "no run yet: live sum");
    const n = (await db.query<{ n: number }>("SELECT refresh_pool_totals(8453, 'clanker', 'v5', $1::bigint, $2::timestamptz) AS n", [v.through_block, v.through_time])).rows[0].n;
    assert.equal(n, 1);
    assert.equal(await totalsReady(db, v), true);
    assert.deepEqual(await answers(), live, "totals path = live path");
    // a run for another verified point is never used
    assert.equal(await totalsReady(db, { ...v, through_block: String(BigInt(v.through_block) + 1n) }), false);
    assert.equal(await totalsReady(db, { ...v, through_time: "2020-01-01T00:00:00Z" }), false);
    // and the totals path really is the one serving: a tampered total shows through, proving no silent live fallback
    await db.query("UPDATE platform_pool_totals SET swaps = swaps + 41");
    assert.equal(((await pairs(db, new URLSearchParams({ stock: STOCK }))).body as any).data[0].swaps, live.pairsStock[0].swaps + 41);
    // the run changes between the check and the query (the robot refreshed): the answer comes from the live sum
    const q0 = db.query.bind(db);
    (db as any).query = async (sql: string, a?: unknown[]) => {
      const r = await q0(sql, a);
      if (sql.startsWith("SELECT 1 FROM platform_totals_runs")) await q0("UPDATE platform_totals_runs SET through_block = through_block + 1");
      return r;
    };
    assert.deepEqual(await answers(), live, "a run that changed mid-request is not used");
    (db as any).query = q0;
  } finally {
    await db.close();
  }
});

test("pool totals: refused for a point the verifier has not confirmed", async () => {
  const { db } = await indexedAndReviewed();
  try {
    const { verifiedThrough } = await import("../src/api/adoption.ts");
    const v = (await verifiedThrough(db, "clanker", "v5"))!;
    await assert.rejects(db.query("SELECT refresh_pool_totals(8453, 'clanker', 'v5', $1::bigint, $2::timestamptz)", [String(BigInt(v.through_block) + 5n), v.through_time]), /no CONFIRMED scan window/);
    await assert.rejects(db.query("SELECT refresh_pool_totals(8453, 'clanker', 'v5', $1::bigint, $2::timestamptz)", [v.through_block, "2020-01-01T00:00:00Z"]), /no CONFIRMED scan window/);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM platform_totals_runs")).rows[0].n, 0);
  } finally {
    await db.close();
  }
});

test("pairs/overview fan-out: at most 2 platform queries at once per request, results in adapter order", async () => {
  const { mapLimit } = await import("../src/api/adoption.ts");
  let live = 0, peak = 0;
  const out = await mapLimit([5, 1, 4, 2, 3], 2, async (x) => { live++; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, x * 3)); live--; return x * 10; });
  assert.deepEqual(out, [50, 10, 40, 20, 30]);
  assert.equal(peak, 2, "never more than 2: the reader pool has 3 connections");
});

test("MCP list_stock_pairs keeps answers a reasonable size: top 25 rows by default, limit honoured, totals over every row", async () => {
  const { db } = await indexedAndReviewed();
  const { serve } = await import("../src/api/server.ts");
  const { TOOLS } = await import("../src/api/mcp.ts");
  const srv = await serve(db, 0);
  try {
    const schema = TOOLS.find((t) => t.name === "list_stock_pairs")!.inputSchema as any;
    assert.equal(schema.properties.limit.default, 25);
    const base = "http://127.0.0.1:" + (srv.address() as any).port;
    const call = async (args: Record<string, unknown>) => (await (await fetch(base + "/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_stock_pairs", arguments: args } }) })).json()).result;
    const full = (await pairsOverview(db, new URLSearchParams())).body as any;
    assert.ok(full.data.length >= 1);
    const def = await call({});
    assert.equal(def.isError, false);
    assert.equal(def.structuredContent.meta.rows_total, full.data.length);
    assert.equal(def.structuredContent.data.length, Math.min(25, full.data.length));
    assert.deepEqual(def.structuredContent.meta.totals, full.meta.totals, "totals still cover every row");
    const one = await call({ limit: 1 });
    assert.equal(one.structuredContent.data.length, 1);
    assert.equal(one.structuredContent.meta.rows_shown, 1);
    assert.deepEqual(one.structuredContent.data[0], full.data[0], "the top row by swaps");
    assert.equal(one.content[0].text, def.content[0].text, "the lead sentence describes the whole table, not the slice");
  } finally {
    srv.close();
    await db.close();
  }
});

test("feel.cash partner ending: suffix-only rejections by the old rule get one more review; others and new-rule rejections stay final", async () => {
  const { dopplerReviewQueue, DOPPLER_APPS: APPS } = await import("../src/verify/bankrVerify.ts");
  const db = await seededDb();
  try {
    const launch = (ref: string, block: number) => db.query(
      `INSERT INTO platform_launches (chain_id, platform, version, pool_ref, community_token, stock_token, creator, currency0, currency1, fee, tick_spacing, hooks,
         liquidity_model, launch_supply_raw, launch_block, launch_tx, launch_time, config, source)
       VALUES (8453,'feelcash','doppler',$1,'0x'||repeat('1',36)||'a1a1','0xb2'||repeat('0',38),'0xc','0x1','0x2',0,1,'0x3','doppler',1,$2,'0xtx','2026-12-26T00:00:00Z','{}','test')`, [ref, block]);
    const review = (ref: string, at: string, claims: { claim: string; verdict: string }[]) => db.query(
      `INSERT INTO platform_pool_reviews (review_id, chain_id, platform, pool_ref, verdict, detail, checked_at) VALUES ($1,8453,'feelcash',$2,'REJECTED',$3,$4)`,
      [ref + at, ref, JSON.stringify({ claims }), at]);
    const ok = { claim: "pool id = keccak256(PoolKey)", verdict: "CONFIRMED" };
    const suffix = { claim: 'token address ends in Feel.cash\'s documented suffix "fee1"', verdict: "REJECTED" }; // old rule's wording
    const suffixNew = { claim: 'token address ends in one of Feel.cash\'s documented suffixes ("fee1", "a1a1")', verdict: "REJECTED" };
    const integ = { claim: "Doppler records Feel.cash's integrator for the token", verdict: "REJECTED" };
    for (const [r, b] of [["0xa", 1], ["0xb", 2], ["0xc", 3]] as const) await launch(r, b);
    await review("0xa", "2026-12-26T22:12:08Z", [ok, suffix]);          // old rule, ending only → reviewed again
    await review("0xb", "2026-12-26T22:12:08Z", [ok, suffix, integ]);   // old rule, another failed claim → final
    await review("0xc", "2026-12-28T00:00:00Z", [ok, suffixNew]);       // new rule rejected it → final (no loop)
    assert.deepEqual((await dopplerReviewQueue(db, APPS.feelcash)).map((r) => r.pool_ref), ["0xa"]);
    // once it has a review after the change, it is no longer queued
    await db.query(`INSERT INTO platform_pool_reviews (review_id, chain_id, platform, pool_ref, verdict, detail) VALUES ('n1',8453,'feelcash','0xa','CONFIRMED','{"claims":[]}')`);
    assert.deepEqual(await dopplerReviewQueue(db, APPS.feelcash), []);
  } finally {
    await db.close();
  }
});

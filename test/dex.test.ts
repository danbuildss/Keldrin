// Phase 8 tests: pool math, v4 pool ids, log parsing, the pool verifier, live DEX reads (fake RPC) and the market-context gap.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData, encodeFunctionResult, parseAbi, toFunctionSelector } from "viem";
import { openDb, upsertAsset } from "../src/db/db.ts";
import { batchRead, fmt18, sumMainEligible, corroborates, checkEthUsd, liveDex, priceFromSqrt, selectMain, type PoolQuote } from "../src/api/dex.ts";
import { scanV4Initialize, V4_FROM_BLOCK, V4_LOG_CHUNK } from "../src/pipeline/dexPools.ts";
import { parseV4Initialize, V4_INITIALIZE_TOPIC } from "../src/pipeline/dexPools.ts";
import { DEX_SEL, v4PoolId, verifyDexPools } from "../src/verify/dexVerify.ts";
import { marketContext } from "../src/api/marketContext.ts";
import { insertNavReview } from "../src/pipeline/navStore.ts";

const NV = "0xb20000000000000000000078ee7ce2fE4908108C";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const ETH = "0x0000000000000000000000000000000000000000";
const V3_POOL = "0x60661b315553EB81872deEA9a66d567Cf0CCd33B";
const HOSTS = { verifier: "v.example", indexer: "i.example" };

test("selectors equal the canonical signatures", () => {
  assert.equal(DEX_SEL.getPoolV3, toFunctionSelector("getPool(address,address,uint24)"));
  assert.equal(DEX_SEL.getPoolAeroV2, toFunctionSelector("getPool(address,address,bool)"));
  assert.equal(DEX_SEL.getPoolCl, toFunctionSelector("getPool(address,address,int24)"));
  assert.equal(DEX_SEL.getSlot0V4, toFunctionSelector("getSlot0(bytes32)"));
  assert.equal(DEX_SEL.factory, toFunctionSelector("factory()"));
  assert.equal(DEX_SEL.getPoolSwapHook, toFunctionSelector("getPoolSwapHook(address)"));
});

test("v4 pool id: keccak256(abi.encode(PoolKey)) matches a real pool id read from Base", () => {
  // a real NVDAc/ETH no-hook pool from the PoolManager's Initialize event (2026-11-27)
  assert.equal(v4PoolId({ currency0: ETH, currency1: NV, fee: 810000, tickSpacing: 8100, hooks: ETH }), "0x08bc5dabb29b203a9c991865f913e973ebbe125ceec372b440ab46e755ec8e16");
});

test("Initialize log parsing incl. a negative-looking int24", () => {
  const word = (h: string) => h.padStart(64, "0");
  const p = parseV4Initialize({
    topics: [V4_INITIALIZE_TOPIC, "0x" + "ab".repeat(32), "0x" + word(USDC.slice(2).toLowerCase()), "0x" + word(NV.slice(2).toLowerCase())],
    data: "0x" + word((3000).toString(16)) + word((60).toString(16)) + word("0") + word("1") + "f".repeat(64),
    transactionHash: "0x1",
  });
  assert.deepEqual([p.currency0, p.currency1, p.fee, p.tickSpacing, p.hooks], [USDC, NV, 3000, 60, ETH]);
});

test("price from sqrtPriceX96, both token orders, with decimal shift; exact formatting", () => {
  const Q96 = 2n ** 96n;
  assert.equal(priceFromSqrt(Q96, true, 18, 18), "1");
  assert.equal(priceFromSqrt(Q96, false, 18, 18), "1");
  // token0 = USDC (6 dec), token1 = stock (18 dec); raw price token1/token0 = 1e18/150e6 → 150 USDC per stock
  const sqrt = BigInt(Math.floor(Math.sqrt(1e18 / 150e6) * 2 ** 48)) * 2n ** 48n;
  const p = Number(priceFromSqrt(sqrt, false, 18, 6));
  assert.ok(Math.abs(p - 150) < 1e-6, String(p));
  assert.equal(fmt18(1500000000000000000n), "1.5");
});


// a fake chain that answers factory/pool/StateView calls for the verifier
function fakeVerifyRpc(o: { factoryReturns?: string; token0?: string; token1?: string; v4Init?: boolean } = {}) {
  return {
    async rpc(_m: string, params: any[]) {
      const data: string = params[0].data;
      const w = (a: string) => "0x" + a.slice(2).toLowerCase().padStart(64, "0");
      if (data.startsWith(DEX_SEL.getPoolV3)) return w(o.factoryReturns ?? V3_POOL);
      if (data === DEX_SEL.token0) return w(o.token0 ?? USDC);
      if (data === DEX_SEL.token1) return w(o.token1 ?? NV);
      if (data.startsWith(DEX_SEL.getSlot0V4)) return "0x" + ((o.v4Init ?? true) ? "1".padStart(64, "0") : "0".padStart(64, "0")) + "0".repeat(192);
      throw new Error("unexpected");
    },
  };
}
const v3 = { venue: "uniswap_v3", pool_ref: V3_POOL, currency0: USDC, currency1: NV, quote: "USDC", fee: 3000, tick_spacing: null, hooks: null, stable: null };
const v4 = { venue: "uniswap_v4", pool_ref: "0x08bc5dabb29b203a9c991865f913e973ebbe125ceec372b440ab46e755ec8e16", currency0: ETH, currency1: NV, quote: "ETH", fee: 810000, tick_spacing: 8100, hooks: ETH, stable: null };

test("pool verifier: CONFIRMED when re-derived; REJECTED for a wrong factory answer, wrong tokens, a hooked or mis-keyed v4 pool", async () => {
  const ok = await verifyDexPools(NV, [v3, v4], fakeVerifyRpc(), HOSTS);
  assert.equal(ok.verdict, "CONFIRMED", JSON.stringify(ok.claims.filter((c) => c.verdict !== "CONFIRMED")));
  assert.deepEqual(ok.covered, [`uniswap_v3:${V3_POOL}`, `uniswap_v4:${v4.pool_ref}`]);
  assert.equal((await verifyDexPools(NV, [v3], fakeVerifyRpc({ factoryReturns: "0x1111111111111111111111111111111111111111" }), HOSTS)).verdict, "REJECTED");
  assert.equal((await verifyDexPools(NV, [v3], fakeVerifyRpc({ token1: USDC }), HOSTS)).verdict, "REJECTED");
  assert.equal((await verifyDexPools(NV, [{ ...v4, hooks: "0xbdf938149ac6a781f94faa0ed45e6a0e984c6544" }], fakeVerifyRpc(), HOSTS)).verdict, "REJECTED");
  assert.equal((await verifyDexPools(NV, [{ ...v4, fee: 3000 }], fakeVerifyRpc(), HOSTS)).verdict, "REJECTED", "the id must match the stored key");
  assert.equal((await verifyDexPools(NV, [v4], fakeVerifyRpc({ v4Init: false }), HOSTS)).verdict, "REJECTED");
  assert.equal((await verifyDexPools(NV, [v3], fakeVerifyRpc(), { verifier: "x", indexer: "x" })).verdict, "UNSURE", "same provider as the indexer");
});

// a fake public RPC that answers Multicall3.aggregate3 by decoding each sub-call
const MC = parseAbi([
  "function getCurrentBlockTimestamp() view returns (uint256)",
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[])",
  "function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint8, bool)",
  "function liquidity() view returns (uint128)",
  "function fee() view returns (uint24)",
  "function decimals() view returns (uint8)",
  "function getPool(address,address,uint24) view returns (address)",
  "function getSlot0(bytes32) view returns (uint160, int24, uint24, uint24)",
  "function getLiquidity(bytes32) view returns (uint128)",
  "function balanceOf(address) view returns (uint256)",
  "function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)",
  "function tickBitmap(int16) view returns (uint256)",
  "function ticks(int24) view returns (uint128, int128)",
  "function getTickBitmap(bytes32, int16) view returns (uint256)",
  "function getTickLiquidity(bytes32, int24) view returns (uint128, int128)",
]);
function fakeDexRpc(prices: { stockSqrt: bigint; stockL: bigint; stockBal?: bigint; clFee?: number | null; bitmap?: Record<number, bigint> | null; nets?: Record<number, bigint>; tick?: number; clEth?: number | null; clAge?: number }) {
  const ETH_USD_POOL = "0xd0b53D9277642d899DF5C87A3966A349A798F224";
  const ethSqrt = BigInt(Math.floor(Math.sqrt(3000e6 / 1e18) * 2 ** 96)); // ≈ 3000 USDC per WETH (WETH token0)
  return async (method: string, params: any[]) => {
    if (method === "eth_blockNumber") return "0x3b9aca00";
    try {
    const { args } = decodeFunctionData({ abi: MC, data: params[0].data });
    const calls = args[0] as { target: string; callData: `0x${string}` }[];
    const results = calls.map((c) => {
      const d = decodeFunctionData({ abi: MC, data: c.callData });
      let ret: `0x${string}`;
      if (d.functionName === "decimals") ret = encodeFunctionResult({ abi: MC, functionName: "decimals", result: 18 });
      else if (d.functionName === "getPool") ret = encodeFunctionResult({ abi: MC, functionName: "getPool", result: ETH_USD_POOL });
      else if (d.functionName === "slot0") ret = encodeFunctionResult({ abi: MC, functionName: "slot0", result: [c.target.toLowerCase() === ETH_USD_POOL.toLowerCase() ? ethSqrt : prices.stockSqrt, c.target.toLowerCase() === ETH_USD_POOL.toLowerCase() ? 0 : (prices.tick ?? 0), 0, 0, 0, 0, true] });
      else if (d.functionName === "fee") {
        if (prices.clFee === null) return { success: false, returnData: "0x" };
        ret = encodeFunctionResult({ abi: MC, functionName: "fee", result: prices.clFee ?? 500 });
      } else if (d.functionName === "liquidity") ret = encodeFunctionResult({ abi: MC, functionName: "liquidity", result: prices.stockL });
      else if (d.functionName === "latestRoundData" && c.target.toLowerCase() === "0x50015f8b17fb2c290dde41fdc246ed0dcee93a8b") {
        if (prices.clEth === null) return { success: false, returnData: "0x" };
        ret = encodeFunctionResult({ abi: MC, functionName: "latestRoundData", result: [1n, BigInt(Math.round((prices.clEth ?? 3000) * 1e8)), 1n, 1_800_000_000n - BigInt(prices.clAge ?? 60), 1n] });
      } else if (d.functionName === "getCurrentBlockTimestamp") ret = encodeFunctionResult({ abi: MC, functionName: "getCurrentBlockTimestamp", result: 1_800_000_000n });
      else if (d.functionName === "latestRoundData") ret = encodeFunctionResult({ abi: MC, functionName: "latestRoundData", result: [(2n << 64n) | 9n, 15000000000n, 1n, 1764266100n, (2n << 64n) | 9n] });
      else if (d.functionName === "balanceOf") ret = encodeFunctionResult({ abi: MC, functionName: "balanceOf", result: prices.stockBal ?? 10n ** 30n });
      else if (d.functionName === "tickBitmap" || d.functionName === "getTickBitmap") {
        if (prices.bitmap === null) return { success: false, returnData: "0x" };
        const w = Number(d.args![d.functionName === "tickBitmap" ? 0 : 1]);
        ret = encodeFunctionResult({ abi: MC, functionName: "tickBitmap", result: prices.bitmap?.[w] ?? 0n });
      } else if (d.functionName === "ticks" || d.functionName === "getTickLiquidity") {
        const t = Number(d.args![d.functionName === "ticks" ? 0 : 1]);
        ret = encodeFunctionResult({ abi: MC, functionName: "ticks", result: [1n, prices.nets?.[t] ?? 0n] });
      } else if (d.functionName === "getSlot0") ret = encodeFunctionResult({ abi: MC, functionName: "getSlot0", result: [0n, 0, 0, 0] });
      else ret = encodeFunctionResult({ abi: MC, functionName: "getLiquidity", result: 0n });
      return { success: true, returnData: ret };
    });
    return encodeFunctionResult({ abi: MC, functionName: "aggregate3", result: results as never });
    } catch (e) {
      console.log("FAKE RPC ERROR", (e as Error).message.slice(0, 300));
      throw e;
    }
  };
}

async function seeded() {
  const db = await openDb();
  await upsertAsset(db, { chain_id: 8453, contract_address: NV, symbol_registry: "NVDAc", symbol_onchain: "NVDAc", name: "x", decimals_registry: 18, decimals_onchain: 18, isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000000000000000000", registry_multiplier_double: 1, first_mint_date: null, observed_block: "1", checks: [], identity_state: "verified" });
  for (const p of [v3, v4]) {
    await db.query("INSERT INTO dex_pools (chain_id, token_address, venue, pool_ref, currency0, currency1, quote, fee, tick_spacing, hooks, stable, source, discovered_block) VALUES (8453,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'test',1)", [NV, p.venue, p.pool_ref, p.currency0, p.currency1, p.quote, p.fee, p.tick_spacing, p.hooks, p.stable]);
  }
  return db;
}
// stock (token1, 18 dec) at 150 USDC (token0, 6 dec)
const sqrt150 = BigInt(Math.floor(Math.sqrt(1e18 / 150e6) * 2 ** 48)) * 2n ** 48n;

test("live DEX: fails closed without a CONFIRMED review; prices only covered pools; picks the deepest usable pool; thin flag", async () => {
  const db = await seeded();
  try {
    const none: any = await liveDex(db, NV, fakeDexRpc({ stockSqrt: sqrt150, stockL: 10n ** 15n }));
    assert.equal(none.body.data.unavailable_reason, "no_verified_pools");
    await db.query("INSERT INTO dex_reviews (review_id, chain_id, token_address, verdict, pools_checked, detail, checked_at) VALUES ('r1',8453,$1,'CONFIRMED',2,$2,now())", [NV, JSON.stringify({ covered: [`uniswap_v3:${V3_POOL}`] })]);
    const out: any = await liveDex(db, NV, fakeDexRpc({ stockSqrt: sqrt150, stockL: 10n ** 15n }));
    const d = out.body.data;
    assert.equal(d.pools_total, 1, "the uncovered v4 pool is not used");
    assert.equal(d.main.venue, "uniswap_v3");
    assert.ok(Math.abs(Number(d.main.price_usd) - 150) < 1e-4, d.main.price_usd);
    assert.ok(d.main.depth_2pct_usd > 100, String(d.main.depth_2pct_usd));
    assert.equal(typeof d.main.thin_market, "boolean");
    assert.equal(d.block, String(0x3b9aca00));
    assert.equal(d.main.depth_capped_by_balance, false, "a large balance does not lower the depth");
    assert.equal(d.main.balance_checked, true);
    assert.equal(d.main.depth_method, "tick_walk");
    assert.equal(d.main.depth_scope, "main_pool");
    assert.ok(Math.abs(d.depth_2pct_usd_all_pools - d.main.depth_2pct_usd) < 1e-6, "one priced pool: the sum is that pool");
    assert.match(d.depth_definition, /Main-pool 2% buy depth/);
    // the same liquidity backed by only 0.75 tokens ($112.50) is capped to what the pool holds
    // the same liquidity backed by only 0.75 tokens: a 2% push would take out more stock than the pool holds, so the
    // liquidity data does not add up and no depth is served (fail closed; never shown as "capped")
    const short: any = await liveDex(db, NV, fakeDexRpc({ stockSqrt: sqrt150, stockL: 10n ** 15n, stockBal: 75n * 10n ** 16n }));
    assert.equal(short.body.data.main, null);
    assert.equal(short.body.data.pools[0].depth_2pct_usd, null);
    assert.match(short.body.data.pools[0].note, /holds less stock than its liquidity implies/);
    assert.equal(short.body.data.depth_2pct_usd_all_pools, null);
    const thin: any = await liveDex(db, NV, fakeDexRpc({ stockSqrt: sqrt150, stockL: 10n }));
    assert.equal(thin.body.data.main, null);
    assert.equal(thin.body.data.unavailable_reason, "no_pool_with_usable_depth");
    const down: any = await liveDex(db, NV, async () => {
      throw new Error("x");
    });
    assert.equal(down.body.data.unavailable_reason, "rpc_unavailable");
  } finally {
    await db.close();
  }
});

test("market context carries the DEX price and the gap vs NAV, with a closure note", async () => {
  const db = await seeded();
  const FEED = "0x04689a41629776563E6822F76f2e57D148d28513";
  await db.query("INSERT INTO nav_feeds (chain_id, token_address, feed_address, symbol, description, decimals, source) VALUES (8453,$1,$2,'NVDAc','Coinbase NVDA',8,'test')", [NV, FEED]);
  await db.query("INSERT INTO nav_phases (chain_id, feed_address, phase_id, aggregator_address, aggregator_decimals, proxy_decimals, live_from_block, live_from_time, live_to_block, live_to_time, observed_block) VALUES (8453,$1,2,'0xF72B1eB5932800F3d2a5EeC5f99e6cD586479675',8,8,49669080,'2026-08-07T18:31:47Z',NULL,NULL,1)", [FEED]);
  await insertNavReview(db, FEED, { verdict: "CONFIRMED", sampled: 1, mismatches: 0, claims: [], checked_at: "2026-11-27T19:00:00.000Z", covered: [{ phase: 2, max_round_id: "1", phase_observed_block: "1" }], verifier_rpc_host: "v" }, 1, { official_rounds: 1, missing_round_ids: [], max_in_session_gap_s: 3000, p99_in_session_gap_s: 1200, overlap_rounds_excluded: 0, decimals_conflict_phases: [] });
  const now = new Date("2026-11-28T15:00:00Z");
  const reader = async () => ({ round_id: ((2n << 64n) | 9n).toString(), answer_raw: "15000000000", updated_unix: Date.parse("2026-11-27T17:55:00Z") / 1000, read_at: now.toISOString() });
  const dexReader = async () => ({ status: 200, body: { data: { block: "123", main: { venue: "uniswap_v3", pool: V3_POOL, quote: "USDC", price_usd: "151.50000000", depth_2pct_usd: 2000, thin_market: false } } } });
  try {
    const out: any = await marketContext(db, NV, now, reader, dexReader);
    const dex = out.body.data.dex;
    assert.equal(dex.price_usd, "151.50000000");
    assert.equal(dex.nav_premium_pct, 1, "151.5 vs NAV 150 = +1%");
    assert.match(dex.premium_note, /Outside the regular session: the NAV may still update in extended hours/);
    assert.match(dex.premium_note, /block 123/);
    // a NAV that should have updated during an open session: the gap is withheld, not computed
    const openLate = new Date("2026-11-30T19:00:00Z");
    const stale: any = await marketContext(db, NV, openLate, reader, dexReader);
    assert.equal(stale.body.data.staleness.state, "unexpectedly_stale");
    assert.equal(stale.body.data.dex.nav_premium_pct, null);
    assert.equal(stale.body.data.dex.premium_unavailable_reason, "nav_unexpectedly_stale");
    const noDex: any = await marketContext(db, NV, now, reader, async () => ({ status: 200, body: { data: { main: null, unavailable_reason: "no_pool_with_usable_depth" } } }));
    assert.equal(noDex.body.data.dex.price_usd, null);
    assert.equal(noDex.body.data.dex.unavailable_reason, "no_pool_with_usable_depth");
  } finally {
    await db.close();
  }
});

const pq = (o: Partial<PoolQuote>): PoolQuote => ({ venue: "uniswap_v3", pool: "p", quote: "USDC", fee: 3000, price_quote: "1", price_usd: "100", depth_2pct_usd: 5000, depth_capped_by_balance: false, balance_checked: true, status: "ok", ...o });

test("main market: an uncapped v4 pool must be corroborated; outliers vs capped pools are excluded", () => {
  // a deep but uncorroborated v4 pool cannot become main; the capped pool wins
  let r = selectMain([pq({ pool: "cap", depth_2pct_usd: 500 }), pq({ venue: "uniswap_v4", pool: "v4", price_usd: "110", depth_2pct_usd: 1e9, balance_checked: false })]);
  assert.equal(r.main?.pool, "cap");
  // corroborated within 2% by a balance-checked pool with real depth (>= 1,000 USD) → the deeper v4 pool can be main
  r = selectMain([pq({ pool: "cap", depth_2pct_usd: 1500 }), pq({ venue: "uniswap_v4", pool: "v4", price_usd: "101", depth_2pct_usd: 1e6, balance_checked: false })]);
  assert.equal(r.main?.pool, "v4");
  assert.equal(r.main?.corroborated, true);
  // only an uncapped, uncorroborated pool → no main, with a reason
  r = selectMain([pq({ venue: "uniswap_v4", balance_checked: false })]);
  assert.equal(r.main, null);
  assert.equal(r.reason, "uncorroborated_uncapped_pools_only");
  // a pool 30% off the capped median is an outlier
  const out = [pq({ pool: "a" }), pq({ pool: "b", price_usd: "101" }), pq({ pool: "far", price_usd: "130", depth_2pct_usd: 1e6 })];
  r = selectMain(out);
  assert.equal(out[2].status, "outlier");
  assert.notEqual(r.main?.pool, "far");
});

test("live DEX: pools above 1% fee are excluded; coverage is venue-aware", async () => {
  const db = await seeded();
  const HI = "0x2222222222222222222222222222222222222222";
  try {
    await db.query("INSERT INTO dex_pools (chain_id, token_address, venue, pool_ref, currency0, currency1, quote, fee, tick_spacing, hooks, stable, source, discovered_block) VALUES (8453,$1,'uniswap_v3',$2,$3,$1,'USDC',20000,NULL,NULL,NULL,'test',1)", [NV, HI, USDC]);
    await db.query("INSERT INTO dex_reviews (review_id, chain_id, token_address, verdict, pools_checked, detail, checked_at) VALUES ('r2',8453,$1,'CONFIRMED',1,$2,now())", [NV, JSON.stringify({ covered: [`uniswap_v3:${HI}`] })]);
    const d: any = (await liveDex(db, NV, fakeDexRpc({ stockSqrt: sqrt150, stockL: 10n ** 15n }))).body.data;
    assert.equal(d.main, null);
    assert.equal(d.pools[0].status, "high_fee");
    // coverage is venue-aware: the same ref under another venue is not served
    await db.query("INSERT INTO dex_reviews (review_id, chain_id, token_address, verdict, pools_checked, detail, checked_at) VALUES ('r3',8453,$1,'CONFIRMED',1,$2,now() + interval '1 second')", [NV, JSON.stringify({ covered: [`aerodrome_cl:${V3_POOL}`] })]);
    assert.equal((await liveDex(db, NV, fakeDexRpc({ stockSqrt: sqrt150, stockL: 10n ** 15n }))).body.data.pools_total, 0);
  } finally {
    await db.close();
  }
});

test("v4 discovery scan: chunked, both currency orders, halves a refused chunk, reports an incomplete scan", async () => {
  const seen: any[] = [];
  const head = V4_FROM_BLOCK + V4_LOG_CHUNK * 2n;
  const log = (tx: string) => ({ topics: ["0x0", "0x" + tx.padStart(64, "0")], data: "0x", transactionHash: "0x" + tx, blockNumber: "0x1" });
  const r = await scanV4Initialize(head, [["q", "t"], ["t", "q"]], async (f: any) => {
    seen.push(f);
    if (BigInt(f.toBlock) - BigInt(f.fromBlock) + 1n === V4_LOG_CHUNK && BigInt(f.fromBlock) === V4_FROM_BLOCK && f.topics[2] === "q") throw new Error("too large");
    return f.topics[2] === "t" ? [log("aa"), log("aa")] : [log("bb")];
  });
  assert.equal(r.complete, true);
  assert.deepEqual(r.logs.map((l) => l.transactionHash).sort(), ["0xaa", "0xbb"], "deduplicated across chunks and orders");
  assert.ok(seen.some((f) => f.topics[2] === "t" && f.topics[3] === "q"), "the reversed order is queried");
  const bad = await scanV4Initialize(head, [["q", "t"]], async () => {
    throw new Error("down");
  });
  assert.equal(bad.complete, false);
  assert.deepEqual(bad.logs, []);
});

test("priceFromSqrt: the decimal shift is applied before dividing (no precision lost when the stock is token1)", () => {
  // stock token1 (18 dec) vs quote token0 (6 dec), raw ratio 9 stock per quote → 1e12/9 quote per stock
  assert.equal(priceFromSqrt(3n * 2n ** 96n, false, 18, 6), "111111111111.111111111111111111");
});

test("batchRead: all tokens' pools and NAV rounds in one multicall give the same answer as the single-token read", async () => {
  const db = await seeded();
  try {
    await db.query("INSERT INTO dex_reviews (review_id, chain_id, token_address, verdict, pools_checked, detail, checked_at) VALUES ('rb',8453,$1,'CONFIRMED',1,$2,now())", [NV, JSON.stringify({ covered: [`uniswap_v3:${V3_POOL}`] })]);
    let calls = 0;
    const base = fakeDexRpc({ stockSqrt: sqrt150, stockL: 10n ** 15n });
    const counting = async (m: string, p: any[]) => { calls++; return base(m, p); };
    const FEED = "0x04689a41629776563E6822F76f2e57D148d28513";
    const b = await batchRead(db, [NV], [FEED], counting);
    assert.equal(calls, 3, "eth_blockNumber + one multicall + one tick-bitmap round (no initialized ticks, so no tick round)");
    const single: any = await liveDex(db, NV, base);
    const batched: any = b.dex.get(NV.toLowerCase());
    assert.equal(batched.body.data.main.price_usd, single.body.data.main.price_usd);
    assert.equal(b.rounds.get(FEED.toLowerCase())?.answer_raw, "15000000000");
  } finally {
    await db.close();
  }
});

// ---- Aero's newer Slipstream factory (0x9CB2…, added 2026-12-15) ----
test("discovery asks both Aero Slipstream factories, each with its own tick spacings", async () => {
  const { BASE, CL_FACTORIES, CL2_TICK_SPACINGS } = await import("../src/pipeline/dexPools.ts");
  assert.deepEqual(CL_FACTORIES.map((f) => f.factory), [BASE.AERO_CL_FACTORY, BASE.AERO_CL2_FACTORY]);
  assert.equal(BASE.AERO_CL2_FACTORY.toLowerCase(), "0x9cb220581b91b0c83223012fe69688b92ad07a76");
  assert.ok(CL2_TICK_SPACINGS.includes(10), "the live stock/USDC pools use tick spacing 10");
});

function fakeClRpc(o: { named?: string | null; factoryReturns?: string; hook?: string | null } = {}) {
  const POOL = "0x2222222222222222222222222222222222222222";
  const calls: { to: string; data: string }[] = [];
  return {
    POOL,
    calls,
    async rpc(_m: string, params: any[]) {
      const { to, data } = params[0] as { to: string; data: string };
      calls.push({ to: to.toLowerCase(), data });
      const w = (a: string) => "0x" + a.slice(2).toLowerCase().padStart(64, "0");
      if (data === DEX_SEL.factory) {
        if (o.named === null) throw new Error("execution reverted");
        return w(o.named ?? "0x9CB220581b91b0C83223012FE69688b92aD07a76");
      }
      if (data.startsWith(DEX_SEL.getPoolCl)) return w(o.factoryReturns ?? POOL);
      if (data.startsWith(DEX_SEL.getPoolSwapHook)) {
        if (o.hook === null) throw new Error("execution reverted");
        return w(o.hook ?? "0xC0ed888AfE87ed1AcF01D9f19bB850159e3ce434");
      }
      if (data === DEX_SEL.token0) return w(USDC);
      if (data === DEX_SEL.token1) return w(NV);
      throw new Error("unexpected");
    },
  };
}
const cl = (pool: string) => ({ venue: "aerodrome_cl", pool_ref: pool, currency0: USDC, currency1: NV, quote: "USDC", fee: null, tick_spacing: 10, hooks: null, stable: null });

test("pool verifier, Aero CL: a pool of the newer factory is re-derived from that factory → CONFIRMED", async () => {
  const f = fakeClRpc();
  const r = await verifyDexPools(NV, [cl(f.POOL)], f, HOSTS);
  assert.equal(r.verdict, "CONFIRMED", JSON.stringify(r.claims));
  const asked = f.calls.find((c) => c.data.startsWith(DEX_SEL.getPoolCl));
  assert.equal(asked?.to, "0x9cb220581b91b0c83223012fe69688b92ad07a76");
});
test("pool verifier, Aero CL: a pool of the older factory still checks against the older factory", async () => {
  const f = fakeClRpc({ named: "0x5e7BB104d84c7CB9B682AaC2F3d509f5F406809A" });
  assert.equal((await verifyDexPools(NV, [cl(f.POOL)], f, HOSTS)).verdict, "CONFIRMED");
  assert.equal(f.calls.find((c) => c.data.startsWith(DEX_SEL.getPoolCl))?.to, "0x5e7bb104d84c7cb9b682aac2f3d509f5f406809a");
});
test("pool verifier, Aero CL: a pool naming any other factory → REJECTED; unreadable factory() → UNSURE; factory disowns it → REJECTED", async () => {
  const other = fakeClRpc({ named: "0x3333333333333333333333333333333333333333" });
  assert.equal((await verifyDexPools(NV, [cl(other.POOL)], other, HOSTS)).verdict, "REJECTED");
  assert.equal(other.calls.some((c) => c.data.startsWith(DEX_SEL.getPoolCl)), false, "never trusts the pool's own factory");
  const mute = fakeClRpc({ named: null });
  assert.equal((await verifyDexPools(NV, [cl(mute.POOL)], mute, HOSTS)).verdict, "UNSURE");
  const disown = fakeClRpc({ factoryReturns: "0x4444444444444444444444444444444444444444" });
  assert.equal((await verifyDexPools(NV, [cl(disown.POOL)], disown, HOSTS)).verdict, "REJECTED");
});

test("live DEX, Aero CL: the pool's live fee() is read and the 1% rule applies to it (no fee is stored)", async () => {
  const db = await seeded();
  const CLP = "0x2222222222222222222222222222222222222222";
  try {
    await db.query("INSERT INTO dex_pools (chain_id, token_address, venue, pool_ref, currency0, currency1, quote, fee, tick_spacing, hooks, stable, source, discovered_block) VALUES (8453,$1,'aerodrome_cl',$2,$3,$1,'USDC',NULL,200,NULL,NULL,'test',1)", [NV, CLP, USDC]);
    await db.query("INSERT INTO dex_reviews (review_id, chain_id, token_address, verdict, pools_checked, detail, checked_at) VALUES ('r9',8453,$1,'CONFIRMED',1,$2,now() + interval '5 seconds')", [NV, JSON.stringify({ covered: [`aerodrome_cl:${CLP}`] })]);
    const read = async (clFee: number | null) => (await liveDex(db, NV, fakeDexRpc({ stockSqrt: sqrt150, stockL: 10n ** 21n, clFee }))).body.data;
    const hi: any = await read(20000);
    assert.equal(hi.main, null);
    assert.equal(hi.pools[0].status, "high_fee");
    assert.equal(hi.pools[0].fee, 20000);
    const lo: any = await read(500);
    assert.equal(lo.main?.pool, CLP);
    assert.equal(lo.main?.fee, 500);
    const mute: any = await read(null);
    assert.equal(mute.main, null, "an unreadable fee never yields a main price");
    assert.equal(mute.pools[0].status, "unreadable");
  } finally {
    await db.close();
  }
});

test("pool verifier, Aero CL (newer factory): only no hook or Aero's published fee hook; unreadable hook → UNSURE; old pool vs new factory → REJECTED", async () => {
  const none = fakeClRpc({ hook: "0x0000000000000000000000000000000000000000" });
  assert.equal((await verifyDexPools(NV, [cl(none.POOL)], none, HOSTS)).verdict, "CONFIRMED");
  const other = fakeClRpc({ hook: "0x5555555555555555555555555555555555555555" });
  assert.equal((await verifyDexPools(NV, [cl(other.POOL)], other, HOSTS)).verdict, "REJECTED");
  const mute = fakeClRpc({ hook: null });
  assert.equal((await verifyDexPools(NV, [cl(mute.POOL)], mute, HOSTS)).verdict, "UNSURE");
  // a pool naming the older factory that the older factory does not know
  const stray = fakeClRpc({ named: "0x5e7BB104d84c7CB9B682AaC2F3d509f5F406809A", factoryReturns: "0x6666666666666666666666666666666666666666" });
  assert.equal((await verifyDexPools(NV, [cl(stray.POOL)], stray, HOSTS)).verdict, "REJECTED");
});

test("live DEX tick walk: a liquidity band inside the 2% range changes the depth; unreadable tick data fails closed", async () => {
  const db = await seeded();
  try {
    await db.query("INSERT INTO dex_reviews (review_id, chain_id, token_address, verdict, pools_checked, detail, checked_at) VALUES ('rt',8453,$1,'CONFIRMED',1,$2,now())", [NV, JSON.stringify({ covered: [`uniswap_v3:${V3_POOL}`] })]);
    // stock is token1, so buying it moves the tick DOWN; v3 fee 3000 -> tick spacing 60
    const tick = Math.floor(Math.log((Number(sqrt150) / 2 ** 96) ** 2) / Math.log(1.0001));
    const t = Math.floor(tick / 60) * 60 - 60; // an initialized tick ~1% below the price
    const c = Math.floor(t / 60);
    const bitmap = { [c >> 8]: 1n << BigInt(((c % 256) + 256) % 256) };
    const base = { stockSqrt: sqrt150, stockL: 10n ** 15n, tick };
    const flat: any = (await liveDex(db, NV, fakeDexRpc(base))).body.data;
    const banded: any = (await liveDex(db, NV, fakeDexRpc({ ...base, bitmap, nets: { [t]: -(9n * 10n ** 15n) } }))).body.data;
    assert.ok(banded.main.depth_2pct_usd > flat.main.depth_2pct_usd * 3, `${banded.main.depth_2pct_usd} vs ${flat.main.depth_2pct_usd}: 10x liquidity past the band must count`);
    const thinner: any = (await liveDex(db, NV, fakeDexRpc({ ...base, bitmap, nets: { [t]: 9n * 10n ** 14n } }))).body.data;
    assert.ok(thinner.pools[0].depth_2pct_usd < flat.main.depth_2pct_usd, "liquidity that ends inside the range lowers the depth (the old estimate overstated this)");
    const broken: any = (await liveDex(db, NV, fakeDexRpc({ ...base, bitmap: null }))).body.data;
    assert.equal(broken.main, null, "no tick data: no depth, no main market");
    assert.equal(broken.pools[0].status, "unreadable");
    assert.match(broken.pools[0].note, /tick data unreadable/);
  } finally {
    await db.close();
  }
});

test("all-pools depth sum: leaves out an uncapped, uncorroborated v4 pool; keeps balance-checked and corroborated pools", () => {
  const a = pq({ pool: "a", depth_2pct_usd: 1000 });
  const lone = pq({ venue: "uniswap_v4", pool: "v4", price_usd: "130", depth_2pct_usd: 1e9, balance_checked: false });
  assert.equal(sumMainEligible([a, lone]).allPools, 1000, "a 1e9 v4 pool nobody corroborates does not inflate the sum");
  const twin = pq({ venue: "uniswap_v4", pool: "v4b", price_usd: "101", depth_2pct_usd: 500, balance_checked: false });
  assert.equal(sumMainEligible([a, twin]).allPools, 1500, "a v4 pool corroborated within 2% counts");
  assert.equal(sumMainEligible([pq({ status: "too_thin" })]).allPools, null);
});

test("T157 corroboration: a pool under the thin-market floor cannot vouch for another pool", () => {
  const big = pq({ venue: "uniswap_v4", pool: "v4", price_usd: "100", depth_2pct_usd: 50_000, balance_checked: false });
  const tiny = pq({ pool: "tiny", price_usd: "100.5", depth_2pct_usd: 500 });
  assert.equal(corroborates(tiny, big), false, "a $500 pool does not corroborate");
  const r1 = selectMain([big, tiny]);
  assert.equal(r1.main?.pool, "tiny", "the uncapped v4 pool is not main when only a tiny pool agrees");
  assert.equal(r1.main?.corroborated, false, "an uncapped pool cannot vouch for the tiny one either");
  const twinV4 = pq({ venue: "uniswap_v4", pool: "v4b", price_usd: "100.2", depth_2pct_usd: 9e9, balance_checked: false });
  assert.equal(corroborates(twinV4, big), false, "two uncapped v4 pools cannot vouch for each other");
  const real = pq({ pool: "real", price_usd: "100.5", depth_2pct_usd: 1_000 });
  assert.equal(corroborates(real, big), true, "a pool at the floor corroborates");
  const r2 = selectMain([big, real]);
  assert.equal(r2.main?.pool, "v4");
  assert.equal(r2.main?.corroborated, true);
  const off = pq({ pool: "off", price_usd: "103", depth_2pct_usd: 1e6 });
  assert.equal(corroborates(off, big), false, "a deep pool 3% away does not corroborate");
  assert.equal(sumMainEligible([big, tiny]).allPools, 500, "the sum leaves out the v4 pool a tiny pool cannot vouch for");
});

test("T157 ETH/USD: WETH/ETH pools are priced only when the DEX reference and Chainlink agree, fresh", () => {
  const round = (usd: number, updated: bigint) => "0x" + [1n, BigInt(Math.round(usd * 1e8)), 1n, updated, 1n].map((v) => v.toString(16).padStart(64, "0")).join("");
  const ts = (t: bigint) => "0x" + t.toString(16).padStart(64, "0");
  const T = 1_800_000_000n;
  const ok = checkEthUsd("3000", round(3010, T - 60n), ts(T));
  assert.equal(ok.ok, true); assert.equal(ok.evidence.agrees, true); assert.equal(ok.evidence.age_s, 60);
  const off = checkEthUsd("3000", round(3061, T - 60n), ts(T));
  assert.equal(off.ok, false); assert.equal(off.evidence.reason, "sources_disagree"); assert.match(off.note, /differ by -1\.99%/);
  assert.equal(checkEthUsd("3000", round(3000, T - 2401n), ts(T)).evidence.reason, "chainlink_stale");
  assert.equal(checkEthUsd("3000", null, ts(T)).evidence.reason, "chainlink_unreadable");
  assert.equal(checkEthUsd(null, round(3000, T), ts(T)).evidence.reason, "dex_reference_unreadable");
  assert.equal(checkEthUsd("3000", round(0, T), ts(T)).evidence.reason, "chainlink_invalid");
});

test("T157 ETH/USD in a live read: Chainlink disagreeing or unreadable leaves ETH pools unpriced, USDC pools priced", async () => {
  const db = await seeded();
  const v4b = { ...v4, pool_ref: "0x" + "ab".repeat(32), fee: 3000, tick_spacing: 60 };
  await db.query("INSERT INTO dex_pools (chain_id, token_address, venue, pool_ref, currency0, currency1, quote, fee, tick_spacing, hooks, stable, source, discovered_block) VALUES (8453,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'test',1)", [NV, v4b.venue, v4b.pool_ref, v4b.currency0, v4b.currency1, v4b.quote, v4b.fee, v4b.tick_spacing, v4b.hooks, v4b.stable]);
  await db.query("INSERT INTO dex_reviews (review_id, chain_id, token_address, verdict, pools_checked, detail, checked_at) VALUES ('r57',8453,$1,'CONFIRMED',2,$2,now())", [NV, JSON.stringify({ covered: [`uniswap_v3:${V3_POOL}`, `uniswap_v4:${v4b.pool_ref}`] })]);
  for (const [clEth, clAge, want] of [[3000, 60, "ok"], [3100, 60, "no_eth_usd"], [null, 60, "no_eth_usd"], [3000, 9999, "no_eth_usd"]] as const) {
    const r: any = await liveDex(db, NV, fakeDexRpc({ stockSqrt: sqrt150, stockL: 10n ** 15n, clEth, clAge }));
    const eth = r.body.data.pools.find((p: any) => p.quote === "ETH");
    const usdc = r.body.data.pools.find((p: any) => p.quote === "USDC");
    assert.notEqual(usdc.status, "no_eth_usd", "USDC pools never depend on ETH/USD");
    if (want === "ok") assert.notEqual(eth.status, "no_eth_usd", JSON.stringify(eth));
    else { assert.equal(eth.status, "no_eth_usd"); assert.equal(eth.price_usd, null); }
    assert.equal(r.body.data.eth_usd_check.agrees, want === "ok");
  }
});

import type { PGlite } from "@electric-sql/pglite";
import { decodeFunctionResult, encodeFunctionData, parseAbi, type Hex } from "viem";
import { CHAIN_ID } from "../config.ts";
import { retryOnce } from "../lib/retry.ts";
import { bitmapWords, ticksInWord, ticksToCross, walk2pct } from "./tickWalk.ts";

// GET /v1/assets/{contract}/dex (Phase 8). Live DEX price of a tokenized stock on Base, read onchain at ONE pinned
// block from Base's public RPC, over the pools Keldrin discovered and independently verified (dex_reviews CONFIRMED).
// For each pool: price per token in the quote and in USD, and its 2% buy depth (quote needed to push the stock's price
// up 2% inside that one pool). Concentrated-liquidity pools are walked tick by tick over their real initialized ticks
// (tickWalk.ts; since 27 Dec 2026, replacing a constant-liquidity estimate that was wrong in both directions); x*y pools
// use the exact closed form. The depth is capped by the stock the pool really holds where that balance is readable. Pools above 1% fee are excluded. The main market = the deepest eligible pool; a pool whose
// depth cannot be capped (Uniswap v4: all v4 pools share one PoolManager balance) must be corroborated by another pool.
// Nothing is stored or interpolated; every value names its pool and block.

export const DEX_RPC_URL = process.env.MARKET_RPC_URL || "https://mainnet.base.org";
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const STATE_VIEW = "0xA3c0c9b65baD0b08107Aa264b0f3dB444b867A71";
const UNI_V3_FACTORY = "0x33128a8fC17869897dcE68Ed026d694621f6FDfD";
const WETH = "0x4200000000000000000000000000000000000006";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const ETH_USD_POOL = "0xd0b53D9277642d899DF5C87A3966A349A798F224"; // Uniswap v3 WETH/USDC 0.05%, re-checked via the factory on every read
// Chainlink ETH/USD on Base, the shared feed (directory path "eth-usd-shared-svr-2", 8 decimals, 1200 s heartbeat; the
// long-standing standard proxy 0x71041d…Bb70 is its secondary proxy and returns the same answer), taken from Chainlink's
// official Base feed directory and checked onchain (description "ETH / USD", live, within 0.06% of the DEX) on 27 Dec 2026.
// Second source for ETH/USD: WETH/ETH-quoted pools get a USD price only when the DEX reference and this feed agree.
export const CL_ETH_USD = "0x50015f8b17fb2C290Dde41fDc246ed0dcEE93a8b";
export const CL_ETH_DECIMALS = 8;
export const CL_ETH_MAX_AGE_S = 2400; // two heartbeats
export const ETH_AGREE_PCT = 1;
export const MIN_DEPTH_USD = 100;
export const THIN_DEPTH_USD = 1000;
/** One wording for the metric, used by the API, MCP, docs and cards. */
export const DEPTH_DEFINITION = "Main-pool 2% buy depth: the USD of quote needed to push the stock's price up 2% inside keldrin's main verified pool, read onchain at one block (swap fees not included). Not total liquidity, not a routed quote across pools, and not a price or trading signal. Hooked launch pools (Clanker, Doppler) are excluded by design.";
export const MAX_FEE_PPM = 10_000; // above 1% a pool is not a market price
export const AGREE_PCT = 2; // an uncapped pool must be corroborated by another pool within ±2%
export const BAND_PCT = 20; // eligible pools must sit within ±20% of the reference median
const MAX_DECIMALS = 36;
const CACHE_MS = 8_000;
const PREP_CONCURRENCY = 3;
const SQRT_102_MINUS_1 = Math.sqrt(1.02) - 1;

const ABI = parseAbi([
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[])",
  "function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint8, bool)",
  "function liquidity() view returns (uint128)",
  "function fee() view returns (uint24)",
  "function getReserves() view returns (uint256, uint256, uint256)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function getSlot0(bytes32) view returns (uint160, int24, uint24, uint24)",
  "function getLiquidity(bytes32) view returns (uint128)",
  "function getPool(address,address,uint24) view returns (address)",
  "function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)",
  "function getCurrentBlockTimestamp() view returns (uint256)",
  "function tickBitmap(int16) view returns (uint256)",
  "function ticks(int24) view returns (uint128, int128)",
  "function getTickBitmap(bytes32, int16) view returns (uint256)",
  "function getTickLiquidity(bytes32, int24) view returns (uint128, int128)",
]);
/** Uniswap v3 tick spacing by fee tier (v3 pools are stored without a spacing). */
const V3_SPACING: Record<number, number> = { 100: 1, 500: 10, 3000: 60, 10000: 200 };
const word = (hex: string, n: number) => BigInt("0x" + hex.slice(2 + 64 * n, 2 + 64 * (n + 1)));
const signed = (v: bigint, bits: number) => { const m = 1n << BigInt(bits - 1); const x = v & ((1n << BigInt(bits)) - 1n); return x >= m ? x - (1n << BigInt(bits)) : x; };
const CL_VENUES = new Set(["uniswap_v3", "aerodrome_cl", "uniswap_v4"]);
// Aerodrome Slipstream slot0 has 6 fields; only the first word (sqrtPriceX96) is read, so decode it by hand.
const firstWord = (hex: string) => BigInt("0x" + hex.slice(2, 66));

type Call = { target: string; fn: string; args?: readonly unknown[]; raw?: boolean };
export type Rpc = (method: string, params: unknown[]) => Promise<any>;
export const publicRpc: Rpc = (method, params) => retryOnce(() => rpcOnce(method, params));
/** An RPC client for another endpoint (single retry as publicRpc; optional headers, e.g. the robot's keyed RPC bearer,
 *  sent only to that endpoint; optional longer timeout for batch reads). */
export const rpcAt = (url: string, headers: Record<string, string> = {}, timeoutMs = 6000): Rpc => (method, params) => retryOnce(() => rpcOnceAt(url, method, params, headers, timeoutMs));
const rpcOnce: Rpc = (method, params) => rpcOnceAt(DEX_RPC_URL, method, params);
const rpcOnceAt = async (url: string, method: string, params: unknown[], headers: Record<string, string> = {}, timeoutMs = 6000) => {
  const r = await fetch(url, { method: "POST", signal: AbortSignal.timeout(timeoutMs), headers: { ...headers, "content-type": "application/json", "user-agent": "Keldrin-API/0.6" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = (await r.json()) as { result?: unknown; error?: { message: string } };
  if (j.error || j.result === undefined) throw new Error("rpc_unavailable");
  return j.result;
};

export async function multicall(rpc: Rpc, calls: Call[], block: bigint): Promise<(string | null)[]> {
  const data = encodeFunctionData({ abi: ABI, functionName: "aggregate3", args: [calls.map((c) => ({ target: c.target as Hex, allowFailure: true, callData: encodeFunctionData({ abi: ABI, functionName: c.fn as never, args: (c.args ?? []) as never }) }))] });
  const raw = (await rpc("eth_call", [{ to: MULTICALL3, data }, "0x" + block.toString(16)])) as Hex;
  const res = decodeFunctionResult({ abi: ABI, functionName: "aggregate3", data: raw }) as readonly { success: boolean; returnData: Hex }[];
  return res.map((r) => (r.success && r.returnData !== "0x" ? r.returnData : null));
}

/** Quote units per 1 stock token from a sqrtPriceX96, exact to 18 decimals (bigint), as a decimal string.
 *  The decimal shift is applied before the single division, so no precision is lost for either token order. */
export function priceFromSqrt(sqrtP: bigint, stockIsToken0: boolean, decStock: number, decQuote: number): string {
  const S = 10n ** 18n;
  const sq = sqrtP * sqrtP; // token1 raw per token0 raw, scaled by 2^192
  const shift = decStock - decQuote;
  const up = shift >= 0 ? 10n ** BigInt(shift) : 1n;
  const down = shift < 0 ? 10n ** BigInt(-shift) : 1n;
  const v = stockIsToken0 ? (sq * S * up) / (2n ** 192n * down) : (2n ** 192n * S * up) / (sq * down);
  return fmt18(v);
}
export function fmt18(v: bigint): string {
  const s = v.toString().padStart(19, "0");
  const f = s.slice(-18).replace(/0+$/, "");
  return s.slice(0, -18) + (f ? "." + f : "");
}

export type PoolQuote = {
  venue: string; pool: string; quote: string; fee: number | null; price_quote: string | null; price_usd: string | null; depth_2pct_usd: number | null;
  /** true only when the pool's real stock balance LOWERED the depth (before 27 Dec 2026 it meant "balance readable"). */
  depth_capped_by_balance: boolean;
  /** the pool's stock balance was readable, so the depth is backed by stock the pool really holds (not Uniswap v4). */
  balance_checked: boolean;
  /** "tick_walk" (concentrated liquidity, real initialized ticks) or "x_y" (Aerodrome v2 closed form). */
  depth_method?: "tick_walk" | "x_y";
  status: "ok" | "unreadable" | "unsupported" | "outlier" | "too_thin" | "high_fee" | "no_eth_usd"; note?: string;
};

/** Pick the main market from priced pools (mutates statuses). Exported for tests. */
/** y corroborates x: a different priced pool whose stock balance was checked (an uncapped pool's depth can be inflated, so
 *  it cannot vouch), with real depth (at least the thin-market floor, so a tiny pool cannot vouch for a big one), whose
 *  price agrees within ±AGREE_PCT. */
export function corroborates(y: PoolQuote, x: PoolQuote): boolean {
  return y !== x && y.status === "ok" && y.balance_checked && (y.depth_2pct_usd ?? 0) >= THIN_DEPTH_USD && Math.abs(Number(y.price_usd) / Number(x.price_usd) - 1) * 100 <= AGREE_PCT;
}

export function selectMain(out: PoolQuote[]): { main: (PoolQuote & { corroborated: boolean; single_pool: boolean }) | null; reason?: string } {
  for (const x of out) if (x.status === "ok" && (x.depth_2pct_usd ?? 0) < MIN_DEPTH_USD) x.status = "too_thin";
  const eligible = out.filter((x) => x.status === "ok");
  // reference median: balance-capped pools (cannot be inflated by unbacked liquidity); fall back to all eligible pools
  const capped = eligible.filter((x) => x.balance_checked);
  const refPrices = (capped.length ? capped : eligible).map((x) => Number(x.price_usd)).sort((a, b) => a - b);
  const median = refPrices.length ? refPrices[Math.floor(refPrices.length / 2)] : null;
  for (const x of eligible) if (median !== null && Math.abs(Number(x.price_usd) / median - 1) * 100 > BAND_PCT) x.status = "outlier";
  const ok = out.filter((x) => x.status === "ok");
  const corroborated = (x: PoolQuote) => ok.some((y) => corroborates(y, x));
  const candidates = ok.filter((x) => x.balance_checked || corroborated(x)).sort((a, b) => (b.depth_2pct_usd ?? 0) - (a.depth_2pct_usd ?? 0));
  const m = candidates[0];
  if (!m) return { main: null, reason: ok.length ? "uncorroborated_uncapped_pools_only" : "no_pool_with_usable_depth" };
  return { main: { ...m, corroborated: corroborated(m), single_pool: ok.length === 1 } };
}

/** Sum of 2% depth over priced pools that could serve as main: balance checked, or corroborated by another priced pool
 *  within ±AGREE_PCT (an uncapped, uncorroborated Uniswap v4 pool is left out, as selectMain leaves it out). Not a routed quote. */
export function sumMainEligible(out: PoolQuote[]): { okPools: PoolQuote[]; allPools: number | null } {
  const okAll = out.filter((x) => x.status === "ok");
  const okPools = okAll.filter((x) => x.balance_checked || okAll.some((y) => corroborates(y, x)));
  return { okPools, allPools: okPools.length ? okPools.reduce((a, x) => a + (x.depth_2pct_usd ?? 0), 0) : null };
}

const cache = new Map<string, { at: number; value: { status: number; body: unknown } }>();

export async function liveDex(db: PGlite, contract: string, rpc: Rpc = publicRpc): Promise<{ status: number; body: unknown }> {
  // a short in-process cache spares the public RPC under bursts; only the default reader's successful reads are cached
  const key = contract.toLowerCase();
  const useCache = rpc === publicRpc;
  const hit = useCache ? cache.get(key) : undefined;
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await liveDexUncached(db, contract, rpc);
  const d = (value.body as { data?: { block?: string } })?.data;
  if (useCache && value.status === 200 && d?.block) {
    if (cache.size > 500) cache.clear();
    cache.set(key, { at: Date.now(), value });
  }
  return value;
}

type DexOut = { status: number; body: unknown };
type PoolRow = { venue: string; pool_ref: string; currency0: string; currency1: string; quote: string; fee: number | null; stable: boolean | null; tick_spacing: number | null };
type DexPrep = { done: DexOut } | { asset: { contract_address: string; symbol: string }; base: { token: string; symbol: string }; pools: PoolRow[]; calls: Call[]; idx: number[]; checkedAt: string };
type Ready = Exclude<DexPrep, { done: DexOut }>;
/** Per pool (by index): the initialized ticks seen on the buy side and their liquidityNet, or null when unreadable. */
export type WalkData = Map<number, { initialized: number[]; net: Map<number, bigint> } | null>;

async function liveDexUncached(db: PGlite, contract: string, rpc: Rpc): Promise<DexOut> {
  const prep = await prepareDex(db, contract);
  if ("done" in prep) return prep.done;
  let block: bigint;
  let raw: (string | null)[];
  try {
    block = BigInt((await rpc("eth_blockNumber", [])) as string);
    raw = await multicall(rpc, prep.calls, block);
  } catch {
    return { status: 200, body: { data: { ...prep.base, main: null, pools: [], unavailable_reason: "rpc_unavailable" } } };
  }
  const [walk] = await readTicks(rpc, [{ prep, raw }], block);
  return finishDex(prep, raw, block, walk);
}

const TICK_CHUNK = 300;
/** Multicall in chunks; a chunk that fails yields nulls for its calls only (their pools then fail closed). */
async function multicallChunked(rpc: Rpc, calls: Call[], block: bigint): Promise<(string | null)[]> {
  const out: (string | null)[] = [];
  for (let i = 0; i < calls.length; i += TICK_CHUNK) {
    const part = calls.slice(i, i + TICK_CHUNK);
    try { out.push(...(await multicall(rpc, part, block))); } catch { out.push(...part.map(() => null)); }
  }
  return out;
}

/** Current tick and tick spacing of a concentrated-liquidity pool from its first-round reads (null when unknown). */
function clState(p: PoolRow, raw: (string | null)[], at: number): { tick: number; spacing: number } | null {
  const s = raw[at];
  if (!s || s.length < 2 + 128) return null;
  const spacing = p.tick_spacing ?? (p.venue === "uniswap_v3" && p.fee !== null ? V3_SPACING[p.fee] : undefined);
  if (!spacing || spacing <= 0) return null;
  return { tick: Number(signed(word(s, 1), 24)), spacing };
}

/**
 * Rounds 2 and 3 for concentrated-liquidity pools, at the SAME block as round 1: the tickBitmap words covering the
 * buy side of a 2% move, then liquidityNet for every initialized tick found there. One multicall per round for all
 * tokens. A pool whose data cannot be read is null (its depth then fails closed as "unreadable").
 */
export async function readTicks(rpc: Rpc, items: { prep: Ready; raw: (string | null)[] }[], block: bigint): Promise<WalkData[]> {
  const out: WalkData[] = items.map(() => new Map());
  type Job = { item: number; pool: number; p: PoolRow; tick: number; spacing: number; stock0: boolean; words: number[]; initialized: number[] };
  const jobs: Job[] = [];
  items.forEach(({ prep, raw }, item) => {
    prep.pools.forEach((p, pool) => {
      if (!CL_VENUES.has(p.venue)) return;
      const st = clState(p, raw, prep.idx[pool]);
      if (!st) return void out[item].set(pool, null);
      const stock0 = p.currency0.toLowerCase() === prep.asset.contract_address.toLowerCase();
      jobs.push({ item, pool, p, ...st, stock0, words: bitmapWords(st.tick, st.spacing, stock0), initialized: [] });
    });
  });
  if (!jobs.length) return out;
  const bitCalls: Call[] = [];
  for (const j of jobs) for (const w of j.words) bitCalls.push(j.p.venue === "uniswap_v4" ? { target: STATE_VIEW, fn: "getTickBitmap", args: [j.p.pool_ref, w] } : { target: j.p.pool_ref, fn: "tickBitmap", args: [w] });
  const bits = await multicallChunked(rpc, bitCalls, block);
  let k = 0;
  const failed = new Set<Job>();
  for (const j of jobs) for (const w of j.words) {
    const b = bits[k++];
    if (b === null || b === undefined) { failed.add(j); continue; }
    j.initialized.push(...ticksInWord(w, word(b, 0), j.spacing));
  }
  const tickCalls: Call[] = [];
  const owners: { j: Job; t: number }[] = [];
  for (const j of jobs) {
    if (failed.has(j)) continue;
    for (const t of ticksToCross(j.tick, j.initialized, j.stock0)) {
      tickCalls.push(j.p.venue === "uniswap_v4" ? { target: STATE_VIEW, fn: "getTickLiquidity", args: [j.p.pool_ref, t] } : { target: j.p.pool_ref, fn: "ticks", args: [t] });
      owners.push({ j, t });
    }
  }
  let nets: (string | null)[] = [];
  if (tickCalls.length) {
    nets = await multicallChunked(rpc, tickCalls, block);
  }
  const netByJob = new Map<Job, Map<number, bigint>>();
  owners.forEach(({ j, t }, i) => {
    const r = nets[i];
    if (r === null || r === undefined || r.length < 2 + 128) return void failed.add(j);
    if (!netByJob.has(j)) netByJob.set(j, new Map());
    netByJob.get(j)!.set(t, signed(word(r, 1), 128));
  });
  for (const j of jobs) out[j.item].set(j.pool, failed.has(j) ? null : { initialized: j.initialized, net: netByJob.get(j) ?? new Map() });
  return out;
}

/** Read the verified pools and build the onchain calls for one token (no RPC). */
export async function prepareDex(db: PGlite, contract: string): Promise<DexPrep> {
  const asset = (await db.query<{ contract_address: string; symbol: string }>("SELECT contract_address, symbol FROM assets WHERE lower(contract_address)=lower($1)", [contract])).rows[0];
  if (!asset) return { done: { status: 404, body: { error: { code: "UNKNOWN_ASSET", message: `no tracked asset ${contract}`, hint: "GET /v1/assets lists tracked tokens" } } } };
  const rev = (await db.query<{ verdict: string; detail: { covered?: string[] }; checked_at: string }>(
    "SELECT verdict, detail, checked_at::text AS checked_at FROM dex_reviews WHERE chain_id=$1 AND lower(token_address)=lower($2) ORDER BY checked_at DESC LIMIT 1",
    [CHAIN_ID, contract],
  )).rows[0];
  const detail = typeof rev?.detail === "string" ? JSON.parse(rev.detail as unknown as string) : rev?.detail;
  const base = { token: asset.contract_address, symbol: asset.symbol };
  if (!rev || rev.verdict !== "CONFIRMED" || !Array.isArray(detail?.covered) || detail.covered.length === 0) return { done: { status: 200, body: { data: { ...base, main: null, pools: [], unavailable_reason: rev ? "pools_not_verified" : "no_verified_pools" } } } };
  // coverage entries are "venue:pool_ref", so a pool is only served under the venue it was reviewed as
  const covered = new Set((detail.covered as string[]).map((x) => x.toLowerCase()));
  const pools = (await db.query<PoolRow>(
    "SELECT venue, pool_ref, currency0, currency1, quote, fee, stable, tick_spacing FROM dex_pools WHERE chain_id=$1 AND lower(token_address)=lower($2) ORDER BY venue, pool_ref",
    [CHAIN_ID, contract],
  )).rows.filter((p) => covered.has(`${p.venue}:${p.pool_ref}`.toLowerCase()));
  const calls: Call[] = [
    { target: asset.contract_address, fn: "decimals" },
    { target: UNI_V3_FACTORY, fn: "getPool", args: [WETH, USDC, 500] },
    { target: ETH_USD_POOL, fn: "slot0", raw: true },
    { target: CL_ETH_USD, fn: "latestRoundData", raw: true },
    { target: MULTICALL3, fn: "getCurrentBlockTimestamp" },
  ];
  const idx: number[] = [];
  for (const p of pools) {
    idx.push(calls.length);
    const bal: Call = { target: asset.contract_address, fn: "balanceOf", args: [p.pool_ref] };
    if (p.venue === "uniswap_v4") calls.push({ target: STATE_VIEW, fn: "getSlot0", args: [p.pool_ref] }, { target: STATE_VIEW, fn: "getLiquidity", args: [p.pool_ref] });
    else if (p.venue === "aerodrome_v2") calls.push({ target: p.pool_ref, fn: "getReserves" }, bal);
    else calls.push({ target: p.pool_ref, fn: "slot0", raw: true }, { target: p.pool_ref, fn: "liquidity" }, bal);
    // Slipstream fees are per pool and can be dynamic (no fee is stored): read the live fee so the 1% rule applies
    if (p.venue === "aerodrome_cl") calls.push({ target: p.pool_ref, fn: "fee" });
  }
  return { asset, base, pools, calls, idx, checkedAt: rev.checked_at };
}

/** ETH/USD second source: the DEX reference must agree with a fresh Chainlink ETH/USD answer, else no WETH/ETH pool is priced. */
export function checkEthUsd(ethUsd: string | null, round: string | null, ts: string | null): { ok: boolean; note: string; evidence: Record<string, unknown> } {
  const feed = { feed: CL_ETH_USD, max_age_s: CL_ETH_MAX_AGE_S, agree_pct: ETH_AGREE_PCT };
  if (ethUsd === null) return { ok: false, note: "ETH/USD reference pool unreadable at this block", evidence: { ...feed, agrees: false, reason: "dex_reference_unreadable" } };
  if (!round || round.length < 2 + 64 * 5 || !ts) return { ok: false, note: "Chainlink ETH/USD unreadable at this block: WETH/ETH pools not priced", evidence: { ...feed, agrees: false, reason: "chainlink_unreadable" } };
  const answer = signed(word(round, 1), 256);
  const age = Number(firstWord(ts) - word(round, 3));
  const cl = Number(answer) / 10 ** CL_ETH_DECIMALS;
  if (answer <= 0n) return { ok: false, note: "Chainlink ETH/USD answer not positive: WETH/ETH pools not priced", evidence: { ...feed, agrees: false, reason: "chainlink_invalid" } };
  if (age > CL_ETH_MAX_AGE_S || age < 0) return { ok: false, note: `Chainlink ETH/USD is ${age} s old (limit ${CL_ETH_MAX_AGE_S} s): WETH/ETH pools not priced`, evidence: { ...feed, chainlink_eth_usd: cl, age_s: age, agrees: false, reason: "chainlink_stale" } };
  const diff = (Number(ethUsd) / cl - 1) * 100;
  const ev = { ...feed, chainlink_eth_usd: cl, age_s: age, diff_pct: Math.round(diff * 1000) / 1000 };
  if (Math.abs(diff) > ETH_AGREE_PCT) return { ok: false, note: `DEX ETH/USD and Chainlink differ by ${diff.toFixed(2)}% (limit ±${ETH_AGREE_PCT}%): WETH/ETH pools not priced`, evidence: { ...ev, agrees: false, reason: "sources_disagree" } };
  return { ok: true, note: "", evidence: { ...ev, agrees: true } };
}

/** Turn the raw results of prepareDex's calls (read at one block) into the /dex answer. */
export function finishDex(prep: Ready, raw: (string | null)[], block: bigint, walk: WalkData = new Map()): DexOut {
  const { asset, base, pools, idx } = prep;
  const rev = { checked_at: prep.checkedAt };
  const decRaw = raw[0] ? firstWord(raw[0]) : null;
  if (decRaw === null) return { status: 200, body: { data: { ...base, main: null, pools: [], unavailable_reason: "rpc_unavailable" } } };
  if (decRaw > BigInt(MAX_DECIMALS)) return { status: 200, body: { data: { ...base, main: null, pools: [], unavailable_reason: "token_decimals_out_of_range" } } };
  const dec = Number(decRaw);
  const refOk = raw[1] !== null && "0x" + raw[1].slice(-40).toLowerCase() === ETH_USD_POOL.toLowerCase() && raw[2] !== null;
  const ethUsd = refOk ? priceFromSqrt(firstWord(raw[2]!), true, 18, 6) : null; // WETH (token0) priced in USDC (token1)
  const ethCheck = checkEthUsd(ethUsd, raw[3] ?? null, raw[4] ?? null);
  const out: PoolQuote[] = pools.map((p0, i) => {
    let p = p0;
    const stockIsToken0 = p.currency0.toLowerCase() === asset.contract_address.toLowerCase();
    const decQuote = p.quote === "USDC" ? 6 : 18;
    const usdPer = p.quote === "USDC" ? 1 : ethCheck.ok ? Number(ethUsd) : null;
    const q: PoolQuote = { venue: p.venue, pool: p.pool_ref, quote: p.quote, fee: p.fee, price_quote: null, price_usd: null, depth_2pct_usd: null, depth_capped_by_balance: false, balance_checked: false, status: "unreadable" };
    if (p.venue === "aerodrome_cl") {
      const f = raw[idx[i] + 3];
      if (f === null || f === undefined) return { ...q, note: "fee() unreadable: the 1% rule cannot be applied" };
      q.fee = Number(firstWord(f));
      p = { ...p, fee: q.fee };
    }
    if (p.fee !== null && p.fee > MAX_FEE_PPM) return { ...q, status: "high_fee", note: `fee ${(p.fee / 10_000).toFixed(2)}% is above 1%: not a market price` };
    const a = raw[idx[i]];
    const b = raw[idx[i] + 1];
    if (a === null || b === null) return q;
    if (usdPer === null) return { ...q, status: "no_eth_usd", note: ethCheck.note };
    let stockBal: bigint | null = null;
    if (p.venue === "aerodrome_v2") {
      if (p.stable) return { ...q, status: "unsupported", note: "stable-curve pool: price is not x*y" };
      const r0 = firstWord(a);
      const r1 = BigInt("0x" + a.slice(66, 130));
      const [rs, rq] = stockIsToken0 ? [r0, r1] : [r1, r0];
      if (rs === 0n || rq === 0n) return { ...q, status: "too_thin" };
      const v = (rq * 10n ** 18n * 10n ** BigInt(dec)) / (rs * 10n ** BigInt(decQuote));
      q.price_quote = fmt18(v);
      q.depth_2pct_usd = (Number(rq) / 10 ** decQuote) * SQRT_102_MINUS_1 * usdPer;
      q.depth_method = "x_y";
      stockBal = firstWord(b);
    } else {
      const sqrtP = firstWord(a);
      const L = firstWord(b);
      if (sqrtP === 0n) return { ...q, status: "too_thin" };
      q.price_quote = priceFromSqrt(sqrtP, stockIsToken0, dec, decQuote);
      const st = clState(p, raw, idx[i]);
      const w = walk.get(i);
      const r = st && w ? walk2pct({ sqrtP, tick: st.tick, liquidity: L, stockIsToken0, initialized: w.initialized, liquidityNet: w.net }) : null;
      if (!r) return { ...q, price_usd: (Number(q.price_quote) * usdPer).toFixed(8), note: "tick data unreadable at this block: depth not computed" };
      q.depth_2pct_usd = (Number(r.quoteIn) / 10 ** decQuote) * usdPer;
      q.depth_method = "tick_walk";
      const c = raw[idx[i] + 2];
      if (p.venue !== "uniswap_v4" && c !== null && c !== undefined) {
        stockBal = firstWord(c);
        // the walk says how much stock a 2% push takes out; a pool holding less than that has liquidity data that does
        // not add up, so no depth is served for it (fail closed, not "capped")
        if (r.stockOut > stockBal) return { ...q, depth_2pct_usd: null, depth_method: undefined, price_usd: (Number(q.price_quote) * usdPer).toFixed(8), note: "pool holds less stock than its liquidity implies at this block: depth not computed" };
      }
    }
    q.price_usd = (Number(q.price_quote) * usdPer).toFixed(8);
    // cap the estimate by the value of the stock the pool really holds (liquidity math alone can be inflated)
    if (stockBal !== null) {
      const heldUsd = (Number(stockBal) / 10 ** dec) * Number(q.price_usd);
      if (heldUsd < (q.depth_2pct_usd ?? 0)) { q.depth_2pct_usd = heldUsd; q.depth_capped_by_balance = true; }
      q.balance_checked = true;
    }
    q.status = "ok";
    return q;
  });
  const { main, reason } = selectMain(out);
  out.sort((x, y) => (y.depth_2pct_usd ?? -1) - (x.depth_2pct_usd ?? -1));
  const { okPools, allPools } = sumMainEligible(out);
  return {
    status: 200,
    body: {
      data: {
        ...base,
        block: block.toString(),
        main: main ? { ...main, depth_scope: "main_pool", thin_market: (main.depth_2pct_usd ?? 0) < THIN_DEPTH_USD } : null,
        depth_2pct_usd_all_pools: allPools,
        depth_2pct_all_pools_count: okPools.length,
        depth_definition: DEPTH_DEFINITION,
        ...(main ? {} : { unavailable_reason: reason }),
        eth_usd: ethCheck.ok ? ethUsd : null,
        eth_usd_check: ethCheck.evidence,
        pools: out.slice(0, 10),
        pools_total: out.length,
        pool_status_counts: out.reduce((m: Record<string, number>, x) => ((m[x.status] = (m[x.status] ?? 0) + 1), m), {}),
        method: `Read onchain at block ${block} (Base public RPC). Price per token from slot0/getReserves; depth_2pct_usd = USD of quote needed to push the stock's price up 2% inside that one pool (swap fees not included): concentrated-liquidity pools are walked over their real initialized ticks at this block (depth_method tick_walk), Aerodrome v2 pools use the exact x*y form; capped by the pool's real stock balance where readable (not Uniswap v4, whose pools share one balance), and depth_capped_by_balance is true only when that cap lowered the number. depth_2pct_usd_all_pools adds up the 2% depth of each priced pool that could serve as main (balance checked, or corroborated within ±${AGREE_PCT}% by a balance-checked pool with at least $${THIN_DEPTH_USD} of depth): a sum, not a routed quote. WETH/ETH pools are priced in USD only when the Uniswap v3 WETH/USDC reference and Chainlink ETH/USD (${CL_ETH_USD}, updated within ${CL_ETH_MAX_AGE_S} s) agree within ±${ETH_AGREE_PCT}%. Pools above 1% fee are excluded. Main market = deepest pool with depth >= $${MIN_DEPTH_USD}, within ±${BAND_PCT}% of the median of balance-capped pools, and, if its depth is uncapped, corroborated by a balance-checked pool within ±${AGREE_PCT}% that has at least $${THIN_DEPTH_USD} of 2% depth. Pools come from canonical factories and plain (no-hook) Uniswap v4 pools, independently re-derived (review ${rev.checked_at}).`,
      },
    },
  };
}

/**
 * Snapshot read (all stocks at once): every token's DEX calls plus each NAV feed's latestRoundData in ONE multicall at
 * ONE block (plus up to two tick-data rounds at the same block for concentrated-liquidity pools). Returns per-token /dex answers and per-feed NAV rounds; a
 * feed whose read fails is simply missing from `rounds` (the caller reports it as unavailable).
 */
export async function batchRead(db: PGlite, tokens: string[], feeds: string[], rpc: Rpc = publicRpc): Promise<{ block: bigint; dex: Map<string, DexOut>; rounds: Map<string, { round_id: string; answer_raw: string; updated_unix: number; read_at: string }> }> {
  // a few at a time: the robot's writer login has a one-connection pool, and 114 parallel queries waited past the pool's
  // connect timeout (DEX scan, 19 Dec 2026: "timeout exceeded when trying to connect")
  const preps: DexPrep[] = new Array(tokens.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(PREP_CONCURRENCY, tokens.length) }, async () => {
    while (next < tokens.length) { const i = next++; preps[i] = await prepareDex(db, tokens[i]); }
  }));
  const calls: Call[] = [];
  const offsets: number[] = [];
  for (const pr of preps) {
    offsets.push(calls.length);
    if (!("done" in pr)) calls.push(...pr.calls);
  }
  const navAt = calls.length;
  for (const f of feeds) calls.push({ target: f, fn: "latestRoundData" });
  const block = BigInt((await rpc("eth_blockNumber", [])) as string);
  const raw = await multicall(rpc, calls, block);
  const dex = new Map<string, DexOut>();
  const ready = preps.map((pr, i) => ("done" in pr ? null : { prep: pr, raw: raw.slice(offsets[i], offsets[i] + pr.calls.length) }));
  const items = ready.filter((x): x is { prep: Ready; raw: (string | null)[] } => x !== null);
  const walks = await readTicks(rpc, items, block);
  let wi = 0;
  preps.forEach((pr, i) => {
    const key = tokens[i].toLowerCase();
    if ("done" in pr) dex.set(key, pr.done);
    else dex.set(key, finishDex(pr, ready[i]!.raw, block, walks[wi++]));
  });
  const rounds = new Map<string, { round_id: string; answer_raw: string; updated_unix: number; read_at: string }>();
  const readAt = new Date().toISOString();
  feeds.forEach((f, i) => {
    const r = raw[navAt + i];
    if (!r || r.length < 2 + 64 * 5) return;
    const w = (n: number) => BigInt("0x" + r.slice(2 + n * 64, 2 + (n + 1) * 64));
    const a = w(1);
    rounds.set(f.toLowerCase(), { round_id: w(0).toString(), answer_raw: (a >= 1n << 255n ? a - (1n << 256n) : a).toString(), updated_unix: Number(w(3)), read_at: readAt });
  });
  return { block, dex, rounds };
}

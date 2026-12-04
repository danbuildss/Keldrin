import type { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import type { LogFilter, PlatformAdapter, RawLog } from "./types.ts";

// Shared platform indexer (docs/ECOSYSTEM_INTEGRATIONS.md). Platform-neutral: it only calls the adapter's filters and
// decoders. Each run scans [end of the chain of good windows + 1, chain FINALIZED block] (optionally capped; a REJECTED
// or thrice-UNSURE window is re-scanned; a newly verified stock triggers one full re-scan), so an append-only row
// never comes from a block that can be reorged. Only launches paired with an identity-verified stock in `assets` are
// stored. Swaps and platform fee events are stored per log (primary key = tx hash + log index: never double-counted).

export type Rpc = (method: string, params: unknown[]) => Promise<any>;
/** ERC-4337 EntryPoint UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, ...). */
export const USER_OP_EVENT = "0x49628fd1471006c1482da88028e9ce4dbb080b815c9b0344d39e5a8e6ec1419f";
/** Pure: did the named creator start this launch? Only if it sent the transaction itself, or a UserOperation from that
 *  creator's own smart wallet ran in it. A launch that names someone else's wallet as creator does not count. */
export function creatorStarted(creator: string, txFrom: string | undefined, logs: RawLog[]): boolean {
  const c = creator.toLowerCase();
  if (!c || !/^0x[0-9a-f]{40}$/.test(c)) return false;
  if (txFrom && txFrom.toLowerCase() === c) return true;
  return logs.some((l) => l.topics[0] === USER_OP_EVENT && l.topics[2] && "0x" + l.topics[2].slice(-40).toLowerCase() === c);
}
const hex = (n: bigint) => "0x" + n.toString(16);
export const POOL_ID_GROUP = 100; // pool ids per eth_getLogs topic filter
const MAX_SPAN = 2_000_000n;
const MIN_SPAN = 500n;

/** eth_getLogs over [from, to], halving the block span when the provider refuses (too many results / range). */
export async function getLogsAdaptive(rpc: Rpc, f: LogFilter, topics1: string[] | null, from: bigint, to: bigint, topics: (string | string[] | null)[] | null = null): Promise<RawLog[]> {
  const out: RawLog[] = [];
  let span = MAX_SPAN;
  let a = from;
  while (a <= to) {
    const b = a + span - 1n < to ? a + span - 1n : to;
    try {
      const logs = (await rpc("eth_getLogs", [{ address: f.address, topics: topics ?? (topics1 ? [f.topic0, topics1] : [f.topic0]), fromBlock: hex(a), toBlock: hex(b) }])) as RawLog[];
      for (const l of logs) out.push(l); // no spread: a busy range can exceed the argument limit
      a = b + 1n;
      if (span < MAX_SPAN) span *= 2n;
    } catch (e) {
      if (span <= MIN_SPAN) throw e;
      span /= 2n;
    }
  }
  return out;
}

/** Multi-row INSERT … ON CONFLICT DO NOTHING in chunks (one round trip per chunk instead of per row; the database is
 *  remote, so per-row inserts dominated a run). `wrap[i]` wraps column i's placeholder, e.g. "to_timestamp(?)". */
export async function insertMany(db: PGlite, table: string, cols: string[], rows: unknown[][], wrap: Record<number, string> = {}, chunk = 400): Promise<number> {
  let added = 0;
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const params: unknown[] = [];
    const values = part.map((r) => "(" + r.map((v, j) => { params.push(v); const ph = "$" + params.length; return wrap[j] ? wrap[j].replace("?", ph) : ph; }).join(",") + ")").join(",");
    const res = await db.query(`INSERT INTO ${table} (${cols.join(", ")}) VALUES ${values} ON CONFLICT DO NOTHING RETURNING 1 AS ok`, params);
    added += res.rows.length;
  }
  return added;
}

async function blockTimes(rpc: Rpc, logs: RawLog[]): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  for (const l of logs) if (l.blockTimestamp) m.set(l.blockNumber, Number(BigInt(l.blockTimestamp)));
  for (const b of new Set(logs.map((l) => l.blockNumber).filter((b) => !m.has(b)))) {
    const blk = (await rpc("eth_getBlockByNumber", [b, false])) as { timestamp: string } | null;
    if (!blk) throw new Error(`block ${b} unavailable`);
    m.set(b, Number(BigInt(blk.timestamp)));
  }
  return m;
}

/** One stored indexer scan with its latest independent review. */
export type ScanInfo = { scan_id: string; from_block: string; to_block: string; to_time: string; scanned_at: string; verdict: string | null; unsure: number; stocks: string[] };
const dead = (s: ScanInfo) => s.verdict === "REJECTED" || (s.verdict === "UNSURE" && s.unsure >= 3);

/** Pure: the chain of scans from `start` (newest scan per from_block wins, so a re-scan replaces an older window),
 *  and the block the next scan must start at. A REJECTED window, or one UNSURE 3 times, is re-scanned rather than
 *  extended past, so one bad window never freezes the data for good. */
export function walkScans(start: bigint, scans: ScanInfo[]): { chain: ScanInfo[]; next: bigint } {
  const byFrom = new Map<string, ScanInfo>();
  for (const x of scans) {
    const k = BigInt(x.from_block).toString();
    const cur = byFrom.get(k);
    if (!cur || x.scanned_at > cur.scanned_at) byFrom.set(k, x);
  }
  const chain: ScanInfo[] = [];
  let next = start;
  for (let s = byFrom.get(next.toString()); s; s = byFrom.get(next.toString())) {
    if (dead(s)) return { chain, next };
    chain.push(s);
    next = BigInt(s.to_block) + 1n;
  }
  return { chain, next };
}

/** Scans of one platform version with their latest review (shared by the indexer and the API). */
export async function loadScans(db: PGlite, chainId: number, platform: string, version: string): Promise<ScanInfo[]> {
  return (await db.query<ScanInfo>(
    `SELECT s.scan_id, s.from_block::text AS from_block, s.to_block::text AS to_block, to_char(s.to_block_time AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS to_time,
            to_char(s.scanned_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS scanned_at, s.stocks,
            (SELECT r.verdict FROM platform_scan_reviews r WHERE r.scan_id = s.scan_id ORDER BY r.checked_at DESC LIMIT 1) AS verdict,
            (SELECT count(*)::int FROM platform_scan_reviews u WHERE u.scan_id = s.scan_id AND u.verdict = 'UNSURE') AS unsure
       FROM platform_scans s WHERE s.chain_id=$1 AND s.platform=$2 AND s.version=$3`, [chainId, platform, version])).rows;
}

/** Pure: pair each platform fee event with the swap it belongs to (same tx and pool, the nearest earlier log). */
export function pairFees<S extends { tx: string; pool: string; index: number }, F extends { tx: string; pool: string; index: number; fee: bigint }>(swaps: S[], fees: F[]): Map<S, bigint> {
  const out = new Map<S, bigint>();
  const byKey = new Map<string, S[]>();
  for (const s of swaps) byKey.set(`${s.tx}|${s.pool}`, [...(byKey.get(`${s.tx}|${s.pool}`) ?? []), s]);
  for (const f of [...fees].sort((a, b) => a.index - b.index)) {
    let best: S | null = null;
    for (const s of byKey.get(`${f.tx}|${f.pool}`) ?? []) if (s.index < f.index && !out.has(s) && (!best || s.index > best.index)) best = s;
    if (best) out.set(best, f.fee);
  }
  return out;
}

/** Record who started each stored launch that names a creator and has not been checked yet (insert-only). */
export async function recordStarters(db: PGlite, a: Pick<PlatformAdapter, "chainId" | "platform" | "version">, rpc: Rpc, limit = 2000): Promise<{ checked: number; started: number }> {
  const rows = (await db.query<{ pool_ref: string; creator: string; launch_tx: string }>(
    `SELECT l.pool_ref, l.creator, l.launch_tx FROM platform_launches l
      WHERE l.chain_id=$1 AND l.platform=$2 AND l.version=$3 AND l.creator <> ''
        AND NOT EXISTS (SELECT 1 FROM platform_launch_starters s WHERE s.chain_id=l.chain_id AND s.platform=l.platform AND s.pool_ref=l.pool_ref)
      ORDER BY l.launch_block LIMIT ${Math.max(1, Math.floor(limit))}`, [a.chainId, a.platform, a.version])).rows;
  let started = 0;
  for (const r of rows) {
    const rc = (await rpc("eth_getTransactionReceipt", [r.launch_tx])) as { from?: string; logs: RawLog[] } | null;
    const from = rc?.from?.toLowerCase();
    if (!rc || !from || !/^0x[0-9a-f]{40}$/.test(from)) throw new Error(`receipt sender unavailable for ${r.launch_tx}`); // fail the run; retried next run
    const ok = creatorStarted(r.creator, from, rc.logs);
    if (ok) started++;
    await db.query("INSERT INTO platform_launch_starters (chain_id, platform, pool_ref, launched_by, creator_started, source) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",
      [a.chainId, a.platform, r.pool_ref, from, ok, `receipt ${r.launch_tx}`]);
  }
  return { checked: rows.length, started };
}

export type IndexResult = { platform: string; version: string; from: bigint; to: bigint; skipped: boolean; launches: number; swaps: number; trades: number; rejected: { pool_ref: string; reason: string }[] };

export async function indexPlatform(db: PGlite, a: PlatformAdapter, rpc: Rpc, rpcHost: string, opts: { maxBlocks?: bigint } = {}): Promise<IndexResult> {
  const fin = (await rpc("eth_getBlockByNumber", ["finalized", false])) as { number?: string } | null;
  if (!fin?.number) throw new Error("finalized block unavailable");
  // verified stocks only (identity matching against the registry is a core rule, not a platform rule)
  const stockList = (await db.query<{ k: string }>("SELECT lower(contract_address) AS k FROM assets WHERE chain_id=$1 AND identity_state='verified' ORDER BY 1", [a.chainId])).rows.map((r) => r.k);
  const stocks = new Set(stockList);
  const walk = walkScans(a.startBlock, await loadScans(db, a.chainId, a.platform, a.version));
  const tip = walk.chain[walk.chain.length - 1];
  // a stock verified since the last scan: re-scan everything once, so its earlier launches and swaps are not missed
  const grew = !!tip && stockList.some((k) => !new Set((tip.stocks ?? []).map((x) => x.toLowerCase())).has(k));
  const from = grew ? a.startBlock : walk.next;
  let to = BigInt(fin.number);
  if (opts.maxBlocks && to - from + 1n > opts.maxBlocks) to = from + opts.maxBlocks - 1n;
  const base = { platform: a.platform, version: a.version, from, to };
  if (to < from) return { ...base, skipped: true, launches: 0, swaps: 0, trades: 0, rejected: [] };
  const toBlk = (await rpc("eth_getBlockByNumber", [hex(to), false])) as { timestamp: string } | null;
  if (!toBlk) throw new Error(`block ${to} unavailable`);


  // 1. launches
  const rejected: { pool_ref: string; reason: string }[] = [];
  let launches = 0;
  if (a.discover) {
    const found = await a.discover({ rpc, from, to, stocks, getLogs: (f, t1, x, y, t) => getLogsAdaptive(rpc, f, t1, x, y, t) });
    rejected.push(...(found.rejected ?? []));
    launches += await insertMany(db, "platform_launches", ["chain_id", "platform", "version", "pool_ref", "community_token", "stock_token", "creator", "currency0", "currency1", "fee", "tick_spacing", "hooks", "liquidity_model", "launch_supply_raw", "launch_block", "launch_tx", "launch_time", "config", "source"],
      found.launches.filter((d) => stocks.has(d.quote)).map((d) => [a.chainId, a.platform, a.version, d.pool_ref, d.community_token, d.quote, d.creator, d.currency0, d.currency1, d.fee, d.tick_spacing, d.hooks, a.liquidityModel, d.supply_raw.toString(), d.launch_block.toString(), d.launch_tx, d.launch_time, JSON.stringify(d.config), d.source]),
      { 16: "to_timestamp(?)" });
  } else {
    const launchLogs = await getLogsAdaptive(rpc, a.launchFilter, null, from, to);
    const times = await blockTimes(rpc, launchLogs);
    for (const l of launchLogs) {
      const b = a.decodeLaunch(l);
      if (!b || !stocks.has(b.quote)) continue;
      const rc = (await rpc("eth_getTransactionReceipt", [l.transactionHash])) as { status?: string; from?: string; logs: RawLog[] } | null;
      if (!rc) throw new Error(`receipt unavailable for ${l.transactionHash}`); // fail the run; retried next run
      if (rc.status !== undefined && rc.status !== "0x1") continue;
      let d;
      try {
        d = a.completeLaunch(b, rc.logs);
      } catch (e) {
        rejected.push({ pool_ref: b.pool_ref, reason: String((e as Error).message).slice(0, 200) });
        continue;
      }
      const r = await db.query(
        `INSERT INTO platform_launches (chain_id, platform, version, pool_ref, community_token, stock_token, creator, currency0, currency1, fee, tick_spacing, hooks, liquidity_model, launch_supply_raw, launch_block, launch_tx, launch_time, config, source)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,to_timestamp($17),$18,$19) ON CONFLICT DO NOTHING RETURNING pool_ref`,
        [a.chainId, a.platform, a.version, b.pool_ref, b.community_token, b.quote, b.creator, d.currency0, d.currency1, d.fee, d.tick_spacing, d.hooks, a.liquidityModel, b.supply_raw.toString(),
          BigInt(l.blockNumber).toString(), l.transactionHash.toLowerCase(), times.get(l.blockNumber), JSON.stringify(d.config), `${a.launchFilter.address} log ${l.transactionHash}#${BigInt(l.logIndex)}`],
      );
      launches += r.rows.length;
    }
  }

  // 1b. who started each launch (append-only, its own table): fills every stored launch not checked yet
  await recordStarters(db, a, rpc); // only launches that name a creator (Bankr records none)

  // 2. activity in every stored pool of this platform version (including the ones just added)
  const pools = (await db.query<{ pool_ref: string; stock_token: string; currency0: string }>("SELECT pool_ref, stock_token, currency0 FROM platform_launches WHERE chain_id=$1 AND platform=$2 AND version=$3", [a.chainId, a.platform, a.version])).rows;
  const stock0 = new Map(pools.map((p) => [p.pool_ref.toLowerCase(), p.currency0.toLowerCase() === p.stock_token.toLowerCase()]));
  const stockOf = new Map(pools.map((p) => [p.pool_ref.toLowerCase(), p.stock_token.toLowerCase()]));
  const ids = pools.map((p) => p.pool_ref.toLowerCase());
  let swaps = 0;
  let trades = 0;
  for (let i = 0; i < ids.length; i += POOL_ID_GROUP) {
    const group = ids.slice(i, i + POOL_ID_GROUP);
    // concat, never push(...arr): one busy group can return more logs than a call's argument limit
    let sl: RawLog[] = [];
    for (const f of [a.swapFilter, ...(a.extraSwapFilters ?? [])]) sl = sl.concat(await getLogsAdaptive(rpc, f, group, from, to));
    const st = await blockTimes(rpc, sl);
    let fl: RawLog[] = [];
    for (const f of a.feeFilter ? [a.feeFilter, ...(a.extraFeeFilters ?? [])] : []) fl = fl.concat(await getLogsAdaptive(rpc, f, group, from, to));
    const ft = await blockTimes(rpc, fl);
    const sw = sl.map((l) => ({ l, s: a.decodeSwap(l), tx: l.transactionHash.toLowerCase(), index: Number(BigInt(l.logIndex)) })).map((x) => ({ ...x, pool: x.s.pool_ref })).filter((x) => stock0.has(x.pool));
    const fe = fl.map((l) => ({ l, t: a.decodeFee(l), tx: l.transactionHash.toLowerCase(), index: Number(BigInt(l.logIndex)) })).map((x) => ({ ...x, pool: x.t.pool_ref, fee: x.t.fee_raw })).filter((x) => stock0.has(x.pool));
    // only fees paid in the stock are a tax on the stock leg
    const tax = pairFees(sw, fe.filter((x) => x.t.quote_currency === stockOf.get(x.pool)));
    swaps += await insertMany(db, "platform_swaps", ["chain_id", "platform", "pool_ref", "tx_hash", "log_index", "block_number", "block_time", "stock_delta_raw", "token_delta_raw", "sender", "tax_raw"],
      sw.map((x) => {
        const isStock0 = stock0.get(x.pool)!;
        return [a.chainId, a.platform, x.pool, x.tx, x.index, BigInt(x.l.blockNumber).toString(), st.get(x.l.blockNumber),
          (x.s.stock_delta ?? (isStock0 ? x.s.amount0 : x.s.amount1)).toString(), (x.s.token_delta ?? (isStock0 ? x.s.amount1 : x.s.amount0)).toString(), x.s.sender,
          x.s.tax_raw !== undefined ? x.s.tax_raw.toString() : tax.has(x) ? tax.get(x)!.toString() : null];
      }), { 6: "to_timestamp(?)" });
    trades += await insertMany(db, "platform_trades", ["chain_id", "platform", "pool_ref", "tx_hash", "log_index", "block_number", "block_time", "quote_currency", "quote_fee_raw"],
      fe.map((x) => [a.chainId, a.platform, x.pool, x.tx, x.index, BigInt(x.l.blockNumber).toString(), ft.get(x.l.blockNumber), x.t.quote_currency, x.fee.toString()]), { 6: "to_timestamp(?)" });
  }
  await db.query(
    "INSERT INTO platform_scans (scan_id, chain_id, platform, version, from_block, to_block, to_block_time, launches, swaps, trades, rejected, stocks, rpc_host) VALUES ($1,$2,$3,$4,$5,$6,to_timestamp($7),$8,$9,$10,$11,$12,$13)",
    [randomUUID(), a.chainId, a.platform, a.version, from.toString(), to.toString(), Number(BigInt(toBlk.timestamp)), launches, swaps, trades, JSON.stringify(rejected), JSON.stringify(stockList), rpcHost],
  );
  return { ...base, skipped: false, launches, swaps, trades, rejected };
}

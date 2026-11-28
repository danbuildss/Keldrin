import type { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import type { LogFilter, PlatformAdapter, RawLog } from "./types.ts";

// Shared platform indexer (docs/ECOSYSTEM_INTEGRATIONS.md). Platform-neutral: it only calls the adapter's filters and
// decoders. Each run scans [last scanned block + 1, chain FINALIZED block] (optionally capped), so an append-only row
// never comes from a block that can be reorged. Only launches paired with an identity-verified stock in `assets` are
// stored. Swaps and platform fee events are stored per log (primary key = tx hash + log index: never double-counted).

export type Rpc = (method: string, params: unknown[]) => Promise<any>;
const hex = (n: bigint) => "0x" + n.toString(16);
export const POOL_ID_GROUP = 100; // pool ids per eth_getLogs topic filter
const MAX_SPAN = 2_000_000n;
const MIN_SPAN = 500n;

/** eth_getLogs over [from, to], halving the block span when the provider refuses (too many results / range). */
export async function getLogsAdaptive(rpc: Rpc, f: LogFilter, topics1: string[] | null, from: bigint, to: bigint): Promise<RawLog[]> {
  const out: RawLog[] = [];
  let span = MAX_SPAN;
  let a = from;
  while (a <= to) {
    const b = a + span - 1n < to ? a + span - 1n : to;
    try {
      const logs = (await rpc("eth_getLogs", [{ address: f.address, topics: topics1 ? [f.topic0, topics1] : [f.topic0], fromBlock: hex(a), toBlock: hex(b) }])) as RawLog[];
      out.push(...logs);
      a = b + 1n;
      if (span < MAX_SPAN) span *= 2n;
    } catch (e) {
      if (span <= MIN_SPAN) throw e;
      span /= 2n;
    }
  }
  return out;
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

export type IndexResult = { platform: string; version: string; from: bigint; to: bigint; skipped: boolean; launches: number; swaps: number; trades: number; rejected: { pool_ref: string; reason: string }[] };

export async function indexPlatform(db: PGlite, a: PlatformAdapter, rpc: Rpc, rpcHost: string, opts: { maxBlocks?: bigint } = {}): Promise<IndexResult> {
  const fin = (await rpc("eth_getBlockByNumber", ["finalized", false])) as { number?: string } | null;
  if (!fin?.number) throw new Error("finalized block unavailable");
  const last = (await db.query<{ to_block: string | null }>("SELECT max(to_block)::text AS to_block FROM platform_scans WHERE chain_id=$1 AND platform=$2 AND version=$3", [a.chainId, a.platform, a.version])).rows[0]?.to_block;
  const from = last ? BigInt(last) + 1n : a.startBlock;
  let to = BigInt(fin.number);
  if (opts.maxBlocks && to - from + 1n > opts.maxBlocks) to = from + opts.maxBlocks - 1n;
  const base = { platform: a.platform, version: a.version, from, to };
  if (to < from) return { ...base, skipped: true, launches: 0, swaps: 0, trades: 0, rejected: [] };
  const toBlk = (await rpc("eth_getBlockByNumber", [hex(to), false])) as { timestamp: string } | null;
  if (!toBlk) throw new Error(`block ${to} unavailable`);

  // verified stocks only (identity matching against the registry is a core rule, not a platform rule)
  const stocks = new Set((await db.query<{ k: string }>("SELECT lower(contract_address) AS k FROM assets WHERE chain_id=$1 AND identity_state='verified'", [a.chainId])).rows.map((r) => r.k));

  // 1. launches
  const launchLogs = await getLogsAdaptive(rpc, a.launchFilter, null, from, to);
  const times = await blockTimes(rpc, launchLogs);
  const rejected: { pool_ref: string; reason: string }[] = [];
  let launches = 0;
  for (const l of launchLogs) {
    const b = a.decodeLaunch(l);
    if (!b || !stocks.has(b.quote)) continue;
    const rc = (await rpc("eth_getTransactionReceipt", [l.transactionHash])) as { status?: string; logs: RawLog[] } | null;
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

  // 2. activity in every stored pool of this platform version (including the ones just added)
  const pools = (await db.query<{ pool_ref: string; stock_token: string; currency0: string }>("SELECT pool_ref, stock_token, currency0 FROM platform_launches WHERE chain_id=$1 AND platform=$2 AND version=$3", [a.chainId, a.platform, a.version])).rows;
  const stock0 = new Map(pools.map((p) => [p.pool_ref.toLowerCase(), p.currency0.toLowerCase() === p.stock_token.toLowerCase()]));
  const ids = pools.map((p) => p.pool_ref.toLowerCase());
  let swaps = 0;
  let trades = 0;
  for (let i = 0; i < ids.length; i += POOL_ID_GROUP) {
    const group = ids.slice(i, i + POOL_ID_GROUP);
    const sl = await getLogsAdaptive(rpc, a.swapFilter, group, from, to);
    const st = await blockTimes(rpc, sl);
    for (const l of sl) {
      const s = a.decodeSwap(l);
      const isStock0 = stock0.get(s.pool_ref);
      if (isStock0 === undefined) continue;
      const r = await db.query(
        "INSERT INTO platform_swaps (chain_id, platform, pool_ref, tx_hash, log_index, block_number, block_time, stock_delta_raw, token_delta_raw, sender) VALUES ($1,$2,$3,$4,$5,$6,to_timestamp($7),$8,$9,$10) ON CONFLICT DO NOTHING RETURNING tx_hash",
        [a.chainId, a.platform, s.pool_ref, l.transactionHash.toLowerCase(), Number(BigInt(l.logIndex)), BigInt(l.blockNumber).toString(), st.get(l.blockNumber),
          (isStock0 ? s.amount0 : s.amount1).toString(), (isStock0 ? s.amount1 : s.amount0).toString(), s.sender],
      );
      swaps += r.rows.length;
    }
    if (a.feeFilter) {
      const fl = await getLogsAdaptive(rpc, a.feeFilter, group, from, to);
      const ft = await blockTimes(rpc, fl);
      for (const l of fl) {
        const t = a.decodeFee(l);
        if (!stock0.has(t.pool_ref)) continue;
        const r = await db.query(
          "INSERT INTO platform_trades (chain_id, platform, pool_ref, tx_hash, log_index, block_number, block_time, quote_currency, quote_fee_raw) VALUES ($1,$2,$3,$4,$5,$6,to_timestamp($7),$8,$9) ON CONFLICT DO NOTHING RETURNING tx_hash",
          [a.chainId, a.platform, t.pool_ref, l.transactionHash.toLowerCase(), Number(BigInt(l.logIndex)), BigInt(l.blockNumber).toString(), ft.get(l.blockNumber), t.quote_currency, t.fee_raw.toString()],
        );
        trades += r.rows.length;
      }
    }
  }
  await db.query(
    "INSERT INTO platform_scans (scan_id, chain_id, platform, version, from_block, to_block, to_block_time, launches, swaps, trades, rejected, rpc_host) VALUES ($1,$2,$3,$4,$5,$6,to_timestamp($7),$8,$9,$10,$11,$12)",
    [randomUUID(), a.chainId, a.platform, a.version, from.toString(), to.toString(), Number(BigInt(toBlk.timestamp)), launches, swaps, trades, JSON.stringify(rejected), rpcHost],
  );
  return { ...base, skipped: false, launches, swaps, trades, rejected };
}

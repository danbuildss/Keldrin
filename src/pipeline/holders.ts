import type { PGlite } from "@electric-sql/pglite";
import { walletKind } from "./walletKind.ts";

// Stock ID holder index: daily incremental update (robot, writer login). Reads only the Transfer events since the last
// indexed block, applies the net change per (address, token) to holder_balances, adds first receipts for addresses not
// yet indexed (with a contract check), recomputes stocks_now for every touched address, and records the run.

const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const ZERO = "0x0000000000000000000000000000000000000000";
type Rpc = (method: string, params: unknown[]) => Promise<any>;
type Log = { address: string; topics: string[]; data: string; blockNumber: string; blockTimestamp?: string };

export async function updateHolders(db: PGlite, rpc: Rpc, opts: { maxBlocks?: bigint; lag?: bigint } = {}): Promise<Record<string, unknown>> {
  const last = (await db.query<{ to_block: string }>("SELECT max(to_block)::text to_block FROM holder_index_runs")).rows[0]?.to_block;
  if (!last) return { skipped: "no backfill yet (run scripts/holder-backfill.ts once)" };
  const tokens = (await db.query<{ c: string }>("SELECT lower(contract_address) c FROM assets WHERE COALESCE((identity->>'total_supply_raw')::numeric, 0) > 0")).rows.map((r) => r.c);
  const head = BigInt(await rpc("eth_blockNumber", []));
  const from = BigInt(last) + 1n;
  let to = head - (opts.lag ?? 30n);
  if (opts.maxBlocks && to - from + 1n > opts.maxBlocks) to = from + opts.maxBlocks - 1n;
  if (to < from) return { skipped: "up to date", to_block: last };

  const delta = new Map<string, bigint>();
  const firsts = new Map<string, { b: number; t: number; tok: string }>();
  let transfers = 0;
  const scan = async (a: bigint, z: bigint): Promise<void> => {
    let logs: Log[];
    try {
      logs = await rpc("eth_getLogs", [{ address: tokens, topics: [TRANSFER], fromBlock: "0x" + a.toString(16), toBlock: "0x" + z.toString(16) }]);
    } catch (e) {
      if (z <= a) throw e;
      const m = (a + z) / 2n;
      await scan(a, m); await scan(m + 1n, z);
      return;
    }
    for (const l of logs) {
      const v = BigInt(l.data === "0x" ? 0 : l.data);
      if (v === 0n) continue;
      const tok = l.address.toLowerCase(), f = "0x" + l.topics[1].slice(26), t = "0x" + l.topics[2].slice(26);
      transfers++;
      if (t !== ZERO) {
        delta.set(t + "|" + tok, (delta.get(t + "|" + tok) ?? 0n) + v);
        const b = Number(BigInt(l.blockNumber)), ts = l.blockTimestamp ? Number(BigInt(l.blockTimestamp)) : 0;
        const cur = firsts.get(t);
        if (!cur || b < cur.b) firsts.set(t, { b, t: ts, tok });
      }
      if (f !== ZERO) delta.set(f + "|" + tok, (delta.get(f + "|" + tok) ?? 0n) - v);
    }
  };
  for (let a = from; a <= to; a += 1000n) await scan(a, a + 999n > to ? to : a + 999n);

  // apply balance changes
  const pairs = [...delta.entries()];
  for (let i = 0; i < pairs.length; i += 500) {
    const chunk = pairs.slice(i, i + 500);
    const vals = chunk.map((_, j) => `($${j * 3 + 1}, $${j * 3 + 2}, $${j * 3 + 3}::numeric)`).join(",");
    await db.query(`INSERT INTO holder_balances (address, token, balance) VALUES ${vals} ON CONFLICT (address, token) DO UPDATE SET balance = holder_balances.balance + EXCLUDED.balance`, chunk.flatMap(([k, v]) => { const [a, t] = k.split("|"); return [a, t, v.toString()]; }));
  }
  // new addresses: first receipt + contract check
  const touched = [...new Set(pairs.map(([k]) => k.split("|")[0]))];
  const known = new Set<string>();
  for (let i = 0; i < touched.length; i += 1000) for (const r of (await db.query<{ address: string }>("SELECT address FROM holder_index WHERE address = ANY($1::text[])", [touched.slice(i, i + 1000)])).rows) known.add(r.address);
  const fresh = [...firsts.entries()].filter(([a]) => !known.has(a));
  for (let i = 0; i < fresh.length; i += 50) {
    const chunk = fresh.slice(i, i + 50);
    const kinds = await Promise.all(chunk.map(([a]) => walletKind(rpc, a, "0x" + to.toString(16))));
    for (const [j, [a, f]] of chunk.entries()) {
      const ts = f.t || Number(BigInt((await rpc("eth_getBlockByNumber", ["0x" + f.b.toString(16), false])).timestamp));
      await db.query("INSERT INTO holder_index (address, first_block, first_time, first_token, is_contract, stocks_now, indexed_block) VALUES ($1,$2,to_timestamp($3),$4,$5,0,$6) ON CONFLICT (address) DO NOTHING", [a, f.b, ts, f.tok, kinds[j] === "contract", to.toString()]);
    }
  }
  // stocks held now for every touched address
  for (let i = 0; i < touched.length; i += 1000) {
    await db.query(`UPDATE holder_index h SET stocks_now = COALESCE((SELECT count(*) FROM holder_balances b WHERE b.address = h.address AND b.balance > 0), 0), indexed_block = $2 WHERE h.address = ANY($1::text[])`, [touched.slice(i, i + 1000), to.toString()]);
  }
  const tot = (await db.query<{ addresses: number; wallets_ever: number; wallets_now: number; contracts: number }>("SELECT count(*)::int addresses, count(*) FILTER (WHERE NOT is_contract)::int wallets_ever, count(*) FILTER (WHERE NOT is_contract AND stocks_now > 0)::int wallets_now, count(*) FILTER (WHERE is_contract)::int contracts FROM holder_index")).rows[0];
  const toTime = Number(BigInt((await rpc("eth_getBlockByNumber", ["0x" + to.toString(16), false])).timestamp));
  await db.query("INSERT INTO holder_index_runs (from_block, to_block, to_time, transfers, addresses, wallets_ever, wallets_now, contracts) VALUES ($1,$2,to_timestamp($3),$4,$5,$6,$7,$8)", [from.toString(), to.toString(), toTime, transfers, tot.addresses, tot.wallets_ever, tot.wallets_now, tot.contracts]);
  return { from_block: from.toString(), to_block: to.toString(), transfers, touched: touched.length, new_addresses: fresh.length, ...tot };
}

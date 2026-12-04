import type { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import { decodeFunctionResult, encodeFunctionData, parseAbi } from "viem";
import { navTransport } from "./navVerify.ts";
import { v4PoolId } from "./dexVerify.ts";

// Independent verifier for o1 Exchange launch pools on Base (approved 2026-12-01). It shares no code with the indexer
// (src/pipeline/platforms/o1.ts): its own pins (o1's launch-contract-suites.json, Base), topics and decoding.
//   POOL review (Base's public RPC, a different provider): the stock is identity-verified; the pool's currencies are the
//   community token and the stock; the pool id recomputes from its key; the hook is one of o1's documented hooks; the
//   launch receipt holds that hook's own factory's Launched for this pool, token and stock, and the PoolManager's
//   Initialize for the pool with that hook; the pool is initialized now. Mismatch: REJECTED; unreadable: UNSURE.
//   SCAN review: a recount by a DIFFERENT route than the indexer: PoolManager Initialize logs whose currency is a stock
//   of the window and whose hook is an o1 hook (the indexer starts from the factories' Launched logs), compared with what
//   was stored, plus the swap recount (count and summed stock leg), the fee recount (each o1 hook's Trade logs paid in
//   the pool's stock: count and sum against the stored per-swap fee) and receipt spot checks of stored swaps and fees.

export type Rpc = (method: string, params: unknown[]) => Promise<any>;
type Log = { address: string; topics: string[]; data: string; blockNumber: string; transactionHash: string; logIndex: string };
type Claim = { claim: string; verdict: "CONFIRMED" | "REJECTED" | "UNSURE"; evidence: string };
type Verdict = Claim["verdict"];

export const OV = {
  platform: "o1",
  version: "launchpad",
  poolManager: "0x498581ff718922c3f8e6a244956af099b2652b2b",
  stateView: "0xa3c0c9b65bad0b08107aa264b0f3db444b867a71",
  multicall3: "0xca11bde05977b3631167028862be2a173976ca11",
  // hook → factory, from o1's suite registry (Base): current Standard, Tax v2, Pads; historical managed stock v4, v3, Tax v1
  hooks: {
    "0x1f91c998e7c2f4b690d75bdbf6502bdcd6e02acc": "0x1176122eb77ad6a2339322cda7c4d7ea9bfa63dc",
    "0x9c7155d7216454d9d894f792c8b5c564f2c66acc": "0x53c59d8d335681d58f564cf62073fa3c57cf81ee",
    "0xfe97d6f3f59ec48f2953c702e55e0ca199392acc": "0xff6ff1dfa6938707db8dd78d7e74999e8177126f",
    "0x3b2b979df21036cee51b8debb13100e2cb8deacc": "0xff70918ef17a2d74d683a8297813b177bafad1f4",
    "0xbca7774615c74b7991a111f1c7b2d0efea61aacc": "0x1de58a6769526a03a504d9d59b8757cd8097dc57",
    "0x0f519cb7c904063914c9440cba55deebeb0e6acc": "0x29cad997f3cf1aa9ca51e12be29c09e3e00f119a",
  } as Record<string, string>,
  t: {
    launched: "0x207384e895174175cc774fe7f7457b37c382f27ebf53d37d5257b862f80eaf9c",
    initialize: "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438",
    swap: "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f",
    trade: "0x94828ef2a4522ef87a2b6e4888550121212246d1a5b67ae9e967ce88210742ea", // hook Trade(poolId, executor, referrer, quoteCurrency, fee, comment)
  },
  sel: { getSlot0: "0xc815641c" },
} as const;

const MC = parseAbi(["function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[])"]);
const w = (d: string, i: number) => BigInt("0x" + (d.slice(2 + i * 64, 2 + (i + 1) * 64) || "0"));
const wa = (d: string, i: number) => "0x" + d.slice(2 + i * 64 + 24, 2 + (i + 1) * 64).toLowerCase();
const ta = (t: string) => "0x" + t.slice(-40).toLowerCase();
const signed = (u: bigint) => (u >= 1n << 255n ? u - (1n << 256n) : u);
const abs = (v: bigint) => (v < 0n ? -v : v);
const p32 = (a: string) => a.toLowerCase().replace(/^0x/, "").padStart(64, "0");
const hx = (n: bigint) => "0x" + n.toString(16);
const worst = (cs: Claim[]): Verdict => (cs.some((c) => c.verdict === "REJECTED") ? "REJECTED" : cs.some((c) => c.verdict === "UNSURE") ? "UNSURE" : "CONFIRMED");

async function multi(rpc: Rpc, calls: { to: string; data: string }[], block: string = "latest"): Promise<(string | null)[]> {
  const data = encodeFunctionData({ abi: MC, functionName: "aggregate3", args: [calls.map((c) => ({ target: c.to as `0x${string}`, allowFailure: true, callData: c.data as `0x${string}` }))] });
  const raw = await rpc("eth_call", [{ to: OV.multicall3, data }, block]);
  return (decodeFunctionResult({ abi: MC, functionName: "aggregate3", data: raw }) as readonly { success: boolean; returnData: string }[]).map((r) => (r.success && r.returnData.length > 2 ? r.returnData : null));
}

type Stored = { pool_ref: string; community_token: string; stock_token: string; currency0: string; currency1: string; fee: number; tick_spacing: number; hooks: string; launch_tx: string; stock_ok: boolean };

/** Pure: checks of one o1 pool given the chain answers (null = unreadable). */
export function judgeO1Pool(p: Stored, slot0: string | null, receipt: { logs: Log[] } | null): Claim[] {
  const c: Claim[] = [];
  const add = (claim: string, verdict: Verdict, evidence: string) => c.push({ claim, verdict, evidence });
  const tok = p.community_token.toLowerCase(), stock = p.stock_token.toLowerCase(), hook = p.hooks.toLowerCase(), pool = p.pool_ref.toLowerCase();
  add("stock is an identity-verified token in keldrin's registry", p.stock_ok ? "CONFIRMED" : "REJECTED", stock);
  const pair = [tok, stock].sort();
  add("pool currencies are the community token and the stock, sorted", p.currency0.toLowerCase() === pair[0] && p.currency1.toLowerCase() === pair[1] ? "CONFIRMED" : "REJECTED", `${p.currency0}/${p.currency1}`);
  const id = v4PoolId({ currency0: p.currency0.toLowerCase(), currency1: p.currency1.toLowerCase(), fee: p.fee, tickSpacing: p.tick_spacing, hooks: hook }).toLowerCase();
  add("pool id = keccak256(PoolKey)", id === pool ? "CONFIRMED" : "REJECTED", id);
  const factory = OV.hooks[hook];
  add("hook is one of o1's documented Base hooks", factory ? "CONFIRMED" : "REJECTED", hook);
  if (!receipt) add("launch receipt", "UNSURE", "unreadable");
  else {
    const L = receipt.logs.find((l) => !!factory && l.address.toLowerCase() === factory && l.topics[0] === OV.t.launched && l.topics[2]?.toLowerCase() === pool);
    const okL = !!L && ta(L.topics[1]) === tok && wa(L.data, 0) === stock && Number(signed(w(L.data, 2))) === p.tick_spacing;
    add("launch receipt: the hook's own factory emitted Launched for this pool, token and stock", okL ? "CONFIRMED" : "REJECTED", L ? `token ${ta(L.topics[1])} quote ${wa(L.data, 0)} spacing ${signed(w(L.data, 2))}` : "no Launched for this pool from its factory");
    const I = receipt.logs.find((l) => l.address.toLowerCase() === OV.poolManager && l.topics[0] === OV.t.initialize && l.topics[1]?.toLowerCase() === pool);
    add("launch receipt: PoolManager Initialize for this pool with this hook", I && wa(I.data, 2) === hook ? "CONFIRMED" : "REJECTED", I ? `hook ${wa(I.data, 2)}` : "no Initialize");
  }
  add("pool initialized (StateView sqrtPriceX96 > 0)", slot0 === null ? "UNSURE" : w(slot0, 0) > 0n ? "CONFIRMED" : "REJECTED", slot0 ? hx(w(slot0, 0)) : "unreadable");
  return c;
}

const retry = async <T>(f: () => Promise<T>): Promise<T | null> => {
  for (let k = 0; k < 4; k++) {
    try { return await f(); } catch { await new Promise((r) => setTimeout(r, 400 * 2 ** k)); }
  }
  return null;
};

export async function verifyO1Pools(db: PGlite, rpc: Rpc = (m, p) => navTransport.rpc(m, p), limit = 1500): Promise<Record<string, number>> {
  const rows = (await db.query<Stored>(
    `SELECT l.pool_ref, l.community_token, l.stock_token, l.currency0, l.currency1, l.fee, l.tick_spacing, l.hooks, l.launch_tx,
            EXISTS (SELECT 1 FROM assets a WHERE lower(a.contract_address)=lower(l.stock_token) AND a.identity_state='verified') AS stock_ok
       FROM platform_launches l
      WHERE l.platform=$1 AND l.version=$2
        AND NOT EXISTS (SELECT 1 FROM platform_pool_reviews r WHERE r.pool_ref=l.pool_ref AND r.verdict IN ('CONFIRMED','REJECTED'))
        AND (SELECT count(*) FROM platform_pool_reviews u WHERE u.pool_ref=l.pool_ref AND u.verdict='UNSURE') < 3
      ORDER BY l.launch_block LIMIT ${Math.max(1, Math.floor(limit))}`, [OV.platform, OV.version])).rows;
  const tally: Record<string, number> = {};
  for (let i = 0; i < rows.length; i += 50) {
    const g = rows.slice(i, i + 50);
    const res = await retry(() => multi(rpc, g.map((p) => ({ to: OV.stateView, data: OV.sel.getSlot0 + p32(p.pool_ref) }))));
    const reviews: unknown[] = [];
    for (const [j, p] of g.entries()) {
      const receipt = (await retry(() => rpc("eth_getTransactionReceipt", [p.launch_tx]))) as { logs: Log[] } | null;
      const claims = judgeO1Pool(p, res ? res[j] : null, receipt);
      const verdict = worst(claims);
      tally[verdict] = (tally[verdict] ?? 0) + 1;
      reviews.push(randomUUID(), OV.platform, p.pool_ref, verdict, JSON.stringify({ claims }));
    }
    const values = g.map((_, j) => `($${j * 5 + 1},8453,$${j * 5 + 2},$${j * 5 + 3},$${j * 5 + 4},$${j * 5 + 5})`).join(",");
    await db.query(`INSERT INTO platform_pool_reviews (review_id, chain_id, platform, pool_ref, verdict, detail) VALUES ${values}`, reviews);
  }
  return tally;
}

async function logs(rpc: Rpc, address: string | string[], topics: (string | string[] | null)[], from: bigint, to: bigint): Promise<Log[]> {
  const out: Log[] = [];
  let span = 1_000_000n;
  for (let a = from; a <= to; ) {
    const b = a + span - 1n < to ? a + span - 1n : to;
    try {
      for (const l of (await rpc("eth_getLogs", [{ address, topics, fromBlock: hx(a), toBlock: hx(b) }])) as Log[]) out.push(l);
      a = b + 1n;
      if (span < 1_000_000n) span *= 2n;
    } catch (e) {
      if (span <= 250n) throw e;
      span /= 2n;
    }
  }
  return out;
}

export async function verifyO1Scans(db: PGlite, logsRpc: Rpc, receiptRpc: Rpc = (m, p) => navTransport.rpc(m, p), limit = 20, spot = 8): Promise<Record<string, number>> {
  const scans = (await db.query<{ scan_id: string; from_block: string; to_block: string; stocks: string[] | null; rejected: { pool_ref: string }[] | null }>(
    `SELECT s.scan_id, s.from_block::text AS from_block, s.to_block::text AS to_block, s.stocks, s.rejected FROM platform_scans s
      WHERE s.platform=$1 AND s.version=$2 AND NOT EXISTS (SELECT 1 FROM platform_scan_reviews r WHERE r.scan_id=s.scan_id AND r.verdict IN ('CONFIRMED','REJECTED'))
        AND (SELECT count(*) FROM platform_scan_reviews u WHERE u.scan_id=s.scan_id AND u.verdict='UNSURE') < 3
      ORDER BY s.from_block LIMIT ${Math.max(1, Math.floor(limit))}`, [OV.platform, OV.version])).rows;
  const current = (await db.query<{ k: string }>("SELECT lower(contract_address) AS k FROM assets WHERE identity_state='verified'")).rows.map((r) => r.k);
  const tally: Record<string, number> = {};
  for (const s of scans) {
    const claims: Claim[] = [];
    const add = (claim: string, verdict: Verdict, evidence: string) => claims.push({ claim, verdict, evidence });
    const from = BigInt(s.from_block), to = BigInt(s.to_block);
    const stocks = new Set((s.stocks && s.stocks.length ? s.stocks : current).map((x) => x.toLowerCase()));
    try {
      // launches, by a different route than the indexer: PoolManager Initialize with a stock currency and an o1 hook
      const ours: string[] = [];
      const st = [...stocks].map((x) => "0x" + p32(x));
      for (let i = 0; i < st.length; i += 100) {
        for (const order of [[OV.t.initialize, null, st.slice(i, i + 100), null], [OV.t.initialize, null, null, st.slice(i, i + 100)]] as (string | string[] | null)[][]) {
          for (const l of await logs(logsRpc, OV.poolManager, order, from, to)) if (OV.hooks[wa(l.data, 2)]) ours.push(l.topics[1].toLowerCase());
        }
      }
      const stored = (await db.query<{ p: string }>("SELECT lower(pool_ref) AS p FROM platform_launches WHERE platform=$1 AND version=$2 AND launch_block BETWEEN $3 AND $4", [OV.platform, OV.version, s.from_block, s.to_block])).rows.map((r) => r.p);
      const recount = new Set(ours);
      const extra = stored.filter((p) => !recount.has(p));
      add("every stored launch in the window is an o1 stock-paired pool in the independent recount", extra.length === 0 ? "CONFIRMED" : "REJECTED", `recount ${ours.length}, stored ${stored.length}, stored but not recounted ${extra.length}`);
      const storedSet = new Set(stored), rej = new Set((s.rejected ?? []).map((r) => r.pool_ref.toLowerCase()));
      const unaccounted = ours.filter((p) => !storedSet.has(p) && !rej.has(p));
      add("every recounted launch is stored or explicitly rejected by the indexer", unaccounted.length === 0 ? "CONFIRMED" : "REJECTED", `${unaccounted.length} unaccounted${unaccounted.length ? ": " + unaccounted.slice(0, 3).join(", ") : ""}; ${rej.size} rejected with a reason`);
      // swaps in every stored pool launched up to the end of the window
      const pools = (await db.query<{ pool_ref: string; s0: boolean; stock: string }>("SELECT lower(pool_ref) AS pool_ref, lower(stock_token) < lower(community_token) AS s0, lower(stock_token) AS stock FROM platform_launches WHERE platform=$1 AND version=$2 AND launch_block <= $3", [OV.platform, OV.version, s.to_block])).rows;
      const s0 = new Map(pools.map((p) => [p.pool_ref, p.s0]));
      const stockOf = new Map(pools.map((p) => [p.pool_ref, p.stock]));
      let n = 0, vol = 0n, fn = 0, fees = 0n;
      for (let i = 0; i < pools.length; i += 100) {
        const ids = pools.slice(i, i + 100).map((p) => "0x" + p32(p.pool_ref));
        for (const l of await logs(logsRpc, OV.poolManager, [OV.t.swap, ids], from, to)) {
          const z = s0.get(l.topics[1].toLowerCase());
          if (z === undefined) continue;
          n++;
          vol += abs(signed(w(l.data, z ? 0 : 1)));
        }
        // the hooks' own fee logs: only a fee paid in the pool's stock is a fee on the stock leg
        for (const l of await logs(logsRpc, Object.keys(OV.hooks), [OV.t.trade, ids], from, to)) {
          const stock = stockOf.get(l.topics[1].toLowerCase());
          if (!stock || !OV.hooks[l.address.toLowerCase()] || wa(l.data, 0) !== stock) continue;
          fn++;
          fees += w(l.data, 1);
        }
      }
      const sw = (await db.query<{ n: number; vol: string }>(
        "SELECT count(*)::int AS n, COALESCE(sum(abs(stock_delta_raw)),0)::text AS vol FROM platform_swaps WHERE platform=$1 AND block_number BETWEEN $2 AND $3", [OV.platform, s.from_block, s.to_block])).rows[0];
      add("swaps in window = independent recount", n === Number(sw.n) && vol === BigInt(sw.vol) ? "CONFIRMED" : "REJECTED", `recount ${n} / stock ${vol}; stored ${sw.n} / ${sw.vol}`);
      const fs = (await db.query<{ n: number; fees: string }>(
        "SELECT count(tax_raw)::int AS n, COALESCE(sum(tax_raw),0)::text AS fees FROM platform_swaps WHERE platform=$1 AND block_number BETWEEN $2 AND $3", [OV.platform, s.from_block, s.to_block])).rows[0];
      add("fees in stock in window = independent recount of the hooks' Trade logs", fn === Number(fs.n) && fees === BigInt(fs.fees) ? "CONFIRMED" : "REJECTED", `recount ${fn} / ${fees}; stored ${fs.n} / ${fs.fees}`);
      const sample = (await db.query<{ pool_ref: string; tx_hash: string; log_index: number; stock_delta_raw: string; tax_raw: string | null }>(
        "SELECT pool_ref, tx_hash, log_index, stock_delta_raw::text, tax_raw::text FROM platform_swaps WHERE platform=$1 AND block_number BETWEEN $2 AND $3 ORDER BY md5(tx_hash || log_index) LIMIT $4", [OV.platform, s.from_block, s.to_block, spot])).rows;
      for (const x of sample) {
        const r = (await retry(() => receiptRpc("eth_getTransactionReceipt", [x.tx_hash]))) as { logs: Log[] } | null;
        const l = r?.logs.find((y) => Number(BigInt(y.logIndex)) === Number(x.log_index));
        const z = s0.get(x.pool_ref.toLowerCase());
        const ok = !!l && l.address.toLowerCase() === OV.poolManager && l.topics[0] === OV.t.swap && l.topics[1].toLowerCase() === x.pool_ref.toLowerCase() && z !== undefined && signed(w(l.data, z ? 0 : 1)) === BigInt(x.stock_delta_raw);
        // the fee: the first o1 hook Trade for this pool after the swap, before any later swap of the pool, paid in the stock
        const pid = x.pool_ref.toLowerCase(), at = Number(x.log_index);
        const after = (r?.logs ?? []).filter((y) => Number(BigInt(y.logIndex)) > at && y.topics[1]?.toLowerCase() === pid).sort((a, b) => Number(BigInt(a.logIndex)) - Number(BigInt(b.logIndex)));
        const nextSwap = after.find((y) => y.address.toLowerCase() === OV.poolManager && y.topics[0] === OV.t.swap);
        const t = after.find((y) => !!OV.hooks[y.address.toLowerCase()] && y.topics[0] === OV.t.trade && (!nextSwap || Number(BigInt(y.logIndex)) < Number(BigInt(nextSwap.logIndex))));
        const fee = t && wa(t.data, 0) === stockOf.get(pid) ? w(t.data, 1).toString() : null;
        const feeOk = fee === x.tax_raw;
        add(`receipt ${x.tx_hash.slice(0, 12)}…#${x.log_index} matches the stored swap and fee`, r === null ? "UNSURE" : ok && feeOk ? "CONFIRMED" : "REJECTED", r === null ? "receipt unreadable" : ok && feeOk ? `pool, stock amount and fee (${fee ?? "none"}) equal` : `mismatch${ok ? "" : " (swap)"}${feeOk ? "" : ` (fee: receipt ${fee ?? "none"}, stored ${x.tax_raw ?? "none"})`}`);
      }
    } catch (e) {
      add("recount readable", "UNSURE", String((e as Error).message).slice(0, 200));
    }
    const verdict = worst(claims);
    await db.query("INSERT INTO platform_scan_reviews (review_id, chain_id, platform, scan_id, verdict, detail) VALUES ($1,8453,$2,$3,$4,$5)", [randomUUID(), OV.platform, s.scan_id, verdict, JSON.stringify({ claims })]);
    tally[verdict] = (tally[verdict] ?? 0) + 1;
  }
  return tally;
}

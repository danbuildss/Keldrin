import type { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import { decodeFunctionResult, encodeFunctionData, parseAbi } from "viem";
import { navTransport } from "./navVerify.ts";
import { v4PoolId } from "./dexVerify.ts";

// Independent verifier for BaseStonk launch pools on Base (approved 2026-11-30). It shares no code with the indexer
// (src/pipeline/platforms/basestonk.ts): its own pinned addresses, topics and decoding.
//   POOL review (Base's public RPC, a different provider): the stock is identity-verified; the pool's currencies are the
//   community token and the stock; the pool id recomputes from its key; the hook is one of BaseStonk's pinned hooks and
//   its launcher, asked directly, answers hook() = that hook; the launch receipt holds that launcher's AdvancedLaunched
//   for this pool, token and stock with the stored taxes, and the PoolManager's Initialize for the pool; the pool is
//   initialized now. Any mismatch: REJECTED; unreadable: UNSURE (retried up to 3 times).
//   SCAN review: an independent recount of BaseStonk stock-paired launches and of swaps (count and summed stock leg) in
//   the window, compared exactly with what was stored, plus receipt spot checks of stored swaps on the public RPC.

export type Rpc = (method: string, params: unknown[]) => Promise<any>;
type Log = { address: string; topics: string[]; data: string; blockNumber: string; transactionHash: string; logIndex: string };
type Claim = { claim: string; verdict: "CONFIRMED" | "REJECTED" | "UNSURE"; evidence: string };
type Verdict = Claim["verdict"];

export const BS = {
  platform: "basestonk",
  version: "launchers",
  poolManager: "0x498581ff718922c3f8e6a244956af099b2652b2b",
  stateView: "0xa3c0c9b65bad0b08107aa264b0f3db444b867a71",
  multicall3: "0xca11bde05977b3631167028862be2a173976ca11",
  // hook → launcher, from BaseStonk's contract reference; each launcher's hook() is re-read on chain in every review
  hooks: {
    "0x5c999109609f9f857f4d58240ccb12bf219ee044": "0x4bc0e8c2caab145612956652a5668864ffcc7af7",
    "0x3e6b46810b1fd5085086fd1417e8adb02f34a044": "0xeb743e4d89fbe31f5145ebc189a19e1b71de4e3b",
    "0x7c672f3850afadcb8f83478e0a2a90d109fa6044": "0x80459e17ec8269f058152169e58022a70ed9f1fa",
    "0x201c4916c085032fb49f0b778efa98df23672044": "0xae31b51460da9c7cbf906cbaf39ba55e47c3de42",
    "0x1d118173e0d717d70746adfe730bd4b89d2de044": "0x1b6cec29f67f17e484363bb9343d3f38c6a1003e",
    "0xba83ee6969d09ceb8a4827c3ed77413c75392044": "0xf505085d8db742fc0053897ac7b9b1fa6b64d3eb",
    "0xbeff407b7062e2fe15928960a58aec93b0c76044": "0x5263e7264c817909893aa9a00dc2f4b433040fc1",
    "0xe6b2b3e59d5df7827eb0a7915675db66ab12a044": "0xde15bf7592970e2458239a308cdf727e8780c62a",
    "0x03d2434d5a9ab7fb46bd3c7956a7c62e0cd46044": "0x74655f443d25c5d401a582c68dea02acd170e12f",
    "0xaa4025e5667719db2ceaa0c1ed8801ce7bdfa044": "0x445f7d3533f956fe25eaf55ebadf3d2ade153151",
    "0x805975d27518e3e23c4838802d9dda7302dca044": "0x7dea3db7988f0c70e6d51920bae8cafbe943e6d5",
  } as Record<string, string>,
  t: {
    split: "0x370377cb17f063e0544347d821ef4fb78fb513351700977cb06c7e63715d1ef0",
    single: "0x508e31622f2b7886bd54a544c43d38ad441276dd8b24f0fb37e7c793869f6997",
    initialize: "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438",
    swap: "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f",
  },
  sel: { hook: "0x7f5a7c7b", getSlot0: "0xc815641c" },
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
const LAUNCHERS = new Set(Object.values(BS.hooks));

async function multi(rpc: Rpc, calls: { to: string; data: string }[], block: string = "latest"): Promise<(string | null)[]> {
  const data = encodeFunctionData({ abi: MC, functionName: "aggregate3", args: [calls.map((c) => ({ target: c.to as `0x${string}`, allowFailure: true, callData: c.data as `0x${string}` }))] });
  const raw = await rpc("eth_call", [{ to: BS.multicall3, data }, block]);
  return (decodeFunctionResult({ abi: MC, functionName: "aggregate3", data: raw }) as readonly { success: boolean; returnData: string }[]).map((r) => (r.success && r.returnData.length > 2 ? r.returnData : null));
}

type Stored = { pool_ref: string; community_token: string; stock_token: string; currency0: string; currency1: string; fee: number; tick_spacing: number; hooks: string; launch_tx: string; config: { buy_tax_bps?: number; sell_tax_bps?: number }; stock_ok: boolean };

/** Pure: checks of one BaseStonk pool given the chain answers (null = unreadable). */
export function judgeBaseStonkPool(p: Stored, launcherHook: string | null, slot0: string | null, receipt: { logs: Log[] } | null): Claim[] {
  const c: Claim[] = [];
  const add = (claim: string, verdict: Verdict, evidence: string) => c.push({ claim, verdict, evidence });
  const tok = p.community_token.toLowerCase(), stock = p.stock_token.toLowerCase(), hook = p.hooks.toLowerCase(), pool = p.pool_ref.toLowerCase();
  add("stock is an identity-verified token in keldrin's registry", p.stock_ok ? "CONFIRMED" : "REJECTED", stock);
  const pair = [tok, stock].sort();
  add("pool currencies are the community token and the stock, sorted", p.currency0.toLowerCase() === pair[0] && p.currency1.toLowerCase() === pair[1] ? "CONFIRMED" : "REJECTED", `${p.currency0}/${p.currency1}`);
  const id = v4PoolId({ currency0: p.currency0.toLowerCase(), currency1: p.currency1.toLowerCase(), fee: p.fee, tickSpacing: p.tick_spacing, hooks: hook }).toLowerCase();
  add("pool id = keccak256(PoolKey)", id === pool ? "CONFIRMED" : "REJECTED", id);
  const launcher = BS.hooks[hook];
  add("hook is a pinned BaseStonk hook", launcher ? "CONFIRMED" : "REJECTED", hook);
  if (launcher) add("the hook's launcher answers hook() = this hook", launcherHook === null ? "UNSURE" : ta(launcherHook) === hook ? "CONFIRMED" : "REJECTED", launcherHook ? ta(launcherHook) : "unreadable");
  if (!receipt) add("launch receipt", "UNSURE", "unreadable");
  else {
    const L = receipt.logs.find((l) => l.address.toLowerCase() === launcher && (l.topics[0] === BS.t.split || l.topics[0] === BS.t.single) && l.topics[3]?.toLowerCase() === pool);
    const okL = !!L && ta(L.topics[1]) === tok && wa(L.data, 0) === stock;
    add("launch receipt: the launcher's AdvancedLaunched names this pool, token and stock", okL ? "CONFIRMED" : "REJECTED", L ? `token ${ta(L.topics[1])} pair ${wa(L.data, 0)}` : "no launch event for this pool from its launcher");
    if (L) {
      const split = L.topics[0] === BS.t.split, buy = Number(w(L.data, 2)), sell = split ? Number(w(L.data, 3)) : buy;
      add("launch receipt: buy/sell tax as stored", buy === p.config.buy_tax_bps && sell === p.config.sell_tax_bps ? "CONFIRMED" : "REJECTED", `receipt ${buy}/${sell} bps vs stored ${p.config.buy_tax_bps}/${p.config.sell_tax_bps}`);
    }
    const I = receipt.logs.find((l) => l.address.toLowerCase() === BS.poolManager && l.topics[0] === BS.t.initialize && l.topics[1]?.toLowerCase() === pool);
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

export async function verifyBaseStonkPools(db: PGlite, rpc: Rpc = (m, p) => navTransport.rpc(m, p), limit = 5000): Promise<Record<string, number>> {
  const rows = (await db.query<Stored>(
    `SELECT l.pool_ref, l.community_token, l.stock_token, l.currency0, l.currency1, l.fee, l.tick_spacing, l.hooks, l.launch_tx, l.config,
            EXISTS (SELECT 1 FROM assets a WHERE lower(a.contract_address)=lower(l.stock_token) AND a.identity_state='verified') AS stock_ok
       FROM platform_launches l
      WHERE l.platform=$1 AND l.version=$2
        AND NOT EXISTS (SELECT 1 FROM platform_pool_reviews r WHERE r.pool_ref=l.pool_ref AND r.verdict IN ('CONFIRMED','REJECTED'))
        AND (SELECT count(*) FROM platform_pool_reviews u WHERE u.pool_ref=l.pool_ref AND u.verdict='UNSURE') < 3
      ORDER BY l.launch_block LIMIT ${Math.max(1, Math.floor(limit))}`, [BS.platform, BS.version])).rows;
  const tally: Record<string, number> = {};
  for (let i = 0; i < rows.length; i += 50) {
    const g = rows.slice(i, i + 50).map((p) => ({ ...p, config: typeof p.config === "string" ? JSON.parse(p.config) : p.config }));
    const res = await retry(() => multi(rpc, g.flatMap((p) => [{ to: BS.hooks[p.hooks.toLowerCase()] ?? BS.multicall3, data: BS.sel.hook }, { to: BS.stateView, data: BS.sel.getSlot0 + p32(p.pool_ref) }])));
    const reviews: unknown[] = [];
    for (const [j, p] of g.entries()) {
      const receipt = (await retry(() => rpc("eth_getTransactionReceipt", [p.launch_tx]))) as { logs: Log[] } | null;
      const claims = judgeBaseStonkPool(p, res ? res[2 * j] : null, res ? res[2 * j + 1] : null, receipt);
      const verdict = worst(claims);
      tally[verdict] = (tally[verdict] ?? 0) + 1;
      reviews.push(randomUUID(), BS.platform, p.pool_ref, verdict, JSON.stringify({ claims }));
    }
    const values = g.map((_, j) => `($${j * 5 + 1},8453,$${j * 5 + 2},$${j * 5 + 3},$${j * 5 + 4},$${j * 5 + 5})`).join(",");
    await db.query(`INSERT INTO platform_pool_reviews (review_id, chain_id, platform, pool_ref, verdict, detail) VALUES ${values}`, reviews);
  }
  return tally;
}

async function logs(rpc: Rpc, address: string, topics: (string | string[] | null)[], from: bigint, to: bigint): Promise<Log[]> {
  const out: Log[] = [];
  let span = 1_000_000n;
  for (let a = from; a <= to; ) {
    const b = a + span - 1n < to ? a + span - 1n : to;
    try {
      for (const l of (await rpc("eth_getLogs", [{ address, topics, fromBlock: hx(a), toBlock: hx(b) }])) as Log[]) out.push(l); // no spread: a busy range can exceed the argument limit
      a = b + 1n;
      if (span < 1_000_000n) span *= 2n;
    } catch (e) {
      if (span <= 250n) throw e;
      span /= 2n;
    }
  }
  return out;
}

export async function verifyBaseStonkScans(db: PGlite, logsRpc: Rpc, receiptRpc: Rpc = (m, p) => navTransport.rpc(m, p), limit = 20, spot = 8): Promise<Record<string, number>> {
  const scans = (await db.query<{ scan_id: string; from_block: string; to_block: string; stocks: string[] | null; rejected: { pool_ref: string }[] | null }>(
    `SELECT s.scan_id, s.from_block::text AS from_block, s.to_block::text AS to_block, s.stocks, s.rejected FROM platform_scans s
      WHERE s.platform=$1 AND s.version=$2 AND NOT EXISTS (SELECT 1 FROM platform_scan_reviews r WHERE r.scan_id=s.scan_id AND r.verdict IN ('CONFIRMED','REJECTED'))
        AND (SELECT count(*) FROM platform_scan_reviews u WHERE u.scan_id=s.scan_id AND u.verdict='UNSURE') < 3
      ORDER BY s.from_block LIMIT ${Math.max(1, Math.floor(limit))}`, [BS.platform, BS.version])).rows;
  const current = (await db.query<{ k: string }>("SELECT lower(contract_address) AS k FROM assets WHERE identity_state='verified'")).rows.map((r) => r.k);
  const tally: Record<string, number> = {};
  for (const s of scans) {
    const claims: Claim[] = [];
    const add = (claim: string, verdict: Verdict, evidence: string) => claims.push({ claim, verdict, evidence });
    const from = BigInt(s.from_block), to = BigInt(s.to_block);
    const stocks = new Set((s.stocks && s.stocks.length ? s.stocks : current).map((x) => x.toLowerCase()));
    try {
      // launches: every pinned launcher, both event shapes, pair = a stock of this window
      const ours: string[] = [];
      for (const launcher of LAUNCHERS) {
        for (const t0 of [BS.t.split, BS.t.single]) {
          for (const l of await logs(logsRpc, launcher, [t0], from, to)) if (l.topics.length >= 4 && stocks.has(wa(l.data, 0))) ours.push(l.topics[3].toLowerCase());
        }
      }
      const stored = (await db.query<{ p: string }>("SELECT lower(pool_ref) AS p FROM platform_launches WHERE platform=$1 AND version=$2 AND launch_block BETWEEN $3 AND $4", [BS.platform, BS.version, s.from_block, s.to_block])).rows.map((r) => r.p);
      const recount = new Set(ours);
      const extra = stored.filter((p) => !recount.has(p));
      add("every stored launch in the window is a BaseStonk stock-paired launch in the independent recount", extra.length === 0 ? "CONFIRMED" : "REJECTED", `recount ${ours.length}, stored ${stored.length}, stored but not recounted ${extra.length}`);
      const storedSet = new Set(stored), rej = new Set((s.rejected ?? []).map((r) => r.pool_ref.toLowerCase()));
      const unaccounted = ours.filter((p) => !storedSet.has(p) && !rej.has(p));
      add("every recounted launch is stored or explicitly rejected by the indexer", unaccounted.length === 0 ? "CONFIRMED" : "REJECTED", `${unaccounted.length} unaccounted${unaccounted.length ? ": " + unaccounted.slice(0, 3).join(", ") : ""}; ${rej.size} rejected with a reason`);
      // swaps in every stored pool launched up to the end of the window
      const pools = (await db.query<{ pool_ref: string; s0: boolean }>("SELECT lower(pool_ref) AS pool_ref, lower(stock_token) < lower(community_token) AS s0 FROM platform_launches WHERE platform=$1 AND version=$2 AND launch_block <= $3", [BS.platform, BS.version, s.to_block])).rows;
      const s0 = new Map(pools.map((p) => [p.pool_ref, p.s0]));
      let n = 0, vol = 0n;
      for (let i = 0; i < pools.length; i += 100) {
        for (const l of await logs(logsRpc, BS.poolManager, [BS.t.swap, pools.slice(i, i + 100).map((p) => "0x" + p32(p.pool_ref))], from, to)) {
          const z = s0.get(l.topics[1].toLowerCase());
          if (z === undefined) continue;
          n++;
          vol += abs(signed(w(l.data, z ? 0 : 1)));
        }
      }
      const st = (await db.query<{ n: number; vol: string }>(
        "SELECT count(*)::int AS n, COALESCE(sum(abs(stock_delta_raw)),0)::text AS vol FROM platform_swaps WHERE platform=$1 AND block_number BETWEEN $2 AND $3", [BS.platform, s.from_block, s.to_block])).rows[0];
      add("swaps in window = independent recount", n === Number(st.n) && vol === BigInt(st.vol) ? "CONFIRMED" : "REJECTED", `recount ${n} / stock ${vol}; stored ${st.n} / ${st.vol}`);
      const sample = (await db.query<{ pool_ref: string; tx_hash: string; log_index: number; stock_delta_raw: string }>(
        "SELECT pool_ref, tx_hash, log_index, stock_delta_raw::text FROM platform_swaps WHERE platform=$1 AND block_number BETWEEN $2 AND $3 ORDER BY md5(tx_hash || log_index) LIMIT $4", [BS.platform, s.from_block, s.to_block, spot])).rows;
      for (const x of sample) {
        const r = (await retry(() => receiptRpc("eth_getTransactionReceipt", [x.tx_hash]))) as { logs: Log[] } | null;
        const l = r?.logs.find((y) => Number(BigInt(y.logIndex)) === Number(x.log_index));
        const z = s0.get(x.pool_ref.toLowerCase());
        const ok = !!l && l.address.toLowerCase() === BS.poolManager && l.topics[0] === BS.t.swap && l.topics[1].toLowerCase() === x.pool_ref.toLowerCase() && z !== undefined && signed(w(l.data, z ? 0 : 1)) === BigInt(x.stock_delta_raw);
        add(`receipt ${x.tx_hash.slice(0, 12)}…#${x.log_index} matches the stored swap`, r === null ? "UNSURE" : ok ? "CONFIRMED" : "REJECTED", r === null ? "receipt unreadable" : ok ? "pool and stock amount equal" : "mismatch");
      }
    } catch (e) {
      add("recount readable", "UNSURE", String((e as Error).message).slice(0, 200));
    }
    const verdict = worst(claims);
    await db.query("INSERT INTO platform_scan_reviews (review_id, chain_id, platform, scan_id, verdict, detail) VALUES ($1,8453,$2,$3,$4,$5)", [randomUUID(), BS.platform, s.scan_id, verdict, JSON.stringify({ claims })]);
    tally[verdict] = (tally[verdict] ?? 0) + 1;
  }
  return tally;
}

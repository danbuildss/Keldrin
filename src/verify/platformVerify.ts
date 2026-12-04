import type { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import { navTransport } from "./navVerify.ts";
import { v4PoolId } from "./dexVerify.ts";

// Independent verifier for platform launch pools (Clanker v5 first; docs/ECOSYSTEM_INTEGRATIONS.md). It shares no
// code with the indexer (src/pipeline/platforms/*): its own pinned addresses, hand-written selectors, topics and
// decoding. Two reviews:
//   1. POOL review (once per pool, public Base RPC = a different provider from the indexer's): the pool id recomputes
//      from its key; the hook is the pinned v5 hook; the factory says the token is one of its launches; the hook's
//      own poolConfig names the same community token and stock and the same frozen tax; the pool is initialized; the
//      launch receipt shows the same pool, stock, block and tax. Any mismatch: REJECTED. Unreadable: UNSURE (retried, up to 3 times).
//   2. SCAN review (once per indexer scan window): an independent recount of launches, swaps, tax events, tax pairing
//      and gross volume in the window with its own log decoding, compared exactly with what was stored. The recount
//      reads logs through the indexer's provider (Base's public RPC refuses large eth_getLogs); a sample of stored swaps
//      is re-read from their receipts on the public RPC, a different provider. Any mismatch: REJECTED.
// Only pools with a CONFIRMED pool review, and only activity inside the contiguous run of CONFIRMED scan windows, are
// served (src/api/adoption.ts).

export type Rpc = (method: string, params: unknown[]) => Promise<any>;
type Log = { address: string; topics: string[]; data: string; blockNumber: string; transactionHash: string; logIndex: string };
type Claim = { claim: string; verdict: "CONFIRMED" | "REJECTED" | "UNSURE"; evidence: string };
type Verdict = Claim["verdict"];

export const V5 = {
  platform: "clanker",
  version: "v5",
  factory: "0x572e88d3cd7f23e4241eb6cedd96667271bf09a0",
  hook: "0x5e320ea6278107968c119942e57d876c5f922acc",
  poolManager: "0x498581ff718922c3f8e6a244956af099b2652b2b",
  stateView: "0xa3c0c9b65bad0b08107aa264b0f3db444b867a71",
  sel: { isLaunchToken: "0xa5e7afc0", poolConfig: "0x0885f732", getSlot0: "0xc815641c" },
  t: {
    launched: "0x207384e895174175cc774fe7f7457b37c382f27ebf53d37d5257b862f80eaf9c",
    taxConfigured: "0xca38976cd82d14818c38913aecbfb2384a94f680214aba7ed4d051ecff7c7750",
    swap: "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f",
    trade: "0x94828ef2a4522ef87a2b6e4888550121212246d1a5b67ae9e967ce88210742ea",
  },
} as const;

const w = (data: string, i: number) => BigInt("0x" + (data.slice(2 + i * 64, 2 + (i + 1) * 64) || "0"));
const wAddr = (data: string, i: number) => "0x" + data.slice(2 + i * 64 + 24, 2 + (i + 1) * 64).toLowerCase();
const tAddr = (topic: string | undefined) => (topic ? "0x" + topic.slice(-40).toLowerCase() : "");
const signed = (u: bigint) => (u >= 1n << 255n ? u - (1n << 256n) : u);
const abs = (v: bigint) => (v < 0n ? -v : v);
const pad32 = (a: string) => a.toLowerCase().replace(/^0x/, "").padStart(64, "0");
const hx = (n: bigint) => "0x" + n.toString(16);
const worst = (cs: Claim[]): Verdict => (cs.some((c) => c.verdict === "REJECTED") ? "REJECTED" : cs.some((c) => c.verdict === "UNSURE") ? "UNSURE" : "CONFIRMED");

type StoredLaunch = { pool_ref: string; community_token: string; stock_token: string; currency0: string; currency1: string; fee: number; tick_spacing: number; hooks: string; launch_block: string; launch_tx: string; config: { buy_tax_pct?: number; sell_tax_pct?: number } };

/** Pure: the structural checks of one stored pool, given the chain answers (null = unreadable). */
export function judgePool(p: StoredLaunch, chain: { stockVerified: boolean; isLaunchToken: string | null; poolConfig: string | null; slot0: string | null; receipt: { logs: Log[]; blockNumber: string } | null }): Claim[] {
  const c: Claim[] = [];
  const add = (claim: string, verdict: Verdict, evidence: string) => c.push({ claim, verdict, evidence });
  const tok = p.community_token.toLowerCase(), stock = p.stock_token.toLowerCase();
  add("stock is an identity-verified token in keldrin's registry", chain.stockVerified ? "CONFIRMED" : "REJECTED", stock);
  const pair = [tok, stock].sort();
  add("pool currencies are the community token and the stock, sorted", p.currency0.toLowerCase() === pair[0] && p.currency1.toLowerCase() === pair[1] ? "CONFIRMED" : "REJECTED", `${p.currency0}/${p.currency1}`);
  add("hook is the pinned Clanker v5 hook", p.hooks.toLowerCase() === V5.hook ? "CONFIRMED" : "REJECTED", p.hooks);
  const id = v4PoolId({ currency0: p.currency0.toLowerCase(), currency1: p.currency1.toLowerCase(), fee: p.fee, tickSpacing: p.tick_spacing, hooks: p.hooks.toLowerCase() }).toLowerCase();
  add("pool id = keccak256(PoolKey)", id === p.pool_ref.toLowerCase() ? "CONFIRMED" : "REJECTED", id);
  add("factory isLaunchToken(token)", chain.isLaunchToken === null ? "UNSURE" : w(chain.isLaunchToken, 0) === 1n ? "CONFIRMED" : "REJECTED", chain.isLaunchToken ?? "unreadable");
  if (chain.poolConfig === null) add("hook poolConfig names the token and the stock, with the stored tax", "UNSURE", "unreadable");
  else {
    add("hook poolConfig names the token and the stock", wAddr(chain.poolConfig, 2) === tok && wAddr(chain.poolConfig, 3) === stock ? "CONFIRMED" : "REJECTED", `${wAddr(chain.poolConfig, 2)} / ${wAddr(chain.poolConfig, 3)}`);
    // the hook's own frozen tax (its state, not the factory's launch log the indexer decoded): words 16 / 17, 1e8 = 100%
    const hb = Number(w(chain.poolConfig, 16)) / 1e6, hs = Number(w(chain.poolConfig, 17)) / 1e6;
    add("hook's frozen buy/sell tax equals the stored tax", hb === p.config.buy_tax_pct && hs === p.config.sell_tax_pct ? "CONFIRMED" : "REJECTED", `hook ${hb}%/${hs}% vs stored ${p.config.buy_tax_pct}%/${p.config.sell_tax_pct}%`);
  }
  add("pool initialized (StateView sqrtPriceX96 > 0)", chain.slot0 === null ? "UNSURE" : w(chain.slot0, 0) > 0n ? "CONFIRMED" : "REJECTED", chain.slot0 ? hx(w(chain.slot0, 0)) : "unreadable");
  if (!chain.receipt) add("launch receipt", "UNSURE", "unreadable");
  else {
    const L = chain.receipt.logs.find((l) => l.address.toLowerCase() === V5.factory && l.topics[0] === V5.t.launched && l.topics[2]?.toLowerCase() === p.pool_ref.toLowerCase());
    const okL = !!L && tAddr(L.topics[1]) === tok && wAddr(L.data, 0) === stock && BigInt(chain.receipt.blockNumber) === BigInt(p.launch_block);
    add("launch receipt: factory Launched names this pool, token, stock and block", okL ? "CONFIRMED" : "REJECTED", L ? `token ${tAddr(L.topics[1])} quote ${wAddr(L.data, 0)} block ${BigInt(chain.receipt.blockNumber)}` : "no Launched log for this pool");
    const T = chain.receipt.logs.find((l) => l.address.toLowerCase() === V5.factory && l.topics[0] === V5.t.taxConfigured && l.topics[1]?.toLowerCase() === p.pool_ref.toLowerCase());
    const buy = T ? Number(w(T.data, 11)) / 1e6 : null, sell = T ? Number(w(T.data, 12)) / 1e6 : null;
    add("launch receipt: buy/sell tax as stored", T && buy === p.config.buy_tax_pct && sell === p.config.sell_tax_pct ? "CONFIRMED" : "REJECTED", `receipt ${buy}%/${sell}% vs stored ${p.config.buy_tax_pct}%/${p.config.sell_tax_pct}%`);
  }
  return c;
}

/** Pool reviews for pools without a final (CONFIRMED / REJECTED) review; UNSURE ones retried up to 3 times. */
export async function verifyPools(db: PGlite, rpc: Rpc = (m, p) => navTransport.rpc(m, p), limit = 2000): Promise<Record<string, number>> {
  const rows = (await db.query<StoredLaunch & { stock_ok: boolean }>(
    `SELECT l.pool_ref, l.community_token, l.stock_token, l.currency0, l.currency1, l.fee, l.tick_spacing, l.hooks, l.launch_block::text AS launch_block, l.launch_tx, l.config,
            EXISTS (SELECT 1 FROM assets a WHERE lower(a.contract_address)=lower(l.stock_token) AND a.identity_state='verified') AS stock_ok
       FROM platform_launches l
      WHERE l.platform=$1 AND l.version=$2
        AND NOT EXISTS (SELECT 1 FROM platform_pool_reviews r WHERE r.pool_ref=l.pool_ref AND r.verdict IN ('CONFIRMED','REJECTED'))
        AND (SELECT count(*) FROM platform_pool_reviews u WHERE u.pool_ref=l.pool_ref AND u.verdict='UNSURE') < 3
      ORDER BY l.launch_block LIMIT ${Math.max(1, Math.floor(limit))}`, [V5.platform, V5.version])).rows;
  // a rate-limited public RPC answers with an error, not a value: retry with backoff before calling it unreadable
  const retry = async <T>(f: () => Promise<T>): Promise<T | null> => {
    for (let i = 0; i < 4; i++) {
      try {
        return await f();
      } catch {
        await new Promise((r) => setTimeout(r, 400 * 2 ** i));
      }
    }
    return null;
  };
  const call = async (to: string, data: string): Promise<string | null> => {
    const r = await retry(() => rpc("eth_call", [{ to, data }, "latest"]));
    return typeof r === "string" && r.length >= 66 ? r : null;
  };
  const tally: Record<string, number> = {};
  // 3 pools at a time on the public RPC (sequential reviews of a first backfill took ~10 min); unreadable answers
  // become UNSURE and are retried next run, never CONFIRMED
  let next = 0;
  const reviewOne = async (p: (typeof rows)[number]) => {
    const receipt = (await retry(() => rpc("eth_getTransactionReceipt", [p.launch_tx]))) as { logs: Log[]; blockNumber: string } | null;
    const [isLaunchToken, poolConfig, slot0] = await Promise.all([call(V5.factory, V5.sel.isLaunchToken + pad32(p.community_token)), call(V5.hook, V5.sel.poolConfig + pad32(p.pool_ref)), call(V5.stateView, V5.sel.getSlot0 + pad32(p.pool_ref))]);
    const claims = judgePool(p, { stockVerified: p.stock_ok, isLaunchToken, poolConfig, slot0, receipt });
    const verdict = worst(claims);
    await db.query("INSERT INTO platform_pool_reviews (review_id, chain_id, platform, pool_ref, verdict, detail) VALUES ($1,8453,$2,$3,$4,$5)", [randomUUID(), V5.platform, p.pool_ref, verdict, JSON.stringify({ claims })]);
    tally[verdict] = (tally[verdict] ?? 0) + 1;
  };
  await Promise.all([0, 1, 2].map(async () => {
    while (next < rows.length) await reviewOne(rows[next++]);
  }));
  return tally;
}

/** The verifier's own eth_getLogs loop (no shared code with the indexer). */
async function logs(rpc: Rpc, address: string, topics: (string | string[])[], from: bigint, to: bigint): Promise<Log[]> {
  const out: Log[] = [];
  let span = 1_000_000n;
  for (let a = from; a <= to; ) {
    const b = a + span - 1n < to ? a + span - 1n : to;
    try {
      for (const l of (await rpc("eth_getLogs", [{ address, topics, fromBlock: hx(a), toBlock: hx(b) }])) as Log[]) out.push(l); // no spread: a busy range can exceed the argument limit
      a = b + 1n;
      if (span < 1_000_000n) span *= 2n; // grow back after a busy stretch, or the rest of history crawls
    } catch (e) {
      if (span <= 250n) throw e;
      span /= 2n;
    }
  }
  return out;
}

type Window = { scan_id: string; from_block: string; to_block: string; rejected: { pool_ref: string }[]; stocks: string[] | null };

/** Scan reviews: independent recount of each stored indexer window. `logsRpc` reads logs; `receiptRpc` (public RPC)
 *  spot-checks stored swaps against their receipts. */
export async function verifyScans(db: PGlite, logsRpc: Rpc, receiptRpc: Rpc = (m, p) => navTransport.rpc(m, p), limit = 20, spot = 8): Promise<Record<string, number>> {
  const scans = (await db.query<Window>(
    `SELECT s.scan_id, s.from_block::text AS from_block, s.to_block::text AS to_block, s.rejected, s.stocks FROM platform_scans s
      WHERE s.platform=$1 AND s.version=$2 AND NOT EXISTS (SELECT 1 FROM platform_scan_reviews r WHERE r.scan_id=s.scan_id AND r.verdict IN ('CONFIRMED','REJECTED'))
        AND (SELECT count(*) FROM platform_scan_reviews u WHERE u.scan_id=s.scan_id AND u.verdict='UNSURE') < 3
      ORDER BY s.from_block LIMIT ${Math.max(1, Math.floor(limit))}`, [V5.platform, V5.version])).rows;
  const current = new Set((await db.query<{ k: string }>("SELECT lower(contract_address) AS k FROM assets WHERE identity_state='verified'")).rows.map((r) => r.k));
  const tally: Record<string, number> = {};
  for (const s of scans) {
    const claims: Claim[] = [];
    const add = (claim: string, verdict: Verdict, evidence: string) => claims.push({ claim, verdict, evidence });
    const from = BigInt(s.from_block), to = BigInt(s.to_block);
    // recount with the stock set the indexer used for this window (stored with the scan), so a later registry change
    // cannot make a correct window look wrong
    const verified = s.stocks && s.stocks.length ? new Set(s.stocks.map((x) => x.toLowerCase())) : current;
    try {
      // launches: recount stock-paired Launched logs, minus the ones the indexer reported as rejected
      const rej = new Set((s.rejected ?? []).map((r) => r.pool_ref.toLowerCase()));
      const counted = (await logs(logsRpc, V5.factory, [V5.t.launched], from, to)).filter((l) => verified.has(wAddr(l.data, 0))).map((l) => l.topics[2].toLowerCase()).filter((id) => !rej.has(id)).sort();
      const stored = (await db.query<{ pool_ref: string }>("SELECT lower(pool_ref) AS pool_ref FROM platform_launches WHERE platform=$1 AND version=$2 AND launch_block BETWEEN $3 AND $4 ORDER BY 1", [V5.platform, V5.version, s.from_block, s.to_block])).rows.map((r) => r.pool_ref);
      add("launches in window = independent recount", JSON.stringify(counted) === JSON.stringify(stored) ? "CONFIRMED" : "REJECTED", `recount ${counted.length}, stored ${stored.length}`);

      // activity in every pool launched up to the end of the window
      const pools = (await db.query<{ pool_ref: string; stock_token: string; community_token: string }>("SELECT lower(pool_ref) AS pool_ref, lower(stock_token) AS stock_token, lower(community_token) AS community_token FROM platform_launches WHERE platform=$1 AND version=$2 AND launch_block <= $3", [V5.platform, V5.version, s.to_block])).rows;
      const stockIs0 = new Map(pools.map((p) => [p.pool_ref, p.stock_token < p.community_token]));
      const ids = pools.map((p) => p.pool_ref);
      const rc = { swaps: 0, stockAbs: 0n, trades: 0, fees: 0n, gross: 0n, unpaired: 0 };
      const stockOf = new Map(pools.map((p) => [p.pool_ref, p.stock_token]));
      for (let i = 0; i < ids.length; i += 100) {
        const g = ids.slice(i, i + 100).map((x) => "0x" + pad32(x));
        const sw = (await logs(logsRpc, V5.poolManager, [V5.t.swap, g], from, to)).filter((l) => stockIs0.has(l.topics[1].toLowerCase()));
        const tr = (await logs(logsRpc, V5.hook, [V5.t.trade, g], from, to)).filter((l) => stockIs0.has(l.topics[1].toLowerCase()));
        // own pairing: each stock-denominated Trade belongs to the nearest earlier Swap of the same pool in the same tx
        const taxOf = new Map<Log, bigint>();
        for (const t of [...tr].sort((a, b) => Number(BigInt(a.logIndex) - BigInt(b.logIndex)))) {
          if (wAddr(t.data, 0) !== stockOf.get(t.topics[1].toLowerCase())) continue;
          const cand = sw.filter((x) => x.transactionHash === t.transactionHash && x.topics[1].toLowerCase() === t.topics[1].toLowerCase() && BigInt(x.logIndex) < BigInt(t.logIndex) && !taxOf.has(x));
          const best = cand.sort((a, b) => Number(BigInt(b.logIndex) - BigInt(a.logIndex)))[0];
          if (best) taxOf.set(best, w(t.data, 1));
        }
        for (const l of sw) {
          const s0 = stockIs0.get(l.topics[1].toLowerCase())!;
          const d = signed(w(l.data, s0 ? 0 : 1));
          rc.swaps++;
          rc.stockAbs += abs(d);
          const tax = taxOf.get(l);
          if (tax === undefined) rc.unpaired++;
          // buys (stock paid in, d < 0): the trader paid |d| + tax; sells (d > 0): the pool released d before tax
          rc.gross += d < 0 ? -d + (tax ?? 0n) : d;
        }
        for (const l of tr) {
          rc.trades++;
          rc.fees += w(l.data, 1);
        }
      }
      const st = (await db.query<{ n: number; vol: string; t: number; fees: string; gross: string; untaxed: number }>(
        `SELECT (SELECT count(*)::int FROM platform_swaps WHERE platform=$1 AND block_number BETWEEN $2 AND $3) AS n,
                (SELECT COALESCE(sum(abs(stock_delta_raw)),0)::text FROM platform_swaps WHERE platform=$1 AND block_number BETWEEN $2 AND $3) AS vol,
                (SELECT COALESCE(sum(CASE WHEN stock_delta_raw < 0 THEN -stock_delta_raw + COALESCE(tax_raw,0) ELSE stock_delta_raw END),0)::text FROM platform_swaps WHERE platform=$1 AND block_number BETWEEN $2 AND $3) AS gross,
                (SELECT count(*)::int FROM platform_swaps WHERE platform=$1 AND block_number BETWEEN $2 AND $3 AND tax_raw IS NULL) AS untaxed,
                (SELECT count(*)::int FROM platform_trades WHERE platform=$1 AND block_number BETWEEN $2 AND $3) AS t,
                (SELECT COALESCE(sum(quote_fee_raw),0)::text FROM platform_trades WHERE platform=$1 AND block_number BETWEEN $2 AND $3) AS fees`, [V5.platform, s.from_block, s.to_block])).rows[0];
      add("swaps in window = independent recount", rc.swaps === Number(st.n) && rc.stockAbs === BigInt(st.vol) ? "CONFIRMED" : "REJECTED", `recount ${rc.swaps} swaps / stock ${rc.stockAbs}; stored ${st.n} / ${st.vol}`);
      add("tax events in window = independent recount", rc.trades === Number(st.t) && rc.fees === BigInt(st.fees) ? "CONFIRMED" : "REJECTED", `recount ${rc.trades} / ${rc.fees}; stored ${st.t} / ${st.fees}`);
      add("every swap has its tax, and gross volume (buys |d| + tax, sells d) = independent recount", rc.unpaired === 0 && Number(st.untaxed) === 0 && rc.gross === BigInt(st.gross) ? "CONFIRMED" : "REJECTED", `recount gross ${rc.gross}, unpaired ${rc.unpaired}; stored gross ${st.gross}, untaxed ${st.untaxed}`);

      // spot check stored swaps against receipts on the public RPC (a different provider)
      const sample = (await db.query<{ pool_ref: string; tx_hash: string; log_index: number; stock_delta_raw: string; token_delta_raw: string }>(
        "SELECT pool_ref, tx_hash, log_index, stock_delta_raw::text, token_delta_raw::text FROM platform_swaps WHERE platform=$1 AND block_number BETWEEN $2 AND $3 ORDER BY md5(tx_hash || log_index) LIMIT $4", [V5.platform, s.from_block, s.to_block, spot])).rows;
      for (const x of sample) {
        let r: { logs: Log[] } | null = null;
        try {
          r = await receiptRpc("eth_getTransactionReceipt", [x.tx_hash]);
        } catch {
          r = null;
        }
        const l = r?.logs.find((y) => Number(BigInt(y.logIndex)) === Number(x.log_index));
        const s0 = stockIs0.get(x.pool_ref.toLowerCase());
        const ok = !!l && l.address.toLowerCase() === V5.poolManager && l.topics[0] === V5.t.swap && l.topics[1].toLowerCase() === x.pool_ref.toLowerCase()
          && s0 !== undefined && signed(w(l.data, s0 ? 0 : 1)) === BigInt(x.stock_delta_raw) && signed(w(l.data, s0 ? 1 : 0)) === BigInt(x.token_delta_raw);
        add(`receipt ${x.tx_hash.slice(0, 12)}…#${x.log_index} matches the stored swap`, r === null ? "UNSURE" : ok ? "CONFIRMED" : "REJECTED", r === null ? "receipt unreadable" : ok ? "pool, stock and token amounts equal" : "mismatch");
      }
    } catch (e) {
      add("recount readable", "UNSURE", String((e as Error).message).slice(0, 200));
    }
    const verdict = worst(claims);
    await db.query("INSERT INTO platform_scan_reviews (review_id, chain_id, platform, scan_id, verdict, detail) VALUES ($1,8453,$2,$3,$4,$5)", [randomUUID(), V5.platform, s.scan_id, verdict, JSON.stringify({ claims })]);
    tally[verdict] = (tally[verdict] ?? 0) + 1;
  }
  return tally;
}

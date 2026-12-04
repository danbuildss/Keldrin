import type { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import { navTransport } from "./navVerify.ts";

// Independent verifier for Sento launches on Base (approved 2026-12-01). It shares no code with the indexer
// (src/pipeline/platforms/sento.ts): its own pins, topics and decoding.
//   MARKET review (Base's public RPC, a different provider): the stock is identity-verified; pool_ref is the token as a
//   32-byte word; the stored currencies are the token and the stock, sorted; the launch receipt holds the Launchpad's
//   TokenLaunched naming this token with this stock as its only quote, and the token's mint to the Launchpad equal to
//   the stored supply; the token has code now. Any mismatch: REJECTED; unreadable: UNSURE (retried up to 3 times).
//   SCAN review: an independent recount of stock-paired TokenLaunched logs in the window (by scanning every 32-byte word
//   of each log for a stock of the window, not by the indexer's layout decoding), compared with what was stored; and
//   of curve trades (Buy + Sell count, summed stock leg and fee), plus receipt spot checks of stored trades.

export type Rpc = (method: string, params: unknown[]) => Promise<any>;
type Log = { address: string; topics: string[]; data: string; blockNumber: string; transactionHash: string; logIndex: string };
type Claim = { claim: string; verdict: "CONFIRMED" | "REJECTED" | "UNSURE"; evidence: string };
type Verdict = Claim["verdict"];

export const SV = {
  platform: "sento",
  version: "launchpad",
  launchpad: "0x0b23b93e451311c8e827d8f0e62df4a19112d6e0",
  t: {
    launched: "0xc8c4dedf89bcd492a49e06a9fbb1102fafadfc872d0360428000e9f7e399be84",
    buy: "0xa32a723e0e0ccd1f6b2cda064be2605e2dd5b9ca55dfa9b3568023d9c6363190",
    sell: "0xa652120ec8e6368ca90a17fb3f3ecb0564f2b3aae4d3bf9948ce56ee830e4417",
    transfer: "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
  },
} as const;

const w = (d: string, i: number) => BigInt("0x" + (d.slice(2 + i * 64, 2 + (i + 1) * 64) || "0"));
const ta = (t: string) => "0x" + t.slice(-40).toLowerCase();
const words = (d: string) => (d.slice(2).match(/.{64}/g) ?? []);
const abs = (v: bigint) => (v < 0n ? -v : v);
const hx = (n: bigint) => "0x" + n.toString(16);
const p32 = (a: string) => "0x" + a.toLowerCase().replace(/^0x/, "").padStart(64, "0");
const ZERO = "0x" + "0".repeat(64);
const worst = (cs: Claim[]): Verdict => (cs.some((c) => c.verdict === "REJECTED") ? "REJECTED" : cs.some((c) => c.verdict === "UNSURE") ? "UNSURE" : "CONFIRMED");

/** Pure: the stock addresses that appear as whole 32-byte address words in a launch log's data. */
function stocksIn(l: Log, stocks: Set<string>): string[] {
  return [...new Set(words(l.data).filter((x) => x.startsWith("0".repeat(24))).map((x) => "0x" + x.slice(24)).filter((a) => stocks.has(a)))];
}

/** Pure: every dynamic uint/address array a launch log's head points at, found without the indexer's word positions:
 *  each head word that is an in-range 32-byte offset is read as [length, ...items]. Arrays whose items are all large
 *  (address-sized) are quote lists; arrays whose items are all ≤ 10,000 are basis-point weight lists. */
export function launchArrays(data: string): { quotes: string[][]; weights: bigint[][] } {
  const ws = words(data), n = ws.length;
  const at = (i: number) => BigInt("0x" + ws[i]);
  const offs = new Set<number>();
  let headEnd = n; // the head ends where the first dynamic item starts
  for (let i = 0; i < headEnd; i++) {
    const v = at(i);
    if (v === 0n || v % 32n !== 0n || v / 32n >= BigInt(n) || Number(v / 32n) <= i) continue;
    const o = Number(v / 32n);
    offs.add(o);
    if (o < headEnd) headEnd = o;
  }
  const quotes: string[][] = [], weights: bigint[][] = [];
  for (const o of offs) {
    const len = at(o);
    if (len < 1n || len > 32n || o + Number(len) >= n) continue;
    const items = Array.from({ length: Number(len) }, (_, k) => at(o + 1 + k));
    if (items.every((x) => x >= 1n << 100n && x < 1n << 160n)) quotes.push(items.map((x) => "0x" + x.toString(16).padStart(40, "0")));
    else if (items.every((x) => x > 0n && x <= 10_000n)) weights.push(items);
  }
  return { quotes, weights };
}

type Stored = { pool_ref: string; community_token: string; stock_token: string; currency0: string; currency1: string; launch_supply_raw: string; launch_tx: string; stock_ok: boolean };

/** Pure: checks of one Sento market given the chain answers (null = unreadable). */
export function judgeSentoMarket(p: Stored, receipt: { logs: Log[] } | null, code: string | null): Claim[] {
  const c: Claim[] = [];
  const add = (claim: string, verdict: Verdict, evidence: string) => c.push({ claim, verdict, evidence });
  const tok = p.community_token.toLowerCase(), stock = p.stock_token.toLowerCase();
  add("stock is an identity-verified token in keldrin's registry", p.stock_ok ? "CONFIRMED" : "REJECTED", stock);
  add("market reference is the token as a 32-byte word", p.pool_ref.toLowerCase() === p32(tok) ? "CONFIRMED" : "REJECTED", p.pool_ref);
  const pair = [tok, stock].sort();
  add("currencies are the token and the stock, sorted", p.currency0.toLowerCase() === pair[0] && p.currency1.toLowerCase() === pair[1] ? "CONFIRMED" : "REJECTED", `${p.currency0}/${p.currency1}`);
  if (!receipt) add("launch receipt", "UNSURE", "unreadable");
  else {
    const L = receipt.logs.find((l) => l.address.toLowerCase() === SV.launchpad && l.topics[0] === SV.t.launched && ta(l.topics[1] ?? ZERO) === tok);
    const found = L ? stocksIn(L, new Set([stock])) : [];
    // the launch's own arrays: exactly one quote list holding only this stock, and one weight list of exactly 10,000 bps
    const arr = L ? launchArrays(L.data) : { quotes: [], weights: [] };
    const single = arr.quotes.length === 1 && arr.quotes[0].length === 1 && arr.quotes[0][0] === stock && arr.weights.length === 1 && arr.weights[0].length === 1 && arr.weights[0][0] === 10_000n;
    add("launch receipt: the Launchpad's TokenLaunched names this token with this stock as its only quote, at 10,000 bps", L && found.length === 1 && single ? "CONFIRMED" : "REJECTED", L ? `quote lists ${JSON.stringify(arr.quotes)}, weight lists ${JSON.stringify(arr.weights.map((x) => x.map(String)))}` : "no TokenLaunched for this token");
    const minted = receipt.logs.filter((l) => l.address.toLowerCase() === tok && l.topics[0] === SV.t.transfer && l.topics[1] === ZERO && ta(l.topics[2] ?? ZERO) === SV.launchpad).reduce((s, l) => s + w(l.data, 0), 0n);
    add("launch receipt: the token's mint to the Launchpad equals the stored supply", minted > 0n && minted.toString() === BigInt(p.launch_supply_raw).toString() ? "CONFIRMED" : "REJECTED", `minted ${minted}, stored ${p.launch_supply_raw}`);
  }
  add("token has contract code", code === null ? "UNSURE" : code.length > 2 ? "CONFIRMED" : "REJECTED", code === null ? "unreadable" : `${(code.length - 2) / 2} bytes`);
  return c;
}

const retry = async <T>(f: () => Promise<T>): Promise<T | null> => {
  for (let k = 0; k < 4; k++) {
    try { return await f(); } catch { await new Promise((r) => setTimeout(r, 400 * 2 ** k)); }
  }
  return null;
};

export async function verifySentoMarkets(db: PGlite, rpc: Rpc = (m, p) => navTransport.rpc(m, p), limit = 3000): Promise<Record<string, number>> {
  const rows = (await db.query<Stored>(
    `SELECT l.pool_ref, l.community_token, l.stock_token, l.currency0, l.currency1, l.launch_supply_raw::text AS launch_supply_raw, l.launch_tx,
            EXISTS (SELECT 1 FROM assets a WHERE lower(a.contract_address)=lower(l.stock_token) AND a.identity_state='verified') AS stock_ok
       FROM platform_launches l
      WHERE l.platform=$1 AND l.version=$2
        AND NOT EXISTS (SELECT 1 FROM platform_pool_reviews r WHERE r.pool_ref=l.pool_ref AND r.verdict IN ('CONFIRMED','REJECTED'))
        AND (SELECT count(*) FROM platform_pool_reviews u WHERE u.pool_ref=l.pool_ref AND u.verdict='UNSURE') < 3
      ORDER BY l.launch_block LIMIT ${Math.max(1, Math.floor(limit))}`, [SV.platform, SV.version])).rows;
  const tally: Record<string, number> = {};
  for (let i = 0; i < rows.length; i += 50) {
    const g = rows.slice(i, i + 50);
    const reviews: unknown[] = [];
    for (const p of g) {
      const receipt = (await retry(() => rpc("eth_getTransactionReceipt", [p.launch_tx]))) as { logs: Log[] } | null;
      const code = (await retry(() => rpc("eth_getCode", [p.community_token, "latest"]))) as string | null;
      const claims = judgeSentoMarket(p, receipt, code);
      const verdict = worst(claims);
      tally[verdict] = (tally[verdict] ?? 0) + 1;
      reviews.push(randomUUID(), SV.platform, p.pool_ref, verdict, JSON.stringify({ claims }));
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

/** Pure: a curve trade log → stock leg as stored (trader's view) and fee; null for other logs. */
export function sentoTradeStock(l: Log): { stock: bigint; fee: bigint } | null {
  if (l.address.toLowerCase() !== SV.launchpad) return null;
  if (l.topics[0] === SV.t.buy) return { stock: -w(l.data, 0), fee: w(l.data, 2) };
  if (l.topics[0] === SV.t.sell) return { stock: w(l.data, 1) + w(l.data, 2), fee: w(l.data, 2) };
  return null;
}

export async function verifySentoScans(db: PGlite, logsRpc: Rpc, receiptRpc: Rpc = (m, p) => navTransport.rpc(m, p), limit = 20, spot = 8): Promise<Record<string, number>> {
  const scans = (await db.query<{ scan_id: string; from_block: string; to_block: string; stocks: string[] | null; rejected: { pool_ref: string }[] | null }>(
    `SELECT s.scan_id, s.from_block::text AS from_block, s.to_block::text AS to_block, s.stocks, s.rejected FROM platform_scans s
      WHERE s.platform=$1 AND s.version=$2 AND NOT EXISTS (SELECT 1 FROM platform_scan_reviews r WHERE r.scan_id=s.scan_id AND r.verdict IN ('CONFIRMED','REJECTED'))
        AND (SELECT count(*) FROM platform_scan_reviews u WHERE u.scan_id=s.scan_id AND u.verdict='UNSURE') < 3
      ORDER BY s.from_block LIMIT ${Math.max(1, Math.floor(limit))}`, [SV.platform, SV.version])).rows;
  const current = (await db.query<{ k: string }>("SELECT lower(contract_address) AS k FROM assets WHERE identity_state='verified'")).rows.map((r) => r.k);
  const tally: Record<string, number> = {};
  for (const s of scans) {
    const claims: Claim[] = [];
    const add = (claim: string, verdict: Verdict, evidence: string) => claims.push({ claim, verdict, evidence });
    const from = BigInt(s.from_block), to = BigInt(s.to_block);
    const stocks = new Set((s.stocks && s.stocks.length ? s.stocks : current).map((x) => x.toLowerCase()));
    try {
      const ours: string[] = [];
      for (const l of await logs(logsRpc, SV.launchpad, [SV.t.launched], from, to)) if (l.topics[1] && stocksIn(l, stocks).length) ours.push(p32(ta(l.topics[1])));
      const stored = (await db.query<{ p: string }>("SELECT lower(pool_ref) AS p FROM platform_launches WHERE platform=$1 AND version=$2 AND launch_block BETWEEN $3 AND $4", [SV.platform, SV.version, s.from_block, s.to_block])).rows.map((r) => r.p);
      const recount = new Set(ours);
      const extra = stored.filter((p) => !recount.has(p));
      add("every stored launch in the window is a Sento stock-paired launch in the independent recount", extra.length === 0 ? "CONFIRMED" : "REJECTED", `recount ${ours.length}, stored ${stored.length}, stored but not recounted ${extra.length}`);
      const storedSet = new Set(stored), rej = new Set((s.rejected ?? []).map((r) => r.pool_ref.toLowerCase()));
      const unaccounted = ours.filter((p) => !storedSet.has(p) && !rej.has(p));
      add("every recounted launch is stored or explicitly rejected by the indexer", unaccounted.length === 0 ? "CONFIRMED" : "REJECTED", `${unaccounted.length} unaccounted${unaccounted.length ? ": " + unaccounted.slice(0, 3).join(", ") : ""}; ${rej.size} rejected with a reason`);
      // curve trades in every stored market launched up to the end of the window
      const markets = (await db.query<{ p: string }>("SELECT lower(pool_ref) AS p FROM platform_launches WHERE platform=$1 AND version=$2 AND launch_block <= $3", [SV.platform, SV.version, s.to_block])).rows.map((r) => r.p);
      const known = new Set(markets);
      let n = 0, vol = 0n, fees = 0n;
      for (let i = 0; i < markets.length; i += 100) {
        for (const t0 of [SV.t.buy, SV.t.sell]) {
          for (const l of await logs(logsRpc, SV.launchpad, [t0, markets.slice(i, i + 100)], from, to)) {
            if (!known.has(l.topics[1].toLowerCase())) continue;
            const t = sentoTradeStock(l)!;
            n++; vol += abs(t.stock); fees += t.fee;
          }
        }
      }
      const st = (await db.query<{ n: number; vol: string; fee: string }>(
        "SELECT count(*)::int AS n, COALESCE(sum(abs(stock_delta_raw)),0)::text AS vol, COALESCE(sum(tax_raw),0)::text AS fee FROM platform_swaps WHERE platform=$1 AND block_number BETWEEN $2 AND $3", [SV.platform, s.from_block, s.to_block])).rows[0];
      add("curve trades in window = independent recount (count, stock leg, fee)", n === Number(st.n) && vol === BigInt(st.vol) && fees === BigInt(st.fee) ? "CONFIRMED" : "REJECTED", `recount ${n} / stock ${vol} / fee ${fees}; stored ${st.n} / ${st.vol} / ${st.fee}`);
      const sample = (await db.query<{ tx_hash: string; log_index: number; pool_ref: string; stock_delta_raw: string; tax_raw: string | null }>(
        "SELECT tx_hash, log_index, pool_ref, stock_delta_raw::text, tax_raw::text FROM platform_swaps WHERE platform=$1 AND block_number BETWEEN $2 AND $3 ORDER BY md5(tx_hash || log_index) LIMIT $4", [SV.platform, s.from_block, s.to_block, spot])).rows;
      for (const x of sample) {
        const r = (await retry(() => receiptRpc("eth_getTransactionReceipt", [x.tx_hash]))) as { logs: Log[] } | null;
        const l = r?.logs.find((y) => Number(BigInt(y.logIndex)) === Number(x.log_index));
        const t = l ? sentoTradeStock(l) : null;
        const ok = !!l && !!t && l.topics[1].toLowerCase() === x.pool_ref.toLowerCase() && t.stock === BigInt(x.stock_delta_raw) && x.tax_raw !== null && t.fee === BigInt(x.tax_raw);
        add(`receipt ${x.tx_hash.slice(0, 12)}…#${x.log_index} matches the stored trade`, r === null ? "UNSURE" : ok ? "CONFIRMED" : "REJECTED", r === null ? "receipt unreadable" : ok ? "market, stock amount and fee equal" : "mismatch");
      }
    } catch (e) {
      add("recount readable", "UNSURE", String((e as Error).message).slice(0, 200));
    }
    const verdict = worst(claims);
    await db.query("INSERT INTO platform_scan_reviews (review_id, chain_id, platform, scan_id, verdict, detail) VALUES ($1,8453,$2,$3,$4,$5)", [randomUUID(), SV.platform, s.scan_id, verdict, JSON.stringify({ claims })]);
    tally[verdict] = (tally[verdict] ?? 0) + 1;
  }
  return tally;
}

import type { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import { decodeFunctionResult, encodeFunctionData, parseAbi } from "viem";
import { navTransport } from "./navVerify.ts";
import { v4PoolId } from "./dexVerify.ts";

// Independent verifier for Doppler launch pools on Base, per app (Bankr, Feel.cash: DOPPLER_APPS, keyed by the integrator
// each app's launches record). It shares no code with the indexer
// (src/pipeline/platforms/bankr.ts): its own pinned addresses, selectors and decoding.
//   POOL review (Base's public RPC, a different provider; batched through Multicall3): the pool id recomputes from its
//   key; the currencies are the community token and the stock; Doppler's launch contract, asked directly with
//   getAssetData(token), names the same stock as numeraire, the pool's hook as initializer, and Bankr's integrator; the
//   pool is initialized. Any mismatch: REJECTED; unreadable: UNSURE (retried up to 3 times).
//   SCAN review: an independent recount of Bankr launches (Doppler Create logs with a stock numeraire whose
//   getAssetData names Bankr's integrator) and of swaps (count and summed stock leg) in the window, compared exactly with
//   what was stored, plus receipt spot checks of stored swaps on the public RPC.

export type Rpc = (method: string, params: unknown[]) => Promise<any>;
type Log = { address: string; topics: string[]; data: string; blockNumber: string; transactionHash: string; logIndex: string };
type Claim = { claim: string; verdict: "CONFIRMED" | "REJECTED" | "UNSURE"; evidence: string };
type Verdict = Claim["verdict"];

export const BK = {
  platform: "bankr",
  version: "doppler",
  airlock: "0x660eaaedebc968f8f3694354fa8ec0b4c5ba8d12",
  integrator: "0xf60633d02690e2a15a54ab919925f3d038df163e",
  poolManager: "0x498581ff718922c3f8e6a244956af099b2652b2b",
  stateView: "0xa3c0c9b65bad0b08107aa264b0f3db444b867a71",
  multicall3: "0xca11bde05977b3631167028862be2a173976ca11",
  t: { create: "0x68ff1cfcdcf76864161555fc0de1878d8f83ec6949bf351df74d8a4a1a2679ab", swap: "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f" },
  sel: { getAssetData: "0x1652e7b7", getSlot0: "0xc815641c" },
} as const;

/** The Doppler apps this verifier reviews: its own pins, independent of the indexer's. */
/** `addressSuffixes`: the vanity endings the app documents for the tokens it launches; checked as a second, separate signal,
 *  because Doppler's integrator is an attribution value anyone can set (Feel.cash's docs say so). */
export type DopplerApp = { platform: string; version: string; label: string; integrator: string; addressSuffixes?: string[] };
export const DOPPLER_APPS: Record<string, DopplerApp> = {
  bankr: { platform: "bankr", version: "doppler", label: "Bankr", integrator: BK.integrator },
  feelcash: { platform: "feelcash", version: "doppler", label: "Feel.cash", integrator: "0x3879b1ee8389ffefb7afd51b1bafb9faf23d6699",
    // docs.feel.cash/developers-and-integrators/contracts (read 2026-12-27, page updated 2026-12-23): official launches end in
    // "fee1"; "coins launched through a partner with its own page can use that partner's ending instead: Agent Launchpad coins
    // end in a1a1". The 4 a1a1 pools rejected on 23 and 26 Dec all return officialFeelLaunch: true in Feel.cash's public API.
    addressSuffixes: ["fee1", "a1a1"] },
};

const MC = parseAbi(["function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[])"]);
const w = (d: string, i: number) => BigInt("0x" + (d.slice(2 + i * 64, 2 + (i + 1) * 64) || "0"));
const wa = (d: string, i: number) => "0x" + d.slice(2 + i * 64 + 24, 2 + (i + 1) * 64).toLowerCase();
const ta = (t: string) => "0x" + t.slice(-40).toLowerCase();
const signed = (u: bigint) => (u >= 1n << 255n ? u - (1n << 256n) : u);
const abs = (v: bigint) => (v < 0n ? -v : v);
const p32 = (a: string) => a.toLowerCase().replace(/^0x/, "").padStart(64, "0");
const hx = (n: bigint) => "0x" + n.toString(16);
const worst = (cs: Claim[]): Verdict => (cs.some((c) => c.verdict === "REJECTED") ? "REJECTED" : cs.some((c) => c.verdict === "UNSURE") ? "UNSURE" : "CONFIRMED");

/** Multicall3 on any RPC; null entries for failed sub-calls; throws if the batch itself is unreadable. */
async function multi(rpc: Rpc, calls: { to: string; data: string }[], block: string = "latest"): Promise<(string | null)[]> {
  const data = encodeFunctionData({ abi: MC, functionName: "aggregate3", args: [calls.map((c) => ({ target: c.to as `0x${string}`, allowFailure: true, callData: c.data as `0x${string}` }))] });
  const raw = await rpc("eth_call", [{ to: BK.multicall3, data }, block]);
  return (decodeFunctionResult({ abi: MC, functionName: "aggregate3", data: raw }) as readonly { success: boolean; returnData: string }[]).map((r) => (r.success && r.returnData.length > 2 ? r.returnData : null));
}

type Stored = { pool_ref: string; community_token: string; stock_token: string; currency0: string; currency1: string; fee: number; tick_spacing: number; hooks: string; stock_ok: boolean };

/** Pure: structural checks of one Bankr pool given the chain answers (null = unreadable). */
export function judgeBankrPool(p: Stored, assetData: string | null, slot0: string | null, app: DopplerApp = DOPPLER_APPS.bankr): Claim[] {
  const c: Claim[] = [];
  const add = (claim: string, verdict: Verdict, evidence: string) => c.push({ claim, verdict, evidence });
  const tok = p.community_token.toLowerCase(), stock = p.stock_token.toLowerCase(), hook = p.hooks.toLowerCase();
  add("stock is an identity-verified token in keldrin's registry", p.stock_ok ? "CONFIRMED" : "REJECTED", stock);
  const pair = [tok, stock].sort();
  add("pool currencies are the community token and the stock, sorted", p.currency0.toLowerCase() === pair[0] && p.currency1.toLowerCase() === pair[1] ? "CONFIRMED" : "REJECTED", `${p.currency0}/${p.currency1}`);
  const id = v4PoolId({ currency0: p.currency0.toLowerCase(), currency1: p.currency1.toLowerCase(), fee: p.fee, tickSpacing: p.tick_spacing, hooks: hook }).toLowerCase();
  add("pool id = keccak256(PoolKey)", id === p.pool_ref.toLowerCase() ? "CONFIRMED" : "REJECTED", id);
  if (app.addressSuffixes?.length) add(`token address ends in one of ${app.label}'s documented suffixes (${app.addressSuffixes.map((x) => `"${x}"`).join(", ")})`, app.addressSuffixes.some((x) => tok.endsWith(x)) ? "CONFIRMED" : "REJECTED", tok);
  if (assetData === null || assetData.length < 2 + 64 * 10) add("Doppler getAssetData(token)", "UNSURE", "unreadable");
  else {
    add("Doppler records the stock as the token's numeraire", wa(assetData, 0) === stock ? "CONFIRMED" : "REJECTED", wa(assetData, 0));
    add("Doppler records the pool's hook as the token's initializer", wa(assetData, 4) === hook ? "CONFIRMED" : "REJECTED", wa(assetData, 4));
    add(`Doppler records ${app.label}'s integrator for the token`, wa(assetData, 9) === app.integrator ? "CONFIRMED" : "REJECTED", wa(assetData, 9));
  }
  add("pool initialized (StateView sqrtPriceX96 > 0)", slot0 === null ? "UNSURE" : w(slot0, 0) > 0n ? "CONFIRMED" : "REJECTED", slot0 ? hx(w(slot0, 0)) : "unreadable");
  return c;
}

export async function verifyBankrPools(db: PGlite, rpc: Rpc = (m, p) => navTransport.rpc(m, p), limit = 20000, app: DopplerApp = DOPPLER_APPS.bankr): Promise<Record<string, number>> {
  const rows = await dopplerReviewQueue(db, app, limit);
  const tally: Record<string, number> = {};
  return reviewRows(db, rpc, app, rows, tally);
}

/** Pools of this app still waiting for a final review (exported for tests). */
export async function dopplerReviewQueue(db: PGlite, app: DopplerApp, limit = 20000): Promise<Stored[]> {
  return (await db.query<Stored>(
    `SELECT l.pool_ref, l.community_token, l.stock_token, l.currency0, l.currency1, l.fee, l.tick_spacing, l.hooks,
            EXISTS (SELECT 1 FROM assets a WHERE lower(a.contract_address)=lower(l.stock_token) AND a.identity_state='verified') AS stock_ok
       FROM platform_launches l
      WHERE l.platform=$1 AND l.version=$2
        AND NOT EXISTS (SELECT 1 FROM platform_pool_reviews r WHERE r.pool_ref=l.pool_ref AND r.verdict IN ('CONFIRMED','REJECTED')
              -- one-time re-review (2026-12-27): a rejection written by the old single-ending rule (its claim reads
              -- 'documented suffix "…"'; the current rule writes 'documented suffixes (…)') whose only failed claim was the
              -- address ending is not final. Keyed on wording only the old code wrote, so it ends by itself once deployed.
              AND NOT (r.verdict='REJECTED' AND jsonb_typeof(r.detail->'claims')='array'
                       AND EXISTS (SELECT 1 FROM jsonb_array_elements(r.detail->'claims') c
                                    WHERE c->>'verdict'='REJECTED' AND c->>'claim' LIKE 'token address ends in %documented suffix "%')
                       AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r.detail->'claims') c
                                        WHERE c->>'verdict'='REJECTED' AND c->>'claim' NOT LIKE 'token address ends in%')))
        AND (SELECT count(*) FROM platform_pool_reviews u WHERE u.pool_ref=l.pool_ref AND u.verdict='UNSURE') < 3
      ORDER BY l.launch_block LIMIT ${Math.max(1, Math.floor(limit))}`, [app.platform, app.version])).rows;
}

async function reviewRows(db: PGlite, rpc: Rpc, app: DopplerApp, rows: Stored[], tally: Record<string, number>): Promise<Record<string, number>> {
  for (let i = 0; i < rows.length; i += 100) {
    const g = rows.slice(i, i + 100);
    let res: (string | null)[] | null = null;
    for (let k = 0; k < 4 && res === null; k++) {
      try {
        res = await multi(rpc, g.flatMap((p) => [{ to: BK.airlock, data: BK.sel.getAssetData + p32(p.community_token) }, { to: BK.stateView, data: BK.sel.getSlot0 + p32(p.pool_ref) }]));
      } catch {
        await new Promise((r) => setTimeout(r, 500 * 2 ** k));
      }
    }
    const reviews: unknown[] = [];
    g.forEach((p, j) => {
      const claims = judgeBankrPool(p, res ? res[2 * j] : null, res ? res[2 * j + 1] : null, app);
      const verdict = worst(claims);
      tally[verdict] = (tally[verdict] ?? 0) + 1;
      reviews.push(randomUUID(), app.platform, p.pool_ref, verdict, JSON.stringify({ claims }));
    });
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
      if (span < 1_000_000n) span *= 2n; // grow back after a busy stretch, or the rest of history crawls
    } catch (e) {
      if (span <= 250n) throw e;
      span /= 2n;
    }
  }
  return out;
}

export async function verifyBankrScans(db: PGlite, logsRpc: Rpc, receiptRpc: Rpc = (m, p) => navTransport.rpc(m, p), limit = 20, spot = 8, app: DopplerApp = DOPPLER_APPS.bankr): Promise<Record<string, number>> {
  const scans = (await db.query<{ scan_id: string; from_block: string; to_block: string; stocks: string[] | null; rejected: { pool_ref: string }[] | null }>(
    `SELECT s.scan_id, s.from_block::text AS from_block, s.to_block::text AS to_block, s.stocks, s.rejected FROM platform_scans s
      WHERE s.platform=$1 AND s.version=$2 AND NOT EXISTS (SELECT 1 FROM platform_scan_reviews r WHERE r.scan_id=s.scan_id AND r.verdict IN ('CONFIRMED','REJECTED'))
        AND (SELECT count(*) FROM platform_scan_reviews u WHERE u.scan_id=s.scan_id AND u.verdict='UNSURE') < 3
      ORDER BY s.from_block LIMIT ${Math.max(1, Math.floor(limit))}`, [app.platform, app.version])).rows;
  const current = (await db.query<{ k: string }>("SELECT lower(contract_address) AS k FROM assets WHERE identity_state='verified'")).rows.map((r) => r.k);
  const tally: Record<string, number> = {};
  for (const s of scans) {
    const claims: Claim[] = [];
    const add = (claim: string, verdict: Verdict, evidence: string) => claims.push({ claim, verdict, evidence });
    const from = BigInt(s.from_block), to = BigInt(s.to_block);
    const stocks = (s.stocks && s.stocks.length ? s.stocks : current).map((x) => x.toLowerCase());
    try {
      // launches: Doppler Create with a stock numeraire, whose launch record names this app's integrator
      const cand: { asset: string; numeraire: string; init: string }[] = [];
      for (let i = 0; i < stocks.length; i += 100) {
        for (const l of await logs(logsRpc, BK.airlock, [BK.t.create, stocks.slice(i, i + 100).map((x) => "0x" + p32(x))], from, to)) cand.push({ asset: wa(l.data, 0), numeraire: ta(l.topics[1]), init: wa(l.data, 1) });
      }
      const ours: string[] = [];
      for (let i = 0; i < cand.length; i += 200) {
        const g = cand.slice(i, i + 200);
        const r = await multi(logsRpc, g.map((c) => ({ to: BK.airlock, data: BK.sel.getAssetData + p32(c.asset) })), hx(to));
        g.forEach((c, j) => { const d = r[j]; if (d && wa(d, 9) === app.integrator && wa(d, 0) === c.numeraire && wa(d, 4) === c.init) ours.push(c.asset); });
      }
      const stored = (await db.query<{ t: string }>("SELECT lower(community_token) AS t FROM platform_launches WHERE platform=$1 AND version=$2 AND launch_block BETWEEN $3 AND $4", [app.platform, app.version, s.from_block, s.to_block])).rows.map((r) => r.t);
      // a launch whose pool was not found is not stored (and not served): every stored one must be in the recount
      const recount = new Set(ours);
      const extra = stored.filter((t) => !recount.has(t));
      add(`every stored launch in the window is a ${app.label} launch in the independent recount`, extra.length === 0 ? "CONFIRMED" : "REJECTED", `recount ${ours.length}, stored ${stored.length}, stored but not recounted ${extra.length}`);
      // every recounted launch is either stored or listed by the indexer as rejected (with its reason): nothing silent
      const storedSet = new Set(stored), rej = new Set((s.rejected ?? []).map((r) => r.pool_ref.replace(/^asset:/, "").toLowerCase()));
      const unaccounted = ours.filter((t) => !storedSet.has(t) && !rej.has(t));
      add(`every recounted ${app.label} launch is stored or explicitly rejected by the indexer`, unaccounted.length === 0 ? "CONFIRMED" : "REJECTED", `${unaccounted.length} unaccounted${unaccounted.length ? ": " + unaccounted.slice(0, 3).join(", ") : ""}; ${rej.size} rejected with a reason`);
      // swaps in every stored pool launched up to the end of the window
      const pools = (await db.query<{ pool_ref: string; s0: boolean }>("SELECT lower(pool_ref) AS pool_ref, lower(stock_token) < lower(community_token) AS s0 FROM platform_launches WHERE platform=$1 AND version=$2 AND launch_block <= $3", [app.platform, app.version, s.to_block])).rows;
      const s0 = new Map(pools.map((p) => [p.pool_ref, p.s0]));
      let n = 0, vol = 0n;
      for (let i = 0; i < pools.length; i += 100) {
        for (const l of await logs(logsRpc, BK.poolManager, [BK.t.swap, pools.slice(i, i + 100).map((p) => "0x" + p32(p.pool_ref))], from, to)) {
          const z = s0.get(l.topics[1].toLowerCase());
          if (z === undefined) continue;
          n++;
          vol += abs(signed(w(l.data, z ? 0 : 1)));
        }
      }
      const st = (await db.query<{ n: number; vol: string }>(
        "SELECT count(*)::int AS n, COALESCE(sum(abs(stock_delta_raw)),0)::text AS vol FROM platform_swaps WHERE platform=$1 AND block_number BETWEEN $2 AND $3", [app.platform, s.from_block, s.to_block])).rows[0];
      add("swaps in window = independent recount", n === Number(st.n) && vol === BigInt(st.vol) ? "CONFIRMED" : "REJECTED", `recount ${n} / stock ${vol}; stored ${st.n} / ${st.vol}`);
      const sample = (await db.query<{ pool_ref: string; tx_hash: string; log_index: number; stock_delta_raw: string }>(
        "SELECT pool_ref, tx_hash, log_index, stock_delta_raw::text FROM platform_swaps WHERE platform=$1 AND block_number BETWEEN $2 AND $3 ORDER BY md5(tx_hash || log_index) LIMIT $4", [app.platform, s.from_block, s.to_block, spot])).rows;
      for (const x of sample) {
        let r: { logs: Log[] } | null = null;
        for (let k = 0; k < 3 && !r; k++) {
          try { r = await receiptRpc("eth_getTransactionReceipt", [x.tx_hash]); } catch { await new Promise((z) => setTimeout(z, 400 * 2 ** k)); }
        }
        const l = r?.logs.find((y) => Number(BigInt(y.logIndex)) === Number(x.log_index));
        const z = s0.get(x.pool_ref.toLowerCase());
        const ok = !!l && l.address.toLowerCase() === BK.poolManager && l.topics[0] === BK.t.swap && l.topics[1].toLowerCase() === x.pool_ref.toLowerCase() && z !== undefined && signed(w(l.data, z ? 0 : 1)) === BigInt(x.stock_delta_raw);
        add(`receipt ${x.tx_hash.slice(0, 12)}…#${x.log_index} matches the stored swap`, r === null ? "UNSURE" : ok ? "CONFIRMED" : "REJECTED", r === null ? "receipt unreadable" : ok ? "pool and stock amount equal" : "mismatch");
      }
    } catch (e) {
      add("recount readable", "UNSURE", String((e as Error).message).slice(0, 200));
    }
    const verdict = worst(claims);
    await db.query("INSERT INTO platform_scan_reviews (review_id, chain_id, platform, scan_id, verdict, detail) VALUES ($1,8453,$2,$3,$4,$5)", [randomUUID(), app.platform, s.scan_id, verdict, JSON.stringify({ claims })]);
    tally[verdict] = (tally[verdict] ?? 0) + 1;
  }
  return tally;
}

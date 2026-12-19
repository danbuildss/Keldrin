// DEX price scan (market label plan, founder-approved 2026-12-19: "Approve label plan").
// The coverage level "market" means keldrin verified the token's DEX pools, not that one of them can price it now: on
// 19 Dec 2026, 73 of the 101 "market" tokens had only pools under $100 of 2% depth or above a 1% fee, so /dex returned
// no main price while capabilities.dex_price said true. This scan runs after the 15-minute issuance watch: it reads
// every token with verified pools in ONE multicall at ONE block (the same batchRead and selection rules as /dex and the
// weekly report) and stores which tokens had a usable main price, as one runs row (kind dex_scan). Coverage then says
// dex_price_usable true/false from the latest scan, or null (unknown) when no recent ok scan exists. Nothing here is a
// price of record; /dex still reads live on every request.
import type { PGlite } from "@electric-sql/pglite";
import { batchRead, publicRpc, rpcAt } from "../api/dex.ts";
import { RPC_AUTH_HEADERS } from "../config.ts";
import { coverageMap, forgetDexScan } from "../api/coverage.ts";

export type DexScanSummary = {
  outcome: "ok" | "source_unavailable";
  block: string | null;
  tokens: number;
  usable: number;
  /** lowercase contract addresses whose main pool gave a usable price at `block` */
  usable_tokens: string[];
  /** no usable price because every pool is under the depth floor or above the fee cap (the only case served as "too small") */
  thin_tokens: string[];
  /** no usable price because the readable pools disagree (outliers) or cannot be cross-checked (uncorroborated) */
  disagree_tokens: string[];
  /** lowercase contract → why the answer is unknown (a read failed); never served as "no usable price" */
  unknown: Record<string, string>;
  error?: string;
};
type Read = (tokens: string[]) => Promise<{ block: bigint; dex: Map<string, { status: number; body: unknown }> }>;
type DexData = { main?: unknown; unavailable_reason?: string; pool_status_counts?: Record<string, number> };

// pool statuses that are a property of the market, not of the read
const THIN = new Set(["too_thin", "high_fee"]);
const MARKET = new Set(["too_thin", "high_fee", "outlier", "ok"]);
/** true (priced), "thin", "disagree", or an unknown-reason string (independent review 2026-12-19: a partial read
 *  failure, e.g. the ETH/USD reference or one pool unreadable, must be unknown, never "no usable price"). */
export function classify(d: DexData | undefined): true | "thin" | "disagree" | { unknown: string } {
  if (d?.main) return true;
  const c = d?.pool_status_counts;
  if (!c) return { unknown: String(d?.unavailable_reason ?? "not_read").slice(0, 60) };
  const st = Object.keys(c).filter((k) => c[k] > 0);
  if (!st.length) return { unknown: String(d?.unavailable_reason ?? "no_pools_read").slice(0, 60) };
  if (st.every((k) => THIN.has(k))) return "thin";
  if (st.every((k) => MARKET.has(k))) return "disagree";
  return { unknown: "pool_unreadable:" + st.filter((k) => !MARKET.has(k)).join(",").slice(0, 40) };
}

/** One scan. Stores a runs row (kind dex_scan) whatever the outcome; throws only on a database error (the caller
 *  stores that as a failed dex_scan run; coverage then answers unknown). */
// The robot's keyed RPC when set (BASE_RPC_URL + optional bearer, as for its other reads); Base's public RPC timed out
// from GitHub runners on the first live run (19 Dec 12:01 UTC). 20 s: one multicall covers every token.
const scanRpc = () => (process.env.BASE_RPC_URL ? rpcAt(process.env.BASE_RPC_URL, RPC_AUTH_HEADERS, 20_000) : publicRpc);
export async function dexScan(db: PGlite, read: Read = (t) => batchRead(db, t, [], scanRpc()), now = new Date()): Promise<DexScanSummary> {
  const runId = `dexscan-${now.toISOString().replace(/[:.]/g, "-")}`;
  const cov = await coverageMap(db);
  if (!cov) throw new Error("coverage unreadable");
  const tokens = [...cov.entries()].filter(([, c]) => c.capabilities.dex_pools_verified === true).map(([k]) => k);
  let s: DexScanSummary = { outcome: "ok", block: null, tokens: tokens.length, usable: 0, usable_tokens: [], thin_tokens: [], disagree_tokens: [], unknown: {} };
  if (tokens.length) {
    try {
      const b = await read(tokens);
      s.block = b.block.toString();
      for (const t of tokens) {
        const k = classify((b.dex.get(t)?.body as { data?: DexData } | undefined)?.data);
        if (k === true) s.usable_tokens.push(t);
        else if (k === "thin") s.thin_tokens.push(t);
        else if (k === "disagree") s.disagree_tokens.push(t);
        else s.unknown[t] = k.unknown;
      }
      // nothing classified at all: an outage, not a market fact
      if (Object.keys(s.unknown).length === tokens.length) s = { ...s, outcome: "source_unavailable", error: "no token could be read" };
      s.usable = s.usable_tokens.length;
    } catch (e) {
      s = { ...s, outcome: "source_unavailable", error: String((e as Error)?.message ?? e).slice(0, 300) };
    }
  }
  await db.query("INSERT INTO runs (run_id, kind, started_at, finished_at, head_block, outcome, summary) VALUES ($1,'dex_scan',$2,now(),$3,$4,$5)",
    [runId, now.toISOString(), s.block, s.outcome, JSON.stringify(s)]);
  forgetDexScan(db);
  return s;
}

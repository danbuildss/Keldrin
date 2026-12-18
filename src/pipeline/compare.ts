// Source comparison log (founder-approved 2026-12-18: "Approve comparison plan"). Every 15 minutes, inside the
// issuance watch, keldrin compares what each source says about every token and logs each disagreement when it opens
// and when it ends (append-only source_disagreements). Sources:
//   coinbase_vs_chain      Coinbase's list vs the Base chain: supply, multiplier, symbol, decimals, ISIN
//   coinbase_vs_chainlink  Coinbase's nav_price vs Chainlink's latest round (verified feeds only; both updated within 1 h)
//   keldrin_vs_chain       keldrin's stored issued state and multiplier vs the chain (keldrin's own lag shows too)
// Facts with each side's value; never "source X is wrong". Fail closed: a value that could not be read is not
// compared, so it can neither open nor end a disagreement. Tolerances are fixed and published (TOLERANCES).
import type { PGlite } from "@electric-sql/pglite";
import { CHAIN_ID } from "../config.ts";
import type { RegistryToken } from "../adapters/coinbase.ts";
import type { AssetIdentity } from "./registry.ts";

export const TOLERANCES = {
  supply: "exact at Coinbase's published precision: its total_supply is a JSON number, so a difference within half a unit of its last published decimal place (half a token for a whole number, whose trailing zeros JSON drops) is not counted",
  multiplier: "exact: Coinbase's multiplier must equal the onchain WAD / 1e18 (keldrin's identity rule)",
  nav: "0.5%, compared only when Coinbase's nav_price_updated_at and Chainlink's updatedAt are within 1 hour of each other",
  lasting_after_min: 60,
} as const;
const NAV_PCT = 0.5;
const NAV_MAX_SKEW_S = 3600;

export type Field = "supply" | "multiplier" | "symbol" | "decimals" | "isin" | "nav" | "keldrin_issued" | "keldrin_multiplier";
export type Sources = "coinbase_vs_chain" | "coinbase_vs_chainlink" | "keldrin_vs_chain";
export type Disagreement = { contract_address: string; symbol: string; field: Field; sources: Sources; values: Record<string, unknown> };
export type CbToken = RegistryToken & { nav_price?: number | string | null; nav_price_updated_at?: string | null };
export type Round = { answer: bigint; updated_at: number; decimals: number } | null;

const key = (contract: string, field: string) => `${contract.toLowerCase()}|${field}`;

/** Coinbase's decimal supply in raw units, and how far its own rounding can be off (a double carries ~15 digits). */
export function coinbaseSupplyRaw(v: unknown, decimals: number): { raw: bigint; slack: bigint } | null {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || !Number.isInteger(decimals) || decimals < 0 || decimals > 30) return null;
  const [int, frac = ""] = v.toFixed(Math.min(decimals, 20)).split(".");
  const raw = BigInt(int + frac.padEnd(decimals, "0").slice(0, decimals));
  // a double carries ~15 significant digits
  const digits = raw.toString().length;
  let slack = digits > 15 ? 10n ** BigInt(digits - 15) : 1n;
  // Coinbase may publish fewer decimal places than the token has: allow half a unit in its last published place
  // (independent review 2026-12-18), e.g. 12.5 for an 18-decimal token is 12.5 +- 0.05
  const published = /e/i.test(String(v)) ? decimals : (String(v).split(".")[1] ?? "").length;
  if (published < decimals) { const half = 10n ** BigInt(decimals - published) / 2n; if (half > slack) slack = half; }
  return { raw, slack };
}

/** Pure: what disagrees, and which keys were actually compared (only those can end an open disagreement). */
export function findDisagreements(
  tokens: CbToken[], ids: AssetIdentity[], keldrin: Map<string, { supply: string | null; multiplier_wad: string | null }>, rounds: Map<string, Round>,
): { found: Disagreement[]; compared: Set<string> } {
  const found: Disagreement[] = [];
  const compared = new Set<string>();
  const byAddr = new Map(ids.map((a) => [a.contract_address.toLowerCase(), a]));
  for (const t of tokens) {
    const a = byAddr.get(t.contract_address.toLowerCase());
    if (!a) continue;
    const c = a.contract_address, sym = (a.symbol_onchain || t.symbol || "?").slice(0, 32); // never empty (table CHECK)
    const add = (field: Field, sources: Sources, same: boolean, values: Record<string, unknown>) => {
      compared.add(key(c, field));
      if (!same) found.push({ contract_address: c, symbol: sym, field, sources, values });
    };
    // identity fields: the identity check's own results (fail = disagree, pass = agree, unknown = not compared)
    for (const [field, check] of [["symbol", "symbol_matches"], ["decimals", "decimals_match"], ["isin", "isin_matches_onchain"], ["multiplier", "multiplier_double_matches_wad"]] as const) {
      const r = a.checks.find((x) => x.name === check)?.result;
      if (r === "pass" || r === "fail") add(field, "coinbase_vs_chain", r === "pass", {
        coinbase: field === "symbol" ? t.symbol : field === "decimals" ? t.decimals : field === "isin" ? t.isin ?? null : t.multiplier ?? null,
        chain: field === "symbol" ? a.symbol_onchain : field === "decimals" ? a.decimals_onchain : field === "isin" ? a.isin_onchain : a.multiplier_wad,
      });
    }
    // supply
    const cb = a.decimals_onchain === null ? null : coinbaseSupplyRaw(t.total_supply, a.decimals_onchain);
    if (cb && a.total_supply_raw != null && /^\d+$/.test(a.total_supply_raw)) {
      const chain = BigInt(a.total_supply_raw), d = chain > cb.raw ? chain - cb.raw : cb.raw - chain;
      add("supply", "coinbase_vs_chain", d <= cb.slack, { coinbase: t.total_supply, coinbase_raw: cb.raw.toString(), chain_raw: a.total_supply_raw, decimals: a.decimals_onchain });
    }
    // keldrin's own stored record vs the chain
    const k = keldrin.get(c.toLowerCase());
    if (k && k.supply !== null && /^\d+$/.test(k.supply) && a.total_supply_raw != null && /^\d+$/.test(a.total_supply_raw)) {
      const ki = BigInt(k.supply) > 0n, ci = BigInt(a.total_supply_raw) > 0n;
      add("keldrin_issued", "keldrin_vs_chain", ki === ci, { keldrin: ki ? "issued" : "registered_not_issued", chain: ci ? "issued" : "registered_not_issued", chain_raw: a.total_supply_raw });
    }
    if (k && k.multiplier_wad && a.multiplier_wad) add("keldrin_multiplier", "keldrin_vs_chain", k.multiplier_wad === a.multiplier_wad, { keldrin: k.multiplier_wad, chain: a.multiplier_wad });
    // NAV: Coinbase's nav_price vs Chainlink, only when both exist and were updated close together
    const r = rounds.get(c.toLowerCase());
    const np = t.nav_price === null || t.nav_price === undefined ? NaN : Number(t.nav_price);
    const nt = t.nav_price_updated_at ? Date.parse(t.nav_price_updated_at) / 1000 : NaN;
    if (r && Number.isFinite(np) && np > 0 && Number.isFinite(nt) && r.answer > 0n && Math.abs(nt - r.updated_at) <= NAV_MAX_SKEW_S) {
      const cl = Number(r.answer) / 10 ** r.decimals;
      const pct = (Math.abs(np - cl) / cl) * 100;
      add("nav", "coinbase_vs_chainlink", pct <= NAV_PCT, { coinbase: np, coinbase_updated_at: t.nav_price_updated_at, chainlink: cl, chainlink_updated_at: new Date(r.updated_at * 1000).toISOString(), diff_pct: Math.round(pct * 1000) / 1000 });
    }
  }
  return { found, compared };
}

/** Open a row for each new disagreement and end each open one that was compared and now agrees. */
export async function recordDisagreements(db: PGlite, found: Disagreement[], compared: Set<string>, block: string, runId: string): Promise<{ opened: number; ended: number; open: number }> {
  const latest = (await db.query<{ c: string; field: string; event: string; symbol: string; sources: string }>(
    "SELECT DISTINCT ON (lower(contract_address), field) contract_address c, field, event, symbol, sources FROM source_disagreements WHERE chain_id = $1 ORDER BY lower(contract_address), field, id DESC", [CHAIN_ID])).rows;
  const open = new Map(latest.filter((r) => r.event === "opened").map((r) => [key(r.c, r.field), r]));
  const now = new Set(found.map((d) => key(d.contract_address, d.field)));
  const ins = (d: { contract_address: string; symbol: string; field: string; sources: string }, event: "opened" | "ended", values: Record<string, unknown>) => db.query(
    `INSERT INTO source_disagreements (chain_id, contract_address, symbol, field, sources, event, "values", observed_block, run_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [CHAIN_ID, d.contract_address, d.symbol.slice(0, 32), d.field, d.sources, event, JSON.stringify(values), block, runId]);
  let opened = 0, ended = 0;
  for (const d of found) if (!open.has(key(d.contract_address, d.field))) { await ins(d, "opened", d.values); opened++; }
  for (const [k, o] of open) if (compared.has(k) && !now.has(k)) { await ins({ contract_address: o.c, symbol: o.symbol, field: o.field, sources: o.sources }, "ended", { note: "sources agree again" }); ended++; }
  return { opened, ended, open: open.size + opened - ended };
}

export type CompareDeps = {
  listTokens: () => Promise<{ tokens: CbToken[] }>;
  headBlock: () => Promise<bigint>;
  verifyIdentities: (tokens: RegistryToken[], block: bigint) => Promise<AssetIdentity[]>;
  /** latestRoundData per feed at the block; null where the read failed. */
  readRounds: (feeds: string[], block: bigint) => Promise<({ answer: bigint; updated_at: number } | null)[]>;
};
export type CompareSummary = { outcome: "ok" | "source_unavailable"; tokens: number; compared: number; nav_compared: number; disagreements_now: number; opened: number; ended: number; open: number; head_block: string | null; error?: string };

/** One comparison pass. Stores a runs row (kind comparison) whatever the outcome; a database error propagates. */
export async function compareSources(db: PGlite, deps: CompareDeps, now = new Date()): Promise<CompareSummary> {
  const runId = `compare-${now.toISOString().replace(/[:.]/g, "-")}`;
  let s: CompareSummary = { outcome: "ok", tokens: 0, compared: 0, nav_compared: 0, disagreements_now: 0, opened: 0, ended: 0, open: 0, head_block: null };
  const source = async <T>(f: () => Promise<T>): Promise<T> => { try { return await f(); } catch (e) { throw new SourceError(e); } };
  try {
    const [{ tokens }, head] = await source(() => Promise.all([deps.listTokens(), deps.headBlock()]));
    s.head_block = head.toString();
    const keldrin = new Map((await db.query<{ c: string; s: string | null; m: string | null }>("SELECT lower(contract_address) c, identity->>'total_supply_raw' s, multiplier_wad::text m FROM assets WHERE chain_id = $1", [CHAIN_ID])).rows.map((r) => [r.c, { supply: r.s, multiplier_wad: r.m }]));
    // verified NAV feeds only: the latest independent review of the feed is CONFIRMED (same rule as coverage)
    const feeds = (await db.query<{ t: string; f: string; d: number }>(
      `SELECT DISTINCT ON (lower(f.token_address)) lower(f.token_address) t, f.feed_address f, f.decimals d FROM nav_feeds f
        WHERE f.chain_id = $1 AND (SELECT r.verdict FROM nav_reviews r WHERE r.chain_id = f.chain_id AND r.feed_address = f.feed_address ORDER BY r.checked_at DESC LIMIT 1) = 'CONFIRMED'
        ORDER BY lower(f.token_address), f.discovered_at DESC`, [CHAIN_ID])).rows; // one feed per token, the newest (as market-context)
    const ids = await source(() => deps.verifyIdentities(tokens, head));
    const withNav = new Set(tokens.filter((t) => t.nav_price != null).map((t) => t.contract_address.toLowerCase()));
    const navFeeds = feeds.filter((f) => withNav.has(f.t));
    const rr = navFeeds.length ? await source(() => deps.readRounds(navFeeds.map((f) => f.f), head)) : [];
    const rounds = new Map<string, Round>(navFeeds.map((f, i) => [f.t, rr[i] ? { ...rr[i]!, decimals: f.d } : null]));
    const { found, compared } = findDisagreements(tokens, ids, keldrin, rounds);
    const rec = await recordDisagreements(db, found, compared, head.toString(), runId);
    s = { ...s, tokens: tokens.length, compared: compared.size, nav_compared: [...compared].filter((k) => k.endsWith("|nav")).length, disagreements_now: found.length, ...rec };
  } catch (e) {
    if (!(e instanceof SourceError)) throw e;
    s = { ...s, outcome: "source_unavailable", error: String((e.cause as Error)?.message ?? e.cause).slice(0, 300) };
  }
  await db.query("INSERT INTO runs (run_id, kind, started_at, finished_at, head_block, outcome, summary) VALUES ($1,'comparison',$2,now(),$3,$4,$5)",
    [runId, now.toISOString(), s.head_block, s.outcome, JSON.stringify(s)]);
  return s;
}

class SourceError extends Error {
  constructor(cause: unknown) { super("source unavailable", { cause }); }
}

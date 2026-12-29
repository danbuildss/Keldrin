// Map keldrin's own read-only API answers (the same data the public endpoints serve under the verification rules) to
// Guard detector inputs. Anything missing, malformed or "unknown" maps to null, which the detectors treat as
// "hold the previous state, emit nothing" (fail closed). No I/O here.
import type { NavObs, GapObs, LiqObs, CalEvent, IssuanceRow, HealthObs } from "./detectors.ts";

type J = Record<string, any>;
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

/** /v1/assets/{c}/market-context → NAV freshness input. */
export function navFromMarketContext(mc: J | null): NavObs {
  const nav = mc?.nav, st = mc?.staleness;
  const feed = str(mc?.feed), round = str(nav?.round_id), at = str(nav?.updated_at), state = str(st?.state);
  if (!feed || !round || !at || !state || state === "unknown") return null;
  const ext = st?.extended ? str(st.extended.state) : null;
  return { feed, round_id: round, updated_at: at, state, extended_state: ext === "unknown" ? null : ext };
}

/** market-context → NAV/DEX gap input. A gap needs both a NAV round and a priced main pool. */
export function gapFromMarketContext(mc: J | null): GapObs {
  const d = mc?.dex;
  if (!d || d.unavailable_reason) return null;
  const g = num(d.nav_premium_pct), round = str(mc?.nav?.round_id);
  if (g === null || !round) return null;
  return { gap_pct: g, reflects_closure: d.gap_reflects_market_closure === true, pool: str(d.pool), block: str(d.block), round_id: round };
}

/** market-context → liquidity input. Only a verified "no pool" answer becomes no_usable_pool; other gaps hold. */
const NO_POOL = new Set(["no_verified_pools", "no_usable_pool", "below_depth_floor"]);
export function liquidityFromMarketContext(mc: J | null): LiqObs {
  const d = mc?.dex;
  if (!d) return null;
  if (d.unavailable_reason) return NO_POOL.has(d.unavailable_reason) ? { status: "no_usable_pool", reason: d.unavailable_reason } : null;
  const depth = num(d.depth_2pct_usd), pool = str(d.pool), venue = str(d.venue), block = str(d.block);
  if (depth === null || !pool || !venue || !block || d.depth_method !== "tick_walk" || d.depth_scope !== "main_pool") return null;
  return { status: "priced", pool, venue, depth, thin: d.thin_market === true, block };
}

/** /v1/events?contract= → corporate action input (rows without an id are dropped). */
export function corporateActionsFromEvents(rows: unknown): CalEvent[] | null {
  if (!Array.isArray(rows)) return null;
  return rows.filter((r: J) => str(r?.event_id) && str(r?.status)).map((r: J) => ({
    event_id: r.event_id, event_type: String(r.event_type), status: r.status,
    expected_adjustment_date: str(r.expected_adjustment_date), adjusted_at: str(r.adjusted_at), per_share: str(r.per_share),
    multiplier_before_wad: str(r.multiplier_before_wad), multiplier_after_wad: str(r.multiplier_after_wad),
    sec_filing_url: str(r.sec_filing_url), onchain_tx: str(r.onchain_tx), status_description: str(r.status_description) ?? undefined,
  }));
}

/** /v1/issuance/events?contract= → issuance input. */
export function issuanceFromEvents(rows: unknown): IssuanceRow[] | null {
  if (!Array.isArray(rows)) return null;
  return rows.filter((r: J) => str(r?.kind) && str(r?.detected_at) && str(r?.observed_block)).map((r: J) => ({
    kind: r.kind, total_supply_raw: String(r.total_supply_raw ?? ""), observed_block: r.observed_block, detected_at: r.detected_at, source: String(r.source ?? "issuance_watch"),
  }));
}

/** /v1/status/history → source health input. */
export function healthFromStatusHistory(s: J | null): HealthObs {
  const r = s?.last_run;
  const age = num(s?.last_run_age_hours), max = num(s?.no_run_after_hours);
  if (!r || !str(r.run_id) || !str(r.checked_at) || typeof r.system_passed !== "boolean" || age === null || max === null) return null;
  return { run_id: r.run_id, checked_at: r.checked_at, system_passed: r.system_passed, failed: Array.isArray(r.failed) ? r.failed.map(String) : [], age_hours: age, max_age_hours: max, log_url: str(r.log_url) };
}

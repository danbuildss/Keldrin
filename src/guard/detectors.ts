// keldrin Guard detectors (G0 approved 2026-12-27; design: docs/guard/DESIGN.md). Pure functions: previous state +
// one new observation in, Guard events + next state out. No I/O here, so every rule is testable and the same code runs
// in the tick, the dry run and the tests.
//
// Rules shared by every detector:
//  - The first observation of an asset only records a baseline and emits nothing (no flood when a watchlist starts).
//  - An unreadable or unknown input holds the previous state and emits nothing (fail closed: never a guessed event).
//    Source failures are reported once, by the source-health detector, not by every asset.
//  - event_id is derived from dedupe_key, so a re-run of the same tick can never produce a second, different event.
//  - Facts with provenance only: every event carries the values that changed and where they came from.
import { createHash } from "node:crypto";

export type Severity = "info" | "review" | "resolved";
export type GuardEventType =
  | "corporate_action.upcoming" | "corporate_action.applied"
  | "nav.stale" | "nav.recovered"
  | "price.gap_over" | "price.gap_back"
  | "liquidity.changed"
  | "issuance.changed"
  | "source.degraded" | "source.restored";

export type Asset = { chain_id: 8453; contract: string; symbol: string };
export type Evidence = { source: string; ref?: string; url?: string; block?: string; verification?: string };
export type GuardEvent = {
  event_id: string;
  type: GuardEventType;
  severity: Severity;
  asset: Asset | null; // null = applies to every account (source health)
  detected_at: string;
  observed_at: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reason: string;
  evidence: Evidence[];
  dedupe_key: string;
  note: string;
};
export const EVENT_NOTE = "Facts with provenance from keldrin's verified records. Not investment advice or a trading signal.";

export function eventId(dedupeKey: string): string {
  return "gev_" + createHash("sha256").update(dedupeKey).digest("hex").slice(0, 24);
}
function ev(e: Omit<GuardEvent, "event_id" | "note">): GuardEvent {
  return { event_id: eventId(e.dedupe_key), ...e, note: EVENT_NOTE };
}
const key = (a: Asset | null) => (a ? a.contract.toLowerCase() : "all");

type Out<S> = { events: GuardEvent[]; state: S };

// ---------------------------------------------------------------------------------------------------------------
// 1. Corporate actions: consumer events from /v1/events (CONFIRMED calendar entries and confirmed issuer actions).
export type CalEvent = {
  event_id: string; event_type: string; status: string; expected_adjustment_date: string | null; adjusted_at: string | null;
  per_share: string | null; multiplier_before_wad: string | null; multiplier_after_wad: string | null;
  sec_filing_url: string | null; onchain_tx: string | null; status_description?: string;
};
export type CorpState = { seen: Record<string, string> } | null;
const APPLIED = new Set(["confirmed_onchain", "verified_matched"]);
const fingerprint = (c: CalEvent) => [c.status, c.expected_adjustment_date, c.per_share, c.multiplier_after_wad].join("|");

export function detectCorporateActions(asset: Asset, prev: CorpState, events: CalEvent[] | null, now: string): Out<CorpState> {
  if (events === null) return { events: [], state: prev };
  const seen: Record<string, string> = {};
  for (const c of events) seen[c.event_id] = fingerprint(c);
  if (prev === null) return { events: [], state: { seen } };
  const out: GuardEvent[] = [];
  for (const c of events) {
    const fp = seen[c.event_id];
    const before = prev.seen[c.event_id];
    if (before === fp) continue;
    const applied = APPLIED.has(c.status);
    const wasApplied = before ? APPLIED.has(before.split("|")[0]) : false;
    const type: GuardEventType = applied && !wasApplied ? "corporate_action.applied" : "corporate_action.upcoming";
    out.push(ev({
      type,
      severity: type === "corporate_action.applied" ? (c.status === "verified_matched" ? "info" : "review") : "info",
      asset, detected_at: now, observed_at: c.adjusted_at,
      before: before ? { status: before.split("|")[0], expected_adjustment_date: before.split("|")[1] || null, per_share: before.split("|")[2] || null } : null,
      after: { event_type: c.event_type, status: c.status, expected_adjustment_date: c.expected_adjustment_date, per_share: c.per_share, multiplier_before_wad: c.multiplier_before_wad, multiplier_after_wad: c.multiplier_after_wad },
      reason: before ? "corporate_action_changed" : "corporate_action_new",
      evidence: [
        ...(c.sec_filing_url ? [{ source: "sec_filing", url: c.sec_filing_url, verification: "CONFIRMED" }] : []),
        ...(c.onchain_tx ? [{ source: "issuer_onchain", ref: c.onchain_tx }] : []),
      ],
      dedupe_key: `${type}:${key(asset)}:${c.event_id}:${fp}`,
    }));
  }
  return { events: out, state: { seen } };
}

// ---------------------------------------------------------------------------------------------------------------
// 2. NAV freshness: market-context staleness (regular session and extended hours).
export type NavObs = { feed: string; round_id: string; updated_at: string; state: string; extended_state: string | null } | null;
export type NavState = { stale: boolean; round_id: string } | null;
const KNOWN_OK = new Set(["fresh", "expected_closed", "expected_quiet"]);

export function detectNavFreshness(asset: Asset, prev: NavState, nav: NavObs, now: string): Out<NavState> {
  if (nav === null) return { events: [], state: prev };
  const stale = nav.state === "unexpectedly_stale" || nav.extended_state === "unexpectedly_stale";
  const ok = KNOWN_OK.has(nav.state) && (nav.extended_state === null || KNOWN_OK.has(nav.extended_state));
  if (!stale && !ok) return { events: [], state: prev }; // unknown / calendar not covered: hold
  const state = { stale, round_id: nav.round_id };
  if (prev === null || prev.stale === stale) return { events: [], state };
  const evidence = [{ source: "chainlink_nav", ref: `${nav.feed} round ${nav.round_id}`, verification: "CONFIRMED" }];
  return {
    events: [ev({
      type: stale ? "nav.stale" : "nav.recovered", severity: stale ? "review" : "resolved", asset, detected_at: now, observed_at: nav.updated_at,
      before: { stale: prev.stale, round_id: prev.round_id }, after: { stale, round_id: nav.round_id, state: nav.state, extended_state: nav.extended_state },
      reason: stale ? (nav.state === "unexpectedly_stale" ? "regular_session_stale" : "extended_hours_stale") : "nav_updated",
      evidence, dedupe_key: `${stale ? "nav.stale" : "nav.recovered"}:${key(asset)}:${nav.round_id}`,
    })],
    state,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 3. NAV vs DEX gap. Default threshold 2% with a 0.5-point hysteresis band; customer thresholds use the same function at
// fan-out. A gap that only reflects a closed market is not judged (hold).
export type GapObs = { gap_pct: number | null; reflects_closure: boolean; pool: string | null; block: string | null; round_id: string | null } | null;
export type GapState = { over: boolean } | null;

export function detectPriceGap(asset: Asset, prev: GapState, g: GapObs, now: string, threshold = 2, hysteresis = 0.5): Out<GapState> {
  if (g === null || g.gap_pct === null || g.reflects_closure) return { events: [], state: prev };
  const abs = Math.abs(g.gap_pct);
  const wasOver = prev?.over ?? false;
  const over = wasOver ? abs > threshold - hysteresis : abs > threshold;
  const state = { over };
  if (prev === null || wasOver === over) return { events: [], state };
  return {
    events: [ev({
      type: over ? "price.gap_over" : "price.gap_back", severity: over ? "review" : "resolved", asset, detected_at: now, observed_at: null,
      before: { over: wasOver }, after: { over, gap_pct: g.gap_pct, threshold_pct: threshold },
      reason: over ? "gap_above_threshold" : "gap_back_within_threshold",
      evidence: [
        ...(g.pool ? [{ source: "dex_main_pool", ref: g.pool, block: g.block ?? undefined }] : []),
        ...(g.round_id ? [{ source: "chainlink_nav", ref: `round ${g.round_id}`, verification: "CONFIRMED" }] : []),
      ],
      dedupe_key: `${over ? "price.gap_over" : "price.gap_back"}:${key(asset)}:${threshold}:${g.block}:${g.round_id}`,
    })],
    state,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 4. Liquidity: main-pool 2% buy depth (tick walk), thin flag and main pool. The baseline depth moves only when an
// event is emitted, so a slow drift still fires once it adds up to the threshold.
export type LiqObs = { status: "priced"; pool: string; venue: string; depth: number; thin: boolean; block: string } | { status: "no_usable_pool"; reason: string } | null;
export type LiqState = { pool: string | null; depth: number | null; thin: boolean | null } | null;

export function detectLiquidity(asset: Asset, prev: LiqState, l: LiqObs, now: string, changePct = 30): Out<LiqState> {
  if (l === null) return { events: [], state: prev };
  const cur: NonNullable<LiqState> = l.status === "priced" ? { pool: l.pool, depth: l.depth, thin: l.thin } : { pool: null, depth: null, thin: null };
  if (prev === null) return { events: [], state: cur };
  let reason: string | null = null;
  let severity: Severity = "info";
  if (prev.pool !== null && cur.pool === null) { reason = "no_usable_pool"; severity = "review"; }
  else if (prev.pool === null && cur.pool !== null) reason = "usable_pool_back";
  else if (prev.pool !== null && cur.pool !== null && prev.pool.toLowerCase() !== cur.pool.toLowerCase()) { reason = "main_pool_changed"; severity = "review"; }
  else if (prev.thin !== null && cur.thin !== null && prev.thin !== cur.thin) { reason = cur.thin ? "became_thin" : "no_longer_thin"; severity = cur.thin ? "review" : "info"; }
  else if (prev.depth && cur.depth !== null && Math.abs(cur.depth / prev.depth - 1) * 100 >= changePct) reason = cur.depth > prev.depth ? "depth_up" : "depth_down";
  if (reason === null) return { events: [], state: prev }; // keep the old baseline
  const block = l.status === "priced" ? l.block : null;
  return {
    events: [ev({
      type: "liquidity.changed", severity, asset, detected_at: now, observed_at: null,
      before: { pool: prev.pool, depth_2pct_usd: prev.depth, thin_market: prev.thin },
      after: { pool: cur.pool, depth_2pct_usd: cur.depth, thin_market: cur.thin, ...(l.status === "no_usable_pool" ? { unavailable_reason: l.reason } : {}) },
      reason,
      evidence: l.status === "priced" ? [{ source: "dex_main_pool", ref: `${l.venue} ${l.pool}`, block: l.block, verification: "pool CONFIRMED by keldrin's verifier" }] : [{ source: "dex", ref: l.reason }],
      dedupe_key: `liquidity.changed:${key(asset)}:${reason}:${block ?? now}`,
    })],
    state: cur,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 5. Issuance: rows of /v1/issuance/events for the asset, newest first or in any order.
export type IssuanceRow = { kind: string; total_supply_raw: string; observed_block: string; detected_at: string; source: string };
export type IssState = { last_detected_at: string | null } | null;

export function detectIssuance(asset: Asset, prev: IssState, rows: IssuanceRow[] | null, now: string): Out<IssState> {
  if (rows === null) return { events: [], state: prev };
  const latest = rows.reduce<string | null>((m, r) => (m === null || r.detected_at > m ? r.detected_at : m), null);
  if (prev === null) return { events: [], state: { last_detected_at: latest } };
  const fresh = rows.filter((r) => prev.last_detected_at === null || r.detected_at > prev.last_detected_at).sort((a, b) => a.detected_at.localeCompare(b.detected_at));
  return {
    events: fresh.map((r) => ev({
      type: "issuance.changed", severity: r.kind === "supply_to_zero" ? "review" : "info", asset, detected_at: now, observed_at: r.detected_at,
      before: null, after: { kind: r.kind, total_supply_raw: r.total_supply_raw },
      reason: r.kind, evidence: [{ source: r.source, block: r.observed_block }],
      dedupe_key: `issuance.changed:${key(asset)}:${r.kind}:${r.observed_block}`,
    })),
    state: { last_detected_at: latest ?? prev.last_detected_at },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 6. Source health: keldrin's own status check (/v1/status/history). One global event, fanned out to every account.
export type HealthObs = { run_id: string; checked_at: string; system_passed: boolean; failed: string[]; age_hours: number; max_age_hours: number; log_url: string | null } | null;
export type HealthState = { degraded: boolean; reason: string | null } | null;

export function detectSourceHealth(prev: HealthState, h: HealthObs, now: string): Out<HealthState> {
  if (h === null) return { events: [], state: prev };
  const missing = h.age_hours > h.max_age_hours;
  const degraded = missing || !h.system_passed;
  const reason = missing ? "status_check_missing" : !h.system_passed ? "system_check_failed" : null;
  const state = { degraded, reason };
  if (prev === null || prev.degraded === degraded) return { events: [], state };
  return {
    events: [ev({
      type: degraded ? "source.degraded" : "source.restored", severity: degraded ? "review" : "resolved", asset: null, detected_at: now, observed_at: h.checked_at,
      before: { degraded: prev.degraded, reason: prev.reason }, after: { degraded, reason, failed_checks: h.failed },
      reason: reason ?? "all_system_checks_passed",
      evidence: [{ source: "keldrin_status_check", ref: h.run_id, url: h.log_url ?? undefined }],
      dedupe_key: `${degraded ? "source.degraded" : "source.restored"}:all:${h.run_id}:${reason ?? "ok"}`,
    })],
    state,
  };
}

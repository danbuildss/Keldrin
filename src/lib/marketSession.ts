// Phase 6: market session and NAV staleness, deterministic (no network, no LLM).
// Built on the NYSE calendar in sessions.ts; outside its coverage everything answers "calendar_not_covered".
import { CALENDAR_VERSION, COVERAGE, isTradingDay, nyParts, nyTime, sessionClose, sessionOpen, EARLY_CLOSES } from "./sessions.ts";

export type SessionState = "open" | "pre" | "after" | "closed" | "weekend" | "holiday" | "calendar_not_covered";
export type MarketNow = {
  session: SessionState;
  ny_date: string;
  ny_time: string;
  is_trading_day: boolean | null;
  early_close: boolean;
  next_open: string | null;
  next_close: string | null;
  last_close: string | null;
  calendar_version: string;
  calendar_coverage: { from: string; to: string };
  note: string | null;
  /** phase 3: label for the hours around the regular session; `session` is unchanged */
  extended_session?: ExtendedSession;
  overnight_session?: ReturnType<typeof extendedSession>["overnight_session"];
};

const isoS = (s: number | null) => (s === null ? null : new Date(s * 1000).toISOString());
const dayShift = (date: string, n: number) => new Date(Date.parse(date + "T12:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);

/** The most recent regular-session close at or before `nowSec` (searches back 10 days; null if the calendar does not cover it). */
export function lastSessionClose(nowSec: number): number | null {
  const today = nyParts(nowSec).date;
  for (let i = 0; i <= 10; i++) {
    const d = dayShift(today, -i);
    const td = isTradingDay(d);
    if (td === null) return null;
    if (td && sessionClose(d) <= nowSec) return sessionClose(d);
  }
  return null;
}

/** The next regular-session open strictly after `nowSec`, and that session's close (searches 10 days ahead). */
export function nextSession(nowSec: number): { open: number; close: number } | null {
  const today = nyParts(nowSec).date;
  for (let i = 0; i <= 10; i++) {
    const d = dayShift(today, i);
    const td = isTradingDay(d);
    if (td === null) return null;
    if (td && sessionOpen(d) > nowSec) return { open: sessionOpen(d), close: sessionClose(d) };
  }
  return null;
}

export function marketNow(nowSec: number): MarketNow {
  const p = nyParts(nowSec);
  const td = isTradingDay(p.date);
  const early = EARLY_CLOSES.has(p.date);
  const hhmm = `${String(Math.floor(p.minutes / 60)).padStart(2, "0")}:${String(p.minutes % 60).padStart(2, "0")}`;
  const base = { ny_date: p.date, ny_time: hhmm, is_trading_day: td, early_close: early, calendar_version: CALENDAR_VERSION, calendar_coverage: { from: COVERAGE.from, to: COVERAGE.to } };
  if (td === null) return { ...base, session: "calendar_not_covered", next_open: null, next_close: null, last_close: null, note: "date outside the maintained NYSE calendar", ...extendedSession(nowSec) };
  let session: SessionState;
  if (!td) session = p.weekday === "Sat" || p.weekday === "Sun" ? "weekend" : "holiday";
  else if (nowSec >= sessionOpen(p.date) && nowSec < sessionClose(p.date)) session = "open";
  else if (nowSec >= nyTime(p.date, 4, 0) && nowSec < sessionOpen(p.date)) session = "pre";
  else if (nowSec >= sessionClose(p.date) && nowSec < (early ? nyTime(p.date, 17, 0) : nyTime(p.date, 20, 0))) session = "after";
  else session = "closed";
  const nxt = nextSession(nowSec);
  const lc = lastSessionClose(nowSec);
  const nextClose = session === "open" ? sessionClose(p.date) : nxt?.close ?? null;
  return {
    ...base,
    session,
    next_open: isoS(nxt?.open ?? null),
    next_close: isoS(nextClose),
    last_close: isoS(lc),
    note: !nxt || lc === null ? "a neighbouring date is outside the maintained NYSE calendar (" + COVERAGE.from + " to " + COVERAGE.to + "); null means unknown, not none" : null,
    ...extendedSession(nowSec),
  };
}

export type Staleness = "fresh" | "expected_closed" | "unexpectedly_stale" | "unknown" | "calendar_not_covered";
export const STALENESS_METHOD = "v2: count only regular-session (trading) seconds between the last round and now, across days. threshold = max(2 × the feed's p99 in-session gap between official rounds, 30 min). fresh (market open) / expected_closed (market closed) while that trading time is within the threshold; unexpectedly_stale once it exceeds it, open or closed. A NAV stuck through whole sessions accumulates trading time and is flagged.";

/** Regular-session seconds between two instants (sum over trading days of the overlap with [open, close]). Null if a day is outside the calendar. */
export function tradingSecondsBetween(fromSec: number, toSec: number): number | null {
  if (toSec <= fromSec) return 0;
  let total = 0;
  const first = nyParts(fromSec).date;
  const last = nyParts(toSec).date;
  for (let d = first, i = 0; d <= last && i < 400; d = dayShift(d, 1), i++) {
    const td = isTradingDay(d);
    if (td === null) return null;
    if (!td) continue;
    const a = Math.max(fromSec, sessionOpen(d));
    const b = Math.min(toSec, sessionClose(d));
    if (b > a) total += b - a;
  }
  return total;
}

/** Classify the age of the latest NAV round by the trading time elapsed since it, against the feed's own normal update rhythm. */
export function classifyStaleness(nowSec: number, updatedSec: number, p99GapS: number | null): { state: Staleness; threshold_s: number | null; trading_seconds_since_round: number | null } {
  const m = marketNow(nowSec);
  if (m.session === "calendar_not_covered") return { state: "calendar_not_covered", threshold_s: null, trading_seconds_since_round: null };
  if (p99GapS === null || p99GapS <= 0) return { state: "unknown", threshold_s: null, trading_seconds_since_round: null };
  const threshold = Math.max(2 * p99GapS, 1800);
  const elapsed = tradingSecondsBetween(updatedSec, nowSec);
  if (elapsed === null) return { state: "calendar_not_covered", threshold_s: threshold, trading_seconds_since_round: null };
  if (elapsed > threshold) return { state: "unexpectedly_stale", threshold_s: threshold, trading_seconds_since_round: elapsed };
  return { state: m.session === "open" ? "fresh" : "expected_closed", threshold_s: threshold, trading_seconds_since_round: elapsed };
}

// ---- extended hours (phase 3, founder-approved 2026-12-04: "extended-hours staleness + night label") ----
// The official NAV feeds update about 24/5: from 20:00 ET the evening before each trading day to 20:00 ET on it
// (Sunday 20:00 to Friday 20:00), with no updates on holidays, and on an early-close day until about 2 h after the
// close (observed 27 Nov 2026: ~15:00 ET). Source: keldrin's own stored rounds (docs/research/SESSION_23_5.md).

/** The NAV feed update window that belongs to trading day `date`: [20:00 ET the day before, 20:00 ET or close + 2 h). */
export function extendedWindow(date: string): { from: number; to: number } | null {
  if (isTradingDay(date) !== true) return null;
  const prev = dayShift(date, -1);
  if (isTradingDay(prev) === null) return null;
  return { from: nyTime(prev, 20, 0), to: EARLY_CLOSES.has(date) ? sessionClose(date) + 2 * 3600 : nyTime(date, 20, 0) };
}

/** The trading day whose NAV update window contains `t`, or null (weekend, holiday, outside the calendar). */
export function extendedWindowOf(t: number): string | null {
  const p = nyParts(t);
  for (const d of [p.date, dayShift(p.date, 1)]) {
    const w = extendedWindow(d);
    if (w && t >= w.from && t < w.to) return d;
  }
  return null;
}

/** Seconds inside NAV update windows between two instants. Null if a day is outside the calendar. */
export function extendedSecondsBetween(fromSec: number, toSec: number): number | null {
  if (toSec <= fromSec) return 0;
  let total = 0;
  const first = nyParts(fromSec).date;
  const last = dayShift(nyParts(toSec).date, 1);
  for (let d = first, i = 0; d <= last && i < 400; d = dayShift(d, 1), i++) {
    const td = isTradingDay(d);
    if (td === null) return null;
    const w = extendedWindow(d);
    if (!w) continue;
    const a = Math.max(fromSec, w.from);
    const b = Math.min(toSec, w.to);
    if (b > a) total += b - a;
  }
  return total;
}

export type ExtendedStaleness = "fresh" | "expected_quiet" | "unexpectedly_stale" | "unknown" | "calendar_not_covered";
/** The longest observed gap counts toward the threshold only up to 16 h (the slowest feed's longest normal quiet spell
 *  inside a window was ~14 h to 4 Dec 2026), so one real outage cannot widen the threshold for good (review 2026-12-04). */
export const EXTENDED_MAX_GAP_CAP_S = 16 * 3600;
/** The threshold is never shorter than the after-close quiet spell: feeds commonly stop at the 16:00 ET close and stay
 *  quiet until the window ends at 20:00 ET (4 h), most visibly on Fridays. A feed with a short history (ANTc, from
 *  19 Nov 2026) measured a 2.9 h threshold and was flagged every Friday evening (2026-12-12). 4 h + 30 min margin. */
export const EXTENDED_MIN_THRESHOLD_S = 4.5 * 3600;
export const EXTENDED_STALENESS_METHOD = "v1.1: count only seconds inside the feed's observed update windows (20:00 ET the evening before each trading day to 20:00 ET on it; to close + 2 h on early-close days; none on weekends and holidays) between the last round and now. threshold = max(2 × the feed's p99 gap between official rounds inside one window, the longest such gap observed but at most 16 h, 4.5 h: the 16:00-20:00 ET after-close quiet spell plus 30 min); at least 50 gaps since 1 Nov 2026 are needed, else unknown. fresh (inside a window) / expected_quiet (outside every window) while within the threshold; unexpectedly_stale once it exceeds it. Measured from keldrin's stored rounds; the windows are an observation, not a published Chainlink schedule.";

/** Classify the latest NAV round against the feed's extended-hours rhythm (a second check beside classifyStaleness). */
export function classifyExtendedStaleness(nowSec: number, updatedSec: number, p99GapS: number | null | undefined, maxGapS: number | null = null): { state: ExtendedStaleness; threshold_s: number | null; window_seconds_since_round: number | null; reason?: string } {
  if (isTradingDay(nyParts(nowSec).date) === null) return { state: "calendar_not_covered", threshold_s: null, window_seconds_since_round: null };
  if (p99GapS === undefined) return { state: "unknown", threshold_s: null, window_seconds_since_round: null, reason: "extended_rhythm_not_measured_yet" };
  if (p99GapS === null || p99GapS <= 0) return { state: "unknown", threshold_s: null, window_seconds_since_round: null, reason: "too_few_extended_rounds" };
  // never shorter than the longest quiet spell already observed inside a window: slow feeds are quiet for hours
  // overnight, and that alone is not staleness
  const threshold = Math.max(2 * p99GapS, Math.min(maxGapS ?? 0, EXTENDED_MAX_GAP_CAP_S), EXTENDED_MIN_THRESHOLD_S);
  const elapsed = extendedSecondsBetween(updatedSec, nowSec);
  if (elapsed === null) return { state: "calendar_not_covered", threshold_s: threshold, window_seconds_since_round: null };
  if (elapsed > threshold) return { state: "unexpectedly_stale", threshold_s: threshold, window_seconds_since_round: elapsed };
  return { state: extendedWindowOf(nowSec) ? "fresh" : "expected_quiet", threshold_s: threshold, window_seconds_since_round: elapsed };
}

// The overnight exchange session (Nasdaq / NYSE Arca 23/5). Announced for Sunday 6 Dec 2026 21:00 ET, "pending SIP
// readiness"; keldrin has not confirmed that it started. Update OVERNIGHT_STATUS only after checking a primary source.
export const OVERNIGHT_EXPECTED_FROM = "2026-12-07T02:00:00Z"; // Sun 6 Dec 2026 21:00 ET
export const OVERNIGHT_STATUS: "announced_not_confirmed" | "confirmed_live" = "announced_not_confirmed";
export type ExtendedSession = "regular" | "pre" | "post" | "pause" | "overnight" | "weekend" | "holiday" | "calendar_not_covered";

/** Label for the hours around the regular session (beside `session`, which is unchanged). Overnight 21:00-04:00 ET
 *  before a trading day, pause 20:00-21:00 ET before it (17:00-21:00 after an early close), pre 04:00-09:30,
 *  post close-20:00 (close-17:00 on early-close days). */
export function extendedSession(nowSec: number): { extended_session: ExtendedSession; overnight_session: { status: string; expected_from: string; venues: string; note: string } } {
  const overnight_session = {
    status: nowSec < Date.parse(OVERNIGHT_EXPECTED_FROM) / 1000 ? "not_started" : OVERNIGHT_STATUS,
    expected_from: OVERNIGHT_EXPECTED_FROM,
    venues: "Nasdaq and NYSE Arca (23/5)",
    note: "Labels are times of day in New York, not a statement that an exchange is trading. The overnight session was announced for 6 Dec 2026 21:00 ET pending SIP readiness; keldrin shows confirmed_live only after checking a primary source.",
  };
  const p = nyParts(nowSec);
  const td = isTradingDay(p.date);
  if (td === null) return { extended_session: "calendar_not_covered", overnight_session };
  const next = dayShift(p.date, 1);
  const nextTd = isTradingDay(next) === true;
  const early = EARLY_CLOSES.has(p.date);
  if (td && nowSec < nyTime(p.date, 4, 0)) return { extended_session: "overnight", overnight_session };
  if (td && nowSec < sessionOpen(p.date)) return { extended_session: "pre", overnight_session };
  if (td && nowSec < sessionClose(p.date)) return { extended_session: "regular", overnight_session };
  if (td && nowSec < (early ? nyTime(p.date, 17, 0) : nyTime(p.date, 20, 0))) return { extended_session: "post", overnight_session };
  if (nextTd && nowSec >= nyTime(p.date, 21, 0)) return { extended_session: "overnight", overnight_session };
  if (nextTd && nowSec >= nyTime(p.date, td ? (early ? 17 : 20) : 20, 0)) return { extended_session: "pause", overnight_session };
  // after the evening session with no trading day next: Friday night is the weekend, otherwise a holiday follows
  if (td) return { extended_session: p.weekday === "Fri" ? "weekend" : "holiday", overnight_session };
  return { extended_session: p.weekday === "Sat" || p.weekday === "Sun" ? "weekend" : "holiday", overnight_session };
}

// GET /v1/status/history (T049, founder-approved 2026-12-15: "I approve all", the reliability step of the December
// plan). The last 30 days of keldrin's own status-check runs (.github/workflows/status.yml, every 6 hours), read from
// keldrin.status_checks exactly as stored: each run with its time, whether every check passed and, for a failed run,
// which checks failed and why. Gaps longer than NO_RUN_HOURS between stored runs are listed, so a run that never
// happened is visible instead of silently missing. Read-only; the table holds check names, ok/fail and a short detail,
// no request data and no addresses.
import type { PGlite } from "@electric-sql/pglite";
import { RUN_STORED } from "../ops/statusRecord.ts";

export const HISTORY_WINDOW_DAYS = 30;
export const EXPECTED_EVERY_HOURS = 6;
/** A stored run older than this (6 h schedule + slack for a late start) means the checks are not running. */
export const NO_RUN_HOURS = 8;
const REPO_RUNS = "https://github.com/danbuildss/Keldrin/actions/runs/";

type Row = { run_id: string; name: string; ok: boolean; detail: string; value: string | null; t: string };
export type Failed = { name: string; detail: string; kind: "data_flag" | "system" };
export type Run = { run_id: string; checked_at: string; all_passed: boolean; system_passed: boolean; checks: number; failed: Failed[]; log_url: string | null };

// Status wording plan (founder-approved 2026-12-18): a failed check is a "data flag" only when it is the NAV staleness
// check and EVERY token it names is stale in US extended hours (Chainlink publishing slowly outside the main session,
// while keldrin withholds the NAV/DEX gap). Anything else, including a stale feed in the main session or any extra
// detail, is a system failure. Narrow on purpose: an unknown wording fails closed to "system".
const DETAIL_CUT = 200;
const EXT = /^unexpectedly stale: [A-Za-z0-9.]{1,20} \(extended hours\)(, [A-Za-z0-9.]{1,20} \(extended hours\))*$/;
const ONE_OVERDUE = String.raw`[A-Za-z0-9.]{1,15} [a-z_]{1,30} payable \d{4}-\d{2}-\d{2}`;
const OVERDUE = new RegExp(`^${ONE_OVERDUE}(?:; ${ONE_OVERDUE})* not applied onchain$`);
export function failedKind(f: { name: string; detail: string }): Failed["kind"] {
  // status-check.mjs cuts every detail to 200 characters: a cut detail may have lost a main-session token or keldrin's
  // own reasons after the last "(extended hours)", so it can never be a data flag (independent review, 18 Dec)
  if (f.detail.length >= DETAIL_CUT) return "system";
  if (f.name.toLowerCase() === "no nav feed unexpectedly stale" && EXT.test(f.detail)) return "data_flag";
  // An issuer that has not yet applied a declared corporate action onchain is an issuer delay, not keldrin failing:
  // keldrin is reporting it (Asset Check says corporate_action_overdue). Strict match: any other text fails closed.
  if (f.name.toLowerCase() === "no corporate action overdue" && OVERDUE.test(f.detail)) return "data_flag";
  return "system";
}
type Out = { status: number; body: unknown };

const METHOD = "Each run of keldrin's status check (every 6 hours: website, API freshness, MCP, agent guide, Investigations queue, live chain read, payment terms and data-integrity checks) as stored in keldrin.status_checks. A run counts only when it was completely stored (its last row says how many results came before it). A run fails if any check fails, including data checks such as a late corporate action, so this is stricter than classic uptime. A failed check is a data_flag (not a system failure) only when it is the NAV staleness check and every token it names is stale in US extended hours, or the corporate-action check and every item it names is a dated action the issuer has not yet applied onchain (an issuer delay that keldrin reports); summary.percent_system_passed counts runs whose only failures are data flags as passed, percent_all_passed does not. A gap longer than 8 hours between runs means checks did not run; it is listed, never filled in.";
const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
const hours = (a: string, b: string) => Number(((Date.parse(b) - Date.parse(a)) / 3_600_000).toFixed(1));

/** Group stored rows into complete runs (newest first) and count the runs that were only partly stored. */
export function groupRuns(rows: Row[]): { runs: Run[]; partial: number } {
  const by = new Map<string, Row[]>();
  for (const r of rows) by.set(r.run_id, [...(by.get(r.run_id) ?? []), r]);
  const runs: Run[] = [];
  let partial = 0;
  for (const [run_id, rs] of by) {
    const end = rs.filter((r) => r.name === RUN_STORED);
    const results = rs.filter((r) => r.name !== RUN_STORED);
    if (end.length !== 1 || Number(end[0].value) !== results.length) {
      partial++;
      continue;
    }
    const gh = /^gh-(\d{1,20})-\d{1,4}$/.exec(run_id);
    runs.push({
      run_id,
      checked_at: rs.map((r) => r.t).sort()[0],
      all_passed: results.every((r) => r.ok),
      system_passed: results.every((r) => r.ok || failedKind(r) === "data_flag"),
      checks: results.length,
      failed: results.filter((r) => !r.ok).map((r) => ({ name: r.name, detail: r.detail, kind: failedKind(r) })),
      log_url: gh ? REPO_RUNS + gh[1] : null,
    });
  }
  runs.sort((a, b) => (a.checked_at < b.checked_at ? 1 : a.checked_at > b.checked_at ? -1 : 0));
  return { runs, partial };
}

/** Stretches longer than NO_RUN_HOURS with no stored run: between runs, and from the last run to now. */
export function findGaps(runs: Run[], nowIso: string): { from: string; to: string | null; hours: number }[] {
  const gaps: { from: string; to: string | null; hours: number }[] = [];
  if (runs.length && hours(runs[0].checked_at, nowIso) > NO_RUN_HOURS) gaps.push({ from: runs[0].checked_at, to: null, hours: hours(runs[0].checked_at, nowIso) });
  for (let i = 0; i + 1 < runs.length; i++) {
    const h = hours(runs[i + 1].checked_at, runs[i].checked_at);
    if (h > NO_RUN_HOURS) gaps.push({ from: runs[i + 1].checked_at, to: runs[i].checked_at, hours: h });
  }
  return gaps;
}

export async function statusHistory(db: PGlite, now = new Date()): Promise<Out> {
  const nowIso = iso(now);
  const base = { window_days: HISTORY_WINDOW_DAYS, expected_every_hours: EXPECTED_EVERY_HOURS, no_run_after_hours: NO_RUN_HOURS, method: METHOD, as_of: nowIso };
  let rows: Row[];
  try {
    rows = (await db.query<Row>(
      // newest first, so a row limit can only ever drop the oldest runs; whole runs only: a run whose first row falls
      // before the window edge is left out entirely instead of being counted as partly stored
      `SELECT run_id, name, ok, detail, value::text AS value, to_char(checked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS t
         FROM status_checks WHERE kind = 'status' AND run_id IN (
           SELECT run_id FROM status_checks WHERE kind = 'status' GROUP BY run_id
           HAVING min(checked_at) > $1::timestamptz - make_interval(days => $2))
        ORDER BY checked_at DESC, id DESC LIMIT 10000`,
      [nowIso, HISTORY_WINDOW_DAYS],
    )).rows;
  } catch {
    return { status: 503, body: { error: { code: "UNAVAILABLE", message: "status history is unavailable right now; see /health" } } };
  }
  const { runs, partial } = groupRuns(rows);
  if (!runs.length) return { status: 200, body: { data: { state: "not_yet_measured", reason: "no completely stored status-check run in the window", runs: [], gaps: [], partial_runs: partial, summary: { runs: 0, runs_all_passed: 0, percent_all_passed: null, runs_system_passed: 0, percent_system_passed: null }, ...base } } };
  const last = runs[0];
  const age = hours(last.checked_at, nowIso);
  const passed = runs.filter((r) => r.all_passed).length;
  const sysPassed = runs.filter((r) => r.system_passed).length;
  const state = age > NO_RUN_HOURS ? "no_recent_run" : last.all_passed ? "all_passed" : last.system_passed ? "data_flag" : "failing";
  return {
    status: 200,
    body: {
      data: {
        state,
        last_run: last,
        last_run_age_hours: age,
        summary: { runs: runs.length, runs_all_passed: passed, percent_all_passed: Number(((passed / runs.length) * 100).toFixed(2)), runs_system_passed: sysPassed, percent_system_passed: Number(((sysPassed / runs.length) * 100).toFixed(2)), first_run: runs[runs.length - 1].checked_at, last_run: last.checked_at },
        runs,
        gaps: findGaps(runs, nowIso),
        partial_runs: partial,
        ...base,
      },
    },
  };
}

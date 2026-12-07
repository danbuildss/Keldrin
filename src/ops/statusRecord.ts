// Stores one status-check run (phase 3, founder-approved 2026-12-04) and runs the one check that needs history:
// no unexplained jump in the issued-token count. Called by scripts/status-record.ts in .github/workflows/status.yml.
// Only these two functions touch the table for writing (supabase/036); see the workflow for which login calls them.
export type Result = { name: string; ok: boolean; detail: string };
export type Run = { checked_at: string; results: Result[]; metrics: Record<string, number | undefined> };
type Db = { query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> };

/** Coinbase issues tokens over time, so a rise is normal; a fall (supply back to zero) or a large single-run rise
 *  is not, and needs a person to look. Thresholds are deliberately simple and documented in OPERATIONS.md. */
export const ISSUED_MAX_RISE = 10;
export function issuedJump(prev: number | null, cur: number | undefined): Result {
  const name = "issued count steady";
  if (!Number.isInteger(cur)) return { name, ok: false, detail: "issued count missing from this run" };
  if (prev === null) return { name, ok: true, detail: `${cur} issued (first stored value)` };
  if (cur! < prev) return { name, ok: false, detail: `issued count fell from ${prev} to ${cur}: check which tokens went back to zero supply` };
  if (cur! - prev > ISSUED_MAX_RISE) return { name, ok: false, detail: `issued count rose from ${prev} to ${cur} in one run (more than ${ISSUED_MAX_RISE}): check the new issuance is real` };
  return { name, ok: true, detail: `${prev} -> ${cur}` };
}

/** Confirmed corporate-action records only grow: a record leaves the served set only when its latest independent review
 *  is not CONFIRMED (for example the verifier's provider failed during the run). That must reach a person, not wait a
 *  day silently (independent review 2026-12-07). */
export function confirmedDrop(prev: number | null, cur: number | undefined): Result {
  const name = "confirmed records not dropped";
  if (!Number.isInteger(cur)) return { name, ok: false, detail: "confirmed record count missing from this run" };
  if (prev === null) return { name, ok: true, detail: `${cur} confirmed (first stored value)` };
  if (cur! < prev) return { name, ok: false, detail: `confirmed corporate-action records fell from ${prev} to ${cur}: a record's latest independent review is not CONFIRMED (see the robot run log)` };
  return { name, ok: true, detail: `${prev} -> ${cur}` };
}

export const METRIC_FOR: Record<string, string> = { "coverage adds up": "assets_issued", "external 5xx under 0.5%": "external_5xx_share", "corporate-action timing adds up": "records_confirmed" };

/** Written last in every run, with the number of results stored before it. Uptime counts a run only when this row is
 *  present and the count matches, so a run whose storage stopped halfway (hourly cap, database error) never counts as
 *  passed (independent review 2026-12-04). */
export const RUN_STORED = "run stored";
/** Returns every stored result, including the jump check. Throws only on a database error. */
export async function recordRun(db: Db, runId: string, kind: "status" | "weekly", run: Run): Promise<Result[]> {
  const out = [...run.results];
  if (kind === "status") {
    const prev = (await db.query<{ v: string | null }>("SELECT status_check_last_value($1, $2) AS v", ["coverage adds up", runId])).rows[0]?.v;
    out.push(issuedJump(prev == null ? null : Number(prev), run.metrics.assets_issued));
    const prevC = (await db.query<{ v: string | null }>("SELECT status_check_last_value($1, $2) AS v", ["corporate-action timing adds up", runId])).rows[0]?.v;
    out.push(confirmedDrop(prevC == null ? null : Number(prevC), run.metrics.records_confirmed));
  }
  for (const r of out) {
    const m = METRIC_FOR[r.name];
    const v = m && Number.isFinite(run.metrics[m]) ? run.metrics[m] : null;
    await db.query("SELECT status_check_record($1, $2, $3, $4, $5, $6) AS n", [runId, kind, r.name, r.ok, r.detail ?? "", v]);
  }
  await db.query("SELECT status_check_record($1, $2, $3, $4, $5, $6) AS n", [runId, kind, RUN_STORED, true, `${out.length} results stored`, out.length]);
  return out;
}

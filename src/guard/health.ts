// Guard health for keldrin's own 6-hourly status check (G2 plan, founder-approved 2026-12-29). Guard is a private beta,
// so this is not on the public /health: it is served at /v1/internal/guard-health to keldrin's own checks only
// (KELDRIN_INTERNAL_KEY). Counts and times only; no account data.
import type { PGlite } from "@electric-sql/pglite";
import { GUARD_SQL } from "./sql.ts";

/** Guard runs every 5 min (15 off hours): two missed off-hours runs plus scheduler slack. */
export const GUARD_MAX_MIN = 40;

export async function guardHealth(db: PGlite, now = new Date()) {
  const last = (await db.query<{ finished_at: string | null }>(
    `SELECT to_char(finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS finished_at FROM runs WHERE kind = 'guard' ORDER BY started_at DESC LIMIT 1`)).rows[0];
  const raw = (await db.query<{ r: unknown }>(GUARD_SQL.test_hook_summary).catch(() => ({ rows: [] as { r: unknown }[] }))).rows[0]?.r;
  const hook = (typeof raw === "string" ? JSON.parse(raw) : raw) as Record<string, unknown> | null | undefined;
  const age = last?.finished_at ? Math.round((now.getTime() - Date.parse(last.finished_at)) / 60_000) : null;
  return {
    state: !last ? "not_started" : age !== null && age <= GUARD_MAX_MIN ? "ok" : "stale",
    last_run_at: last?.finished_at ?? null, age_min: age, stale_after_min: GUARD_MAX_MIN,
    test_hook: hook ? { received_6h: Number(hook.received_6h) || 0, bad_signature_6h: Number(hook.bad_signature_6h) || 0 } : null,
  };
}

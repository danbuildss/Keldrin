// /health data age (freshness plan, founder-approved 2026-12-18). Before this, /health said "ok" whenever the last
// nightly run succeeded, however old the data; on 16 Dec it said ok for ~8 hours while ten ETF tokens showed as not
// issued. Now it reports how old each part is, and status is "degraded" (with the reasons) when:
//   - the nightly run did not end ok, or ended more than NIGHTLY_MAX_H ago;
//   - the 15-minute issuance watch has run at least once, but none ended ok within WATCH_MAX_MIN;
//   - the same for the source comparison and (market label plan 2026-12-19, roadmap v4 "price-check alarm") the usable
//     DEX price check, which run inside the same job. Without an ok price check for 2 h every token reads "unknown"
//     (fail-safe), so before this alarm nobody would have noticed it had stopped.
// Until the watch's first run it is reported as not_started (no degrade), so merging the code before its schedule
// exists does not raise a false alarm. NAV age is reported only: Chainlink publishes NAV on its own rhythm, and live
// NAV reads are judged per request by market-context.
import type { PGlite } from "@electric-sql/pglite";

export const WATCH_MAX_MIN = 60;
export const NIGHTLY_MAX_H = 30;
type Row = { finished_at: string | null; outcome: string | null };

export async function freshness(db: PGlite, now = new Date()) {
  const iso = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
  const [nightly, watchLast, watchOk, nav, cmpLast, cmpOk, dexLast, dexOk] = await Promise.all([
    db.query<Row>(`SELECT ${iso("finished_at")} AS finished_at, outcome FROM runs WHERE kind = 'discover' ORDER BY started_at DESC LIMIT 1`),
    db.query<Row>(`SELECT ${iso("finished_at")} AS finished_at, outcome FROM runs WHERE kind = 'issuance_watch' ORDER BY started_at DESC LIMIT 1`),
    db.query<Row>(`SELECT ${iso("finished_at")} AS finished_at, outcome FROM runs WHERE kind = 'issuance_watch' AND outcome = 'ok' ORDER BY started_at DESC LIMIT 1`),
    // one indexed lookup per feed (nav_rounds_feed_time), not a scan of every round
    db.query<{ at: string | null }>(`SELECT ${iso("max(m)")} AS at FROM (SELECT (SELECT max(r.updated_at) FROM nav_rounds r WHERE r.feed_address = f.feed_address) AS m FROM nav_feeds f) x`).catch(() => ({ rows: [{ at: null }] })),
    // the source comparison (comparison plan 2026-12-18) runs inside the same 15-minute job
    db.query<Row>(`SELECT ${iso("finished_at")} AS finished_at, outcome FROM runs WHERE kind = 'comparison' ORDER BY started_at DESC LIMIT 1`),
    db.query<Row>(`SELECT ${iso("finished_at")} AS finished_at, outcome FROM runs WHERE kind = 'comparison' AND outcome = 'ok' ORDER BY started_at DESC LIMIT 1`),
    db.query<Row>(`SELECT ${iso("finished_at")} AS finished_at, outcome FROM runs WHERE kind = 'dex_scan' ORDER BY started_at DESC LIMIT 1`),
    db.query<Row>(`SELECT ${iso("finished_at")} AS finished_at, outcome FROM runs WHERE kind = 'dex_scan' AND outcome = 'ok' ORDER BY started_at DESC LIMIT 1`),
  ]);
  const ageMin = (t: string | null | undefined) => (t ? Math.round((now.getTime() - Date.parse(t)) / 60_000) : null);
  const n = nightly.rows[0], wl = watchLast.rows[0], wo = watchOk.rows[0];
  const reasons: string[] = [];
  const nAge = ageMin(n?.finished_at);
  if (!n) reasons.push("no nightly run stored");
  else if (n.outcome !== "ok") reasons.push(`last nightly run ended ${n.outcome ?? "without an outcome"}`);
  if (n && !(nAge !== null && nAge <= NIGHTLY_MAX_H * 60)) reasons.push(`nightly run older than ${NIGHTLY_MAX_H} h`);
  const wAge = ageMin(wo?.finished_at);
  const watchState = !wl ? "not_started" : wAge !== null && wAge <= WATCH_MAX_MIN ? "ok" : "stale";
  if (watchState === "stale") reasons.push(`issuance not checked for over ${WATCH_MAX_MIN} min (last ok watch: ${wo?.finished_at ?? "none"}; last attempt ${wl!.finished_at ?? "unfinished"}, ${wl!.outcome ?? "no outcome"})`);
  const cl = cmpLast.rows[0], co = cmpOk.rows[0];
  const cAge = ageMin(co?.finished_at);
  const cmpState = !cl ? "not_started" : cAge !== null && cAge <= WATCH_MAX_MIN ? "ok" : "stale";
  if (cmpState === "stale") reasons.push(`sources not compared for over ${WATCH_MAX_MIN} min (last ok comparison: ${co?.finished_at ?? "none"}; last attempt ${cl!.finished_at ?? "unfinished"}, ${cl!.outcome ?? "no outcome"})`);
  const dl = dexLast.rows[0], dk = dexOk.rows[0];
  const dAge = ageMin(dk?.finished_at);
  const dexState = !dl ? "not_started" : dAge !== null && dAge <= WATCH_MAX_MIN ? "ok" : "stale";
  if (dexState === "stale") reasons.push(`DEX prices not checked for over ${WATCH_MAX_MIN} min; usable-price flags go unknown after 2 h (last ok check: ${dk?.finished_at ?? "none"}; last attempt ${dl!.finished_at ?? "unfinished"}, ${dl!.outcome ?? "no outcome"})`);
  return {
    status: reasons.length ? "degraded" as const : "ok" as const,
    degraded_reasons: reasons,
    freshness: {
      issuance: { state: watchState, checked_at: wo?.finished_at ?? null, age_min: wAge, last_attempt_outcome: wl?.outcome ?? null, every_min: 15, degraded_after_min: WATCH_MAX_MIN },
      comparison: { state: cmpState, compared_at: co?.finished_at ?? null, age_min: cAge, last_attempt_outcome: cl?.outcome ?? null, every_min: 15, degraded_after_min: WATCH_MAX_MIN },
      dex_price_check: { state: dexState, checked_at: dk?.finished_at ?? null, age_min: dAge, last_attempt_outcome: dl?.outcome ?? null, every_min: 15, degraded_after_min: WATCH_MAX_MIN },
      nightly: { finished_at: n?.finished_at ?? null, age_h: nAge === null ? null : Math.round(nAge / 6) / 10, outcome: n?.outcome ?? null, degraded_after_h: NIGHTLY_MAX_H },
      nav_history: { latest_round_at: nav.rows[0]?.at ?? null, age_h: ageMin(nav.rows[0]?.at) === null ? null : Math.round(ageMin(nav.rows[0]?.at)! / 6) / 10, note: "reported only: Chainlink publishes NAV on its own rhythm; live NAV is read per request (market-context)" },
    },
  };
}

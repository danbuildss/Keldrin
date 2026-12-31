// GET /v1/analytics (phase 3, founder-approved 2026-12-04: "one combined read-only endpoint"). One dated object for
// the public /analytics page and for agents, assembled from the same functions that serve /v1/stats, /health,
// /v1/overview, /v1/events, /v1/assets and /v1/stockid/stats, plus the stored status checks (uptime).
// Rules from the founder's spec: a section whose source fails is null with an `unavailable_reason`, never 0; small
// numbers are shown as they are; requests and hashed network addresses are never called users. No token section.
import type { PGlite } from "@electric-sql/pglite";
import { coverageMap } from "./coverage.ts";
import { listEvents } from "./events.ts";
import { confirmedClientNames, stats } from "./stats.ts";
import { usageTeams } from "./usage.ts";
import { RUN_STORED } from "../ops/statusRecord.ts";

type J = Record<string, unknown>;
type Out = { status: number; body: unknown };
export const UPTIME_WINDOW_DAYS = 30;
export const ISSUED_NOTE = "Coinbase issues new tokens over time. The issued count rose from 138 (29 Nov 2026) to 173 on 30 Nov, when 35 newly minted tokens were picked up (docs/research/SHARED_INVENTORY_0x37c6.md), and to 236 by 3 Dec; the 173 to 236 rise is not yet broken down token by token here.";
/** Same grace as the status check (scripts/status-check.mjs): the robot runs once a day, so an action applied on its payable date is seen that night. */
export const OVERDUE_GRACE_DAYS = 1;

const section = async <T>(fn: () => Promise<T>): Promise<{ v: T | null; reason?: string }> => {
  try {
    return { v: await fn() };
  } catch (e) {
    return { v: null, reason: String((e as Error)?.message ?? e).slice(0, 120) || "unavailable" };
  }
};
const withReason = <T extends J>(s: { v: T | null; reason?: string }, unavailable: string): T | { value: null; unavailable_reason: string } =>
  s.v ?? { value: null, unavailable_reason: s.reason ? `${unavailable} (${s.reason})` : unavailable };

/** "(not found)" is read from the top-10 route list; when it is not in that list the count is unknown, never 0. */
function notFound(top: unknown): { not_found_requests: number | null; not_found_unavailable_reason?: string } {
  const hit = (Array.isArray(top) ? (top as { route: string; requests: number }[]) : []).find((r) => r.route === "(not found)");
  return hit ? { not_found_requests: hit.requests } : { not_found_requests: null, not_found_unavailable_reason: "not in the top 10 routes of /v1/stats this window, so the exact count is not published" };
}

/** Share of status-check runs (every 6 h) where every check passed, over the last 30 days. */
export async function uptime(db: PGlite, nowIso = new Date().toISOString()): Promise<J> {
  const base = { window_days: UPTIME_WINDOW_DAYS, label: "all checks passed", method: "Not classic uptime: a run fails if any check fails, including data-integrity checks such as an issuer applying a corporate action late or the 7-day external 5xx share. Share of keldrin's own status-check runs (every 6 hours: site, API freshness, MCP, agent guide, live chain read, payment terms, data-integrity checks) in which every check passed. Stored in keldrin.status_checks since phase 3. A run that did not happen, or was only partly stored, is not counted." };
  let rows: { runs: number; ok_runs: number; first: string | null; last: string | null }[];
  try {
    rows = (await db.query<{ runs: number; ok_runs: number; first: string | null; last: string | null }>(
      `SELECT count(*)::int AS runs, count(*) FILTER (WHERE all_ok)::int AS ok_runs,
              to_char(min(t) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS first, to_char(max(t) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last
       FROM (SELECT run_id, bool_and(ok) AS all_ok, min(checked_at) AS t FROM status_checks
             WHERE kind = 'status' AND checked_at > $1::timestamptz - make_interval(days => $2) GROUP BY run_id
             -- only completely stored runs: the last row says how many results came before it
             HAVING count(*) FILTER (WHERE name = $3) = 1 AND max(value) FILTER (WHERE name = $3) = count(*) - 1) r`,
      [nowIso, UPTIME_WINDOW_DAYS, RUN_STORED],
    )).rows;
  } catch {
    return { value: null, status: "not_yet_measured", reason: "status-check storage is not set up yet", ...base };
  }
  const r = rows[0];
  if (!r || r.runs === 0) return { value: null, status: "not_yet_measured", reason: "no stored status-check runs in the window yet", ...base };
  return { value: Number(((r.ok_runs / r.runs) * 100).toFixed(2)), unit: "percent", status: "measured", runs: r.runs, runs_all_passed: r.ok_runs, first_run: r.first, last_run: r.last, ...base };
}

/** The latest weekly verification run (kind 'weekly' in status_checks): each re-check with its result, as stored. */
export async function weeklyVerification(db: PGlite): Promise<J> {
  const base = { schedule: "Mondays 06:17 UTC (.github/workflows/weekly-verify.yml), or by hand", method: "verify-nav / verify-dex on 3 rotating stocks against Base's public RPC, every linked SEC filing re-opened and its quoted clause searched, every roadmap proof link opened." };
  let rows: { run_id: string; name: string; ok: boolean; detail: string; checked_at: string }[];
  try {
    rows = (await db.query<{ run_id: string; name: string; ok: boolean; detail: string; checked_at: string }>(
      `SELECT run_id, name, ok, detail, to_char(checked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS checked_at FROM status_checks
        WHERE kind = 'weekly' AND run_id = (SELECT run_id FROM status_checks WHERE kind = 'weekly' AND name = $1 ORDER BY checked_at DESC, id DESC LIMIT 1) AND name <> $1 ORDER BY id`,
      [RUN_STORED],
    )).rows;
  } catch {
    return { value: null, status: "not_yet_measured", reason: "status-check storage is not set up yet", ...base };
  }
  if (!rows.length) return { value: null, status: "not_yet_measured", reason: "no completely stored weekly run yet", ...base };
  return { status: "measured", run_id: rows[0].run_id, checked_at: rows[0].checked_at, all_passed: rows.every((r) => r.ok), checks: rows.map((r) => ({ name: r.name, ok: r.ok, detail: r.detail })), ...base };
}

export async function analytics(db: PGlite, getOverview: () => Promise<Out>, now = new Date()): Promise<Out> {
  const [st, ev, ov, cov, sid, up, wk, tm] = await Promise.all([
    section(async () => {
      const s = await stats(db);
      if (s.status !== 200) throw new Error(`stats HTTP ${s.status}`);
      return (s.body as { data: J }).data;
    }),
    section(() => listEvents(db, {})),
    section(async () => {
      const o = await getOverview();
      if (o.status !== 200) throw new Error(`overview HTTP ${o.status}`);
      return o.body as { data: { market: J; stocks: { symbol: string; staleness?: { state?: string; extended?: { state?: string } } }[] }; meta?: J };
    }),
    section(async () => {
      const m = await coverageMap(db);
      if (!m) throw new Error("coverage records unavailable");
      const n = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM assets")).rows[0].n;
      const levels: Record<string, number> = { full: 0, market: 0, identity: 0, unverified: 0, unknown: 0 };
      for (const c of m.values()) levels[c.coverage_level] = (levels[c.coverage_level] ?? 0) + 1;
      levels.unknown += Math.max(0, n - m.size); // tokens without a coverage row
      return levels;
    }),
    section(async () => {
      const r = (await db.query<{ s: J | string }>("SELECT stockid_stats() AS s")).rows[0]?.s;
      return (typeof r === "string" ? JSON.parse(r) : r) as J;
    }),
    section(() => uptime(db, now.toISOString())),
    section(() => weeklyVerification(db)),
    // usage truth (founder yes 2026-12-29): only the count of confirmed teams active 2 finished weeks in a row; no names
    section(async () => {
      const t = await usageTeams(db as never, 2, confirmedClientNames(), false); // headline only: skips the funnel
      const w = (t?.weeks as J[] | undefined)?.find((x) => !x.in_progress);
      if (!t || !w || typeof w.confirmed_active_two_weeks !== "number") throw new Error("not measured yet");
      return { value: w.confirmed_active_two_weeks as number, week_start: w.week_start, rule: "Teams that confirmed in writing and got 3+ real data answers on 2+ different days in each of the last two finished UTC weeks (Monday to Sunday).", source: "keldrin's private request log (usage_teams)", note: "A count only; no names. Self-declared names that are not confirmed are never added in." };
    }),
  ]);
  const d = st.v as J | null;
  const u = (d?.usage ?? null) as J | null;

  // corporate actions: the four timing statuses of applied events, from /v1/events
  let ca: J | { value: null; unavailable_reason: string };
  if (ev.v && d) {
    const applied = ev.v.filter((e) => e.adjusted_at);
    const by = (s: string) => applied.filter((e) => e.status === s);
    const cut = new Date(now.getTime() + 30 * 864e5).toISOString().slice(0, 10);
    const graceCut = new Date(now.getTime() - OVERDUE_GRACE_DAYS * 864e5).toISOString().slice(0, 10);
    ca = {
      confirmed_records: d.corporate_action_records_confirmed,
      applied_on_payable_date: by("verified_matched").length,
      late: by("late").length,
      applied_no_dated_declaration: by("confirmed_onchain").length,
      upcoming_30d: ev.v.filter((e) => !e.adjusted_at && e.status === "predicted" && !!e.expected_adjustment_date && e.expected_adjustment_date <= cut).length,
      announced_no_date: ev.v.filter((e) => !e.adjusted_at && e.status === "predicted" && !e.expected_adjustment_date).length,
      overdue_not_applied: ev.v.filter((e) => !e.adjusted_at && (e.status === "late" || (e.payable_date && e.payable_date < graceCut))).length,
      overdue_grace_days: OVERDUE_GRACE_DAYS,
      amount_does_not_fit: applied.filter((e) => (e as J & { amount_check?: { result?: string } }).amount_check?.result === "does_not_fit").length,
      late_items: by("late").map((e) => ({ ticker: e.ticker, event_type: e.event_type, payable_date: e.payable_date, adjusted_at: e.adjusted_at, onchain_tx: e.onchain_tx ?? null })),
      source: "/v1/events",
      note: "applied_on_payable_date is a timing match; amount_does_not_fit counts applied dividends whose multiplier change does not fit the declared amount at the NAV (see amount_check on each event).",
    };
  } else ca = { value: null, unavailable_reason: `corporate-action records unavailable right now${ev.reason ? ` (${ev.reason})` : ""}` };

  // freshness: staleness states from the cached overview (regular-session and extended-hours rhythms)
  let fresh: J | { value: null; unavailable_reason: string };
  if (ov.v) {
    const counts: Record<string, number> = { fresh: 0, expected_closed: 0, unexpectedly_stale: 0, unknown: 0 };
    const ext: Record<string, number> = {};
    for (const s of ov.v.data.stocks ?? []) {
      const k = s.staleness?.state ?? "unknown";
      counts[k] = (counts[k] ?? 0) + 1;
      const x = s.staleness?.extended?.state ?? "unknown";
      ext[x] = (ext[x] ?? 0) + 1;
    }
    const m = ov.v.data.market ?? {};
    fresh = {
      nav_staleness_counts: counts,
      nav_extended_staleness_counts: ext,
      session: { session: m.session, extended_session: m.extended_session ?? null, overnight_session: m.overnight_session ?? null, calendar_version: m.calendar_version, ny_date: m.ny_date, ny_time: m.ny_time },
      overview_as_of: ov.v.meta?.as_of ?? ov.v.meta?.built_at ?? null,
      source: "/v1/overview",
    };
  } else fresh = { value: null, unavailable_reason: `NAV freshness unavailable right now${ov.reason ? ` (${ov.reason})` : ""}` };

  const tracked = d?.assets_tracked as number | undefined, issued = d?.assets_issued as number | null | undefined, notIssued = d?.assets_registered_not_issued as number | null | undefined;
  const invariants = [
    { id: "coverage_sum", rule: "issued + registered_not_issued = tracked", pass: Number.isInteger(issued) && Number.isInteger(notIssued) ? issued! + notIssued! === tracked : null },
    { id: "ca_timing_sum", rule: "applied_on_payable_date + late + applied_no_dated_declaration = confirmed_records", pass: "confirmed_records" in ca ? (ca.applied_on_payable_date as number) + (ca.late as number) + (ca.applied_no_dated_declaration as number) === ca.confirmed_records : null },
  ];
  const pay = (d?.x402_payments ?? null) as J | null;
  return {
    status: d || ev.v || ov.v ? 200 : 503,
    body: {
      data: {
        coverage: d
          ? { tracked: { value: tracked, source: "/v1/stats#assets_tracked" }, issued: { value: issued ?? null, source: "/v1/stats#assets_issued", note: ISSUED_NOTE }, registered_not_issued: { value: notIssued ?? null, source: "/v1/stats#assets_registered_not_issued" }, levels: withReason(cov as never, "coverage levels unavailable right now") }
          : { value: null, unavailable_reason: `counts unavailable right now${st.reason ? ` (${st.reason})` : ""}` },
        verified_data: d ? { nav_feeds: d.nav_feeds, nav_rounds_indexed: d.nav_rounds_indexed, dex_pools_verified: d.dex_pools_verified, research_runs: d.research_runs, source: "/v1/stats" } : { value: null, unavailable_reason: "counts unavailable right now" },
        corporate_actions: ca,
        freshness: fresh,
        uptime: up.v ?? { value: null, status: "not_yet_measured", reason: up.reason },
        weekly_verification: wk.v ?? { value: null, status: "not_yet_measured", reason: wk.reason },
        usage: u
          ? { window_days: u.window_days, all_time: u.all_time ?? null, requests_external: u.requests_external, external_clients_approx: u.external_clients_approx, returning_external_clients_approx: u.returning_external_clients_approx, external_mcp_tool_calls: u.external_mcp_tool_calls, external_client_errors: u.external_client_errors, external_errors: u.external_errors, teams_active_two_weeks_confirmed: tm.v ?? { value: null, unavailable_reason: tm.reason ?? "not measured yet" }, ...notFound(u.top_routes), since: u.since, source: "/v1/stats#usage", note: "Requests and hashed network addresses, not people. Answers served from the CDN cache are not counted." }
          : { value: null, unavailable_reason: "usage log unavailable right now" },
        payments: pay ? { x402_payments: pay.payments, internal_test_payments: pay.internal_test_payments, external_payments: pay.external_payments, external_paying_wallets: pay.external_paying_wallets, counted_at: pay.counted_at, source: "/v1/stats#x402_payments", note: "Payments from keldrin's own wallets are internal tests, not revenue." } : { value: null, unavailable_reason: String(d?.x402_payments_unavailable_reason ?? "payment records unavailable right now") },
        integrations: d ? { confirmed_external_integrations: (d.confirmed_external_integrations as unknown[]).length, source: "/v1/stats#confirmed_external_integrations", note: "Counted only when the other team confirms in writing." } : { value: null, unavailable_reason: "counts unavailable right now" },
        stockid: sid.v ? { cards_generated: sid.v.cards_generated ?? null, share_clicks: sid.v.share_clicks ?? null, downloads: sid.v.downloads ?? null, page_views: sid.v.page_views ?? null, since: sid.v.since ?? null, source: "/v1/stockid/stats", note: "Includes team testing. Share clicks are button clicks, not confirmed posts." } : { value: null, unavailable_reason: `Stock ID counters unavailable right now${sid.reason ? ` (${sid.reason})` : ""}` },
        checks: { invariants },
      },
      meta: {
        as_of: now.toISOString(),
        schema_version: "analytics-1",
        sources: { stats: "/v1/stats", events: "/v1/events", overview: "/v1/overview", stockid: "/v1/stockid/stats", health: "/health" },
        note: "Facts with provenance, not investment advice. A failed source is null with unavailable_reason, never 0.",
      },
    },
  };
}

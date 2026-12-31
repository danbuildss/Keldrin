// GET /v1/internal/inbox (founder-approved 2026-12-15: "build"). The private Founder inbox behind /admin: what is waiting
// for the founder and the numbers that are not public. Served only with the admin key (KELDRIN_ADMIN_TOKEN), never
// cached. Show-only: nothing here publishes, approves or changes anything.
//   waiting   — report editions not yet published, each with its hook title options and private preview path
//   editions  — the latest editions and whether each is published
//   status    — the latest stored status-check run (state, failed checks)
//   campaigns — partner campaign totals from stockid_campaign_summary(): counts only, never a wallet address
//   usage     — the last 7 days of the private usage summary (the full view stays on /usage)
// A part that cannot be read is null with a reason; the other parts still answer.
import type { PGlite } from "@electric-sql/pglite";
import { hookTitles } from "./research.ts";
import { episodes } from "./comparisons.ts";
import { statusHistory } from "./statusHistory.ts";
import { usageSummary } from "./usage.ts";

type J = any;
const EDITIONS = 12;
const ts = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

async function part<T>(f: () => Promise<T>): Promise<{ ok: true; v: T } | { ok: false; reason: string }> {
  try {
    return { ok: true, v: await f() };
  } catch (e) {
    return { ok: false, reason: /does not exist/i.test(String((e as Error)?.message)) ? "not set up yet (one database step)" : "unavailable right now" };
  }
}

export async function inbox(db: PGlite, now = new Date()): Promise<{ status: number; body: unknown }> {
  const eds = await part(async () => (await db.query<J>(
    `SELECT w.report_id, ${ts("w.period_start")} AS period_start, ${ts("w.period_end")} AS period_end, ${ts("w.generated_at")} AS generated_at,
            w.payload, p.title, ${ts("p.published_at")} AS published_at, v.token
       FROM weekly_reports w LEFT JOIN report_publications p ON p.report_id = w.report_id LEFT JOIN report_previews v ON v.report_id = w.report_id
      ORDER BY w.report_id DESC LIMIT ${EDITIONS}`)).rows);
  // skipped drafts (founder 2026-12-23): read apart, so a database without the table yet still shows every edition
  const sk = await part(async () => new Map((await db.query<J>(`SELECT report_id, ${ts("skipped_at")} AS skipped_at FROM report_skips`)).rows.map((r: J) => [r.report_id, r.skipped_at])));
  const skipped = sk.ok ? sk.v : new Map();
  // keldrin Investigations (2026-12-24): reports waiting for the founder's review (count only; the queue is its own section)
  const iv = await part(async () => Number((await db.query<J>("SELECT count(*)::int AS n FROM investigations i WHERE (SELECT status FROM investigation_events e WHERE e.investigation_id = i.id AND e.status IS NOT NULL ORDER BY e.id DESC LIMIT 1) = 'submitted'")).rows[0]?.n ?? 0));
  const investigationsWaiting = iv.ok ? iv.v : 0;
  const st = await part(async () => statusHistory(db, now));
  const cs = await part(async () => {
    const r = (await db.query<{ s: J }>("SELECT stockid_campaign_summary() AS s")).rows[0]?.s;
    return typeof r === "string" ? JSON.parse(r) : (r ?? []);
  });
  const us = await usageSummary(db as never, 7, false);
  // admin Overview (founder-approved design, 2026-12-31): busiest routes and self-declared client tags for the Channels table
  const ud = await usageSummary(db as never, 7, true);
  // comparison plan (2026-12-18): open disagreements and those that ended in the last 48 h, lasting ones first
  const cmp = await part(async () => episodes(db, 2, now));
  // freshness plan (2026-12-18): what changed on Base in the last 48 h, so the founder can post first
  const iss = await part(async () => (await db.query<J>(
    `SELECT symbol, contract_address, kind, total_supply_raw::text AS total_supply_raw, identity_state, observed_block::text AS observed_block, ${ts("detected_at")} AS detected_at
       FROM issuance_events WHERE detected_at > $1 ORDER BY detected_at DESC, id DESC LIMIT 200`, [new Date(now.getTime() - 48 * 3_600_000).toISOString()])).rows);

  const editions = eds.ok ? eds.v.map((r: J) => {
    let options: string[] = [];
    if (r.published_at === null) {
      try { options = hookTitles((typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload) ?? {}); } catch { options = []; } // one bad payload never blanks the inbox
    }
    const skipped_at = r.published_at === null ? (skipped.get(r.report_id) ?? null) : null; // publishing wins over a skip
    return {
      report_id: r.report_id, period_start: r.period_start, period_end: r.period_end, generated_at: r.generated_at,
      published: r.published_at !== null, published_at: r.published_at, skipped: skipped_at !== null, skipped_at, title: r.title ?? null,
      title_options: options,
      preview_path: r.published_at === null && r.token ? `/research/preview/${r.token}` : null,
      public_path: r.published_at !== null ? `/research/${r.report_id}` : null,
      approve_with: r.published_at === null ? `publish edition ${r.report_id}` : null,
      skip_with: r.published_at === null && skipped_at === null ? `skip edition ${r.report_id}` : null,
    };
  }) : null;
  const sd = st.ok && st.v.status === 200 ? (st.v.body as J).data : null;
  const status = sd ? { state: sd.state, last_run: sd.last_run?.checked_at ?? null, last_run_age_hours: sd.last_run_age_hours ?? null, failed: sd.last_run?.failed ?? [], log_url: sd.last_run?.log_url ?? null, percent_all_passed_30d: sd.summary?.percent_all_passed ?? null } : null;
  const waiting = editions ? editions.filter((e: J) => !e.published && !e.skipped) : [];
  return {
    status: 200,
    body: {
      data: {
        waiting_count: waiting.length + (status && status.state !== "all_passed" ? 1 : 0) + (investigationsWaiting > 0 ? 1 : 0),
        investigations_waiting: investigationsWaiting,
        waiting,
        editions,
        editions_reason: eds.ok ? null : eds.reason,
        status,
        status_reason: status ? null : "status history unavailable right now",
        campaigns: cs.ok ? cs.v : null,
        campaigns_reason: cs.ok ? null : cs.reason,
        campaigns_note: "Counts only. Real checks exclude the partner's test calls. Spending, not revenue or customers.",
        usage_7d: us ? { requests_external: us.requests_external, external_clients_approx: us.external_clients_approx, returning_external_clients_approx: us.returning_external_clients_approx, external_mcp_tool_calls: us.external_mcp_tool_calls, external_errors: us.external_errors } : null,
        usage_reason: us ? null : "usage log unavailable",
        usage_top_routes: Array.isArray(us?.top_routes) ? us.top_routes : null,
        usage_named_clients: Array.isArray(ud?.named_clients) ? (ud.named_clients as unknown[]).slice(0, 200) : null,
        usage_named_note: "Names come from x-keldrin-client or ?client=; anyone can send any name, so a tagged count is a claim, not a confirmed user.",
        disagreements_48h: cmp.ok ? cmp.v : null,
        disagreements_reason: cmp.ok ? null : cmp.reason,
        disagreements_note: "Where Coinbase's list, the chain, Chainlink and keldrin's own records disagree (checked every 15 minutes). Lasting = over 60 minutes. Check the values at the source before posting; never say a source is wrong, say they disagree.",
        issuance_48h: iss.ok ? iss.v : null,
        issuance_reason: iss.ok ? null : iss.reason,
        issuance_note: "Seen by keldrin's 15-minute watch or nightly run, after the full identity check. Re-check numbers at the source on the day before posting.",
      },
      meta: { as_of: now.toISOString().replace(/\.\d{3}Z$/, "Z"), private: true },
    },
  };
}

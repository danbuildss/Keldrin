// GET /v1/comparisons (comparison plan, founder-approved 2026-12-18): disagreements between Coinbase's list, the Base
// chain, Chainlink's verified NAV feeds and keldrin's own stored records, as keldrin logged them every 15 minutes.
// Each item is one episode: when it opened, when it ended (null = still open), how long, and each source's value at
// the start. "lasting" = open at least 60 minutes. Facts with values, never a statement that one source is wrong.
import type { PGlite } from "@electric-sql/pglite";
import { TOLERANCES } from "../pipeline/compare.ts";

type Out = { status: number; body: unknown };
type Ev = { id: string; contract_address: string; symbol: string; field: string; sources: string; event: string; values: unknown; observed_block: string; detected_at: string };
export const COMPARISON_NOTE = "keldrin compares Coinbase's tokenized-stock list, the Base chain, Chainlink's verified NAV feeds and its own stored records every 15 minutes. Each item is one disagreement: values from each source when it opened, and when the sources agreed again (ended_at null = still open). lasting = open at least 60 minutes; brief ones are often a source catching up (for example a list snapshot during a mint). A disagreement is a fact about the sources, not a statement that one of them is wrong, and not a trading signal.";
const FIELDS = ["supply", "multiplier", "symbol", "decimals", "isin", "nav", "keldrin_issued", "keldrin_multiplier"];

export async function episodes(db: PGlite, days: number, now = new Date()) {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString();
  const cols = `id::text, contract_address, symbol, field, sources, event, "values", observed_block::text, to_char(detected_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS detected_at`;
  // (a) every event inside the window, newest kept if over the cap; (b) the opening row of each episode that was
  // already open when the window began (its key's last row before the window is "opened"). Independent review
  // 2026-12-18: an earlier version read the whole log on every request.
  const inWindow = (await db.query<Ev>(`SELECT ${cols} FROM source_disagreements WHERE detected_at > $1 ORDER BY id DESC LIMIT 20000`, [since])).rows;
  const spanning = (await db.query<Ev>(
    `SELECT ${cols} FROM source_disagreements d WHERE d.detected_at <= $1 AND d.event = 'opened'
        AND d.id = (SELECT max(z.id) FROM source_disagreements z WHERE lower(z.contract_address) = lower(d.contract_address) AND z.field = d.field AND z.detected_at <= $1)`, [since])).rows;
  const rows = [...spanning, ...inWindow].sort((x, y) => Number(x.id) - Number(y.id));
  const open = new Map<string, Record<string, unknown>>();
  const out: Record<string, unknown>[] = [];
  for (const r of rows) {
    const k = `${r.contract_address.toLowerCase()}|${r.field}`;
    if (r.event === "opened") {
      const ep = { symbol: r.symbol, contract_address: r.contract_address, field: r.field, sources: r.sources, opened_at: r.detected_at, opened_block: r.observed_block, ended_at: null as string | null, ended_block: null as string | null, values_at_open: typeof r.values === "string" ? JSON.parse(r.values) : r.values };
      open.set(k, ep); out.push(ep);
    } else {
      const ep = open.get(k);
      if (ep) { ep.ended_at = r.detected_at; ep.ended_block = r.observed_block; open.delete(k); }
    }
  }
  const nowMs = now.getTime();
  return out
    .map((e) => { const min = Math.round(((e.ended_at ? Date.parse(e.ended_at as string) : nowMs) - Date.parse(e.opened_at as string)) / 60_000); return { ...e, open: e.ended_at === null, duration_min: min, lasting: min >= TOLERANCES.lasting_after_min }; })
    .filter((e) => e.open || Date.parse(e.ended_at as string) > Date.parse(since))
    .sort((a, b) => Number(b.open) - Number(a.open) || Number(b.lasting) - Number(a.lasting) || Date.parse(b.opened_at as string) - Date.parse(a.opened_at as string));
}

export async function comparisons(db: PGlite, q: { contract: string | null; field: string | null; state: string | null; days: string | null }, now = new Date()): Promise<Out> {
  const bad = (code: string, message: string) => ({ status: 400, body: { error: { code, message, hint: "see /openapi.json#/paths/~1v1~1comparisons" } } });
  if (q.field !== null && !FIELDS.includes(q.field)) return bad("BAD_FIELD", `field must be one of ${FIELDS.join(", ")}`);
  if (q.state !== null && !["open", "ended", "all"].includes(q.state)) return bad("BAD_STATE", "state must be open, ended or all");
  const days = q.days === null ? 30 : Number(q.days);
  if (!(Number.isInteger(days) && days >= 1 && days <= 90)) return bad("BAD_DAYS", "days must be an integer 1..90");
  try {
    const last = (await db.query<{ at: string | null; outcome: string | null; summary: unknown }>(`SELECT to_char(finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at, outcome, summary FROM runs WHERE kind = 'comparison' ORDER BY started_at DESC LIMIT 1`)).rows[0];
    const sum = last ? (typeof last.summary === "string" ? JSON.parse(last.summary) : last.summary) as Record<string, unknown> : null;
    const items = (await episodes(db, days, now))
      .filter((e) => !q.contract || (e.contract_address as string).toLowerCase() === q.contract.toLowerCase())
      .filter((e) => !q.field || e.field === q.field)
      .filter((e) => !q.state || q.state === "all" || (q.state === "open" ? e.open : !e.open));
    return { status: 200, body: { data: items, meta: {
      as_of: now.toISOString(), count: items.length, days, open_now: items.filter((e) => e.open).length,
      last_comparison: last ? { finished_at: last.at, outcome: last.outcome, tokens: sum?.tokens ?? null, values_compared: sum?.compared ?? null, nav_compared: sum?.nav_compared ?? null } : null,
      tolerances: TOLERANCES, note: COMPARISON_NOTE,
    } } };
  } catch (e) {
    console.error("keldrin comparisons:", (e as Error)?.message ?? e);
    return { status: 503, body: { error: { code: "COMPARISONS_UNAVAILABLE", message: "the comparison log cannot be read right now", hint: "try again shortly; GET /health shows freshness.comparison" } } };
  }
}

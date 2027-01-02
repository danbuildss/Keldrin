import { createHash } from "node:crypto";
// The Guard job (G1 design §2, approved 2026-12-29). One pass:
//   1. which stocks at least one active watchlist holds (union, so detection cost grows with stocks, not teams)
//   2. read each stock once from keldrin's own public answers (the same verified data the API serves)
//   3. run the pure detectors against the last stored state; store new events (append-only, unique dedupe key)
//   4. fan out: each event goes to every account whose watchlist holds the stock, enables the type and whose
//      thresholds it meets → that account's inbox + one pending delivery per active endpoint
//   5. send due deliveries (src/guard/deliver.ts)
// Cadence (G1 D4): every 5 minutes during US market hours including pre-market and after-hours (04:00–20:00 New York,
// trading days), every 15 minutes otherwise. Fail closed: an input that cannot be read holds its state and emits nothing.
import type { PGlite } from "@electric-sql/pglite";
import * as D from "./detectors.ts";
import * as O from "./observe.ts";
import { isTradingDay, nyParts } from "../lib/sessions.ts";

type J = Record<string, any>;
export type Reader = (path: string) => Promise<any | null>;

/** G1 D4: run this pass? Every 5 minutes 04:00–20:00 New York on trading days; otherwise only on quarter hours. */
export function guardDue(at: Date): boolean {
  const p = nyParts(Math.floor(at.getTime() / 1000));
  const inHours = isTradingDay(p.date) !== false && p.minutes >= 4 * 60 && p.minutes < 20 * 60;
  return inHours || at.getUTCMinutes() % 15 < 5;
}

// ---- liquidity persistence (G1 D1) -----------------------------------------------------------------------------
// Two streams from the same observation. "raw" fires at first sight (for accounts that chose 0 minutes). "held" fires
// only when the same change is still there on the next check at least 4 minutes later (the "10 minutes / 2 checks"
// default); a dip that recovers before then never fires in that stream.
export type HeldState = { base: D.LiqState; pending: { reason: string; first_seen: string } | null } | null;
export function detectLiquidityHeld(asset: D.Asset, prev: HeldState, obs: D.LiqObs, now: string, minGapMs = 4 * 60_000): { events: (D.GuardEvent & { persisted_minutes: number })[]; state: HeldState } {
  if (obs === null) return { events: [], state: prev }; // a failed read keeps the hold clock (review 2026-12-29)
  const base = prev?.base ?? null;
  const r = D.detectLiquidity(asset, base, obs, now);
  if (base === null) return { events: [], state: { base: r.state, pending: null } }; // first observation: baseline only
  const cand = r.events[0];
  if (!cand) return { events: [], state: { base, pending: null } }; // back to the baseline (or no change): forget the candidate
  const p = prev?.pending;
  if (p && p.reason === cand.reason && Date.parse(now) - Date.parse(p.first_seen) >= minGapMs) {
    const minutes = Math.round((Date.parse(now) - Date.parse(p.first_seen)) / 60_000);
    const dedupe = `${cand.dedupe_key}:held`;
    return { events: [{ ...cand, event_id: D.eventId(dedupe), dedupe_key: dedupe, reason: cand.reason, persisted_minutes: minutes }], state: { base: r.state, pending: null } };
  }
  return { events: [], state: { base, pending: p && p.reason === cand.reason ? p : { reason: cand.reason, first_seen: now } } };
}

// ---- detection -------------------------------------------------------------------------------------------------
type StateMap = Map<string, unknown>; // `${asset}|${detector}` → value
export type Detected = { event: D.GuardEvent; asset: string | null; persisted_minutes: number };

/** Detect for the given stocks. Pure apart from `read`; returns events and the new state (nothing stored). */
export async function detect(read: Reader, contracts: string[], state: StateMap, now: string): Promise<{ detected: Detected[]; state: StateMap; held: string[] }> {
  const out: Detected[] = [], held: string[] = [];
  const next = new Map(state);
  const get = (a: string, d: string) => (next.get(`${a}|${d}`) ?? null) as any;
  const put = (a: string, d: string, v: unknown) => next.set(`${a}|${d}`, v);
  const h = O.healthFromStatusHistory(await read("/v1/status/history?limit=1"));
  if (!h) held.push("all:source_health");
  const rh = D.detectSourceHealth(get("all", "health"), h, now);
  put("all", "health", rh.state);
  for (const e of rh.events) out.push({ event: e, asset: null, persisted_minutes: 0 });
  for (const c of contracts) {
    const mc = await read(`/v1/assets/${c}/market-context`);
    if (!mc?.token || String(mc.token).toLowerCase() !== c) { held.push(`${c}:unresolved`); continue; }
    const a: D.Asset = { chain_id: 8453, contract: mc.token, symbol: mc.symbol ?? c };
    const [evs, iss] = await Promise.all([read(`/v1/events?contract=${c}`), read(`/v1/issuance/events?contract=${c}&limit=50`)]);
    const liq = O.liquidityFromMarketContext(mc);
    const steps: [string, () => { events: D.GuardEvent[]; state: unknown }, unknown][] = [
      ["corporate", () => D.detectCorporateActions(a, get(c, "corporate"), O.corporateActionsFromEvents(evs), now), O.corporateActionsFromEvents(evs)],
      ["nav", () => D.detectNavFreshness(a, get(c, "nav"), O.navFromMarketContext(mc), now), O.navFromMarketContext(mc)],
      ["gap", () => D.detectPriceGap(a, get(c, "gap"), O.gapFromMarketContext(mc), now), O.gapFromMarketContext(mc)],
      ["liquidity_raw", () => D.detectLiquidity(a, get(c, "liquidity_raw"), liq, now), liq],
      ["issuance", () => D.detectIssuance(a, get(c, "issuance"), O.issuanceFromEvents(iss), now), O.issuanceFromEvents(iss)],
    ];
    for (const [name, run, input] of steps) {
      if (input === null) held.push(`${c}:${name}`);
      const r = run();
      put(c, name, r.state);
      for (const e of r.events) out.push({ event: e, asset: c, persisted_minutes: 0 });
    }
    const hl = detectLiquidityHeld(a, get(c, "liquidity_held"), liq, now);
    put(c, "liquidity_held", hl.state);
    for (const e of hl.events) { const { persisted_minutes, ...ev } = e; out.push({ event: ev, asset: c, persisted_minutes }); }
  }
  return { detected: out, state: next, held };
}

// ---- fan-out rules ---------------------------------------------------------------------------------------------
export type Watch = { account_id: number; watchlist_id: number; assets: string[]; types: string[]; thresholds: J; paused?: boolean };
/** Does this event go to this watchlist? Thresholds can only make a watchlist stricter than detection's defaults. */
export function matches(d: Detected, w: Watch): boolean {
  const e = d.event;
  if (!w.types.includes(e.type)) return false;
  if (d.asset !== null && !w.assets.includes(d.asset)) return false;
  if (e.type === "liquidity.changed") {
    const persist = Number(w.thresholds.liquidity_persist_minutes ?? 10);
    if ((persist === 0) !== (d.persisted_minutes === 0)) return false; // 0 → the raw stream; 10 → only changes that held
    if (e.reason === "depth_up" || e.reason === "depth_down") {
      const b = Number((e.before as J)?.depth_2pct_usd), a = Number((e.after as J)?.depth_2pct_usd);
      if (b > 0 && Number.isFinite(a) && Math.abs(a / b - 1) * 100 < Number(w.thresholds.liquidity_change_pct ?? 30)) return false;
    }
  }
  if (e.type === "price.gap_over") {
    const g = Number((e.after as J)?.gap_pct);
    if (Number.isFinite(g) && Math.abs(g) < Number(w.thresholds.gap_pct ?? 2)) return false;
  }
  return true;
}

// ---- one pass against the database (writer login) --------------------------------------------------------------
export async function guardPass(db: PGlite, read: Reader, now = new Date()): Promise<{ stocks: number; events: number; inbox: number; deliveries: number; held: string[] }> {
  const iso = now.toISOString();
  const watches = (await db.query<{ account_id: number; watchlist_id: number; assets: string[]; types: string[]; thresholds: J | string; paused: boolean }>(
    `SELECT w.account_id, w.id AS watchlist_id, w.assets, w.types, w.thresholds, a.credit_state = 'paused' AS paused FROM guard_watchlists w JOIN guard_accounts a ON a.id = w.account_id
      WHERE w.active AND a.status = 'active'`)).rows.map((w) => ({ ...w, thresholds: typeof w.thresholds === "string" ? JSON.parse(w.thresholds) : w.thresholds }));
  const contracts = [...new Set(watches.flatMap((w) => w.assets.map((a) => a.toLowerCase())))].sort();
  // Baselines are kept however long ago the last run was, so a missed run never hides a change (re-review 2026-12-29).
  // Only a stock that was NOT watched on the previous run starts from a fresh baseline, so re-watching it does not
  // replay what changed while nobody watched it. The watched list of each run is stored as state 'all|watched'.
  const stateRows = (await db.query<{ asset: string; detector: string; value: unknown }>("SELECT asset, detector, value FROM guard_state")).rows;
  const all: StateMap = new Map(stateRows.map((r) => [`${r.asset}|${r.detector}`, typeof r.value === "string" ? JSON.parse(r.value) : r.value]));
  const before = new Set<string>((all.get("all|watched") as string[] | undefined) ?? []);
  const state: StateMap = new Map([...all].filter(([k]) => { const a = k.split("|")[0]; return a === "all" || before.has(a); }));
  const { detected, state: next, held } = await detect(read, contracts, state, iso);
  next.set("all|watched", contracts);
  let events = 0, inbox = 0, deliveries = 0;
  await db.query("BEGIN");
  try {
    for (const [k, v] of next) { // every watched stock's baseline is stamped each run, so its age shows it is current
      const [asset, detector] = k.split("|");
      await db.query("INSERT INTO guard_state (asset, detector, value, observed_at) VALUES ($1, $2, $3, $4) ON CONFLICT (asset, detector) DO UPDATE SET value = EXCLUDED.value, observed_at = EXCLUDED.observed_at", [asset, detector, JSON.stringify(v), iso]);
    }
    for (const d of detected) {
      const payload = { ...d.event, ...(d.event.type === "liquidity.changed" ? { persisted_minutes: d.persisted_minutes } : {}) };
      const ins = await db.query("INSERT INTO guard_events (event_id, type, severity, asset, persisted_minutes, payload, dedupe_key, detected_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING event_id",
        [d.event.event_id, d.event.type, d.event.severity, d.asset, d.persisted_minutes, JSON.stringify(payload), d.event.dedupe_key, iso]);
      if (!ins.rows.length) continue; // seen before (same dedupe key): never sent twice
      events++;
      const sent = new Set<number>();
      for (const w of watches) {
        if (sent.has(w.account_id) || !matches(d, w)) continue;
        sent.add(w.account_id);
        await db.query("INSERT INTO guard_inbox (account_id, event_id, watchlist_id, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING", [w.account_id, d.event.event_id, w.watchlist_id, iso]);
        inbox++;
        // each endpoint gets only the alert kinds it asked for (types null = all; 049, Telegram and Discord)
        // out of credits after the 3 days' grace (050, founder 2027-01-02): the event stays in the team's inbox, no alert is sent
        const eps = w.paused ? [] : (await db.query<{ id: number }>("SELECT id FROM guard_endpoints WHERE account_id = $1 AND active AND deleted_at IS NULL AND (types IS NULL OR $2 = ANY(types))", [w.account_id, d.event.type])).rows;
        let queued = 0;
        for (const ep of eps) {
          const q = await db.query("INSERT INTO guard_deliveries (public_id, event_id, account_id, endpoint_id, body, next_attempt_at, created_at) VALUES ($1, $2, $3, $4, $5, $6, $6) ON CONFLICT DO NOTHING RETURNING id",
            [deliveryId(d.event.event_id, ep.id), d.event.event_id, w.account_id, ep.id, JSON.stringify(payload), iso]);
          queued += q.rows.length;
        }
        deliveries += queued;
        await db.query(`INSERT INTO guard_usage (account_id, day, events, deliveries) VALUES ($1, (now() AT TIME ZONE 'UTC')::date, 1, $2)
          ON CONFLICT (account_id, day) DO UPDATE SET events = guard_usage.events + 1, deliveries = guard_usage.deliveries + EXCLUDED.deliveries`, [w.account_id, queued]);
      }
    }
    await db.query("COMMIT");
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  }
  return { stocks: contracts.length, events, inbox, deliveries, held };
}
// ---- credits per stock watched, per day (050, founder decision 2027-01-02) ----------------------------------------
export type CreditChange = { account_id: number; from: string; to: string; grace_until: string | null; at?: string; credits: J };
/** The message a team gets when its credit state changes, or null when the change needs no message (low back to ok). */
export function creditNotice(c: CreditChange): { severity: string; reason: string } | null {
  const bal = String(c.credits.balance_usd ?? "0.00"), days = c.credits.days_left, perDay = String(c.credits.per_day_usd ?? "0.00");
  const when = c.grace_until ? new Date(c.grace_until).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "in 3 days";
  if (c.to === "low" && c.from === "ok") return { severity: "review", reason: `Credits are running low: $${bal} left, about ${days ?? 0} day(s) at $${perDay} a day. Top up in the keldrin app to keep alerts running.` };
  if (c.to === "grace") return { severity: "review", reason: `Out of credits: today's $${perDay} could not be paid. Alerts keep running until ${when}; top up in the keldrin app before then or alerts pause.` };
  if (c.to === "paused") return { severity: "review", reason: "Alerts are paused: no credits left. Guard still records your events (see Events in the keldrin app). Top up to restart alerts." };
  if ((c.from === "grace" || c.from === "paused") && (c.to === "ok" || c.to === "low")) return { severity: "resolved", reason: `Alerts are running again. Credit balance $${bal}.` };
  return null;
}
/** Charge today's credits (once per team per day; every run also picks up top-ups) and message teams whose credit
 *  state changed, on all their active channels whatever alert kinds they chose. */
export async function creditsPass(db: PGlite, now = new Date()): Promise<{ charged: number; changes: number; queued: number }> {
  const day = now.toISOString().slice(0, 10);
  const r = (await db.query<{ r: J | string }>("SELECT guard_credits_daily($1::date) AS r", [day])).rows[0]?.r;
  const out = (typeof r === "string" ? JSON.parse(r) : r) as J;
  if (!out?.ok) throw new Error("guard credits: " + JSON.stringify(out));
  const ok = out.ok as J;
  const changes = (ok.changes ?? []) as CreditChange[];
  let queued = 0;
  const iso = now.toISOString();
  for (const c of changes) {
    const n = creditNotice(c);
    if (!n) continue;
    const id = "gcn_" + createHash("sha256").update(`${c.account_id}|${c.from}|${c.to}|${c.at ?? iso}`).digest("hex").slice(0, 24);
    const body = { event_id: id, type: "guard.credits", severity: n.severity, asset: null, detected_at: iso, observed_at: iso,
      before: { state: c.from }, after: { state: c.to, balance_usd: c.credits.balance_usd ?? null, per_day_usd: c.credits.per_day_usd ?? null, days_left: c.credits.days_left ?? null, grace_until: c.grace_until },
      reason: n.reason, evidence: [], dedupe_key: id, note: "About your keldrin credits, not about a stock." };
    const eps = (await db.query<{ id: number }>("SELECT id FROM guard_endpoints WHERE account_id = $1 AND active AND deleted_at IS NULL", [c.account_id])).rows;
    for (const ep of eps) {
      const q = await db.query("INSERT INTO guard_deliveries (public_id, event_id, account_id, endpoint_id, body, next_attempt_at, created_at) VALUES ($1, $2, $3, $4, $5, $6, $6) ON CONFLICT DO NOTHING RETURNING id",
        [deliveryId(id, ep.id), id, c.account_id, ep.id, JSON.stringify(body), iso]);
      queued += q.rows.length;
    }
  }
  return { charged: Number(ok.charged ?? 0), changes: changes.length, queued };
}

/** Stable delivery id for (event, endpoint), so a re-run never queues a second copy. */
function deliveryId(eventId: string, endpointId: number): string {
  return "gd_" + eventId.slice(4, 28) + endpointId.toString(36).padStart(2, "0"); // 24 hex of the event + the endpoint
}

/** Reader over keldrin's public API, marked internal so the job is not counted as outside usage. */
export function apiReader(base = process.env.GUARD_SOURCE_BASE || "https://usekeldrin.co", internal = process.env.KELDRIN_INTERNAL_KEY || "1"): Reader {
  return async (path) => {
    try {
      const r = await fetch(base + path, { headers: { "user-agent": "keldrin-guard/1", "x-keldrin-internal": internal }, signal: AbortSignal.timeout(20_000) });
      if (!r.ok) return null;
      const j: any = await r.json();
      return j?.data ?? j;
    } catch {
      return null;
    }
  };
}

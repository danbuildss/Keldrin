// Content Desk (founder-approved 2026-12-18: "Approve Content Desk with the 15-minute check"; plan in the private
// repo, strategy/CONTENT_DESK_PLAN_2026-12-18.md). The week's suggested posts for the founder, in /admin.
//   - Live: every draft is rebuilt from keldrin's own data each time the Desk is opened. Nothing is frozen on Sunday;
//     the calendar only fixes which kind of post goes on which day (the approved 13 Dec calendar: Mon week ahead,
//     Tue how it works, Wed chart of the week, Thu verified this week, Fri weekend note; no weekend posts), plus one
//     optional "Building keldrin" post for the founder's own account.
//   - "Today: new": urgent items (a new token on Coinbase's list or first supply onchain, seen by the 15-minute watch;
//     a lasting source disagreement open now; a corporate action expected today), each with a ready draft.
//   - Fixed templates write every sentence; no AI writes a number. A slot without fresh data offers nothing.
//   - Approve re-reads: the server rebuilds the draft and refuses (409) if its text changed since the founder saw it.
//   - Skip takes a reason; the next draft for that slot is offered. A weekly summary counts the reasons. Nothing here
//     learns or rewrites itself: template changes go through the founder.
//   - keldrin never posts. "Posted" is the founder saying they posted it by hand.
// Adoption numbers are monthly only (founder decision 2026-12-13), so they are not on the weekly Desk.
import { createHash } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { listEvents, type ConsumerEvent } from "./events.ts";
import { episodes } from "./comparisons.ts";
import { usageSummary } from "./usage.ts";
import { CONTENT_DESK_MARK_SQL } from "../db/pg.ts";

type J = any;
type Out = { status: number; body: unknown };
export type Pillar = "market_intelligence" | "new_on_base" | "data_reliability" | "corporate_actions" | "building_keldrin";
export type Card =
  | { template: "week"; as_of: string; data: { events: ConsumerEvent[] } }
  | { template: "rank"; as_of: string; data: { rows: { symbol: string; depth_usd: number; dex_price_usd: string }[] } }
  | { template: "issuance"; as_of: string; data: { rows: { symbol: string; what: string; detected_at: string }[] } }
  | { template: "compare"; as_of: string; data: { episodes: number; open_now: number; lasting: number; nav: number; tokens: number | null; values_compared: number | null } };
export type Item = {
  id: string;
  slot: string;
  day: string | null; // YYYY-MM-DD for week slots; null for "Today: new"
  pillar: Pillar;
  account: "@usekeldrin" | "@danbuildss";
  optional: boolean;
  text: string;
  text_sha: string;
  sources: string[];
  as_of: string;
  card: Card | null;
};
export type DeskDeps = {
  /** /v1/overview with `at`, the time (ms) it was built. Without `at` the chart is left out: its read time is never guessed. */
  overview: () => Promise<{ status: number; body: J; at?: number }>;
};

export const SKIP_REASONS = ["number_wrong", "not_interesting", "wording", "already_posted", "other"] as const;
export const ACTIONS = ["approved", "skipped", "posted", "reopened"] as const;
export const MARK_SQL = CONTENT_DESK_MARK_SQL;
const SITE = "usekeldrin.co";
const TEXT_MAX = 1200;

export const sha16 = (t: string) => createHash("sha256").update(t, "utf8").digest("hex").slice(0, 16);
const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const M = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "21 Dec" from YYYY-MM-DD or an ISO time (UTC). */
export const dayLabel = (s: string) => { const t = new Date(s.length === 10 ? s + "T00:00:00Z" : s); return isNaN(t.getTime()) ? s : `${t.getUTCDate()} ${M[t.getUTCMonth()]}`; };
/** "21 Dec, 14:30 UTC". */
export const timeLabel = (s: string) => { const t = new Date(s); if (isNaN(t.getTime())) return s; const p = (n: number) => String(n).padStart(2, "0"); return `${dayLabel(s)}, ${p(t.getUTCHours())}:${p(t.getUTCMinutes())} UTC`; };
const usd0 = (n: number) => "$" + Math.round(n).toLocaleString("en-US");
const int = (n: unknown) => Number(n).toLocaleString("en-US");

/** Monday (UTC) of the week the Desk shows: this week Mon to Fri; on Saturday and Sunday, next week. */
export function deskWeek(now: Date): { start: string; days: string[] } {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const wd = d.getUTCDay(); // 0 Sun .. 6 Sat
  const shift = wd === 0 ? 1 : wd === 6 ? 2 : 1 - wd;
  const mon = new Date(d.getTime() + shift * 86_400_000);
  return { start: ymd(mon), days: [0, 1, 2, 3, 4].map((i) => ymd(new Date(mon.getTime() + i * 86_400_000))) };
}

function item(p: Omit<Item, "text_sha">): Item {
  const text = p.text.length > TEXT_MAX ? p.text.slice(0, TEXT_MAX - 1) + "…" : p.text;
  return { ...p, text, text_sha: sha16(text) };
}

// ---------------------------------------------------------------- templates (pure; unit-tested)

const evLine = (e: ConsumerEvent) => {
  const what = e.event_type === "dividend" ? (e.per_share ? `dividend $${e.per_share}/share` : "dividend") : e.event_type.replace(/_/g, " ");
  return `${e.ticker} ${what} (${e.expected_adjustment_date ? dayLabel(e.expected_adjustment_date) : "date unknown"})`;
};

/** Corporate actions not yet applied onchain, expected by `until` (YYYY-MM-DD) or overdue: the /v1/events?within_days rule. */
export function upcoming(events: ConsumerEvent[], until: string): ConsumerEvent[] {
  return events
    .filter((e) => !e.adjusted_at && (e.status === "late" || (e.expected_adjustment_date !== null && e.expected_adjustment_date <= until)))
    .sort((a, b) => String(a.expected_adjustment_date).localeCompare(String(b.expected_adjustment_date)) || a.ticker.localeCompare(b.ticker));
}

export function weekAheadDrafts(all: ConsumerEvent[], day: string, asOf: string, today = asOf.slice(0, 10)): Omit<Item, "text_sha">[] {
  // overdue (late, or expected before the window starts) is listed apart, never counted as "expected in the next 7 days"
  const from = day > today ? day : today;
  const isOverdue = (e: ConsumerEvent) => e.status === "late" || (e.expected_adjustment_date !== null && e.expected_adjustment_date < from);
  const evs = all.filter((e) => !isOverdue(e)), overdue = all.filter(isOverdue);
  if (!evs.length) return [];
  const overdueLine = overdue.length ? `\n\nOverdue (expected earlier, not yet applied onchain): ${overdue.slice(0, 4).map(evLine).join(", ")}${overdue.length > 4 ? ` and ${overdue.length - 4} more` : ""}.` : "";
  const card: Card = { template: "week", as_of: asOf, data: { events: evs } };
  const src = [`https://${SITE}/v1/events?within_days=7`];
  const base = { slot: "week_ahead", day, pillar: "corporate_actions" as const, account: "@usekeldrin" as const, optional: false, sources: src, as_of: asOf, card };
  const shown = evs.slice(0, 6);
  const more = evs.length > shown.length ? `, and ${evs.length - shown.length} more` : "";
  const out = [{
    ...base, id: `${day}:week_ahead:list`,
    text: `Week ahead for tokenized stocks on Base: ${evs.length} corporate action${evs.length === 1 ? "" : "s"} expected in the next 7 days.\n\n${shown.map((e) => "· " + evLine(e)).join("\n")}${more}\n\nExpected, not yet applied onchain. Dates and amounts from SEC filings and the issuer.${overdueLine}\n\n${SITE}/v1/events`,
  }];
  const f = evs.find((e) => e.sec_filing_url && e.quoted_text);
  if (f) out.push({
    ...base, id: `${day}:week_ahead:filing`,
    text: `${f.ticker} on Base: ${evLine(f).replace(f.ticker + " ", "")}, expected onchain and not yet applied.\n\nThe source, in the company's own filing: "${String(f.quoted_text).slice(0, 240)}${String(f.quoted_text).length > 240 ? "…" : ""}"\n\n${f.sec_filing_url}`,
  });
  return out;
}

export function howItWorksDrafts(eps: J[], last: J | null, day: string, asOf: string): Omit<Item, "text_sha">[] {
  const open = eps.filter((e) => e.open).length, lasting = eps.filter((e) => e.lasting).length, nav = eps.filter((e) => e.field === "nav").length;
  const card: Card = { template: "compare", as_of: asOf, data: { episodes: eps.length, open_now: open, lasting, nav, tokens: last?.tokens ?? null, values_compared: last?.values_compared ?? null } };
  const base = { slot: "how_it_works", day, pillar: "data_reliability" as const, account: "@usekeldrin" as const, optional: false, sources: [`https://${SITE}/v1/comparisons?state=all`], as_of: asOf, card };
  const scale = last?.tokens ? ` Each run checks ${int(last.tokens)} tokens (${int(last.values_compared)} values).` : "";
  const out: Omit<Item, "text_sha">[] = [];
  if (!eps.length) {
    out.push({ ...base, id: `${day}:how_it_works:agree`, text: `How keldrin works: every 15 minutes it compares Coinbase's tokenized-stock list, the Base chain, Chainlink's NAV feeds and its own records.${scale}\n\nLast 7 days: no disagreements. Every source agreed.\n\n${SITE}/v1/comparisons` });
  } else {
    out.push({ ...base, id: `${day}:how_it_works:summary`, text: `How keldrin works: every 15 minutes it compares Coinbase's tokenized-stock list, the Base chain, Chainlink's NAV feeds and its own records.${scale}\n\nLast 7 days: ${eps.length} disagreement${eps.length === 1 ? "" : "s"}, ${lasting} lasting over an hour, ${open} open now. A disagreement is a fact about the sources, not a verdict on either one.\n\n${SITE}/v1/comparisons` });
    // one worked example: the largest NAV difference that has already ended (its numbers will not move)
    const ex = eps.filter((e) => e.field === "nav" && !e.open && typeof e.values_at_open?.diff_pct === "number").sort((a, b) => Math.abs(b.values_at_open.diff_pct) - Math.abs(a.values_at_open.diff_pct))[0];
    if (ex) {
      const v = ex.values_at_open;
      out.push({ ...base, id: `${day}:how_it_works:example:${String(ex.symbol)}:${String(ex.opened_block)}`, text: `A real example from keldrin's comparison log: ${ex.symbol} NAV on ${timeLabel(ex.opened_at)}. Coinbase's list said $${Number(v.coinbase).toFixed(2)}, Chainlink's feed said $${Number(v.chainlink).toFixed(2)} (${Math.abs(v.diff_pct).toFixed(2)}% apart). They agreed again ${ex.duration_min} minutes later.\n\nTwo official sources can be briefly out of step. keldrin logs it either way.\n\n${SITE}/v1/comparisons` });
    }
  }
  return out;
}

export function chartDrafts(stocks: J[], day: string, asOf: string): Omit<Item, "text_sha">[] {
  const rows = stocks
    .filter((s) => s?.dex?.price_usd && Number.isFinite(Number(s.dex.depth_2pct_usd)) && Number(s.dex.depth_2pct_usd) > 0)
    .map((s) => ({ symbol: String(s.symbol), depth_usd: Number(s.dex.depth_2pct_usd), dex_price_usd: String(s.dex.price_usd) }))
    .sort((a, b) => b.depth_usd - a.depth_usd);
  if (rows.length < 5) return [];
  const top = rows.slice(0, 5);
  return [{
    id: `${day}:chart:depth`, slot: "chart", day, pillar: "market_intelligence", account: "@usekeldrin", optional: false,
    sources: [`https://${SITE}/v1/overview`, `https://${SITE}/gaps`], as_of: asOf,
    card: { template: "rank", as_of: asOf, data: { rows: top } },
    text: `Chart of the week: main-pool 2% buy depth among Base tokenized stocks with an official NAV feed (USD needed to push the price up 2% in each stock's main pool).\n\n${top.map((r, i) => `${i + 1}. ${r.symbol} ${usd0(r.depth_usd)}`).join("\n")}\n\nRead from the pools at ${timeLabel(asOf)}.\n\n${SITE}/gaps`,
  }];
}

const KIND = { new_contract: "new on Coinbase's list", first_supply: "first supply onchain", supply_to_zero: "supply back to zero" } as Record<string, string>;
export function verifiedDrafts(iss: J[], counts: { tracked: number; issued: number; not_issued: number } | null, day: string, asOf: string): Omit<Item, "text_sha">[] {
  const out: Omit<Item, "text_sha">[] = [];
  const base = { slot: "verified", day, pillar: "new_on_base" as const, account: "@usekeldrin" as const, optional: false, as_of: asOf };
  const fresh = iss.filter((e) => e.kind === "first_supply" || e.kind === "new_contract");
  if (fresh.length) {
    const rows = fresh.slice(0, 8).map((e) => ({ symbol: String(e.symbol), what: KIND[e.kind] ?? e.kind, detected_at: String(e.detected_at) }));
    out.push({
      ...base, id: `${day}:verified:new`, sources: [`https://${SITE}/v1/issuance/events`], card: { template: "issuance", as_of: asOf, data: { rows } },
      text: `Verified in the last 7 days: new tokenized stocks on Base, each checked against Coinbase's list and the chain.\n\n${rows.map((r) => `· ${r.symbol}: ${r.what} (${timeLabel(r.detected_at)})`).join("\n")}${fresh.length > rows.length ? `\n· and ${fresh.length - rows.length} more` : ""}\n\n${SITE}/v1/issuance/events`,
    });
  }
  // only when every token's supply was read (issued + not issued = tracked), as /v1/stats does: a partial count would mislead
  if (counts && counts.tracked > 0 && counts.issued + counts.not_issued === counts.tracked) out.push({
    ...base, id: `${day}:verified:counts`, sources: [`https://${SITE}/v1/assets`], card: null,
    text: `keldrin tracks ${int(counts.tracked)} tokenized stocks on Coinbase's list for Base. ${int(counts.issued)} have supply onchain and ${int(counts.not_issued)} are registered, not yet issued. Each one's identity is checked against the list and the chain.\n\n${SITE}/explorer`,
  });
  return out;
}

export function weekendDrafts(market: J, allEvs: ConsumerEvent[], day: string, asOf: string): Omit<Item, "text_sha">[] {
  const evs = allEvs.filter((e) => e.status !== "late" && e.expected_adjustment_date !== null && e.expected_adjustment_date > day);
  // "reopens" is only true once the next session starts after that Friday (Friday after the close, or the weekend);
  // before then market.next_open is a weekday session, so the slot waits
  if (!market?.next_open || String(market.next_open).slice(0, 10) <= day) return [];
  const nextWeek = evs.length ? `\n\nNext week: ${evs.slice(0, 4).map(evLine).join(", ")}${evs.length > 4 ? ` and ${evs.length - 4} more` : ""}. Expected, not yet applied.` : "";
  return [{
    id: `${day}:weekend:note`, slot: "weekend", day, pillar: "corporate_actions", account: "@usekeldrin", optional: false,
    sources: [`https://${SITE}/v1/market/session`, `https://${SITE}/v1/events?within_days=7`], as_of: asOf, card: evs.length ? { template: "week", as_of: asOf, data: { events: evs } } : null,
    text: `Weekend note: the US market reopens ${timeLabel(market.next_open)}. Until then official NAV feeds pause while onchain DEX prices keep trading, so keldrin labels any gap "outside regular hours".${nextWeek}\n\n${SITE}/gaps`,
  }];
}

export function buildingDrafts(u: J | null, day: string, asOf: string): Omit<Item, "text_sha">[] {
  if (!u || !(Number(u.requests_external) > 0) || !u.since) return [];
  const sinceMs = Date.parse(u.since), windowStart = Date.parse(asOf) - Number(u.window_days ?? 90) * 86_400_000;
  const span = sinceMs >= windowStart ? `since ${dayLabel(u.since)}` : `in the last ${Number(u.window_days)} days`;
  return [{
    id: `${day}:building:usage`, slot: "building", day, pillar: "building_keldrin", account: "@danbuildss", optional: true,
    sources: [`https://${SITE}/v1/stats`], as_of: asOf, card: null,
    text: `Building keldrin: ${int(u.requests_external)} external API requests ${span}, from about ${int(u.external_clients_approx)} network addresses (${int(u.returning_external_clients_approx)} came back on 2+ days).\n\nCounted at the API; CDN-cached answers aren't counted, and an address isn't a person.\n\n${SITE}/analytics`,
  }];
}

// "New on Base": ONE rolling post for every new listing not yet posted (founder, 2026-12-19). It covers the last 24 hours,
// or the last 48 hours when something older is still unposted. A listing that arrives before the founder marks the post
// "posted" joins the same draft (same id, so an approved post shows "approve again"). Once posted or skipped, the listings
// that post showed are done, and the next listing starts a new post. Which listings a post showed is read back from the
// stored text itself, so there is nothing extra to keep in step.
const LISTING = { first_supply: "now has supply onchain", new_contract: "added to Coinbase's list, not issued yet" } as Record<string, string>;
export const LISTING_ROWS = 8;
const GROUP = { first_supply: "Now onchain", new_contract: "On Coinbase's list, not issued yet" } as Record<string, string>;
const listingKey = (symbol: string, what: string) => `${symbol}|${what}`;
/** Listing keys (symbol|what) a stored post showed: the rolling post's "· SYM: what (" lines, and the older one-per-listing posts. */
export function coveredListings(texts: string[]): Set<string> {
  const out = new Set<string>(), esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const row = new RegExp(`^· (.+?): (${Object.values(LISTING).map(esc).join("|")}) \\(`);
  for (const t of texts) for (const line of String(t).split("\n")) {
    const m = row.exec(line);
    if (m) out.add(listingKey(m[1], m[2]));
    const a = /^New on Base: (\S+) now has supply onchain/.exec(line);
    if (a) out.add(listingKey(a[1], LISTING.first_supply));
    const b = /^New on Coinbase's list for Base: (\S+), seen by keldrin/.exec(line);
    if (b) out.add(listingKey(b[1], LISTING.new_contract));
    // the tickers-only post (founder, 19 Dec): "Now onchain: A, B" / "On Coinbase's list, not issued yet: C"
    for (const [kind, label] of Object.entries(GROUP)) if (line.startsWith(label + ": ")) for (const sym of line.slice(label.length + 2).split(", ")) if (sym) out.add(listingKey(sym, LISTING[kind]));
  }
  return out;
}
export function newListingsDraft(iss: J[], covered: Set<string>, asOf: string): Omit<Item, "text_sha">[] {
  const now = Date.parse(asOf), seen = new Set<string>();
  const open = iss
    .filter((e) => (e.kind === "first_supply" || e.kind === "new_contract") && Date.parse(e.detected_at) > now - 48 * 3_600_000)
    .filter((e) => !covered.has(listingKey(String(e.symbol), LISTING[e.kind])))
    .sort((a, b) => Number(a.id) - Number(b.id))
    .filter((e) => { const k = listingKey(String(e.symbol), LISTING[e.kind]); if (seen.has(k)) return false; seen.add(k); return true; })
    // listed and issued in the same window: one stock, one row ("now has supply onchain")
    .filter((e, _, all) => !(e.kind === "new_contract" && all.some((x) => x.kind === "first_supply" && x.symbol === e.symbol)));
  if (!open.length) return [];
  // oldest first, so the post's id (its oldest listing) is always one of the rows it shows
  const shown = open.slice(0, LISTING_ROWS);
  const hours = open.every((e) => Date.parse(e.detected_at) > now - 24 * 3_600_000) ? 24 : 48;
  const rows = shown.map((e) => ({ symbol: String(e.symbol), what: LISTING[e.kind], detected_at: String(e.detected_at), identity: String(e.identity_state ?? "unknown") }));
  // the post carries only the tickers; times and checks are on the image and the site (founder, 19 Dec: don't repeat the image)
  const groups = Object.entries(GROUP).map(([kind, label]) => [label, shown.filter((e) => e.kind === kind).map((e) => String(e.symbol))] as const).filter(([, s]) => s.length);
  const flagged = rows.filter((r) => r.identity !== "verified").map((r) => r.symbol);
  return [{
    day: null, account: "@usekeldrin", optional: false, as_of: asOf, slot: "today", pillar: "new_on_base", id: `new:batch:${Number(shown[0].id)}`,
    sources: [`https://${SITE}/v1/issuance/events`],
    card: { template: "issuance", as_of: asOf, data: { rows, hours } },
    text: `New tokenized stocks on Base in the last ${hours} hours:\n\n${groups.map(([label, syms]) => `${label}: ${syms.join(", ")}`).join("\n")}${open.length > rows.length ? `\n+ ${open.length - rows.length} more` : ""}\n\n${flagged.length ? `Checked against Coinbase's list and the Base chain; identity flag on ${flagged.join(", ")}.` : "Each verified against Coinbase's list and the Base chain."} Details: ${SITE}/explorer`,
  }];
}

/** "Today": the rolling new-listings post, lasting open disagreements and actions expected today. */
export function todayDrafts(iss: J[], eps: J[], evs: ConsumerEvent[], today: string, asOf: string, covered: Set<string> | null = new Set()): Omit<Item, "text_sha">[] {
  // covered === null: what was already posted can't be read, so no new-listings post rather than repeating posted ones
  const out: Omit<Item, "text_sha">[] = covered ? [...newListingsDraft(iss, covered, asOf)] : [];
  const base = { day: null, account: "@usekeldrin" as const, optional: false, as_of: asOf };
  for (const e of eps.filter((x) => x.open && x.lasting)) {
    out.push({
      ...base, slot: "today", pillar: "data_reliability", id: `open:${String(e.contract_address).toLowerCase()}:${e.field}:${e.opened_block}`,
      sources: [`https://${SITE}/v1/comparisons?state=open`], card: null,
      text: `Sources disagree on ${e.symbol} (${e.field === "nav" ? "NAV" : e.field.replace(/_/g, " ")}), open since ${timeLabel(e.opened_at)} (over an hour). keldrin logs each source's value and when they agree again. A disagreement is a fact about the sources, not a verdict on either one.\n\n${SITE}/v1/comparisons?state=open`,
    });
  }
  for (const e of evs.filter((x) => x.expected_adjustment_date === today)) {
    out.push({
      ...base, slot: "today", pillar: "corporate_actions", id: `due:${e.event_id}`.replace(/[^A-Za-z0-9:_.-]/g, "_").slice(0, 120),
      sources: [`https://${SITE}/v1/events?within_days=0`, ...(e.sec_filing_url ? [e.sec_filing_url] : [])], card: null,
      text: `Expected today on Base: ${evLine(e)}. Not yet applied onchain; keldrin checks the multiplier change and logs it when it lands.\n\n${SITE}/v1/events`,
    });
  }
  return out;
}

// ---------------------------------------------------------------- the Desk

/** Every draft for the week plus "Today: new", built from live data. A part that cannot be read is listed in `gaps`. */
export async function buildDesk(db: PGlite, deps: DeskDeps, now = new Date()): Promise<{ week: { start: string; days: string[] }; items: Item[]; gaps: string[]; as_of: string }> {
  const asOf = iso(now), today = ymd(now), wk = deskWeek(now), gaps: string[] = [];
  const safe = async <T>(name: string, f: () => Promise<T>, fallback: T): Promise<T> => { try { return await f(); } catch { gaps.push(name); return fallback; } };
  const [allEvents, eps7, iss7, counts, usage, ov] = await Promise.all([
    safe("corporate actions", () => listEvents(db), [] as ConsumerEvent[]),
    safe("source comparisons", () => episodes(db, 7, now) as Promise<J[]>, [] as J[]),
    safe("new on Base", async () => (await db.query<J>(
      `SELECT id::text AS id, symbol, contract_address, kind, identity_state, observed_block::text AS observed_block, to_char(detected_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS detected_at
         FROM issuance_events WHERE detected_at > $1 ORDER BY detected_at DESC, id DESC LIMIT 200`, [new Date(now.getTime() - 7 * 86_400_000).toISOString()])).rows, [] as J[]),
    safe("token counts", async () => {
      const r = (await db.query<J>(`SELECT count(*)::int AS tracked,
          count(*) FILTER (WHERE (identity->>'total_supply_raw') ~ '^[0-9]+$' AND (identity->>'total_supply_raw')::numeric > 0)::int AS issued,
          count(*) FILTER (WHERE identity->>'total_supply_raw' = '0')::int AS not_issued FROM assets`)).rows[0];
      return r ? { tracked: Number(r.tracked), issued: Number(r.issued), not_issued: Number(r.not_issued) } : null;
    }, null as { tracked: number; issued: number; not_issued: number } | null),
    usageSummary(db as never, 90, false),
    safe("market overview", async () => { const o = await deps.overview(); if (o.status !== 200 || !Number.isFinite(o.at)) throw new Error("overview " + o.status); return { ...o.body, read_at: iso(new Date(o.at!)) }; }, null as J),
  ]);
  if (!usage) gaps.push("usage");
  // the latest comparison run's scale (same row /v1/comparisons reports as meta.last_comparison)
  const last = await safe("last comparison", async () => {
    const r = (await db.query<J>("SELECT summary FROM runs WHERE kind = 'comparison' AND outcome = 'ok' ORDER BY started_at DESC LIMIT 1")).rows[0];
    const sm = r ? (typeof r.summary === "string" ? JSON.parse(r.summary) : r.summary) : null;
    return sm && Number(sm.tokens) > 0 ? { tokens: Number(sm.tokens), values_compared: Number(sm.compared) } : null;
  }, null as J);
  // listings already shown in a post the founder posted or skipped (latest choice per post, last 7 days)
  const covered = await safe("posted listings", async () => coveredListings((await db.query<J>(
    `SELECT text FROM (SELECT DISTINCT ON (item_id) item_id, action, text FROM content_desk_marks
       WHERE item_id LIKE 'new:%' AND created_at > $1 ORDER BY item_id, id DESC) m WHERE action IN ('posted', 'skipped')`,
    [new Date(now.getTime() - 7 * 86_400_000).toISOString()])).rows.map((r) => String(r.text))), null as Set<string> | null);
  const ovAsOf: string = ov?.read_at;
  const [mon, tue, wed, thu, fri] = wk.days;
  // the week-ahead window counts from the later of now and the slot's day, so a Sunday read shows Monday's week
  const until = (from: string) => ymd(new Date(Date.parse((from > today ? from : today) + "T00:00:00Z") + 7 * 86_400_000));
  const drafts = [
    ...todayDrafts(iss7, eps7, allEvents.filter((e) => !e.adjusted_at), today, asOf, covered),
    ...weekAheadDrafts(upcoming(allEvents, until(mon)), mon, asOf, today),
    ...howItWorksDrafts(eps7, last, tue, asOf),
    ...(ov ? chartDrafts(ov.data?.stocks ?? [], wed, ovAsOf) : []),
    ...verifiedDrafts(iss7, counts, thu, asOf),
    ...(ov ? weekendDrafts(ov.data?.market, upcoming(allEvents, until(fri)), fri, ovAsOf) : []),
    ...buildingDrafts(usage, fri, asOf),
  ];
  return { week: wk, items: drafts.map(item), gaps, as_of: asOf };
}

type Mark = { item_id: string; action: string; reason: string | null; text_sha: string; text: string; created_at: string };

/** GET /v1/internal/content-desk: the live drafts, each with the founder's latest choice, and the skip summary. */
export async function contentDesk(db: PGlite, deps: DeskDeps, now = new Date()): Promise<Out> {
  const desk = await buildDesk(db, deps, now);
  let marks: Mark[] | null = null, marksReason: string | null = null, summary: J = null;
  try {
    marks = (await db.query<Mark>(`SELECT DISTINCT ON (item_id) item_id, action, reason, text_sha, text, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
      FROM content_desk_marks WHERE item_id = ANY($1::text[]) ORDER BY item_id, id DESC`, [desk.items.map((i) => i.id)])).rows;
    const s = (await db.query<{ pillar: string; reason: string; n: number }>(
      `SELECT pillar, reason, count(*)::int AS n FROM content_desk_marks WHERE action = 'skipped' AND created_at > $1 GROUP BY pillar, reason ORDER BY n DESC`, [new Date(now.getTime() - 28 * 86_400_000).toISOString()])).rows;
    summary = { days: 28, skipped: s.reduce((a, r) => a + Number(r.n), 0), by_pillar_reason: s, number_wrong: s.filter((r) => r.reason === "number_wrong").reduce((a, r) => a + Number(r.n), 0) };
  } catch (e) {
    marksReason = /does not exist/i.test(String((e as Error)?.message)) ? "not set up yet (one database step): drafts show, choices can't be saved" : "choices unavailable right now";
  }
  // a new-listings post leaves the live drafts once it is posted or skipped; keep it on the Desk for 24 h (its stored text) so Undo works
  if (marks) try {
    const live = new Set(desk.items.map((i) => i.id));
    const closed = (await db.query<Mark & { pillar: string }>(`SELECT * FROM (SELECT DISTINCT ON (item_id) item_id, action, reason, pillar, text_sha, text, created_at AS t,
        to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
      FROM content_desk_marks WHERE item_id LIKE 'new:batch:%' ORDER BY item_id, id DESC) m WHERE action IN ('posted', 'skipped') AND t > $1`,
      [new Date(now.getTime() - 86_400_000).toISOString()])).rows.filter((m) => !live.has(m.item_id));
    for (const m of closed) {
      desk.items.push({ id: m.item_id, slot: "today", day: null, pillar: "new_on_base", account: "@usekeldrin", optional: false, as_of: m.created_at,
        sources: [`https://${SITE}/v1/issuance/events`], card: null, text: m.text, text_sha: m.text_sha } as Item);
      marks.push(m);
    }
  } catch { /* the closed posts are a convenience; the live drafts above are unaffected */ }
  const byId = new Map((marks ?? []).map((m) => [m.item_id, m]));
  const items = desk.items.map((i) => {
    const m = byId.get(i.id);
    const status = !m || m.action === "reopened" ? "draft" : m.action;
    // approved earlier, but the live numbers have moved since: approve again before posting
    const changed = status === "approved" && m!.text_sha !== i.text_sha;
    // approved_text: exactly what was approved (and what "I posted it" records); text stays the live draft
    return { ...i, status: changed ? "approved_changed" : status, reason: m?.action === "skipped" ? m.reason : null, decided_at: m && m.action !== "reopened" ? m.created_at : null,
      approved_text: m && (m.action === "approved" || m.action === "posted") ? m.text : null };
  });
  return {
    status: 200,
    body: {
      data: {
        as_of: desk.as_of, week: desk.week, items, unavailable: desk.gaps, choices_reason: marksReason, skip_summary: summary,
        rules: "Drafts are rebuilt from live data every time the Desk opens. Approve re-reads them first. keldrin never posts: copy, post by hand, then mark it posted. Adoption numbers are monthly, not on the weekly Desk.",
      },
      meta: { as_of: desk.as_of, private: true },
    },
  };
}

type WriteDb = { query: PGlite["query"]; writeOne?: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };
const bad = (status: number, code: string, message: string, extra: Record<string, unknown> = {}): Out => ({ status, body: { error: { code, message, ...extra } } });

/** POST /v1/internal/content-desk { item_id, action, reason?, text_sha? }. The text stored is the server's own live draft. */
export async function markItem(db: PGlite & WriteDb, deps: DeskDeps, raw: unknown, now = new Date()): Promise<Out> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return bad(400, "BAD_REQUEST", "send a JSON object");
  const b = raw as Record<string, unknown>;
  const action = String(b.action ?? ""), id = String(b.item_id ?? ""), reason = b.reason == null ? "" : String(b.reason);
  if (!(ACTIONS as readonly string[]).includes(action)) return bad(400, "BAD_ACTION", "action must be approved, skipped, posted or reopened");
  if (!/^[A-Za-z0-9:_.-]{1,120}$/.test(id)) return bad(400, "BAD_ITEM", "unknown item");
  if (action === "skipped" && !(SKIP_REASONS as readonly string[]).includes(reason)) return bad(400, "BAD_REASON", "pick a reason: " + SKIP_REASONS.join(", "));
  let rec: { pillar: string; text: string; text_sha: string };
  if (action === "posted" || action === "reopened") {
    // these record what happened to the post the founder already chose: the approved text, not whatever is live now
    let last: J;
    try { last = (await db.query<J>("SELECT action, pillar, text, text_sha FROM content_desk_marks WHERE item_id = $1 ORDER BY id DESC LIMIT 1", [id])).rows[0]; }
    catch { return bad(503, "UNAVAILABLE", "Your choice could not be saved right now."); }
    if (action === "posted" && last?.action !== "approved") return bad(409, "NOT_APPROVED", "Approve the post first, then mark it posted.");
    if (action === "reopened" && (!last || last.action === "reopened")) return bad(409, "NOTHING_TO_UNDO", "There is no choice to undo.");
    rec = { pillar: last.pillar, text: last.text, text_sha: last.text_sha };
  } else {
    const desk = await buildDesk(db, deps, now);
    const it = desk.items.find((i) => i.id === id);
    if (!it) return bad(409, "GONE", "This post is no longer in the live data (the numbers moved on). Reload the Desk.");
    if (action === "approved" && b.text_sha !== it.text_sha) return bad(409, "CHANGED", "The numbers changed since you opened this. Read the new text, then approve again.", { item: it });
    rec = it;
  }
  try {
    const args = [id, action, action === "skipped" ? reason : "", rec.pillar, rec.text, rec.text_sha];
    const r = db.writeOne ? await db.writeOne(MARK_SQL, args) : await db.query<J>(MARK_SQL, args);
    const result = (r.rows[0] as J)?.result;
    if (result === "rate_limited") return bad(429, "RATE_LIMITED", "Too many choices today.");
    if (result !== "ok") return bad(503, "UNAVAILABLE", "Your choice could not be saved right now.");
    return { status: 200, body: { data: { item_id: id, action, text_sha: rec.text_sha, saved: true } } };
  } catch (e) {
    return bad(503, "UNAVAILABLE", /does not exist/i.test(String((e as Error)?.message)) ? "Not set up yet (one database step)." : "Your choice could not be saved right now.");
  }
}

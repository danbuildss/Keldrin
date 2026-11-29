import type { PGlite } from "@electric-sql/pglite";
import { assetCheck } from "./assetCheck.ts";
import { listEvents } from "./events.ts";
import { svgToPng } from "./stockid.ts";

// Shareable stock cards (main-site plan step 2): a 1200×630 link preview for each tracked stock, built only from the
// same verified answers the API serves (Asset Check + corporate-action events). Facts with dates, never advice.

const ADDR = /^0x[0-9a-fA-F]{40}$/;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string) => { const d = new Date(iso); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** One colour per coverage level, shared with the homepage and Explorer. */
export const COVERAGE_COLOURS: Record<string, string> = { full: "#0000FF", market: "#6B5CF5", identity: "#6E6E7E", unverified: "#B04A4A", unknown: "#6E6E7E" };

export type StockCard = {
  symbol: string; name: string | null; contract: string; coverage: string;
  nav: { value: string; updated_at: string } | null;
  gap: { pct: number; threshold: number; market_closed: boolean } | null;
  dex: { price: string; venue: string } | null;
  next: { type: string; per_share: string | null; expected: string; overdue: boolean } | null;
  nav_stale: boolean;
  /** true when a live read failed: the card says "unavailable right now" and must not be cached long */
  degraded: boolean;
  nav_feed_missing: boolean;
  as_of: string;
};

/** Resolve a symbol or address to one tracked asset (exact symbol; ambiguous symbols are refused). */
export async function resolveAsset(db: PGlite, token: string): Promise<{ contract_address: string; symbol: string; name: string | null } | null> {
  const q = ADDR.test(token) ? "SELECT contract_address, symbol, name FROM assets WHERE lower(contract_address) = lower($1)" : "SELECT contract_address, symbol, name FROM assets WHERE symbol = $1";
  let rows = (await db.query<{ contract_address: string; symbol: string; name: string | null }>(q, [token])).rows;
  if (rows.length === 0 && !ADDR.test(token)) rows = (await db.query<{ contract_address: string; symbol: string; name: string | null }>("SELECT contract_address, symbol, name FROM assets WHERE lower(symbol) = lower($1)", [token])).rows;
  return rows.length === 1 ? rows[0] : null;
}

export async function stockCardData(db: PGlite, token: string, now = new Date(), check = assetCheck): Promise<StockCard | null> {
  const a = await resolveAsset(db, token);
  if (!a) return null;
  const out = await check(db, a.contract_address, now);
  const d = out.status === 200 ? (out.body as { data: { checks: { id: string; result?: string; code?: string; evidence: Record<string, unknown> | null }[]; coverage_level: string | null } }).data : null;
  const chk = (id: string) => d?.checks.find((c) => c.id === id);
  const ev = (id: string) => d?.checks.find((c) => c.id === id)?.evidence ?? null;
  const navE = ev("nav_freshness"), gapE = ev("nav_dex_gap"), dexE = ev("dex_price");
  const today = now.toISOString().slice(0, 10);
  // earliest action not yet applied onchain, including overdue ones (never hidden as "none")
  let eventsOk = true;
  const next = (await listEvents(db, { contract: a.contract_address }).catch(() => { eventsOk = false; return []; }))
    .filter((e) => !e.adjusted_at && e.expected_adjustment_date)
    .sort((x, y) => String(x.expected_adjustment_date).localeCompare(String(y.expected_adjustment_date)))[0];
  return {
    symbol: a.symbol, name: a.name, contract: a.contract_address, coverage: d?.coverage_level ?? "unknown",
    nav: navE && typeof navE.nav === "string" && typeof navE.updated_at === "string" ? { value: navE.nav, updated_at: navE.updated_at } : null,
    gap: gapE && typeof gapE.gap_pct === "number" ? { pct: gapE.gap_pct, threshold: Number(gapE.threshold_pct), market_closed: !!gapE.gap_reflects_market_closure } : null,
    dex: dexE && typeof dexE.price_usd === "string" ? { price: dexE.price_usd, venue: String(dexE.venue ?? "DEX") } : null,
    next: next ? { type: String(next.event_type), per_share: next.per_share ? String(next.per_share) : null, expected: String(next.expected_adjustment_date), overdue: String(next.expected_adjustment_date) < today } : null,
    nav_stale: !!navE && chk("nav_freshness")?.result !== "pass",
    degraded: !d || !eventsOk || (chk("nav_feed")?.code !== "no_nav_feed" && !navE) || chk("corporate_action")?.result === "unknown",
    nav_feed_missing: chk("nav_feed")?.code === "no_nav_feed",
    as_of: now.toISOString(),
  };
}

export function stockCardSvg(c: StockCard): string {
  const col = COVERAGE_COLOURS[c.coverage] ?? COVERAGE_COLOURS.unknown;
  const chip = `${c.coverage.toUpperCase()} COVERAGE`;
  const chipW = 40 + chip.length * 11;
  const tile = (x: number, label: string, value: string, sub: string) => `<rect x="${x}" y="300" width="340" height="170" rx="20" fill="#F5F5F8"/>
<text x="${x + 26}" y="342" font-family="JetBrains Mono" font-size="16" letter-spacing="1.5" fill="#6B6B73">${esc(label)}</text>
<text x="${x + 26}" y="404" font-family="Inter" font-weight="600" font-size="${value.length > 9 ? 40 : 50}" letter-spacing="-1.5" fill="#0B0B0F">${esc(value)}</text>
<text x="${x + 26}" y="444" font-family="Inter" font-size="${sub.length > 30 ? 15 : sub.length > 26 ? 17 : 19}" fill="#6B6B73">${esc(sub)}</text>`;
  const venue = (v: string) => v.replace(/_v\d+$/, "").replace(/^./, (x) => x.toUpperCase());
  // first tile: the official NAV; for stocks without a verified NAV feed, the verified DEX price instead (labelled as such)
  const noNav = c.nav_feed_missing ? "no verified NAV feed yet" : "NAV unavailable right now";
  const first: [string, string, string] = c.nav ? ["OFFICIAL NAV", "$" + Number(c.nav.value).toFixed(2), "Chainlink · " + day(c.nav.updated_at) + (c.nav_stale ? " · stale" : "")]
    : c.dex ? ["DEX PRICE", "$" + Number(c.dex.price).toFixed(2), `verified ${venue(c.dex.venue)} pool`] : ["OFFICIAL NAV", "—", noNav];
  const over = c.gap ? Math.abs(c.gap.pct) > c.gap.threshold : false;
  // second tile: the gap when there is a NAV; otherwise whichever of NAV / DEX price the first tile did not show
  const gap: [string, string, string] = c.nav
    ? (c.gap ? ["DEX VS NAV", (c.gap.pct >= 0 ? "+" : "") + c.gap.pct.toFixed(1) + "%", (over ? `above the ${c.gap.threshold}% threshold` : "verified pool") + (c.gap.market_closed ? " · market closed" : "")] : ["DEX VS NAV", "—", "no verified gap"])
    : c.dex ? ["OFFICIAL NAV", "—", noNav] : ["DEX PRICE", "—", "no verified price right now"];
  const nd = c.next ? new Date(c.next.expected + "T00:00:00Z") : null;
  const next = c.next && nd ? [c.next.per_share ? "$" + Number(c.next.per_share).toFixed(2) : c.next.type, `${c.next.type} · ${c.next.overdue ? "overdue since" : "expected"} ${nd.getUTCDate()} ${MON[nd.getUTCMonth()]}`]
    : c.degraded ? ["—", "calendar unavailable right now"] : ["none", "none on keldrin's calendar"];
  const sym = c.symbol.length > 9 ? 72 : 96;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<rect width="1200" height="630" fill="#fff"/>
<rect x="0" y="0" width="1200" height="10" fill="${col}"/>
<path transform="translate(64,62) scale(1.3)" fill="#0000FF" fill-rule="evenodd" d="M3 4h26l-5 24H8L3 4zm11 6v12h4V10h-4z"/>
<text x="114" y="94" font-family="Inter" font-weight="700" font-size="32" letter-spacing="-1" fill="#0B0B0F">keldrin</text>
<rect x="${1136 - chipW}" y="62" width="${chipW}" height="40" rx="20" fill="${col}"/>
<text x="${1136 - chipW / 2}" y="89" text-anchor="middle" font-family="JetBrains Mono" font-size="16" letter-spacing="1.5" fill="#fff">${esc(chip)}</text>
<text x="64" y="210" font-family="Inter" font-weight="600" font-size="${sym}" letter-spacing="-4" fill="#0B0B0F">${esc(c.symbol)}</text>
<text x="66" y="256" font-family="Inter" font-size="24" fill="#55555D">${esc((c.name ?? "Tokenized stock").slice(0, 48))} · Coinbase · Base</text>
${tile(64, ...first)}
${tile(430, ...gap)}
${tile(796, "NEXT ACTION", next[0], next[1])}
<text x="64" y="556" font-family="JetBrains Mono" font-size="18" fill="#6B6B73">usekeldrin.co/stocks/${esc(c.symbol)} · as of ${day(c.as_of)}</text>
<text x="1136" y="556" text-anchor="end" font-family="Inter" font-weight="600" font-size="20" fill="#0B0B0F">Facts with evidence. Not advice.</text>
</svg>`;
}

export const stockCardPng = (c: StockCard) => svgToPng(stockCardSvg(c));

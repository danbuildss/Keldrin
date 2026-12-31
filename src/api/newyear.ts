import { CAMPAIGN_ASSET_CHECK_SQL, CAMPAIGN_EVENT_SQL } from "../db/pg.ts";
import { clientHash } from "./trial.ts";
import { svgToPng } from "./stockid.ts";

// "check in for 2027" (keldrin x GiftedStock; founder approved the plan 2026-12-28). The /newyear page: an address,
// a real Asset Check run by keldrin's server, a 2027 card that says only what passed, a share, a claim on GiftedStock.
// Rows are stored only while a checked_new_v1 / checked_holder_v1 campaign is open (the database functions decide).

type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>; writeOne?: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };
type Check = { id: string; result: string; code?: string };

export const EVENT_KINDS = new Set(["page_view", "wallet_pass", "wallet_reject", "check_run", "card_made", "share_click", "claim_click", "done_view"]);
/** Kinds the page may report itself; wallet_pass/reject and check_run are written only by the server. */
export const PAGE_KINDS = new Set(["page_view", "card_made", "share_click", "claim_click", "done_view"]);
const ADDR = /^0x[0-9a-f]{40}$/;

async function write(db: Db, sql: string, args: unknown[], ms: number): Promise<boolean> {
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    const r = await Promise.race([db.writeOne ? db.writeOne(sql, args) : db.query(sql, args), new Promise<null>((ok) => (t = setTimeout(() => ok(null), ms)))]);
    return !!r && Number((r.rows[0] as Record<string, unknown> | undefined)?.n ?? 0) > 0;
  } catch { return false; } finally { clearTimeout(t); }
}

/** Counts unique visitors without an address: keyed, changes every UTC day, and never equal to the usage log's hash,
 *  so a visitor cannot be joined to API requests or followed across days. Rows with an address carry no hash. */
export function visitorHash(client: string, now = new Date()): string {
  return clientHash(`newyear|${now.toISOString().slice(0, 10)}|${client}`);
}

/** One page event. Never throws, never slows the page. A bad kind, address or label is dropped. */
export async function campaignEvent(db: Db, kind: string, address: string | null, label: string, client: string): Promise<boolean> {
  if (!EVENT_KINDS.has(kind)) return false;
  const a = address ? address.toLowerCase() : "";
  if (a && !ADDR.test(a)) return false;
  const l = /^[A-Za-z0-9_.]{0,40}$/.test(label) ? label : "";
  return write(db, CAMPAIGN_EVENT_SQL, [kind, a, l, a ? "" : visitorHash(client)], 400);
}

/** Store an Asset Check that keldrin's server just ran for this address (results as "check_id:result"). */
export async function recordAssetCheck(db: Db, address: string, contract: string, symbol: string, status: string, checks: Check[]): Promise<boolean> {
  const a = address.toLowerCase(), c = contract.toLowerCase();
  if (!ADDR.test(a) || !ADDR.test(c) || !/^[A-Za-z0-9.]{1,16}$/.test(symbol) || !/^[a-z_]{1,40}$/.test(status)) return false;
  const results = checks.filter((k) => /^[a-z_]{1,40}$/.test(k.id) && /^[a-z]{1,10}$/.test(k.result)).map((k) => `${k.id}:${k.result}`);
  return write(db, CAMPAIGN_ASSET_CHECK_SQL, [a, c, symbol, status, results], 1_500);
}

/** What the 2027 card may say. Only checks that passed are named; nothing is called "verified" as a whole, and a
 *  failed check says so. The market session is a plain fact (open/closed), never a pass. */
export function cardFacts(status: string, results: string[]): { lines: string[]; flagged: boolean } {
  const r = new Map(results.map((x) => { const i = x.indexOf(":"); return [x.slice(0, i), x.slice(i + 1)] as [string, string]; }));
  const flagged = status === "verification_failed" || [...r.values()].includes("fail");
  if (flagged) return { lines: ["keldrin flagged something on this token"], flagged };
  const out: string[] = [];
  if (r.get("identity") === "pass") out.push("real token ✓");
  if (r.get("nav_freshness") === "pass" && r.get("nav_feed") === "pass") out.push("NAV fresh ✓");
  if (r.get("nav_dex_gap") === "pass") out.push("DEX near NAV ✓");
  if (r.get("corporate_action") === "pass") out.push("no corporate action due ✓");
  const ses = r.get("market_session");
  if (ses === "pass") out.push("market open");
  else if (ses === "review") out.push("market closed");
  return { lines: out.length ? out : ["checked with keldrin"], flagged };
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

/** The 2027 card, 1200 × 630. `d` is the Stock ID answer (title, address_short); `chk` the stored check. */
export function newyearCardSvg(d: { title?: string; address_short?: string; holder_rank?: number | null }, chk: { symbol: string; status: string; results: string[] }): string {
  const { lines, flagged } = cardFacts(chk.status, chk.results);
  const chips = lines.slice(0, 5);
  // chips: one row, wrapping to a second when full
  let x = 72, y = 392;
  const placed = chips.map((t) => {
    const w = Math.round(t.length * 13.2 + 40);
    if (x + w > 1128) { x = 72; y += 62; }
    const s = `<rect x="${x}" y="${y}" width="${w}" height="50" fill="#fff" fill-opacity="${flagged ? 1 : 0.12}" stroke="#fff" stroke-opacity="0.5"/><text x="${x + 20}" y="${y + 32}" font-family="Inter" font-weight="600" font-size="22" fill="${flagged ? "#0000FF" : "#fff"}">${esc(t)}</text>`;
    x += w + 12;
    return s;
  });
  const title = esc(d.title ?? "Stock ID");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<rect width="1200" height="630" fill="#0000FF"/>
<rect x="24" y="24" width="1152" height="582" fill="none" stroke="#fff" stroke-opacity="0.35" stroke-width="2"/>
<text x="72" y="96" font-family="JetBrains Mono" font-size="18" letter-spacing="2" fill="#fff" fill-opacity="0.85">STOCK ID · 2027 EDITION · CHECK IN FOR 2027</text>
<text x="1128" y="140" text-anchor="end" font-family="Inter" font-weight="700" font-size="140" letter-spacing="-6" fill="#fff" fill-opacity="0.14">2027</text>
<text x="72" y="140" font-family="JetBrains Mono" font-size="20" fill="#fff" fill-opacity="0.7">${esc(d.address_short ?? "")}</text>
<text x="70" y="218" font-family="Inter" font-weight="700" font-size="64" letter-spacing="-2" fill="#fff">${title}</text>
<text x="72" y="300" font-family="JetBrains Mono" font-size="16" letter-spacing="2" fill="#fff" fill-opacity="0.75">FIRST CHECK OF 2027</text>
<text x="72" y="356" font-family="Inter" font-weight="700" font-size="44" letter-spacing="-1" fill="#fff">${esc(chk.symbol)}</text>
${placed.join("\n")}
<text x="72" y="566" font-family="Inter" font-weight="600" font-size="26" letter-spacing="-0.8" fill="#fff">keldrin</text>
<text x="180" y="566" font-family="JetBrains Mono" font-size="14" fill="#fff" fill-opacity="0.7">check before you hold · usekeldrin.co/newyear · public data, not advice</text>
</svg>`;
}

export async function newyearCardPng(d: Parameters<typeof newyearCardSvg>[0], chk: Parameters<typeof newyearCardSvg>[1]): Promise<Uint8Array> {
  return svgToPng(newyearCardSvg(d, chk));
}

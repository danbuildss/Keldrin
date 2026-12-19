import type { IncomingMessage } from "node:http";
import type { PGlite } from "@electric-sql/pglite";
import { REQUEST_LOG_SQL, STOCKID_EVENT_SQL } from "../db/pg.ts";
import { clientHash } from "./trial.ts";
import { notFoundKind } from "./helpErrors.ts";

// Strategy v2 Phase 3: measure genuine external usage without accounts or keys. One row per request that reaches the
// function (CDN-cached answers never do, so counts undercount the busiest routes). No request content and no IP address
// are stored: a salted one-way hash of the address (stable, so a returning client can be counted), the route template,
// status, latency, client type, an optional self-declared client name (x-keldrin-client) and the MCP tool name.
// keldrin's own checks mark themselves with x-keldrin-internal: 1 and are excluded from every external count.

const ADDR = /0x[0-9a-fA-F]{40}/g;
const SITES = /^https?:\/\/(www\.)?(usekeldrin\.co|keldrin\.vercel\.app)(\/|$)/;

const KNOWN = new Set(["/", "/health", "/llms.txt", "/mcp", "/openapi.json", "/v1/reason-codes", "/stockid/og.png", "/v1", "/v1/actions", "/v1/actions/{record_id}", "/v1/adoption/leaderboard", "/v1/assets", "/v1/calendar", "/v1/changes", "/v1/contact", "/v1/events", "/v1/feedback", "/v1/internal/inbox", "/v1/internal/notes", "/v1/internal/notes/file", "/v1/internal/usage", "/v1/issuance/events", "/v1/comparisons", "/v1/market/session", "/v1/overview", "/v1/pairs", "/v1/pairs/overview", "/v1/report", "/v1/snapshot", "/v1/stats", "/v1/stockid/event", "/v1/stockid/stats", "/v1/stockid/{contract}", "/research/preview/{token}", "/research/{date}", "/x402/snapshot", "/x402/report", "/x402/check", "/x402/events", "/x402/market-context", "/x402/dex", "/x402/adoption"]);
const KNOWN_RE = [
  /^\/v1\/assets\/\{(contract|symbol|placeholder|invalid)\}(\/(check|dex|market-context|corporate-actions|earnings|adoption|risk|nav\/history))?$/,
  /^\/stocks\/\{(contract|symbol)\}(\.png)?$/,
  /^\/stockid\/\{contract\}(\.png)?$/,
  /^\/research\/(latest|index|\{date\})\.(json|md|png)$/,
];

/** Route template for the private request log. Addresses become {contract}; tickers, dates, record ids and preview
 *  tokens become placeholders; a non-address in the address slot becomes {symbol}, {placeholder} or {invalid}. Only a
 *  known route shape is stored: anything else is stored as its kind (helpErrors.notFoundKind), never its text. */
export function routeTemplate(path: string, status: number): string {
  const t = path.replace(ADDR, "{contract}")
    .replace(/^\/v1\/assets\/([^/]+)(?=\/|$)/, (m, seg: string) => (seg === "{contract}" ? m : `/v1/assets/${/^(%7B|\{).*(%7D|\})$/i.test(seg) ? "{placeholder}" : /^[A-Za-z][A-Za-z0-9.]{0,11}$/.test(seg) ? "{symbol}" : "{invalid}"}`))
    .replace(/^\/v1\/actions\/[^/]+$/, "/v1/actions/{record_id}")
    .replace(/^\/stocks\/(?!\{contract\})[A-Za-z0-9.-]{1,24}?(\.png)?$/, (_m, png?: string) => `/stocks/{symbol}${png ?? ""}`)
    .replace(/^\/research\/preview\/[^/]+$/, "/research/preview/{token}")
    .replace(/^\/research\/\d{4}-\d{2}-\d{2}/, "/research/{date}");
  if (KNOWN.has(t) || KNOWN_RE.some((r) => r.test(t))) return t;
  return status >= 400 ? notFoundKind(path) : "(other)";
}

export function clientKind(req: IncomingMessage, path: string): "website" | "browser" | "cli" | "mcp" | "script" | "unknown" {
  const ua = String(req.headers["user-agent"] ?? "");
  if (path === "/mcp" && req.method === "POST") return "mcp";
  if (/^keldrin-cli\//.test(ua)) return "cli";
  const from = String(req.headers["origin"] ?? req.headers["referer"] ?? "");
  if (/Mozilla\//.test(ua)) return SITES.test(from) ? "website" : "browser";
  if (/curl|wget|python|requests|aiohttp|httpx|node|undici|axios|got|go-http|okhttp|java|ruby|php|deno|bun|postman|insomnia/i.test(ua)) return "script";
  return "unknown";
}

/** Self-declared client name: the x-keldrin-client header, or ?client= (easier from a browser or a shared link). */
export function clientName(req: IncomingMessage): string | null {
  let q = "";
  try { q = new URL(req.url ?? "/", "http://localhost").searchParams.get("client") ?? ""; } catch { /* malformed URL: no name */ }
  const v = String(req.headers["x-keldrin-client"] ?? q).trim();
  return /^[A-Za-z0-9._/-]{1,40}$/.test(v) ? v : null;
}

type LogDb = { query: PGlite["query"]; writeOne?: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

/** Append one row; never throws and never takes longer than `ms`. */
export async function logRequest(db: LogDb, row: { route: string; method: string; status: number; ms: number; kind: string; name: string | null; tool: string | null; client: string; internal: boolean }, ms = 250): Promise<void> {
  try {
    const args = [row.route, ["GET", "HEAD", "POST"].includes(row.method) ? row.method : "GET", row.status, Math.max(0, Math.round(row.ms)), row.kind, row.name ?? "", row.tool ?? "", clientHash(row.client), row.internal];
    const write = db.writeOne ? db.writeOne(REQUEST_LOG_SQL, args) : db.query(REQUEST_LOG_SQL, args);
    let t: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([write, new Promise((r) => (t = setTimeout(r, ms)))]).finally(() => clearTimeout(t));
  } catch {
    // logging must never affect an answer
  }
}

/** Aggregates only (see usage_summary in 018_api_requests.sql). */
export async function usageSummary(db: LogDb, days: number, detail: boolean): Promise<Record<string, unknown> | null> {
  try {
    const r = await db.query<{ u: Record<string, unknown> }>("SELECT usage_summary($1, $2) AS u", [days, detail]);
    const u = r.rows[0]?.u;
    return typeof u === "string" ? JSON.parse(u) : (u ?? null);
  } catch {
    return null;
  }
}

/** Stock ID campaign counter: kind + identity label + hashed client; never the looked-up address. Never throws. */
export async function stockIdEvent(db: LogDb, kind: string, label: string | null, client: string): Promise<void> {
  try {
    const args = [kind, label && /^[a-z_]{1,40}$/.test(label) ? label : "", clientHash(client)];
    const w = db.writeOne ? db.writeOne(STOCKID_EVENT_SQL, args) : db.query(STOCKID_EVENT_SQL, args);
    let t: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([w, new Promise((r) => (t = setTimeout(r, 250)))]).finally(() => clearTimeout(t));
  } catch {
    // counters must never affect an answer
  }
}

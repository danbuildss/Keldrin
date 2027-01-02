import type { IncomingMessage } from "node:http";
import { memo, memoOn, MEMO_TTL } from "./memo.ts";
import type { PGlite } from "@electric-sql/pglite";
import { REQUEST_LOG_SQL, REQUEST_LOG_V1_SQL, STOCKID_EVENT_SQL } from "../db/pg.ts";
import { clientHash } from "./trial.ts";
import { notFoundKind } from "./helpErrors.ts";

// Strategy v2 Phase 3: measure genuine external usage without accounts or keys. One row per request that reaches the
// function (CDN-cached answers never do, so counts undercount the busiest routes). No request content and no IP address
// are stored: a salted one-way hash of the address (stable, so a returning client can be counted), the route template,
// status, latency, client type, an optional self-declared client name (x-keldrin-client) and the MCP tool name.
// keldrin's own checks mark themselves with x-keldrin-internal: 1 and are excluded from every external count.

const ADDR = /0x[0-9a-fA-F]{40}/g;
const SITES = /^https?:\/\/(www\.)?(usekeldrin\.co|keldrin\.vercel\.app)(\/|$)/;

const KNOWN = new Set(["/", "/health", "/llms.txt", "/mcp", "/openapi.json", "/v1/reason-codes", "/stockid/og.png", "/v1", "/v1/actions", "/v1/actions/{record_id}", "/v1/adoption/leaderboard", "/v1/assets", "/v1/calendar", "/v1/changes", "/v1/contact", "/v1/events", "/v1/feedback", "/v1/internal/inbox", "/v1/internal/notes", "/v1/internal/notes/file", "/v1/internal/usage", "/v1/issuance/events", "/v1/comparisons", "/v1/market/session", "/v1/overview", "/v1/pairs", "/v1/pairs/overview", "/v1/report", "/v1/snapshot", "/v1/stats", "/v1/stockid/event", "/v1/stockid/stats", "/v1/stockid/{contract}", "/research/preview/{token}", "/research/{date}", "/x402/snapshot", "/x402/report", "/x402/check", "/x402/events", "/x402/market-context", "/x402/dex", "/x402/adoption", "/x402/agent/asset-check", "/x402/risk", "/x402/earnings", "/x402/guard/topup/10", "/x402/guard/topup/50", "/x402/guard/topup/200", "/v1/guard/credits/topup", "/v1/agent/asset-check", "/.well-known/agent.json", "/.well-known/vapi.json", "/.well-known/agent-card.json"]);
const KNOWN_RE = [
  /^\/v1\/assets\/\{(contract|symbol|placeholder|invalid)\}(\/(check|dex|market-context|corporate-actions|earnings|adoption|risk|nav\/history))?$/,
  /^\/stocks\/\{(contract|symbol)\}(\.png)?$/,
  /^\/stockid\/\{contract\}(\.png)?$/,
  /^\/research\/(latest|index|\{date\})\.(json|md|png)$/,
  /^\/v1\/guard(\/(usage|watchlists|events|endpoints)(\/\{id\}(\/test)?)?|\/deliveries\/\{id\}\/replay|\/test-hook\/\{id\})?$/,
  /^\/v1\/internal\/guard(-health)?$/,
  /^\/v1\/app\/(session|me|redeem|keys(\/\{id\})?|channels\/(discord|telegram|\{id\}\/types)|guard(\/[a-z/{}-]+)?)$|^\/v1\/telegram\/webhook$/, // the keldrin app (2027-01-02)
  /^\/v1\/guard\/(credits(\/(topup|claim))?|wallets(\/(challenge|\{contract\}))?)$/, // credits and wallet top-ups (2027-01-02)
];

/** Route template for the private request log. Addresses become {contract}; tickers, dates, record ids and preview
 *  tokens become placeholders; a non-address in the address slot becomes {symbol}, {placeholder} or {invalid}. Only a
 *  known route shape is stored: anything else is stored as its kind (helpErrors.notFoundKind), never its text. */
export function routeTemplate(path: string, status: number): string {
  const t = path.replace(ADDR, "{contract}").replace(/^(\/v1\/guard\/(?:watchlists|events|endpoints|deliveries|test-hook)\/)(?:g[wed]|gev|gd)_[0-9a-z]+/, "$1{id}")
    .replace(/^(\/v1\/app\/(?:guard\/(?:watchlists|events|endpoints|deliveries)|channels)\/)(?:g[wed]|gev|gd)_[0-9a-z]+/, "$1{id}").replace(/^\/v1\/app\/keys\/kg_(live|test)_[0-9A-Za-z]+$/, "/v1/app/keys/{id}")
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

// Usage channels (migration 037, founder yes 2026-12-21): which app, which listing, which linking site. Each value is
// a short label from a fixed shape; the User-Agent, the referrer path and the MCP message are never stored.
/** Software family from the User-Agent, checked in order against a fixed list (first match wins). */
const APPS: [RegExp, string][] = [
  [/googlebot|bingbot|bingpreview|duckduckbot|yandexbot|baiduspider|applebot|gptbot|oai-searchbot|claudebot|claude-searchbot|perplexitybot|ccbot|bytespider|amazonbot|meta-externalagent|facebookexternalhit|twitterbot|slurp|ahrefsbot|semrushbot|mj12bot|dotbot|petalbot|\bcrawler\b|\bspider\b/i, "crawler"],
  [/^keldrin-cli\//, "keldrin-cli"],
  [/claude-code/i, "claude-code"],
  [/claude/i, "claude"],
  [/chatgpt|openai/i, "openai"],
  [/cursor/i, "cursor"],
  [/windsurf|codeium/i, "windsurf"],
  [/\bcline\b/i, "cline"],
  [/vscode|visual studio code/i, "vscode"],
  [/goose/i, "goose"],
  [/bankr/i, "bankr"],
  [/n8n/i, "n8n"],
  [/langchain|langgraph/i, "langchain"],
  [/eliza/i, "eliza"],
  [/x402/i, "x402-client"],
  [/python|aiohttp|httpx|requests\//i, "python"],
  [/\bnode\b|undici|axios|node-fetch|\bgot\b|deno|\bbun\//i, "javascript"],
  [/curl|wget/i, "curl"],
  [/go-http/i, "go"],
  [/java|okhttp/i, "java"],
  [/postman|insomnia/i, "api-tool"],
  [/Mozilla\//, "web-browser"],
];

/** A label from an untrusted string: lowercase, other characters become "-", cut to `max`; null when nothing is left. */
export function slugLabel(v: unknown, max: number, dots = true): string | null {
  if (typeof v !== "string") return null;
  // cut first (an untrusted string can be 64 KB), then trim separators with a loop rather than an anchored regex
  let t = v.slice(0, max * 2).toLowerCase().replace(dots ? /[^a-z0-9._-]+/g : /[^a-z0-9-]+/g, "-");
  const sep = (c: string) => c === "-" || c === ".";
  let a = 0;
  while (a < t.length && sep(t[a])) a++;
  t = t.slice(a, a + max);
  let b = t.length;
  while (b > 0 && sep(t[b - 1])) b--;
  t = t.slice(0, b);
  return t ? t : null;
}

export function agentApp(req: IncomingMessage): string | null {
  const ua = String(req.headers["user-agent"] ?? "");
  if (!ua) return null;
  for (const [re, name] of APPS) if (re.test(ua)) return name;
  return "other";
}

/** The client name an MCP app announces in initialize (params.clientInfo.name), as a label. Self-declared. */
export function mcpClientName(msg: unknown): string | null {
  const m = msg as { method?: unknown; params?: { clientInfo?: { name?: unknown } } } | null;
  return m && m.method === "initialize" ? slugLabel(m.params?.clientInfo?.name, 40) : null;
}

/** The ?ref= tag (or x-keldrin-ref header) that each listing's link carries, e.g. /mcp?ref=mcp-registry. */
export function refTag(req: IncomingMessage): string | null {
  let q: string | null = null;
  try { q = new URL(req.url ?? "/", "http://localhost").searchParams.get("ref"); } catch { /* malformed URL */ }
  return slugLabel(req.headers["x-keldrin-ref"] ?? q, 30, false);
}

/** Host of the page that linked to this request (never its path); keldrin's own sites are skipped. */
export function referrerHost(req: IncomingMessage): string | null {
  const from = String(req.headers["referer"] ?? req.headers["origin"] ?? "");
  if (!from || SITES.test(from)) return null;
  try {
    const h = new URL(from).hostname.toLowerCase().replace(/^www\./, "");
    if (/^\d+(\.\d+){3}$/.test(h)) return null; // an IP address could be the caller's own machine: never stored
    if (/^keldrin[a-z0-9-]*\.vercel\.app$/.test(h)) return null; // keldrin's own preview deployments
    return /^[a-z0-9.-]{1,80}$/.test(h) && h.includes(".") ? h : null;
  } catch {
    return null;
  }
}

type LogDb = { query: PGlite["query"]; writeOne?: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

/** Append one row; never throws and never takes longer than `ms`. */
export async function logRequest(db: LogDb, row: { route: string; method: string; status: number; ms: number; kind: string; name: string | null; tool: string | null; client: string; internal: boolean; app?: string | null; mcpClient?: string | null; ref?: string | null; referrer?: string | null }, ms = 250): Promise<void> {
  try {
    const args = [row.route, ["GET", "HEAD", "POST"].includes(row.method) ? row.method : "GET", row.status, Math.max(0, Math.round(row.ms)), row.kind, row.name ?? "", row.tool ?? "", clientHash(row.client), row.internal];
    const run = (sql: string, a: unknown[]) => (db.writeOne ? db.writeOne(sql, a) : db.query(sql, a));
    // the 13-argument writer needs migration 037; until the founder's SQL step has run, fall back to the old one
    const write = run(REQUEST_LOG_SQL, [...args, row.app ?? "", row.mcpClient ?? "", row.ref ?? "", row.referrer ?? ""]).catch(() => run(REQUEST_LOG_V1_SQL, args));
    let t: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([write, new Promise((r) => (t = setTimeout(r, ms)))]).finally(() => clearTimeout(t));
  } catch {
    // logging must never affect an answer
  }
}

/** Aggregates only (see usage_summary in 018_api_requests.sql). */
export async function usageSummary(db: LogDb, days: number, detail: boolean): Promise<Record<string, unknown> | null> {
  // public counts (/v1/stats, /v1/analytics, inbox) reuse the summary for 2 minutes (infrastructure audit 2026-12-29,
  // step 1); the private detailed view (detail=true) always reads fresh
  if (!detail && memoOn()) return memo(db, `usage:${days}`, MEMO_TTL.usage, () => usageSummaryRead(db, days, false));
  return usageSummaryRead(db, days, detail);
}
async function usageSummaryRead(db: LogDb, days: number, detail: boolean): Promise<Record<string, unknown> | null> {
  try {
    const r = await db.query<{ u: Record<string, unknown> }>("SELECT usage_summary($1, $2) AS u", [days, detail]);
    const u = r.rows[0]?.u;
    return typeof u === "string" ? JSON.parse(u) : (u ?? null);
  } catch {
    return null;
  }
}

/** All-time counts from the permanent daily totals (usage_all_time in 038_usage_retention.sql); null if unavailable. */
export async function usageAllTime(db: LogDb): Promise<Record<string, unknown> | null> {
  try {
    const r = await db.query<{ u: Record<string, unknown> }>("SELECT usage_all_time() AS u");
    const u = r.rows[0]?.u;
    return typeof u === "string" ? JSON.parse(u) : (u ?? null);
  } catch {
    return null;
  }
}

/** Weekly returning users (usage_weekly in 039_usage_weekly.sql); null until the founder's SQL step has run. */
export async function usageWeekly(db: LogDb, weeks = 8): Promise<Record<string, unknown> | null> {
  try {
    const r = await db.query<{ u: Record<string, unknown> }>("SELECT usage_weekly($1) AS u", [weeks]);
    const u = r.rows[0]?.u;
    return typeof u === "string" ? JSON.parse(u) : (u ?? null);
  } catch {
    return null;
  }
}

/**
 * Usage truth A (043_usage_teams.sql): weekly active teams (self-declared names, confirmed ones kept apart), a weekly
 * funnel of new addresses and the noise counted separately. Null until the founder's SQL step has run. Never throws.
 */
export async function usageTeams(db: LogDb, weeks: number, confirmed: string[], funnel = true): Promise<Record<string, unknown> | null> {
  try {
    const r = await db.query<{ u: Record<string, unknown> }>("SELECT usage_teams($1, $2, $3) AS u", [weeks, confirmed.map((c) => c.toLowerCase()), funnel]);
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

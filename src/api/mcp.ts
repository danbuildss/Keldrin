import { lookupTicker } from "./helpErrors.ts";
import type { PGlite } from "@electric-sql/pglite";
import { assetCorporateActions } from "./assetActions.ts";
import { navHistory } from "./nav.ts";
import { assetRisk } from "./risk.ts";
import { assetEarnings } from "./earnings.ts";
import { assetAdoption, pairsOverview } from "./adoption.ts";
import { coverageMap } from "./coverage.ts";
import { marketContext } from "./marketContext.ts";
import { liveDex } from "./dex.ts";
import { specialistAssetCheck, parseAmount } from "./specialist.ts";
import { marketNow } from "../lib/marketSession.ts";
import { PACKAGE_VERSION } from "../version.ts";
import { assetCheck } from "./assetCheck.ts";
import { PAID, refundTry, report, reserveTry, snapshot, trialUnavailable, trialUsedUp } from "./trial.ts";

// Remote MCP server (Phase 9): Streamable HTTP, stateless, JSON responses (no SSE). POST /mcp with one JSON-RPC
// message. Read-only tools that call the same functions as the REST API, so an agent gets exactly what the API
// serves (verified data only, the same fail-closed rules and the same NAV switch). No sessions, no state.

export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const tokenArg = { type: "string", description: "Token contract address (0x…) or ticker: NVDAc, nvdac or NVDA all work when they name exactly one identity-verified token. Addresses are preferred." };
const ro = { readOnlyHint: true, idempotentHint: true, openWorldHint: false };

const TOOL_DEFS = [
  { name: "check_asset", title: "Asset Check before acting on a token", description: "The main check, in one call, for an app or agent about to interact with a tokenized stock: documented checks on verified records, each with result (pass/review/fail/unknown/info), reason code, timestamp and evidence: identity, issuance (tokens exist), official Chainlink NAV and its freshness, US exchange session for the underlying (not venue availability), verified DEX price, NAV vs DEX gap (2% threshold), measured liquidity (2% depth; you decide what is enough), corporate actions within 7 days, multiplier. Plus a rule-based status: all_checks_passed / review_required / insufficient_information / verification_failed. Not advice and never a statement that a trade is safe; 'unknown' never means fine.", inputSchema: { type: "object", properties: { token: tokenArg }, required: ["token"], additionalProperties: false }, annotations: { ...ro, idempotentHint: false } },
  { name: "asset_check_before_buy", title: "keldrin asset check: before you buy", description: "The specialist answer for an agent about to buy a tokenized stock: one result (all_passed / review / failed / unknown), every Asset Check with evidence, an optional amount_usd compared with the main pool's measured 2% buy depth (above it turns all_passed into review), as_of and a SHA-256 receipt of the answer. Same verified records as check_asset. Not advice and never a statement that a trade is safe; 'unknown' never means fine.", inputSchema: { type: "object", properties: { token: tokenArg, amount_usd: { type: "number", description: "Optional planned buy size in US dollars (positive, up to 6 decimals)" } }, required: ["token"], additionalProperties: false }, annotations: { ...ro, idempotentHint: false } },
  { name: "list_assets", title: "List tokenized stocks", description: "Coinbase tokenized stocks on Base that keldrin tracks: symbol, contract address, current multiplier (WAD) and coverage_level (full = verified Chainlink NAV feed; market = verified DEX pools, priced only when one is big enough; identity = identity and corporate actions). Optional `query` filters by symbol or name.", inputSchema: { type: "object", properties: { query: { type: "string", description: "Optional case-insensitive filter on symbol or name" }, with_nav_only: { type: "boolean", description: "Only tokens with an indexed Chainlink NAV feed" } }, additionalProperties: false }, annotations: ro },
  { name: "get_corporate_actions", title: "Corporate actions for a token", description: "Verified dividends, splits and multiplier changes for one token, applied and upcoming: multiplier before/after (WAD), effective time, SEC filing, onchain tx and evidence links. Balances never change; the multiplier does.", inputSchema: { type: "object", properties: { token: tokenArg }, required: ["token"], additionalProperties: false }, annotations: ro },
  { name: "get_nav_history", title: "Chainlink NAV history with proof", description: "Official Chainlink total-return NAV history for one token, each point with feed, phase, aggregator and round id (re-readable with getRoundData). interval=daily gives the last official in-session round per NYSE trading day; interval=round gives every official round. Missing days are listed, never filled. The NAV already includes dividends and splits.", inputSchema: { type: "object", properties: { token: tokenArg, interval: { type: "string", enum: ["daily", "round"], default: "daily" }, from: { type: "string", description: "YYYY-MM-DD" }, to: { type: "string", description: "YYYY-MM-DD" }, limit: { type: "integer", minimum: 1, maximum: 1000, description: "round interval only" } }, required: ["token"], additionalProperties: false }, annotations: ro },
  { name: "get_risk", title: "NAV-based risk for a token", description: "Volatility (30- and 60-day, annualized), max drawdown (since the first official close and over the last 90 closes, with peak and trough round ids) and 1/5/20-day returns, computed from official Chainlink total-return NAV daily closes. Facts from history, not a forecast or advice.", inputSchema: { type: "object", properties: { token: tokenArg }, required: ["token"], additionalProperties: false }, annotations: ro },
  { name: "get_earnings", title: "Earnings releases from SEC filings", description: "The company's earnings releases for a tokenized stock: SEC Form 8-K filings listing item 2.02 (Results of Operations), with SEC's exact acceptance time and links to the filing. Each re-checked against the filing's own headers on www.sec.gov. Facts only: no estimates or predicted dates.", inputSchema: { type: "object", properties: { token: tokenArg }, required: ["token"], additionalProperties: false }, annotations: ro },
  { name: "get_adoption", title: "Onchain adoption of a stock token", description: "How a tokenized stock is used as a pair asset on launch platforms (Clanker v5, Bankr, BaseStonk, Feel.cash and Sento): community tokens launched against it, pools traded, swaps and stock-side volume (net of the platform tax, the tax and gross) for 24h / 7d / all time, from independently verified pools. These pools price the community token in the stock; they are not a price for the stock. Facts, not recommendations.", inputSchema: { type: "object", properties: { token: tokenArg }, required: ["token"], additionalProperties: false }, annotations: ro },
  { name: "list_stock_pairs", title: "Stocks used as pairs, platform overview", description: "Tokenized stocks with verified launches on launch platforms (Clanker v5, Bankr, BaseStonk, Feel.cash and Sento), with launches, pools traded, swaps and stock-side volume, sorted by swaps: the top 25 rows by default (limit up to 500), with totals over all rows. A factual table, not a ranking or advice.", inputSchema: { type: "object", properties: { platform: { type: "string", enum: ["clanker", "bankr", "basestonk", "feelcash", "sento"] }, limit: { type: "integer", minimum: 1, maximum: 500, default: 25, description: "Rows to return (one row per stock and platform, top by swaps). Totals always cover every row." } }, additionalProperties: false }, annotations: ro },
  { name: "get_market_context", title: "Market context for a token", description: "US exchange session for the underlying stock now (open/pre/after/closed/weekend/holiday; not venue availability), next open/close, the latest Chainlink NAV read live with round id and age, staleness (fresh / expected_closed / unexpectedly_stale), and the main DEX price with its gap vs NAV. The NAV is the last published reference, not a live equity price.", inputSchema: { type: "object", properties: { token: tokenArg }, required: ["token"], additionalProperties: false }, annotations: { ...ro, idempotentHint: false } },
  { name: "get_dex_price", title: "Live DEX price on Base", description: "Live DEX price of one token read onchain at one block from keldrin's verified pools (Uniswap v3, Aerodrome, Slipstream, plain Uniswap v4 vs USDC/WETH/ETH): price per token in USD, main-pool 2% buy depth (USD needed to push the price up 2% in the main pool, walked over its real liquidity; not total liquidity or a routed quote), a sum across priced pools, the main (deepest usable) pool and every pool's status.", inputSchema: { type: "object", properties: { token: tokenArg }, required: ["token"], additionalProperties: false }, annotations: { ...ro, idempotentHint: false } },
  { name: "get_snapshot", title: "All verified stocks in one answer", description: "Every Coinbase tokenized stock on Base with a verified Chainlink NAV feed: latest NAV with round id, freshness, main DEX price with gap vs NAV, next corporate action, plus the US session. Uses the caller's 3 free snapshots/reports per day; after that it returns the paid x402 link ($0.05 USDC on Base) and never pays by itself.", inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: { ...ro, idempotentHint: false } },
  { name: "get_report", title: "Everything on one stock", description: "Corporate actions with evidence, market context (live NAV, freshness, DEX gap), 30 daily NAV closes with round ids and every verified DEX pool, for one token. Uses the caller's 3 free snapshots/reports per day; after that it returns the paid x402 link and never pays by itself.", inputSchema: { type: "object", properties: { token: tokenArg }, required: ["token"], additionalProperties: false }, annotations: { ...ro, idempotentHint: false } },
  { name: "get_market_session", title: "US exchange session now (underlying stock)", description: "Whether the US exchange regular session for the underlying stocks is open right now (NYSE calendar 2026-2027; beyond it: calendar_not_covered), with next open/close, last close and the extended-hours label (pre/post/overnight). Not whether any venue is trading a token: DEXs and other venues can trade outside these hours.", inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: { ...ro, idempotentHint: false } },
];
// the Claude connector directory reads the name from annotations.title as well as the top-level title (MCP spec 2025-06-18 allows both)
export const TOOLS = TOOL_DEFS.map((t) => ({ ...t, annotations: { ...t.annotations, title: t.title } }));

type Msg = { jsonrpc?: string; id?: string | number | null; method?: string; params?: any };
type Out = { status: number; body: unknown };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const ADDR = /^0x[0-9a-fA-F]{40}$/;

async function resolveToken(db: PGlite, token: unknown): Promise<string> {
  if (typeof token !== "string" || !token.trim()) throw new ToolError("token is required (contract address or ticker, e.g. NVDAc or NVDA)");
  const t = token.trim();
  if (ADDR.test(t)) return t;
  // the same ticker lookup as the REST API first (case-insensitive, NVDA → NVDAc, identity-verified tokens only,
  // never a guess), so a ticker names the same token everywhere
  const r = await lookupTicker(db, t, true);
  if (r === "ambiguous") throw new ToolError(`more than one tracked token has the ticker ${t.slice(0, 40)}; pass the contract address`);
  if (r) return r.contract;
  // then the earlier behaviour: an exact registry symbol in any identity state (check_asset then reports the failed identity)
  const m = (await db.query<{ contract_address: string }>("SELECT contract_address FROM assets WHERE symbol = $1", [t])).rows;
  if (m.length > 1) throw new ToolError(`${m.length} tokens use symbol ${t.slice(0, 40)}; pass the contract address`);
  if (m.length === 1) return m[0].contract_address;
  throw new ToolError(`no identity-verified token with the ticker ${t.slice(0, 40)}; use list_assets or a contract address`);
}
class ToolError extends Error {}

/** Turn an internal API result into an MCP tool result: one plain lead sentence + the JSON, or isError on non-200. */
function toolResult(out: Out, lead: (data: any) => string) {
  const body = out.body as any;
  if (out.status !== 200) {
    const e = body?.error ?? { code: "ERROR", message: "request failed" };
    return { content: [{ type: "text", text: `${e.code}: ${e.message}${e.hint ? " → " + e.hint : ""}` }], isError: true };
  }
  return { content: [{ type: "text", text: lead(body) }, { type: "text", text: JSON.stringify(body) }], structuredContent: body, isError: false };
}

async function callTool(db: PGlite, name: unknown, args: Record<string, unknown>, client: string) {
  const navOn = process.env.NAV_HISTORY_PUBLIC === "true";
  const navOff = { status: 503, body: { error: { code: "NAV_NOT_ENABLED", message: "NAV data is not publicly enabled on this server" } } };
  try {
    switch (name) {
      case "list_assets": {
        const q = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
        const cov = await coverageMap(db);
        const rows = (await db.query<{ symbol: string; contract_address: string; name: string; multiplier_wad: string; has_nav: boolean }>(
          "SELECT a.symbol, a.contract_address, a.name, a.multiplier_wad::text AS multiplier_wad, EXISTS (SELECT 1 FROM nav_feeds f WHERE lower(f.token_address)=lower(a.contract_address)) AS has_nav FROM assets a ORDER BY a.symbol",
        )).rows.filter((r) => (!q || r.symbol.toLowerCase().includes(q) || (r.name ?? "").toLowerCase().includes(q)) && (!args.with_nav_only || r.has_nav));
        const body = { data: rows.slice(0, 200).map((r) => ({ ...r, coverage_level: cov ? (cov.get(r.contract_address.toLowerCase())?.coverage_level ?? "unknown") : "unknown" })), meta: { count: rows.length, shown: Math.min(rows.length, 200), next: "check_asset {token}: every documented check on one token in one call (identity, NAV and freshness, session, DEX price and gap, liquidity, corporate actions)" } };
        return toolResult({ status: 200, body }, () => `${rows.length} tracked token(s)${q ? ` matching "${q}"` : ""}; ${rows.filter((r) => r.has_nav).length} with an indexed Chainlink NAV feed. Next: check_asset with a symbol or contract ${rows[0] ? `(e.g. ${rows[0].symbol})` : "(e.g. NVDAc)"} runs every documented check on it in one call.`);
      }
      case "get_corporate_actions": {
        const out = await assetCorporateActions(db, await resolveToken(db, args.token));
        return toolResult(out, (b) => `${b.meta.symbol}: ${b.meta.count} corporate action(s); next: ${(b.data.find((e: any) => e.status === "predicted")?.expected_adjustment_date ?? "none announced")}. Shares per token = multiplier / 1e18.`);
      }
      case "get_nav_history": {
        if (!navOn) return toolResult(navOff, () => "");
        const q = new URLSearchParams();
        for (const k of ["interval", "from", "to"]) if (typeof args[k] === "string") q.set(k, args[k] as string);
        if (typeof args.limit === "number") q.set("limit", String(args.limit));
        const out = await navHistory(db, await resolveToken(db, args.token), q);
        return toolResult(out, (b) => `${b.meta.symbol}: ${b.meta.count} ${b.meta.interval} NAV point(s) ${b.meta.from}..${b.meta.to}; verification ${b.meta.quality.verification.verdict}; missing trading days: ${(b.meta.quality.missing_trading_days ?? []).length}. Total-return NAV: do not apply the multiplier again.`);
      }
      case "get_risk": {
        if (!navOn) return toolResult(navOff, () => "");
        const out = await assetRisk(db, await resolveToken(db, args.token));
        return toolResult(out, (b) => `${b.data.symbol}: 30-day volatility ${b.data.volatility_30d_annualized.value_pct ?? "n/a"}% (annualized), max drawdown since start ${b.data.max_drawdown_since_start.value_pct ?? "n/a"}%, from ${b.data.closes_used} official closes to ${b.data.as_of_close}. NAV-based, not advice.`);
      }
      case "get_earnings": {
        const out = await assetEarnings(db, await resolveToken(db, args.token));
        return toolResult(out, (b) => `${b.meta.symbol}: ${b.meta.count} verified earnings release(s)${b.data[0] ? `; latest accepted by SEC ${b.data[0].accepted_at} (${b.data[0].sec_filing_url})` : ""}${b.meta.unavailable_reason ? `; ${b.meta.unavailable_reason}` : ""}. Facts from SEC filings, not estimates.`);
      }
      case "get_adoption": {
        const out = await assetAdoption(db, await resolveToken(db, args.token));
        return toolResult(out, (b) => {
          // every platform, not only the first (2026-12-01: the summary named Clanker alone for NVDAc)
          const ps: any[] = b.data.by_platform ?? [];
          const p = ps[0];
          const sum = (f: (x: any) => number) => ps.reduce((t, x) => t + (Number(f(x)) || 0), 0);
          const vol = ps.reduce((t, x) => t + (Number(x.stock_volume_gross?.all) || 0), 0);
          const blocks = (b.meta.platforms ?? []).map((x: any) => Number(x.verified_through_block)).filter((n: number) => n > 0);
          return p ? `${b.data.symbol}: ${sum((x) => x.launches)} verified launch(es) paired with it (${ps.map((x) => `${x.label ?? x.platform} ${x.launches}`).join(" · ")}), ${sum((x) => x.pools_traded)} traded; ${sum((x) => x.swaps.all)} swaps (${sum((x) => x.swaps["24h"])} in 24h), stock-side volume ${Number(vol.toFixed(8))} ${b.data.symbol} gross${blocks.length ? `, through block ${Math.min(...blocks)}` : ""}. Not a price for the stock.` : `${b.data.symbol}: no verified platform launches${b.data.unavailable_reason ? ` (${b.data.unavailable_reason})` : ""}.`;
        });
      }
      case "list_stock_pairs": {
        const out = await pairsOverview(db, new URLSearchParams(typeof args.platform === "string" ? { platform: args.platform } : {}));
        // keep the answer a reasonable size for a model (the full table was ~160 KB); the lead sentence and totals still cover every row
        let full: any[] = [];
        if (out.status === 200) {
          const b = out.body as any; full = b.data;
          const limit = typeof args.limit === "number" && Number.isFinite(args.limit) ? Math.min(500, Math.max(1, Math.floor(args.limit))) : 25;
          out.body = { ...b, data: full.slice(0, limit), meta: { ...b.meta, rows_total: full.length, rows_shown: Math.min(full.length, limit) } };
        }
        return toolResult(out, (b) => `${b.meta.totals.stocks} stock(s) with verified launches: ${b.meta.totals.launches} launches, ${b.meta.totals.swaps_all} swaps. Top by swaps: ${(() => { const m = new Map<string, number>(); for (const r of full) m.set(r.symbol, (m.get(r.symbol) ?? 0) + Number(r.swaps.all || 0)); return [...m.entries()].sort((x, y) => y[1] - x[1]).slice(0, 5).map(([sym, n]) => `${sym} ${n}`).join(", ") || "none"; })()} (all platforms). Facts, not a ranking.`);
      }
      case "get_market_context": {
        if (!navOn) return toolResult(navOff, () => "");
        const out = await marketContext(db, await resolveToken(db, args.token));
        return toolResult(out, (b) => {
          const d = b.data;
          const nav = d.nav ? `last NAV $${d.nav.nav} (${Math.round(d.nav.age_s / 60)} min old, ${d.staleness.state})` : `NAV unavailable (${d.nav_unavailable_reason})`;
          const gap = typeof d.dex?.nav_premium_pct === "number" ? `${d.dex.nav_premium_pct >= 0 ? "+" : ""}${d.dex.nav_premium_pct}% vs NAV` : `gap vs NAV withheld: ${d.dex?.premium_unavailable_reason ?? "unavailable"}`;
          const dex = d.dex?.price_usd ? `; DEX $${Number(d.dex.price_usd).toFixed(2)} (${gap})` : "";
          return `${d.symbol}: market ${d.market.session}; ${nav}${dex}. The NAV is the last published reference, not a live equity price.`;
        });
      }
      case "get_dex_price": {
        const out = await liveDex(db, await resolveToken(db, args.token));
        return toolResult(out, (b) => {
          const d = b.data;
          return d.main ? `${d.symbol}: $${Number(d.main.price_usd).toFixed(2)} on ${d.main.venue} (${d.main.quote}), main-pool 2% buy depth $${Math.round(d.main.depth_2pct_usd)}${d.main.thin_market ? " (thin market)" : ""}${d.main.depth_capped_by_balance ? " (capped by the pool's stock balance)" : ""}${d.depth_2pct_all_pools_count > 1 ? `; sum across ${d.depth_2pct_all_pools_count} priced pools $${Math.round(d.depth_2pct_usd_all_pools)} (not a routed quote)` : ""}, block ${d.block}.` : `${d.symbol}: no usable DEX price (${d.unavailable_reason}).`;
        });
      }
      case "get_snapshot":
      case "get_report": {
        // reserve first (atomic), refund if the answer is incomplete: parallel calls can't exceed 3 a day
        const left = await reserveTry(db as never, client);
        if (left === "unavailable") return { content: [{ type: "text", text: `FREE_TRIES_UNAVAILABLE: free tries can't be counted right now, so none are given. Paid (${PAID.price}, x402, ask the user first): ${name === "get_snapshot" ? PAID.snapshot : PAID.report}` }], structuredContent: trialUnavailable().body, isError: true };
        if (left === "used") {
          const used = trialUsedUp();
          return { content: [{ type: "text", text: `FREE_TRIES_USED: today's 3 free snapshots/reports are used. Each further answer is ${PAID.price} via x402: ${name === "get_snapshot" ? PAID.snapshot : PAID.report}${name === "get_report" ? "?token=<token>" : ""}. Ask the user before paying; never pay automatically.` }], structuredContent: used.body, isError: true };
        }
        const out = name === "get_snapshot" ? await snapshot(db) : await report(db, typeof args.token === "string" ? args.token : "");
        if (out.status !== 200) {
          await refundTry(db as never, client);
          return toolResult(out, () => "");
        }
        const body = out.body as { data: any; meta?: Record<string, unknown> };
        const withMeta = { ...body, meta: { ...(body.meta ?? {}), free_tries_left_today: left, paid: PAID } };
        return toolResult({ status: 200, body: withMeta }, (b) => name === "get_snapshot" ? `${b.data.count} verified stocks; market ${b.data.market.session}. ${left} free snapshot/report tries left today.` : `${b.data.symbol}: ${b.data.corporate_actions.length} corporate action(s), ${b.data.nav_daily_30d ? b.data.nav_daily_30d.meta.count + " daily NAV closes" : "no NAV feed"}, ${b.data.dex_pools?.pools_total ?? 0} DEX pools. ${left} free tries left today.`);
      }
      case "check_asset": {
        const out = await assetCheck(db, await resolveToken(db, args.token));
        return toolResult(out, (b) => {
          const d = b.data;
          const flagged = d.checks.filter((c: any) => c.result === "review" || c.result === "fail" || c.result === "unknown").map((c: any) => `${c.id}: ${c.code}`);
          return `${d.symbol}: ${d.status} (${d.counts.pass} pass, ${d.counts.review} review, ${d.counts.fail} fail, ${d.counts.unknown} unknown)${flagged.length ? ". Flagged: " + flagged.join("; ") : ""}. Not advice; not a statement that a trade is safe.`;
        });
      }
      case "asset_check_before_buy": {
        const amt = parseAmount(args.amount_usd);
        if (!amt.ok) return toolResult({ status: 400, body: { error: { code: "BAD_REQUEST", message: amt.error } } }, () => amt.error);
        const out = await specialistAssetCheck(db, await resolveToken(db, args.token), amt.value);
        return toolResult(out, (b) => {
          const d = b.data;
          const flagged = d.checks.filter((c: any) => c.result === "review" || c.result === "fail" || c.result === "unknown").map((c: any) => `${c.id}: ${c.code}`);
          return `${d.symbol}: ${d.result}${d.amount_usd != null ? ` for ${d.amount_usd} USD` : ""} (${d.counts.pass} pass, ${d.counts.review} review, ${d.counts.fail} fail, ${d.counts.unknown} unknown)${flagged.length ? ". Flagged: " + flagged.join("; ") : ""}. Receipt ${String(d.receipt.sha256).slice(0, 16)}…. Not advice; never says a trade is safe.`;
        });
      }
      case "get_market_session": {
        const m = marketNow(Math.floor(Date.now() / 1000));
        return toolResult({ status: 200, body: { data: m } }, () => `US market: ${m.session} (${m.ny_date} ${m.ny_time} New York); next open ${m.next_open ?? "unknown"}.`);
      }
      default:
        throw Object.assign(new Error(`Unknown tool: ${String(name).slice(0, 80)}`), { rpc: -32602 });
    }
  } catch (e) {
    if (e instanceof ToolError) return { content: [{ type: "text", text: e.message }], isError: true };
    throw e;
  }
}

/** Handle one JSON-RPC message. Returns { status, body } where body null means "no response" (notification → 202). */
export async function handleMcp(db: PGlite, raw: unknown, client = "mcp"): Promise<Out> {
  if (!isObj(raw)) return { status: 400, body: { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request: one JSON-RPC object per POST (batches are not supported)" } } };
  const msg = raw as Msg;
  const isRequest = msg.id !== undefined && msg.id !== null;
  const reply = (result: unknown) => ({ status: 200, body: { jsonrpc: "2.0", id: msg.id, result } });
  const error = (code: number, message: string) => ({ status: 200, body: { jsonrpc: "2.0", id: msg.id ?? null, error: { code, message } } });
  try {
    switch (msg.method) {
      case "initialize": {
        const asked = isObj(msg.params) ? msg.params.protocolVersion : undefined;
        const version = typeof asked === "string" && PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0];
        return reply({
          protocolVersion: version,
          capabilities: { tools: {} },
          serverInfo: { name: "keldrin", title: "keldrin", version: PACKAGE_VERSION },
          instructions: "keldrin is the verified record for tokenized stocks on Base (today: those issued by Coinbase). Start with check_asset {token} (a symbol like NVDAc or a contract): every documented check on one token in one call. Use get_corporate_actions for dividends/splits/multipliers, get_nav_history for Chainlink NAV with round ids, get_risk for NAV-based volatility and drawdown, get_earnings for SEC earnings releases, get_adoption / list_stock_pairs for how stocks are used as pair assets on launch platforms (Clanker v5, Bankr, BaseStonk, Feel.cash and Sento; not a stock price), get_market_context for session + NAV freshness + DEX gap, get_dex_price for onchain DEX prices, check_asset is never a 'safe to trade' verdict, get_snapshot / get_report for everything in one answer (3 free per day, then a paid x402 link; never pay without the user). Values are facts with provenance, not trade signals or advice. 'unknown' is a valid answer.",
        });
      }
      case "ping":
        return reply({});
      case "tools/list":
        return reply({ tools: TOOLS });
      case "tools/call": {
        const p = isObj(msg.params) ? msg.params : {};
        const args = isObj(p.arguments) ? p.arguments : {};
        // Arguments the tool's schema does not allow (additionalProperties: false) are refused, not silently ignored.
        const schema = TOOLS.find((t) => t.name === p.name)?.inputSchema as { properties?: Record<string, unknown>; additionalProperties?: boolean } | undefined;
        if (schema?.additionalProperties === false) {
          const extra = Object.keys(args).filter((k) => !Object.prototype.hasOwnProperty.call(schema.properties ?? {}, k));
          if (extra.length) return error(-32602, `Invalid params: unknown argument${extra.length > 1 ? "s" : ""} ${extra.slice(0, 5).map((k) => JSON.stringify(k.slice(0, 40))).join(", ")}`);
        }
        return reply(await callTool(db, p.name, args, client));
      }
      default:
        if (!isRequest) return { status: 202, body: null };
        return error(-32601, `Method not found: ${String(msg.method).slice(0, 80)}`);
    }
  } catch (err) {
    const code = (err as { rpc?: number }).rpc ?? -32603;
    return isRequest ? error(code, code === -32603 ? "Internal error" : (err as Error).message) : { status: 202, body: null };
  }
}

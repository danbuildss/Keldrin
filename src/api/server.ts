import { randomBytes, timingSafeEqual } from "node:crypto";
import { GUARD_PREVIEW_PATHS, handleGuardPreview } from "./guardPreview.ts";
import { submitInvestigation, listInvestigations, getInvestigation, adminInvestigations, moderateInvestigation, ID_RE as INVESTIGATION_ID } from "./investigations.ts";
import { inbox } from "./inbox.ts";
import { contentDesk, markItem } from "./contentDesk.ts";
import { freshness } from "./freshness.ts";
import { issuanceEvents } from "./issuanceEvents.ts";
import { comparisons } from "./comparisons.ts";
import { listNotes, readNote } from "./privateNotes.ts";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { PGlite } from "@electric-sql/pglite";
import { CHAIN_ID, SCHEMA_VERSION } from "../config.ts";
import OPENAPI_DOC from "../../openapi/keldrin.v1.json" with { type: "json" };
import { listEvents } from "./events.ts";
import { navHistory } from "./nav.ts";
import { marketContext } from "./marketContext.ts";
import { assetCorporateActions } from "./assetActions.ts";
import { marketNow } from "../lib/marketSession.ts";
import { liveDex, rpcAt } from "./dex.ts";
import { handleMcp } from "./mcp.ts";
import { assetCheck } from "./assetCheck.ts";
import { campaignLink, campaignPng, cardPng, stockId } from "./stockid.ts";
import { campaignCheck, recordReveal, signedByPartner } from "./campaignCheck.ts";
import { stockIdEvent } from "./usage.ts";
import { campaignEvent, PAGE_KINDS, recordAssetCheck, cardFacts, newyearCardPng } from "./newyear.ts";
import { agentApp, clientKind, clientName, logRequest, mcpClientName, referrerHost, refTag, routeTemplate, usageAllTime, usageSummary, usageTeams, usageWeekly } from "./usage.ts";
import { badAddress, isMcpGuess, lookupTicker, mcpWrongPath } from "./helpErrors.ts";
import { submitContact, submitFeedback } from "./feedback.ts";
import { confirmedClientNames, overview, stats } from "./stats.ts";
import { analytics } from "./analytics.ts";
import { statusHistory } from "./statusHistory.ts";
import { assetRisk } from "./risk.ts";
import { assetEarnings } from "./earnings.ts";
import { assetAdoption, pairs, pairsOverview } from "./adoption.ts";
import { coverageMap, DEX_SCAN_MAX_AGE_MS, latestDexScan, MISSING_REASONS, UNKNOWN_COVERAGE } from "./coverage.ts";
import { memo, memoForget, memoOn, MEMO_TTL } from "./memo.ts";
import { guardAdmin, guardApi, guardOne } from "../guard/api.ts";
import { isTopupPath, TOPUP_PATHS, TOPUP_TOKEN } from "../guard/topup.ts";
import { GUARD_SQL } from "../guard/sql.ts";
import { guardAdminDb } from "../guard/adminDb.ts";
import { testHook } from "../guard/testHook.ts";
import { guardHealth } from "../guard/health.ts";
import { appApi, telegramWebhook } from "../guard/app.ts";
import { guardConfig, keyHash, newId, signingConfig } from "../guard/crypto.ts";
import { stockCardData, stockCardPng } from "./stockCard.ts";
import { renderEdition, editionCardPng, hookTitles } from "./research.ts";
import { PAID, refundTry, report, reserveTry, snapshot, trialUnavailable, trialUsedUp } from "./trial.ts";
import { API_VERSION, deprecationHeaders, reasonCodes } from "./versioning.ts";
import { AGENT_CARD, SPECIALIST_PATH, specialistAssetCheck, parseAmount } from "./specialist.ts";
import { paymentHeaderChannel } from "../pipeline/builderCodes.ts";
import { adapter, freePath, isX402Path, x402Configured, x402Server, X402_ROUTES, X402_WELL_KNOWN } from "./x402.ts";

// Read-only API. Serves ONLY records whose latest review CONFIRMED the exact payload hash
// (view `confirmed_records`). Phase 1: localhost only; deployment needs founder approval.

type Json = Record<string, unknown>;
/** vAPI origin claim: the wallet address of keldrin's vAPI account (public, not the payout wallet). */
export const VAPI_ORIGIN_CLAIM = { version: 1, account: "0x4456e276faa5767d7de996dddd39cec4f53801f1" } as const;
const ADDR = /^0x[0-9a-fA-F]{40}$/;

// Successful reads may be cached at the CDN briefly (data changes at most once per research run);
// errors are never cached.
const escHtml = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
/** The founder's admin key (Vercel env KELDRIN_ADMIN_TOKEN, at least 24 characters) as a Bearer token, compared in
 *  constant time. Guards the private /v1/internal/* routes. */
function adminOk(req: IncomingMessage): boolean {
  const want = process.env.KELDRIN_ADMIN_TOKEN ?? "";
  const got = String(req.headers["authorization"] ?? "").replace(/^Bearer\s+/i, "");
  return want.length >= 24 && got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

function send(res: ServerResponse, status: number, body: Json | string, type = "application/json", cacheOverride?: string) {
  // versioning (2026-12-19): every JSON answer that has meta says which API contract version produced it
  if (typeof body === "object" && body !== null && typeof body.meta === "object" && body.meta !== null && !Array.isArray(body.meta)) body = { ...body, meta: { ...(body.meta as Json), api_version: API_VERSION } };
  res.setHeader("x-keldrin-api-version", API_VERSION);
  { const dep = deprecationHeaders(new URL((res as unknown as { req?: IncomingMessage }).req?.url ?? "/", "http://localhost").pathname); for (const [k, v] of Object.entries(dep)) res.setHeader(k, v); }
  const cache = cacheOverride ?? (status === 200 ? "public, max-age=30, s-maxage=60, stale-while-revalidate=300" : "no-store");
  if (status >= 400) { res.removeHeader("x-keldrin-resolved-symbol"); res.removeHeader("x-keldrin-resolved-contract"); }
  res.writeHead(status, { "content-type": type, "cache-control": cache, "x-content-type-options": "nosniff", "access-control-allow-origin": "*", "access-control-allow-methods": (res as unknown as { req?: IncomingMessage }).req?.url?.includes("/v1/agent/asset-check") ? "GET, POST, OPTIONS" : "GET, OPTIONS", "access-control-allow-headers": "PAYMENT-SIGNATURE, Content-Type", "access-control-expose-headers": "x-keldrin-resolved-symbol, x-keldrin-resolved-contract, x-keldrin-free-tries-left, server-timing, x-keldrin-api-version, deprecation, sunset, link, x-keldrin-deprecated, x-keldrin-served-age" });
  res.end(typeof body === "string" ? body : JSON.stringify(body, null, 1));
}

/** keldrin's own checks mark themselves internal (kept out of external usage counts). Once KELDRIN_INTERNAL_KEY (24+
 *  characters) is set on the server, only that exact value counts, compared in constant time; until then "1" does,
 *  as before (security review 2026-12-19: anyone could send "1"). It never bypasses a rate limit or the admin check. */
export function internalOk(v: unknown, key = process.env.KELDRIN_INTERNAL_KEY ?? ""): boolean {
  if (typeof v !== "string") return false;
  if (key.length < 24) return v === "1";
  // compare bytes, not characters: a non-ASCII header can have the right length in characters and a different one in
  // bytes, which would make timingSafeEqual throw (independent review 2026-12-19)
  const a = Buffer.from(v), b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}
/** Image and share-page routes draw a picture or read the chain per request: a second, tighter budget per client, and
 *  a query string never makes a new cache entry (it redirects to the plain address, like /v1/overview). */
export const HEAVY_LIMIT = Number(process.env.RATE_LIMIT_HEAVY_PER_MIN ?? 30);
export const isHeavyPath = (p: string) => /^\/stocks\/[^/]+$/.test(p) || /^\/stockid\/0x[0-9a-fA-F]{40}(\.png)?$/.test(p) || /^\/newyear\/card\/0x[0-9a-fA-F]{40}\.png$/.test(p) || /^\/research\/[^/]+\.png$/.test(p);

/** This instance's last complete /v1/overview, served (labelled) if a rebuild fails within 30 minutes. */
let lastOverview: { at: number; body: Json } | null = null;

/** Per-client fixed-window rate limit (per instance; the CDN cache absorbs most repeat reads). */
const RATE = { limit: Number(process.env.RATE_LIMIT_PER_MIN ?? 120), windowMs: 60_000 };
const hits = new Map<string, { n: number; reset: number }>();
export function rateLimited(client: string, now = Date.now(), limit = RATE.limit): number | null {
  const h = hits.get(client);
  if (!h || now >= h.reset) {
    hits.set(client, { n: 1, reset: now + RATE.windowMs });
    if (hits.size > 10_000) for (const [k, v] of hits) if (now >= v.reset) hits.delete(k);
    return null;
  }
  h.n++;
  return h.n > limit ? Math.ceil((h.reset - now) / 1000) : null;
}
const ok = (data: unknown, extra: Json = {}) => ({ data, meta: { as_of: new Date().toISOString(), schema_version: SCHEMA_VERSION, served: "independently_confirmed_records_only", ...extra } });
const withMeta = (body: Json) => ({ ...body, meta: { as_of: new Date().toISOString(), schema_version: SCHEMA_VERSION, ...((body.meta as Json) ?? {}) } });
const err = (code: string, message: string, hint?: string) => ({ error: { code, message, ...(hint ? { hint } : {}) } });

const OPENAPI = OPENAPI_DOC as unknown as Json;
const CAMPAIGN_CHECK_PATH = "/v1/stockid/campaign-check";
const REVEAL_PATH = "/v1/stockid/reveal";
/** "check in for 2027" (founder approved 2026-12-28): counted in campaign_events, not in the public usage log */
const NEWYEAR_POSTS = new Set(["/v1/newyear/check", "/v1/newyear/event"]);

export const LLMS_TXT = `# keldrin
> Know a tokenized stock is real before you act on it. The verified record for tokenized stocks on Base (chain 8453); today it covers those issued by Coinbase (B20): historical NAV, corporate actions, market context and onchain DEX prices, each with its proof.
Corporate-action records are derived from chain state and independently re-verified; values are exact integers (WAD = 1e18). NAV and DEX values are read onchain at request time from independently checked feeds and pools.
Records state what is unknown instead of guessing. Informational only: not an oracle, not advice.
Home: https://usekeldrin.co (the previous address https://keldrin.vercel.app serves the same API). A product of Somehow Internet. X: https://x.com/usekeldrin · Telegram: https://t.me/usekeldrin. The only official $KELD contract address is published at https://usekeldrin.co/token. Stock ID is not associated with any airdrop or financial reward.

Tickers work wherever a contract address goes: /v1/assets/NVDA/check, /v1/assets/nvdac/dex, /v1/events?symbol=NVDA. A ticker is accepted only when it names exactly one identity-verified token (the response headers x-keldrin-resolved-symbol and x-keldrin-resolved-contract say which); otherwise 400 with the reason. Addresses stay the most precise input.

- GET /v1/events?status=predicted|verified_matched|late|confirmed_onchain&contract=0x...&symbol=NVDA — one list of applied and upcoming corporate actions (ticker, event_type, status, confidence, expected_adjustment_date, multiplier_delta, sec_filing_url, quoted_text, onchain_tx)
- GET /v1/changes?since=2026-11-27T00:00:00Z — events added or changed since a timestamp (poll this)
- GET /v1/assets — tokens, identity checks, current multiplier (WAD), coverage_level (full | market | identity | unverified | unknown) and capabilities per token (full = verified NAV, risk, market context, corporate actions; market = verified DEX pools, priced only when one is usable: capabilities.dex_price_usable). ?type=etf|common_stock|adr|unknown filters by instrument_type, Coinbase's own label for what the token represents; meta.instrument_types counts each
- GET /v1/assets/{contract}/corporate-actions — one token's verified dividends, splits and multiplier changes (multiplier and uiMultiplier before/after in WAD, effective time, announcement txs, evidence links). Balances never change; the multiplier does
- GET /v1/assets/{contract}/market-context — US exchange session for the underlying now (not venue availability), next open/close, latest Chainlink NAV read live with round id and age, and staleness: fresh | expected_closed | unexpectedly_stale (judged against the feed's own verified update rhythm), plus the main DEX price and its gap vs NAV (withheld when the NAV is stale or its rhythm unknown)
- GET /v1/assets/{contract}/dex — live DEX price on Base read onchain at one pinned block: main market (deepest verified pool), price per token in USD, main-pool 2% buy depth (walked over the pool's real liquidity; not total liquidity or a routed quote) plus a sum across priced pools, every pool with venue/address; Uniswap v3, Aerodrome, Slipstream and plain (no-hook) Uniswap v4 pools, independently re-derived
- POST /mcp — remote MCP server (Streamable HTTP, stateless): tools list_assets, get_corporate_actions, get_nav_history, get_risk, get_earnings, get_adoption, list_stock_pairs, get_market_context, get_dex_price, get_snapshot, get_report, check_asset, get_market_session (13). Add with: claude mcp add --transport http keldrin https://usekeldrin.co/mcp
- GET /v1/market/session — the US exchange regular session for the underlying stocks right now (NYSE calendar 2026-2027; beyond it: calendar_not_covered), plus extended_session (pre, post, overnight). Not whether any venue is trading a token: DEXs and other venues can trade outside these hours.
- GET /v1/snapshot — every stock with a verified Chainlink NAV feed in one answer: live NAV + freshness, main DEX price + gap vs NAV, next corporate action, plus the session. 3 free complete answers per client per day (shared with /v1/report), then HTTP 402 with the paid x402 link ($0.05 USDC on Base): https://x402.bankr.bot/0xb98f0de777eea8c481b64e33d3e0066cea38fa91/keldrin-snapshot
- GET /v1/report?token=<symbol or address> — everything about one token in one answer: corporate actions, market context, 30 daily NAV closes, DEX pools. Same 3 free tries, then $0.05 via x402: https://x402.bankr.bot/0xb98f0de777eea8c481b64e33d3e0066cea38fa91/keldrin-report
- Paid via x402 on our origin (forward to Bankr x402 Cloud, same terms): GET /api/snapshot and GET /api/report?token= — x402 v2, scheme exact, eip155:8453, USDC amount 50000 ($0.05), payTo 0x8AEE621035D93Deb3C0C1177fac252dC2dd501a0. Only a 2xx is charged; sign once, never re-sign automatically.
- Paid via x402 directly on usekeldrin.co (Coinbase CDP facilitator; live and listed on Agentic Market. If the payment setup is ever switched off, they answer 503 X402_NOT_CONFIGURED and charge nothing): GET /x402/snapshot and /x402/report?token= ($0.05 each), and GET /x402/check?token=, /x402/events[?token=], /x402/market-context?token=, /x402/dex?token=, /x402/adoption, /x402/agent/asset-check?token=[&amount_usd=], /x402/risk?token=, /x402/earnings?token= ($0.001 each; listed as keldrin Asset Check, Corporate Actions, Market Context, DEX Price, Adoption Intelligence, keldrin asset check, Risk, Earnings). x402 v2, scheme exact, eip155:8453, USDC, payTo 0x0AC6f85C955c1658570e9d3d1CB3b3e72A1A9726. The same answers as the free routes; only a complete 200 answer is settled.
- GET /v1/overview — every verified stock's NAV, freshness, DEX price and gap, next corporate action (free, CDN-cached and refreshed in the background, normally a few minutes old and at most about 30 min; the paid snapshot is live). Pollers: add ?client=yourname (the only query string it accepts) so your calls show in usage
- GET /v1/analytics — every public metric in one dated object (coverage, verified data, corporate-action timing, NAV freshness, uptime from stored status checks, usage as requests and hashed addresses, Stock ID counters) with sources and consistency checks; a failed source is null with unavailable_reason
- GET /roadmap.json — the public roadmap (shipped with proof, building, next, exploring) and changelog
- GET /v1/stats — transparency counts from keldrin's records (assets, feeds, NAV rounds, confirmed records, pools, research runs) and x402 payments counted onchain
- GET /docs — human-readable developer documentation (HTML)
- GET /agents — agent integration guide: MCP setup for Claude Code, Cursor and Claude Desktop, the 14 tools, example prompts, x402 premium answers, a reproducible MCP demo (GET /mcp-demo.mjs)
- GET /contact — contact and partnership form (HTML)
- GET /v1/status/history — the last 30 days of keldrin's own status-check runs as stored: time, all passed or which checks failed and why, gaps with no run, and the current state (all_passed, data_flag, failing, no_recent_run). A data_flag is an official NAV updating late in US extended hours, or an issuer not yet applying a declared corporate action onchain (keldrin reports it; keldrin is not failing); it never counts as passed in the strict score (summary.percent_all_passed), and summary.percent_system_passed shows the score without it
- GET /v1/issuance/events?kind=new_contract|first_supply|supply_to_zero&symbol=|contract=&since=ISO&limit=1..500 — when keldrin saw each tokenized stock appear on Coinbase's list, get its first supply onchain or go back to zero supply, newest first, with the block and detection time. Issuance is checked every 15 minutes (GET /health → freshness.issuance)
- GET /v1/investigations?status=&category=&limit=1..200 — keldrin Investigations: community reports about a tokenized stock or a data issue, reviewed by keldrin, each with an ID (KI-0001), status (submitted, under_review, investigating, awaiting_evidence, resolved, unable_to_verify, rejected), timeline and evidence links (trusted: true only for primary sources). Only approved investigations are listed; meta.counts_by_status counts all, private ones included. A report is a question, not a fact: keldrin's own checks establish the facts and an investigation never changes a record by itself
- GET /v1/investigations/{KI-0001} — one investigation with its public timeline (a private or rejected one shows only its ID, status and public reason)
- POST /v1/investigations {category, asset (0x contract or ticker), description (20–600 chars, no email or phone), links (up to 2 https), x (optional), credit (optional)} — open an investigation; private until reviewed; 3 a day per client; the same stock and category already open is added to it ("also reported")
- GET /v1/comparisons?state=open|ended|all&field=supply|multiplier|symbol|decimals|isin|nav|keldrin_issued|keldrin_multiplier&symbol=|contract=&days=1..90 — where Coinbase's list, the Base chain, Chainlink's verified NAV feeds and keldrin's own records disagree, checked every 15 minutes: each disagreement with every source's value, when it opened and ended, and whether it lasted over 60 minutes. Facts about the sources, not a statement that one is wrong
- GET /status — the status history as a page (HTML; data from /v1/status/history)
- GET /analytics — every public metric with its definition, source, last update and how to verify it (HTML; data from /v1/analytics)
- GET /roadmap — what keldrin shipped (each with proof), is building, plans next and is exploring; plans are not promises (HTML; data from /roadmap.json)
- GET /start.md — 5-minute developer quick start (feeds, coverage, cURL)
- GET /skill.md — the agent guide: when to use keldrin, how to read every field, safety and payment rules
- GET /v1/assets/{contract}/earnings — the company's earnings releases: SEC Form 8-K filings listing item 2.02, with SEC's exact acceptance time, filing and index links; each re-checked against the filing's own headers on www.sec.gov. Facts only, complete since 2025-01-01; foreign issuers (6-K) not covered
- GET /v1/assets/{contract}/adoption — onchain adoption of the stock on launch platforms (Clanker v5, Bankr, BaseStonk, Feel.cash and Sento): tokens launched with the stock as their pair, pools traded, swaps and stock-side volume (net of the platform tax, the tax, and gross) over 24h / 7d / all time, last trade; valued at the latest official NAV close for NAV stocks (an estimate). Verified pools and recounted windows only. These pools price the community token in the stock, never the stock itself
- GET /v1/pairs?platform=clanker|bankr|basestonk|feelcash|sento&stock=0x…&sort=launch|swaps&limit=&offset= — verified stock-paired pools and markets (Clanker v5; Bankr and Feel.cash launches on Doppler; BaseStonk; Sento bonding-curve markets): pool id, community token, stock, launch tx and time, tax settings, swaps, stock-side volume. Facts, not recommendations
- GET /v1/pairs/overview?platform=clanker|bankr|basestonk|feelcash|sento&sort=all|7d — totals per stock and platform (launches, pools traded, swaps, volume), sorted by swaps
- GET /stocks/{symbol} (share page) and /stocks/{symbol}.png (1200×630 link preview): a shareable card per stock with official NAV, DEX vs NAV and the next corporate action, each dated; not advice
- keldrin asset check (the specialist agent): GET /v1/agent/asset-check?token=NVDAc&amount_usd=250 or POST /v1/agent/asset-check {"token":"NVDAc","amount_usd":250} — the same Asset Check in a fixed shape for agents: result all_passed / review / failed / unknown, every check with evidence, an optional amount compared with the main pool's 2% buy depth, as_of and a SHA-256 receipt. Paid: GET /x402/agent/asset-check?token= ($0.001). Agent card: /.well-known/agent.json. Guide: /agents/asset-check. MCP tool: asset_check_before_buy. Not advice; never says a trade is safe
- GET /v1/assets/{contract}/check — Asset Check: documented pre-execution checks in one call (identity, issuance, official NAV + freshness, market session, verified DEX price, NAV/DEX gap, measured liquidity, upcoming corporate actions, multiplier), each with a result, reason code, timestamp and evidence, plus a rule-based status (all_checks_passed / review_required / insufficient_information / verification_failed). Not advice; never says a trade is safe
- GET /paper — keldrin Research Paper 01, \"Verified records for tokenized equities on Base\" (by @danbuildss, figures as of 1 Dec 2026; PDF at /papers/01/keldrin-research-paper-01.pdf): how every fact is verified, results and limits
- GET /research (page), /research/{date} (one edition), /research/latest.json (or .md), /research/index.json — keldrin Research: the weekly \"State of Tokenized Equities on Base\" from verified records, with sources, methodology and limits; published editions only (each approved by the founder)
- GET /v1/stockid/{address} — Stock ID (Genesis Edition): for any Base address, Coinbase tokenized stocks held (live), first held, day joined, holder rank by first receipt among wallets, and an identity label from documented rules; card image at /stockid/{address}.png. Public chain data; no amounts
- GET /v1/adoption/leaderboard — stocks ranked by builder activity in the last 7 days (swaps, then launches) on Clanker, Bankr, BaseStonk, Feel.cash and Sento; sort=all for all time
- GET /v1/events?within_days=7 — corporate actions expected to apply in the next N days across all stocks, plus overdue ones (each event carries status_description)
- GET /v1/assets/{contract}/risk — NAV-based risk from official daily closes: 30- and 60-day annualized volatility, max drawdown (since the first official close and over the last 90 closes, with peak and trough round ids), 1/5/20-day and since-start returns. Verified feeds only; method risk-1; facts from history, not a forecast
- GET /v1/assets/{contract}/nav/history?interval=daily|round&from=YYYY-MM-DD&to=YYYY-MM-DD — Chainlink NAV history with feed, phase and round id per point (re-readable onchain via getRoundData). Total-return NAV: already includes dividends and splits; never apply the multiplier again. Only independently verified feeds are served (503 NAV_NOT_VERIFIED otherwise); missing days are listed, never filled
- GET /v1/actions?contract=0x...&limit=50&cursor=... — confirmed corporate actions, newest first
- GET /v1/actions?symbol=GOOGLc — same, by exact token symbol (store the address, not the symbol)
- GET /v1/actions/{record_id} — full record, evidence, review claims, revisions, and company_context (SEC reconciliation, when confirmed)
- GET /openapi.json — OpenAPI 3.1 contract
- GET /v1/calendar?state=upcoming — declared dividends and the date each token is expected to adjust (observed pattern, stated with its rate)
- GET /health — coverage, last run, limitations
Errors: {"error":{"code","message","hint"}}. 404 unknown, 400 bad input, 409 ambiguous symbol.
`;

/** Map a database error to a coarse, non-sensitive category (no host, user or message is exposed). */
export function dbFailureReason(e: unknown): string {
  const x = e as { code?: string; message?: string };
  const code = String(x?.code ?? "");
  const msg = String(x?.message ?? "").toLowerCase();
  if (code === "28P01" || code === "28000" || /password authentication|authentication failed|tenant or user not found/.test(msg)) return "auth_failed";
  if (/certificate|self[- ]signed|unable to verify|ssl|tls/.test(msg)) return "tls_verify_failed";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || /getaddrinfo/.test(msg)) return "dns_failed";
  if (code === "ETIMEDOUT" || code === "ECONNREFUSED" || /timeout|timed out/.test(msg)) return "connect_timeout";
  if (code === "42501" || /permission denied/.test(msg)) return "permission_denied";
  if (code === "42P01" || code === "3F000" || /does not exist/.test(msg)) return "schema_missing";
  if (/database_url is not set/.test(msg)) return "not_configured";
  return "unknown";
}

/** Read a request body up to `max` bytes; null if larger. Vercel may pre-parse JSON into req.body. */
export async function readBody(req: IncomingMessage, max: number): Promise<string | null> {
  // Vercel parses a JSON body lazily and its getter THROWS on invalid JSON: hand back text that fails JSON.parse,
  // so each caller answers its own 400 (MCP: Parse error -32700) instead of a 500
  let pre: unknown;
  try { pre = (req as unknown as { body?: unknown }).body; } catch { return "\u0000invalid json"; }
  if (pre !== undefined && pre !== null) {
    const s = typeof pre === "string" ? pre : Buffer.isBuffer(pre) ? pre.toString("utf8") : JSON.stringify(pre);
    return Buffer.byteLength(s) > max ? null : s;
  }
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) return null;
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** The exact bytes the client sent (a signature covers them): the stream first, before anything parses it; only if
 *  a platform already consumed the stream, the pre-parsed body (which then verifies only for compact JSON). */
export async function readRawBody(req: IncomingMessage, max: number): Promise<string | null> {
  let size = 0;
  const chunks: Buffer[] = [];
  try {
    if (!(req as { readableEnded?: boolean }).readableEnded) for await (const c of req) {
      size += (c as Buffer).length;
      if (size > max) return null;
      chunks.push(c as Buffer);
    }
  } catch { /* stream unavailable: fall back below */ }
  return size > 0 ? Buffer.concat(chunks).toString("utf8") : readBody(req, max);
}

/** Every request: answer it, then append one row to the private request log before the response is finished
 *  (strategy v2 Phase 3; src/api/usage.ts). Logging is bounded to 250 ms and can never change an answer. */
/**
 * Speed (founder report 2026-12-28: numbers took seconds to appear, once a 504). The website's shared summary reads are
 * kept ready on this server instance, so a visitor gets the last answer read from the database instead of waiting on it.
 * - A visitor's request is answered from the stored answer while it is younger than its limit (HOT_MAX_AGE_MS); older,
 *   it is read fresh from the database (and stored again). Nothing is typed in: every stored answer came from the database.
 * - keldrin's own requests (valid x-keldrin-internal) always read fresh and refresh the store. The warm-up job
 *   (.github/workflows/warm.yml) does this every ~90 s; the status checks and watchdog are never answered from the store.
 * - Only 200 answers are stored; an error is never replayed. Each answer says its age in x-keldrin-served-age (seconds).
 */
export const HOT_KEYS = new Set([
  "/health", "/v1/stats", "/v1/analytics", "/v1/overview", "/v1/assets", "/v1/assets?summary=1", "/v1/stockid/stats",
  "/v1/investigations", "/v1/status/history", "/v1/events?within_days=7",
  "/v1/pairs/overview?sort=all", "/v1/pairs/overview?sort=7d",
  "/v1/comparisons?state=all&days=1", "/v1/comparisons?state=all&days=7", "/v1/comparisons?state=all&days=30",
]);
// /v1/stockid/stats holds the live campaign banner: kept at most 2 minutes so a banner never outlives its campaign by more
export const HOT_MAX_AGE_MS = (key: string) => (key === "/health" ? 3 * 60_000 : key === "/v1/stockid/stats" ? 2 * 60_000 : 10 * 60_000);
type HotEntry = { at: number; headers: Record<string, string>; body: Buffer };
// one store per database connection (a server instance has one; tests open several)
let hotStores = new WeakMap<object, Map<string, HotEntry>>();
const hotStore = (db: object) => { let m = hotStores.get(db); if (!m) hotStores.set(db, (m = new Map())); return m; };
export const hotKey = (url: string | undefined) => { const u = new URL(url ?? "/", "http://localhost"); return (u.pathname.replace(/\/+$/, "") || "/") + u.search; };
/** Test hook: forget every stored answer. */
export const hotReset = () => { hotStores = new WeakMap(); memoForget(); };
/** On only in the deployed server (src/api/vercel.ts) and the tests that ask for it; local runs and other tests read fresh. */
let hotOn = false;
export const setHotEnabled = (on: boolean) => { hotOn = on; };

async function serveHot(db: PGlite, req: IncomingMessage, res: ServerResponse) {
  // the warm-up adds ?_warm=<time> so Vercel's CDN cannot answer it and it reaches this server (seen 28 Dec: CDN hits
  // meant the store was never refreshed). Only keldrin's own requests have it removed; for anyone else it is an
  // ordinary unknown parameter, so the URL matches no stored key and is read fresh.
  if (req.method === "GET" && internalOk(req.headers["x-keldrin-internal"]) && /[?&]_warm=/.test(req.url ?? "")) {
    const u = new URL(req.url ?? "/", "http://localhost"); u.searchParams.delete("_warm");
    req.url = u.pathname + (u.searchParams.toString() ? "?" + u.searchParams.toString() : "");
  }
  const key = req.method === "GET" ? hotKey(req.url) : "";
  if (!hotOn || !HOT_KEYS.has(key)) return handleRoute(db, req, res);
  const own = internalOk(req.headers["x-keldrin-internal"]);
  const store = hotStore(db);
  const hit = store.get(key);
  if (!own && hit && Date.now() - hit.at < HOT_MAX_AGE_MS(key)) {
    // a short CDN lifetime on replays, so a stored answer is never given a fresh long cache life (review 2026-12-28)
    res.writeHead(200, { ...hit.headers, "cache-control": "public, max-age=30, s-maxage=60", "x-keldrin-served-age": String(Math.round((Date.now() - hit.at) / 1000)) });
    res.end(hit.body);
    return;
  }
  const end = res.end.bind(res) as (...a: unknown[]) => ServerResponse;
  (res as unknown as { end: (...a: unknown[]) => ServerResponse }).end = (...args: unknown[]) => {
    const chunk = args[0];
    if (res.statusCode === 200 && (typeof chunk === "string" || Buffer.isBuffer(chunk))) {
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.getHeaders())) if (v !== undefined && k !== "set-cookie") headers[k] = Array.isArray(v) ? v.join(", ") : String(v);
      store.set(key, { at: Date.now(), headers, body: Buffer.from(chunk as string) });
    }
    return end(...args);
  };
  return handleRoute(db, req, res);
}

/** On a paid route answered 200 (settled), the channel the payment header names (e.g. vapi) as the usage row's ref. */
const paidChannel = (req: IncomingMessage, path: string) => (isX402Path(path) ? paymentHeaderChannel(req.headers["payment-signature"]) : null);

export async function handle(db: PGlite, req: IncomingMessage, res: ServerResponse) {
  const started = Date.now();
  if (req.method === "OPTIONS") return handleRoute(db, req, res);
  // partner campaign checks are recorded in their own table (stockid_campaign_checks), never in the public usage log
  { const pp = new URL(req.url ?? "/", "http://localhost").pathname.replace(/\/+$/, ""); if (pp === CAMPAIGN_CHECK_PATH || pp === REVEAL_PATH || NEWYEAR_POSTS.has(pp)) return handleRoute(db, req, res); }
  const end = res.end.bind(res) as (...a: unknown[]) => ServerResponse;
  let logged = false;
  (res as unknown as { end: (...a: unknown[]) => ServerResponse }).end = (...args: unknown[]) => {
    if (logged) return end(...args);
    logged = true;
    const path = (new URL(req.url ?? "/", "http://localhost").pathname.replace(/\/+$/, "") || "/");
    const fwd = String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim();
    void logRequest(db as never, {
      route: routeTemplate(path, res.statusCode), method: req.method ?? "GET", status: res.statusCode, ms: Date.now() - started,
      kind: clientKind(req, path), name: clientName(req), tool: (req as unknown as { keldrinTool?: string }).keldrinTool ?? null,
      client: fwd || req.socket?.remoteAddress || "unknown", internal: internalOk(req.headers["x-keldrin-internal"]),
      app: agentApp(req), mcpClient: (req as unknown as { keldrinMcpClient?: string | null }).keldrinMcpClient ?? null, ref: refTag(req) ?? (res.statusCode === 200 ? paidChannel(req, path) : null), referrer: referrerHost(req),
    }).finally(() => end(...args));
    return res;
  };
  return serveHot(db, req, res);
}

async function handleRoute(db: PGlite, req: IncomingMessage, res: ServerResponse) {
  try {
    if (req.method === "OPTIONS") return send(res, 204, "", "text/plain");
    const url = new URL(req.url ?? "/", "http://localhost");
    const p = url.pathname.replace(/\/+$/, "") || "/";
    // Guard design preview behind the founder's access code (src/api/guardPreview.ts); 404 unless GUARD_ACCESS_CODE is set
    if (GUARD_PREVIEW_PATHS.has(p)) return handleGuardPreview(req, res, p, url.searchParams, readBody, String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim() || req.socket?.remoteAddress || "unknown");
    // Ticker lookup: an address passes through; a ticker that names exactly one identity-verified token becomes its
    // contract (and the response says so in x-keldrin-resolved-*); anything else is null and the caller gets 400.
    const toContract = async (v: string, decoded = false): Promise<string | null> => {
      if (ADDR.test(v)) return v;
      const t = await lookupTicker(db, v, decoded);
      if (!t || t === "ambiguous") return null;
      res.setHeader("x-keldrin-resolved-symbol", t.symbol);
      res.setHeader("x-keldrin-resolved-contract", t.contract);
      return t.contract;
    };
    // contract= and symbol= query parameters (either may be a ticker or an address); both given must name one token
    const contractParam = async (): Promise<{ contract: string | null; error?: undefined } | { error: [number, Json] }> => {
      const c = url.searchParams.get("contract");
      const s = url.searchParams.get("symbol");
      let out: string | null = null;
      if (c) {
        out = await toContract(c, true);
        if (!out) return { error: [400, await badAddress(db, c, p)] };
      }
      if (s) {
        const t = await toContract(s, true);
        if (!t) {
          const amb = (await lookupTicker(db, s, true)) === "ambiguous";
          return { error: amb ? [409, err("AMBIGUOUS_SYMBOL", "more than one tracked token has that ticker", "query by contract address")] : [404, err("UNKNOWN_SYMBOL", "no identity-verified token has that ticker", "GET /v1/assets lists every tracked token (symbol such as NVDAc, or NVDA)")] };
        }
        if (out && out.toLowerCase() !== t.toLowerCase()) return { error: [400, err("CONFLICTING_TOKEN", "contract and symbol name different tokens", "send one of them")] };
        out = t;
      }
      return { contract: out };
    };
    // Non-GET routes: the remote MCP endpoint (JSON-RPC over POST; every tool is read-only) and the website feedback form.
    const isMcp = p === "/mcp" && req.method === "POST";
    const isFeedback = (p === "/v1/feedback" || p === "/v1/contact") && req.method === "POST";
    const isStockEvent = p === "/v1/stockid/event" && req.method === "POST";
    const isReveal = p === REVEAL_PATH && req.method === "POST";
    const isNewyear = NEWYEAR_POSTS.has(p) && req.method === "POST";
    const isDeskMark = p === "/v1/internal/content-desk" && req.method === "POST";
    // keldrin Investigations (founder-approved 2026-12-24): the public submission and the founder's moderation
    const isInvSubmit = p === "/v1/investigations" && req.method === "POST";
    const isInvModerate = p === "/v1/internal/investigations" && req.method === "POST";
    const isAgentCheck = p === SPECIALIST_PATH && req.method === "POST"; // keldrin asset check specialist (2026-12-31)
    const fwd = String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim();
    // Stock ID campaign check (src/api/campaignCheck.ts): a partner's API task, signed with a shared key. It has its
    // own per-IP budget (one partner server sends every participant's check), counted only for signed calls.
    if (p === CAMPAIGN_CHECK_PATH) {
      if (req.method !== "POST") return send(res, 405, err("METHOD_NOT_ALLOWED", "partner campaign check", "POST, signed by the partner"), undefined, "no-store");
      const key = process.env.STOCKID_CAMPAIGN_KEY ?? "";
      const rpcUrl = process.env.CAMPAIGN_RPC_URL ?? ""; // needs wide eth_getLogs ranges, which the public Base RPC refuses
      if (key.length < 24 || !rpcUrl) return send(res, 503, err("NOT_CONFIGURED", "campaign checks are not switched on"), undefined, "no-store");
      const raw = await readRawBody(req, 16 * 1024);
      if (raw === null) return send(res, 413, err("TOO_LARGE", "request body over 16 KB"), undefined, "no-store");
      if (!signedByPartner(req.headers, raw, key)) return send(res, 401, err("UNSIGNED", "missing or invalid partner signature"), undefined, "no-store");
      const wait = rateLimited("campaign:" + (fwd || req.socket?.remoteAddress || "unknown"));
      if (wait !== null) { res.setHeader("retry-after", String(wait)); return send(res, 429, err("RATE_LIMITED", "too many campaign checks", `retry after ${wait} s`), undefined, "no-store"); }
      const out = await campaignCheck(db as never, rpcAt(rpcUrl), raw);
      return send(res, out.status, out.body as Json, undefined, "no-store");
    }
    // keldrin app for Guard teams (founder approved 2027-01-02): sign-in cookie, never cached, its own per-IP budget
    if (p === "/v1/app" || p.startsWith("/v1/app/") || p === "/v1/telegram/webhook") {
      // the Telegram bot's updates come from a few Telegram addresses: their own bucket, so app users can't crowd it out
      const bot = p === "/v1/telegram/webhook";
      const wait = rateLimited((bot ? "tgbot:" : "app:") + (fwd || req.socket?.remoteAddress || "unknown"), Date.now(), bot ? 1200 : RATE.limit);
      if (wait !== null) { res.setHeader("retry-after", String(wait)); return send(res, 429, err("RATE_LIMITED", "too many requests", `retry after ${wait} s`), undefined, "no-store"); }
      const body = req.method === "GET" || req.method === "HEAD" ? null : await readRawBody(req, 64 * 1024);
      if (req.method !== "GET" && req.method !== "HEAD" && body === null) return send(res, 413, err("TOO_LARGE", "request body over 64 KB"), undefined, "no-store");
      if (p === "/v1/telegram/webhook") {
        if (req.method !== "POST") return send(res, 405, err("METHOD_NOT_ALLOWED", "POST only"), undefined, "no-store");
        const out = await telegramWebhook(db as never, req.headers, body);
        return send(res, out.status, out.body as Json, undefined, "no-store");
      }
      const out = await appApi(db as never, { method: req.method ?? "GET", path: p, query: url.searchParams, headers: req.headers, body });
      if (out.setCookie) res.setHeader("set-cookie", out.setCookie);
      res.setHeader("vary", "cookie");
      return send(res, out.status, out.body as Json, undefined, "private, no-store");
    }
    // keldrin Guard (G1 approved 2026-12-29): key-only customer API and the founder's admin route. Never cached; its own
    // per-IP budget, and a per-key daily limit inside the database. Answers 503 until the founder sets the two Guard secrets.
    if (p === "/v1/guard" || p.startsWith("/v1/guard/") || p === "/v1/internal/guard" || p === "/v1/internal/guard-health") {
      const wait = rateLimited("guard:" + (fwd || req.socket?.remoteAddress || "unknown"));
      if (wait !== null) { res.setHeader("retry-after", String(wait)); return send(res, 429, err("RATE_LIMITED", "too many Guard requests", `retry after ${wait} s`), undefined, "no-store"); }
      const body = req.method === "GET" || req.method === "HEAD" ? null : await readRawBody(req, 64 * 1024);
      if (req.method !== "GET" && req.method !== "HEAD" && body === null) return send(res, 413, err("TOO_LARGE", "request body over 64 KB"), undefined, "no-store");
      // Guard health for keldrin's own status check only (G2 plan 2026-12-29): needs the real internal key, never "1"
      if (p === "/v1/internal/guard-health") {
        const k = process.env.KELDRIN_INTERNAL_KEY ?? "";
        if (k.length < 24 || !internalOk(req.headers["x-keldrin-internal"], k)) return send(res, 401, err("UNAUTHORIZED", "keldrin's internal key required"), undefined, "no-store");
        return send(res, 200, ok(await guardHealth(db as never)) as Json, undefined, "no-store");
      }
      // keldrin's own test webhook receiver (G2 plan 2026-12-29): records only signed Guard deliveries to its own test endpoints
      const th = /^\/v1\/guard\/test-hook\/(ge_[0-9a-z]{12,32})$/.exec(p);
      if (th) {
        if (req.method !== "POST") return send(res, 405, err("METHOD_NOT_ALLOWED", "POST only"), undefined, "no-store");
        const out = await testHook(db as never, signingConfig(), th[1], req.headers, body ?? "");
        return send(res, out.status, out.body as Json, undefined, "no-store");
      }
      if (p === "/v1/internal/guard") {
        if (!adminOk(req)) return send(res, 401, err("UNAUTHORIZED", "admin token required"), undefined, "no-store");
        const adb = guardAdminDb(db);
        if (!adb) return send(res, 503, err("NOT_CONFIGURED", "the Guard admin database login is not set", "GUARD_ADMIN_DATABASE_URL (OPERATIONS.md)"), undefined, "no-store");
        const out = await guardAdmin(adb as never, req.method ?? "GET", body);
        return send(res, out.status, out.body as Json, undefined, "no-store");
      }
      const out = await guardApi(db as never, req.method ?? "GET", p, url.searchParams, req.headers["authorization"], body);
      return send(res, out.status, out.body as Json, undefined, "no-store");
    }
    const retry = paidInner.has(req) ? null : rateLimited(fwd || req.socket?.remoteAddress || "unknown"); // a paid call's inner read was already counted
    if (retry !== null) {
      res.setHeader("retry-after", String(retry));
      return send(res, 429, err("RATE_LIMITED", `more than ${RATE.limit} requests per minute`, `retry after ${retry} s; cached responses are served by the CDN`));
    }
    if (isHeavyPath(p) && (req.method === "GET" || req.method === "HEAD")) {
      if (url.search) { res.writeHead(308, { location: p, "cache-control": "public, max-age=3600", "access-control-allow-origin": "*" }); return res.end(); }
      const wait = rateLimited("heavy:" + (fwd || req.socket?.remoteAddress || "unknown"), Date.now(), HEAVY_LIMIT);
      if (wait !== null) { res.setHeader("retry-after", String(wait)); return send(res, 429, err("RATE_LIMITED", `more than ${HEAVY_LIMIT} image or share-page requests per minute`, `retry after ${wait} s`)); }
    }
    if (isMcpGuess(p)) return send(res, 404, mcpWrongPath(), undefined, "no-store");
    // HEAD is answered like GET without a body (Node drops the body), so uptime monitors that use HEAD work
    if (req.method !== "GET" && req.method !== "HEAD" && !isMcp && !isFeedback && !isStockEvent && !isReveal && !isNewyear && !isDeskMark && !isInvSubmit && !isInvModerate && !isAgentCheck) return send(res, 405, err("METHOD_NOT_ALLOWED", "read-only API", p === "/mcp" ? "MCP: POST one JSON-RPC message (Streamable HTTP, stateless)" : "use GET"));
    if (isX402Path(p)) return handlePaid(db, req, res, p, url);
    if (isTopupPath(p)) return handleTopup(db, req, res, p, url);
    // keldrin asset check, the specialist agent (founder approved phase 1, 2026-12-31): today's Asset Check in a fixed
    // answer shape for other agents, an optional amount vs the 2% depth, and a receipt hash. GET (query) or POST (JSON).
    if (p === SPECIALIST_PATH) {
      let token: unknown = url.searchParams.get("token"), amountRaw: unknown = url.searchParams.get("amount_usd");
      if (isAgentCheck) {
        const raw = await readBody(req, 4 * 1024);
        if (raw === null) return send(res, 413, err("TOO_LARGE", "request body over 4 KB"), undefined, "no-store");
        let b: unknown;
        try { b = JSON.parse(raw); } catch { return send(res, 400, err("BAD_REQUEST", "send a JSON object such as {\"token\":\"NVDAc\",\"amount_usd\":250}"), undefined, "no-store"); }
        if (!b || typeof b !== "object" || Array.isArray(b)) return send(res, 400, err("BAD_REQUEST", "send a JSON object"), undefined, "no-store");
        token = (b as Json).token; amountRaw = (b as Json).amount_usd;
      }
      if (typeof token !== "string" || !token.trim()) return send(res, 400, err("BAD_REQUEST", "token is required (symbol such as NVDAc, ticker NVDA, or contract address)", "GET /v1/assets lists every tracked token"), undefined, "no-store");
      const amt = parseAmount(amountRaw);
      if (!amt.ok) return send(res, 400, err("BAD_REQUEST", amt.error), undefined, "no-store");
      const sc = await toContract(token.trim(), true);
      if (!sc) {
        if ((await lookupTicker(db, token.trim(), true)) === "ambiguous") return send(res, 409, err("AMBIGUOUS_SYMBOL", "more than one tracked token has that ticker", "send the contract address"), undefined, "no-store");
        return send(res, 400, await badAddress(db, token.trim(), p));
      }
      const out = await specialistAssetCheck(db, sc, amt.value);
      if (out.server_timing) res.setHeader("server-timing", out.server_timing);
      return send(res, out.status, out.status === 200 ? withMeta(out.body as Json) : (out.body as Json), undefined, "no-store");
    }
    if (isFeedback) {
      const max = p === "/v1/contact" ? 24 * 1024 : 4 * 1024;
      const raw = await readBody(req, max);
      if (raw === null) return send(res, 413, err("TOO_LARGE", `request body over ${max / 1024} KB`), undefined, "no-store");
      let body: unknown;
      try {
        body = JSON.parse(raw);
      } catch {
        return send(res, 400, err("BAD_REQUEST", "send a JSON object"), undefined, "no-store");
      }
      const who = fwd || req.socket?.remoteAddress || "unknown";
      const out = p === "/v1/contact" ? await submitContact(db as never, body, who) : await submitFeedback(db as never, body, who);
      return send(res, out.status, out.body as Json, undefined, "no-store");
    }
    if (isInvSubmit) {
      const raw = await readBody(req, 8 * 1024);
      if (raw === null) return send(res, 413, err("TOO_LARGE", "request body over 8 KB"), undefined, "no-store");
      let body: unknown;
      try { body = JSON.parse(raw); } catch { return send(res, 400, err("BAD_REQUEST", "send a JSON object"), undefined, "no-store"); }
      const out = await submitInvestigation(db as never, body, fwd || req.socket?.remoteAddress || "unknown");
      return send(res, out.status, out.body as Json, undefined, "no-store");
    }
    if (isMcp) {
      const raw = await readBody(req, 64 * 1024);
      if (raw === null) return send(res, 413, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "request body over 64 KB" } }, undefined, "no-store");
      let msg: unknown;
      try {
        msg = JSON.parse(raw);
      } catch {
        return send(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, undefined, "no-store");
      }
      const m = msg as { method?: unknown; params?: { name?: unknown } } | null;
      if (m && m.method === "tools/call" && typeof m.params?.name === "string" && /^[a-z_]{1,40}$/.test(m.params.name)) (req as unknown as { keldrinTool?: string }).keldrinTool = m.params.name;
      (req as unknown as { keldrinMcpClient?: string | null }).keldrinMcpClient = mcpClientName(msg);
      const out = await handleMcp(db, msg, fwd || req.socket?.remoteAddress || "unknown");
      if (out.body === null) return send(res, 202, "", "text/plain", "no-store");
      // compact, single-line JSON: the stdio bridge (`npx keldrin mcp`) forwards it as one line, as MCP's stdio transport requires
      return send(res, out.status, JSON.stringify(out.body), "application/json", "no-store");
    }
    if (p === "/mcp") return send(res, 405, err("METHOD_NOT_ALLOWED", "MCP endpoint", "POST one JSON-RPC message (Streamable HTTP, stateless JSON responses; no SSE)"), undefined, "no-store");

    if (p === "/" || p === "/v1") return send(res, 200, ok({ name: "keldrin API", tagline: "Know a tokenized stock is real before you act on it.", site: "/ (HTML, served statically on Vercel)", docs: "/llms.txt", openapi: "/openapi.json", endpoints: ["/v1/events", "/v1/changes", "/v1/calendar", "/v1/actions", "/v1/assets", "/v1/assets/{contract}/nav/history", "/v1/assets/{contract}/risk", "/v1/assets/{contract}/earnings", "/v1/assets/{contract}/adoption", "/v1/assets/{contract}/check", "/v1/pairs", "/v1/pairs/overview", "/v1/adoption/leaderboard", "/v1/assets/{contract}/market-context", "/v1/assets/{contract}/corporate-actions", "/v1/assets/{contract}/dex", "/v1/market/session", "/v1/overview", "/v1/stats", "/v1/analytics", "/v1/status/history", "/v1/issuance/events", "/v1/comparisons", "/v1/reason-codes", "/v1/investigations", "/v1/investigations/{id}", "POST /v1/investigations", "/roadmap.json", "/v1/snapshot", "/v1/report?token=", "POST /v1/contact", "POST /v1/feedback", "/mcp", "/health"] }));

    if (p === "/v1/events" || p === "/v1/changes") {
      const cp = await contractParam();
      if (cp.error) return send(res, cp.error[0], cp.error[1]);
      const contract = cp.contract;
      const status = url.searchParams.get("status");
      if (status && !["predicted", "confirmed_onchain", "verified_matched", "late", "unknown"].includes(status)) return send(res, 400, err("BAD_STATUS", "status must be predicted, confirmed_onchain, verified_matched, late or unknown"));
      let since: number | null = null;
      if (p === "/v1/changes") {
        const s = url.searchParams.get("since");
        since = s ? Date.parse(s) : NaN;
        if (!s || Number.isNaN(since)) return send(res, 400, err("BAD_SINCE", "since must be an ISO 8601 timestamp", "use meta.as_of from your previous call"));
      }
      // within_days: only events expected to apply in the next N days, or overdue (Bankr agent review: "what's coming up")
      const wd = url.searchParams.get("within_days");
      const within = wd === null ? null : Number(wd);
      if (within !== null && !(Number.isInteger(within) && within >= 0 && within <= 365)) return send(res, 400, err("BAD_WITHIN_DAYS", "within_days must be an integer 0..365"));
      const today = new Date().toISOString().slice(0, 10);
      const until = within === null ? null : new Date(Date.now() + within * 86_400_000).toISOString().slice(0, 10);
      const events = (await listEvents(db, { contract, status }))
        .filter((e) => since === null || Date.parse(e.updated_at) > since)
        .filter((e) => until === null || (!e.adjusted_at && (e.status === "late" || (e.expected_adjustment_date !== null && e.expected_adjustment_date <= until))));
      return send(res, 200, ok(events, { count: events.length, ...(since !== null ? { since: new Date(since).toISOString() } : {}), ...(until !== null ? { within_days: within, window: { from: today, to: until }, note: "Not yet applied onchain: expected by the end of the window, including any whose expected date has passed (overdue)." } : {}) }));
    }

    if (p === "/llms.txt") return send(res, 200, LLMS_TXT, "text/plain; charset=utf-8");
    if (p === "/openapi.json") return send(res, 200, OPENAPI);
    if (p === "/.well-known/x402") return send(res, 200, X402_WELL_KNOWN as unknown as Json);
    // vAPI origin claim (founder approved 2027-01-01): names the founder's vAPI account wallet so vAPI can hand keldrin the
    // listings it indexed from usekeldrin.co, with no signature. Payouts are unchanged (payTo stays DIRECT_PAY_TO).
    if (p === "/.well-known/vapi.json") return send(res, 200, VAPI_ORIGIN_CLAIM as unknown as Json, undefined, "public, max-age=300");
    if (p === "/.well-known/agent.json" || p === "/.well-known/agent-card.json") return send(res, 200, AGENT_CARD as unknown as Json, undefined, "public, max-age=300, s-maxage=3600");

    // Stock ID: Genesis Edition (founder-approved campaign): JSON, card PNG, share page, counters, campaign stats
    // a partner campaign with rule first_stock_v2 lets a wallet in if its Stock ID was revealed while the campaign was
    // open: the page reports the reveal here. Stored only while such a campaign is open; never in the usage log.
    if (p === REVEAL_PATH && !isReveal) return send(res, 405, err("METHOD_NOT_ALLOWED", "Stock ID reveal report", "POST { address }"), undefined, "no-store");
    if (isReveal) {
      const raw = await readBody(req, 512);
      let b: { address?: unknown } = {};
      try { b = JSON.parse(raw ?? "{}"); } catch { /* ignore */ }
      const a = typeof b.address === "string" ? b.address.toLowerCase() : "";
      if (!/^0x[0-9a-f]{40}$/.test(a)) return send(res, 400, err("BAD_ADDRESS", "address must be a Base address"), undefined, "no-store");
      // at most 10 stored reveals a minute per client, so a flood cannot tie up the database; the page never notices
      if (rateLimited("reveal:" + (fwd || req.socket?.remoteAddress || "unknown"), Date.now(), 10) === null) await recordReveal(db as never, a);
      return send(res, 200, { data: { ok: true } }, undefined, "no-store");
    }
    // "check in for 2027" (keldrin x GiftedStock): /newyear's steps. Every write is kept only while a checked campaign
    // is open (the database decides); outside it these answer normally and store nothing.
    if (NEWYEAR_POSTS.has(p) && !isNewyear) return send(res, 405, err("METHOD_NOT_ALLOWED", "New Year campaign step", "POST JSON"), undefined, "no-store");
    if (isNewyear) {
      const who = fwd || req.socket?.remoteAddress || "unknown";
      const raw = await readBody(req, 1024);
      let b: { address?: unknown; token?: unknown; kind?: unknown; label?: unknown } = {};
      try { b = JSON.parse(raw ?? "{}"); } catch { /* ignore */ }
      const a = typeof b.address === "string" ? b.address.trim().toLowerCase() : "";
      if (p === "/v1/newyear/event") {
        const kind = typeof b.kind === "string" && PAGE_KINDS.has(b.kind) ? b.kind : null;
        if (!kind) return send(res, 400, err("BAD_EVENT", "kind must be one of " + [...PAGE_KINDS].join(", ")), undefined, "no-store");
        if (rateLimited("nyev:" + who, Date.now(), 30) === null) await campaignEvent(db as never, kind, /^0x[0-9a-f]{40}$/.test(a) ? a : null, typeof b.label === "string" ? b.label : "", who);
        return send(res, 200, { data: { ok: true } }, undefined, "no-store");
      }
      if (!/^0x[0-9a-f]{40}$/.test(a)) return send(res, 400, err("BAD_ADDRESS", "address must be a Base wallet address (0x + 40 hex)"), undefined, "no-store");
      const wait = rateLimited("ny:" + who, Date.now(), 12);
      if (wait !== null) { res.setHeader("retry-after", String(wait)); return send(res, 429, err("RATE_LIMITED", "too many tries", `retry after ${wait} s`), undefined, "no-store"); }
      // /v1/newyear/check: keldrin's server runs the real Asset Check, so a stored check cannot be made up by the page
      const tok = typeof b.token === "string" ? b.token.trim() : "";
      const ckc = tok ? await toContract(tok) : null;
      if (!ckc) return send(res, 400, err("UNKNOWN_TOKEN", "pick a tokenized stock from the list"), undefined, "no-store");
      const out = await assetCheck(db, ckc);
      if (out.status !== 200) return send(res, out.status, out.body as Json, undefined, "no-store");
      const body = out.body as { data?: { symbol?: string; status?: string; checks?: { id: string; result: string }[] } };
      const d = body.data ?? {};
      const results = (d.checks ?? []).map((k) => `${k.id}:${k.result}`);
      const recorded = await recordAssetCheck(db as never, a, ckc, String(d.symbol ?? ""), String(d.status ?? ""), d.checks ?? []);
      if (recorded) await campaignEvent(db as never, "check_run", a, String(d.symbol ?? ""), who);
      return send(res, 200, { ...withMeta(out.body as Json), newyear: { recorded, card: cardFacts(String(d.status ?? ""), results) } } as Json, undefined, "no-store");
    }
    if (isStockEvent) {
      const raw = await readBody(req, 1024);
      let b: { kind?: unknown; label?: unknown } = {};
      try { b = JSON.parse(raw ?? "{}"); } catch { /* ignore */ }
      const kind = typeof b.kind === "string" && ["downloaded", "share_clicked", "page_view", "failed"].includes(b.kind) ? b.kind : null;
      if (!kind) return send(res, 400, err("BAD_EVENT", "kind must be downloaded, share_clicked, page_view or failed"), undefined, "no-store");
      await stockIdEvent(db as never, kind, typeof b.label === "string" ? b.label : null, fwd || req.socket?.remoteAddress || "unknown");
      return send(res, 200, { data: { ok: true } }, undefined, "no-store");
    }
    // /newyear's settings: the live window and claim links come from stockid_campaigns, never from the page
    if (p === "/v1/newyear/config") {
      const rows = (await db.query<{ code: string; rule_version: string; starts_at: string; ends_at: string; status: string }>(`SELECT code, rule_version, to_char(starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') starts_at,
          to_char(ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') ends_at, status FROM stockid_campaigns WHERE rule_version IN ('checked_new_v1', 'checked_holder_v1') AND status IN ('live', 'ended') ORDER BY starts_at DESC LIMIT 4`).catch(() => ({ rows: [] }))).rows;
      const now = Date.now();
      const campaigns = rows.map((r) => ({ for: r.rule_version === "checked_new_v1" ? "first_timers" : "holders", starts_at: r.starts_at, ends_at: r.ends_at, open: r.status === "live" && now >= Date.parse(r.starts_at) && now < Date.parse(r.ends_at), claim_url: campaignLink(r.code) }));
      return send(res, 200, { data: { open: campaigns.some((c) => c.open), campaigns, partner: "GiftedStock" } as unknown as Json }, undefined, "no-store");
    }
    // the 2027 card: the address's latest check stored while the campaign is open (none outside it: 404)
    const nyc = p.match(/^\/newyear\/card\/(0x[0-9a-fA-F]{40})\.png$/);
    if (nyc) {
      const a = nyc[1].toLowerCase();
      const raw = (await db.query<{ c: Json | string | null }>("SELECT campaign_last_check($1) AS c", [a]).catch(() => ({ rows: [] }))).rows[0]?.c;
      const chk = (typeof raw === "string" ? JSON.parse(raw) : raw) as { symbol: string; status: string; results: string[] } | null;
      if (!chk) return send(res, 404, err("NO_CHECK", "no check for this address in an open campaign", "run your first check at usekeldrin.co/newyear"), undefined, "no-store");
      const sid = await stockId(db, a).catch(() => null);
      const png = await newyearCardPng((sid?.status === 200 ? (sid.body as { data?: Json }).data ?? {} : {}) as never, chk);
      res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store", "access-control-allow-origin": "*" });
      return res.end(png);
    }
    // the founder's campaign view: every event, check and claim answer, plus the window comparison; admin key only
    if (p === "/v1/internal/newyear") {
      if (!adminOk(req)) return send(res, 401, err("UNAUTHORIZED", "private endpoint"), undefined, "no-store");
      const iso = (v: string | null, d: string) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : d);
      const win = (await db.query<{ f: string; t: string }>(`SELECT min(starts_at)::text f, max(ends_at)::text t FROM stockid_campaigns WHERE rule_version IN ('checked_new_v1', 'checked_holder_v1')`).catch(() => ({ rows: [] }))).rows[0];
      const from = iso(url.searchParams.get("from"), win?.f ? new Date(win.f).toISOString() : new Date(Date.now() - 7 * 86_400_000).toISOString());
      const to = iso(url.searchParams.get("to"), win?.t ? new Date(win.t).toISOString() : new Date().toISOString());
      const ex = (await db.query<{ x: Json | string }>("SELECT campaign_export($1::timestamptz, $2::timestamptz) AS x", [from, to])).rows[0]?.x;
      const exp = (typeof ex === "string" ? JSON.parse(ex) : ex) as { events: { kind: string; address: string | null; label: string; visitor: string }[]; checks: { address: string; symbol: string }[]; claims: { wallet: string; result: string; campaign: string; eligible_by: string | null }[] };
      const ms = Date.parse(to) - Date.parse(from);
      const before = new Date(Date.parse(from) - Math.min(ms, 3 * 86_400_000)).toISOString();
      const usage = async (f: string, t: string) => (await db.query<Json>(`SELECT coalesce(sum(requests_external), 0)::int requests_external, coalesce(sum(mcp_tool_calls), 0)::int mcp_tool_calls,
          coalesce(sum(new_users_approx), 0)::int new_clients_approx, coalesce(sum((new_by_channel->>'mcp')::int), 0)::int new_mcp_clients_approx, count(*)::int days
          FROM usage_daily WHERE day >= $1::timestamptz::date AND day < $2::timestamptz::date`, [f, t]).catch(() => ({ rows: [null] }))).rows[0];
      const reports = async (f: string, t: string) => (await db.query<{ n: number }>("SELECT count(*)::int n FROM investigations WHERE created_at >= $1 AND created_at < $2", [f, t]).catch(() => ({ rows: [{ n: null as unknown as number }] }))).rows[0]?.n ?? null;
      const ev = exp.events, by = (k: string) => ev.filter((e) => e.kind === k);
      const uniq = (xs: (string | null)[]) => new Set(xs.filter(Boolean)).size;
      const won = exp.claims.filter((c) => c.result === "eligible");
      const rejects: Record<string, number> = {};
      for (const c of exp.claims) if (c.result !== "eligible") rejects[c.result] = (rejects[c.result] ?? 0) + 1;
      const tickers: Record<string, number> = {};
      for (const c of exp.checks) tickers[c.symbol] = (tickers[c.symbol] ?? 0) + 1;
      const summary = {
        page_views: by("page_view").length, unique_visitors: uniq(by("page_view").map((e) => e.visitor)),
        verify_wallets: uniq(exp.claims.map((c) => c.wallet)), verify_wallets_refused_never_passed: uniq(exp.claims.filter((c) => c.result !== "eligible" && !won.some((w) => w.wallet === c.wallet)).map((c) => c.wallet)), refusal_reasons: rejects,
        checks_run: exp.checks.length, check_wallets: uniq(exp.checks.map((c) => c.address)), tickers,
        visits_from_giftedstock_task: by("page_view").filter((e) => e.label === "first" || e.label === "holders").length,
        cards_made: by("card_made").length, share_clicks: by("share_click").length, claim_clicks: by("claim_click").length,
        wallets_eligible: uniq(won.map((c) => c.wallet)), eligible_first_timers: uniq(won.filter((c) => c.eligible_by === "checked_first_time").map((c) => c.wallet)), eligible_holders: uniq(won.filter((c) => c.eligible_by === "checked_holder").map((c) => c.wallet)),
        claim_refusals: exp.claims.filter((c) => c.result !== "eligible").length,
      };
      const comparison = { window: { from, to, usage: await usage(from, to), investigations_filed: await reports(from, to) }, before: { from: before, to: from, usage: await usage(before, from), investigations_filed: await reports(before, from) }, note: "usage_daily rolls up whole UTC days; the window's last day appears after the nightly roll-up" };
      if (url.searchParams.get("format") === "export") { res.setHeader("content-disposition", `attachment; filename="newyear-${from.slice(0, 10)}.json"`); return send(res, 200, { data: { summary, comparison, ...exp } as unknown as Json }, undefined, "no-store"); }
      return send(res, 200, { data: { from, to, summary, comparison } as unknown as Json }, undefined, "no-store");
    }
    if (p === "/v1/stockid/stats") {
      const st = await db.query<{ s: Json | string }>("SELECT stockid_stats() AS s").then((r) => r.rows[0]?.s).catch(() => null);
      const se = await db.query<{ s: Json | string }>("SELECT stockid_series() AS s").then((r) => r.rows[0]?.s).catch(() => null);
      const idx = (await db.query<Json>("SELECT to_block::text, to_char(to_time AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') to_time, transfers, addresses, wallets_ever, wallets_now, contracts FROM holder_index_runs ORDER BY to_block DESC LIMIT 1").catch(() => ({ rows: [] }))).rows[0] ?? null;
      // the Genesis snapshot: how all indexed wallets split across the identity rules (index block, not live)
      // the snapshot only changes when the holder robot runs: reused 5 minutes (infrastructure audit 2026-12-29, step 1)
      const snapRead = async () => (await db.query<Json>(`SELECT count(*) FILTER (WHERE NOT is_contract)::int wallets_ever,
          count(*) FILTER (WHERE NOT is_contract AND first_time < '2026-08-12'::date + 7)::int pioneers,
          count(*) FILTER (WHERE NOT is_contract AND stocks_now >= 5)::int diversified,
          count(*) FILTER (WHERE NOT is_contract AND stocks_now BETWEEN 2 AND 4)::int holders,
          count(*) FILTER (WHERE NOT is_contract AND stocks_now = 1)::int specialists,
          count(*) FILTER (WHERE NOT is_contract AND stocks_now = 0)::int former,
          (SELECT count(DISTINCT lower(l.creator))::int FROM platform_launches l WHERE l.platform IN ('clanker', 'basestonk', 'sento') AND l.creator <> '' AND EXISTS (SELECT 1 FROM platform_launch_starters s WHERE s.chain_id = l.chain_id AND s.platform = l.platform AND s.pool_ref = l.pool_ref AND s.creator_started) AND (SELECT r.verdict FROM platform_pool_reviews r WHERE r.pool_ref = l.pool_ref ORDER BY r.checked_at DESC LIMIT 1) = 'CONFIRMED') builders
        FROM holder_index`).catch(() => ({ rows: [] }))).rows[0] ?? null;
      const snap = memoOn() ? await memo(db as object, "holders:genesis", MEMO_TTL.holders, snapRead) : await snapRead();
      // a live partner campaign with a known link: the page shows a banner pointing to the partner's claim page
      const lc = (await db.query<{ code: string; title: string; ends_at: string }>(`SELECT code, title, to_char(ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') ends_at FROM stockid_campaigns
          WHERE status = 'live' AND rule_version LIKE 'first\\_stock\\_%' AND now() >= starts_at AND now() < ends_at ORDER BY starts_at DESC LIMIT 1`).catch(() => ({ rows: [] }))).rows[0];
      const lcUrl = lc ? campaignLink(lc.code) : null;
      const liveCampaign = lc && lcUrl ? { title: lc.title, ends_at: lc.ends_at, url: lcUrl, partner: "GiftedStock" } : null;
      return send(res, 200, { data: { campaign: typeof st === "string" ? JSON.parse(st) : st, series: typeof se === "string" ? JSON.parse(se) : se, holder_index: idx, genesis_snapshot: snap, live_campaign: liveCampaign }, meta: { note: "Campaign counters are aggregates without addresses; share_clicks are button clicks, not confirmed posts. holder_index counts addresses that received a Coinbase tokenized stock on Base since the first mint (12 Aug 2026), from public Transfer events; wallets exclude app contracts (smart wallets count). series: cards revealed per UTC hour (last 24) and per UTC day (last 30), zero-filled. genesis_snapshot applies the identity rules to every indexed wallet at the index block (pioneers: first held in the first 7 days; holdings-based groups overlap with pioneers). An address is not a person." } }, undefined, "public, max-age=60, s-maxage=120");
    }
    const sj = p.match(/^\/v1\/stockid\/(0x[0-9a-fA-F]{40})$/);
    if (sj) {
      const out = await stockId(db, sj[1]);
      if (out.status === 200) await stockIdEvent(db as never, "generated", (out.body as Json & { data: { label: string } }).data.label, fwd || req.socket?.remoteAddress || "unknown");
      return send(res, out.status, out.body as Json, undefined, out.status === 200 ? "public, max-age=60, s-maxage=600" : "no-store");
    }
    // Shareable stock cards (main-site plan step 2): /stocks/{symbol|address}.png is the link preview, /stocks/{symbol} the share page
    const sk = p.match(/^\/stocks\/(0x[0-9a-fA-F]{40}|[A-Za-z0-9.\-]{1,24}?)(\.png)?$/);
    if (sk) {
      const card = await stockCardData(db, decodeURIComponent(sk[1]));
      if (!card) {
        if (sk[2]) return send(res, 404, err("UNKNOWN_ASSET", `no tracked stock ${sk[1].slice(0, 42)}`, "GET /v1/assets lists tracked tokens (exact symbol or contract address)"), undefined, "no-store");
        return send(res, 404, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Stock not found · keldrin</title></head><body style="font-family:system-ui;max-width:560px;margin:60px auto;padding:0 20px"><h1>No tracked stock "${escHtml(sk[1].slice(0, 42))}"</h1><p>keldrin tracks the tokenized stocks in Coinbase's registry on Base. <a href="/explorer">Search the Explorer</a>.</p></body></html>`, "text/html; charset=utf-8", "no-store");
      }
      if (sk[2]) {
        const png = await stockCardPng(card);
        res.writeHead(200, { "content-type": "image/png", "cache-control": card.degraded ? "public, max-age=30, s-maxage=60" : "public, max-age=300, s-maxage=900", "access-control-allow-origin": "*", "x-content-type-options": "nosniff" });
        return res.end(Buffer.from(png));
      }
      const sym = encodeURIComponent(card.symbol), title = `${card.symbol} · verified record · keldrin`;
      const facts = [card.nav ? `official NAV $${Number(card.nav.value).toFixed(2)}` : null, card.next ? `next ${card.next.type} expected ${card.next.expected}` : null].filter(Boolean).join(", ");
      const desc = `${card.symbol} (${card.name ?? "tokenized stock"}) on Base, ${card.coverage} coverage${facts ? ": " + facts : ""}. Facts with evidence, not advice.`;
      const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escHtml(title)}</title>
<meta name="description" content="${escHtml(desc)}"><meta property="og:title" content="${escHtml(title)}"><meta property="og:description" content="${escHtml(desc)}"><meta property="og:type" content="website"><meta property="og:url" content="https://usekeldrin.co/stocks/${sym}"><meta property="og:image" content="https://usekeldrin.co/stocks/${sym}.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="https://usekeldrin.co/stocks/${sym}.png"><link rel="canonical" href="https://usekeldrin.co/stocks/${sym}"><meta http-equiv="refresh" content="0; url=/explorer?token=${sym}"></head>
<body style="font-family:system-ui;text-align:center;padding:40px"><p><a href="/explorer?token=${sym}">See ${escHtml(card.symbol)} on keldrin</a></p></body></html>`;
      return send(res, 200, html, "text/html; charset=utf-8", "public, max-age=60, s-maxage=600");
    }
    if (p === "/stockid/og.png") {
      const png = await campaignPng();
      res.writeHead(200, { "content-type": "image/png", "cache-control": "public, max-age=3600, s-maxage=86400", "access-control-allow-origin": "*", "x-content-type-options": "nosniff" });
      return res.end(Buffer.from(png));
    }
    const sp = p.match(/^\/stockid\/(0x[0-9a-fA-F]{40})(\.png)?$/);
    if (sp) {
      const out = await stockId(db, sp[1]);
      if (out.status !== 200) return send(res, out.status, out.body as Json, undefined, "no-store");
      const d = (out.body as { data: Json }).data;
      if (sp[2]) {
        const png = await cardPng(d);
        res.writeHead(200, { "content-type": "image/png", "cache-control": "public, max-age=300, s-maxage=600", "access-control-allow-origin": "*", "x-content-type-options": "nosniff" });
        return res.end(Buffer.from(png));
      }
      const a = String(d.address), title = `${d.title} · Stock ID by keldrin`, desc = `${d.address_short} on Base: ${d.line} See how it was calculated and get yours.`;
      const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escHtml(title)}</title>
<meta name="description" content="${escHtml(desc)}"><meta property="og:title" content="${escHtml(title)}"><meta property="og:description" content="${escHtml(desc)}"><meta property="og:type" content="website"><meta property="og:url" content="https://usekeldrin.co/stockid/${a}"><meta property="og:image" content="https://usekeldrin.co/stockid/${a}.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="https://usekeldrin.co/stockid/${a}.png"><link rel="canonical" href="https://usekeldrin.co/stockid/${a}"><meta http-equiv="refresh" content="0; url=/stockid?address=${a}"></head>
<body style="background:#000;color:#fff;font-family:system-ui;text-align:center;padding:40px"><p><a style="color:#fff" href="/stockid?address=${a}">See this Stock ID</a></p></body></html>`;
      return send(res, 200, html, "text/html; charset=utf-8", "public, max-age=60, s-maxage=600");
    }
    // keldrin Research: weekly "State of Tokenized Equities" editions. Public routes serve PUBLISHED editions only
    // (founder-approved, report_publications); drafts are reachable only through their private preview token.
    const PUB = "SELECT w.report_id, w.payload, w.payload_sha256, w.markdown, p.title, p.founder_note, to_char(w.period_start AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS period_start, to_char(w.period_end AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS period_end, to_char(p.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS published_at FROM weekly_reports w JOIN report_publications p ON p.report_id = w.report_id";
    type Ed = { report_id: string; payload: Json | string; payload_sha256: string; markdown: string; title: string | null; founder_note: string | null; period_start: string; period_end: string; published_at: string };
    const parsed = (r: Ed) => (typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload) as Json;
    const rp = p.match(/^\/research\/(latest|index|\d{4}-\d{2}-\d{2})\.(json|md|png)$/);
    if (rp) {
      if (rp[1] === "index") {
        if (rp[2] !== "json") return send(res, 404, err("NOT_FOUND", "the index is JSON only", "GET /research/index.json"));
        const list = (await db.query<Ed>(PUB + " ORDER BY w.report_id DESC")).rows;
        return send(res, 200, { data: list.map((r) => { const pl = parsed(r); return { report_id: r.report_id, title: r.title || hookTitles(pl)[0], period_start: r.period_start, period_end: r.period_end, published_at: r.published_at, payload_sha256: r.payload_sha256, headline: pl.headline ?? null, page: `/research/${r.report_id}`, json: `/research/${r.report_id}.json`, markdown: `/research/${r.report_id}.md`, card: `/research/${r.report_id}.png` }; }), meta: { title: "State of Tokenized Equities on Base", count: list.length, note: "Published editions only: each is approved by the founder before it goes out." } }, undefined, "public, max-age=120, s-maxage=300");
      }
      const row = (await db.query<Ed>(PUB + (rp[1] === "latest" ? " ORDER BY w.report_id DESC LIMIT 1" : " WHERE w.report_id = $1"), rp[1] === "latest" ? [] : [rp[1]])).rows[0];
      if (!row) return send(res, 404, err("NOT_FOUND", rp[1] === "latest" ? "no published edition yet" : `no published edition ${rp[1]}`, "GET /research/index.json lists published editions"));
      if (rp[2] === "md") return send(res, 200, row.markdown, "text/markdown; charset=utf-8", "public, max-age=300, s-maxage=600");
      const payload = parsed(row);
      if (rp[2] === "png") {
        const png = await editionCardPng(payload, row.report_id, row.title || hookTitles(payload)[0]);
        res.writeHead(200, { "content-type": "image/png", "cache-control": "public, max-age=600, s-maxage=3600", "access-control-allow-origin": "*", "x-content-type-options": "nosniff" });
        return res.end(Buffer.from(png));
      }
      return send(res, 200, { data: payload, meta: { edition: row.report_id, title: row.title || hookTitles(payload)[0], published_at: row.published_at, payload_sha256: row.payload_sha256, page: `/research/${row.report_id}`, markdown: `/research/${row.report_id}.md` } }, undefined, "public, max-age=300, s-maxage=600");
    }
    const rh = p.match(/^\/research\/(\d{4}-\d{2}-\d{2})$/);
    if (rh) {
      const row = (await db.query<Ed>(PUB + " WHERE w.report_id = $1", [rh[1]])).rows[0];
      if (!row) return send(res, 404, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Edition not found · keldrin Research</title></head><body style="font-family:system-ui;max-width:560px;margin:60px auto;padding:0 20px"><h1>No published edition ${escHtml(rh[1])}</h1><p><a href="/research">See all editions</a>.</p></body></html>`, "text/html; charset=utf-8", "no-store");
      return send(res, 200, renderEdition(parsed(row), { edition: row.report_id, sha: row.payload_sha256, title: row.title, note: row.founder_note, draft: false }), "text/html; charset=utf-8", "public, max-age=120, s-maxage=600");
    }
    const rv = p.match(/^\/research\/preview\/([0-9a-f]{32})$/);
    if (rv) {
      const row = (await db.query<Ed & { published: boolean }>("SELECT w.report_id, w.payload, w.payload_sha256, w.markdown, p.title, p.founder_note, (p.report_id IS NOT NULL) AS published FROM report_previews v JOIN weekly_reports w ON w.report_id = v.report_id LEFT JOIN report_publications p ON p.report_id = w.report_id WHERE v.token = $1", [rv[1]])).rows[0];
      if (!row) return send(res, 404, "Not found", "text/plain; charset=utf-8", "no-store");
      return send(res, 200, renderEdition(parsed(row), { edition: row.report_id, sha: row.payload_sha256, title: row.title, note: row.founder_note, draft: !row.published }), "text/html; charset=utf-8", "private, no-store");
    }
    // Private usage summary for the founder (strategy v2 Phase 3): needs KELDRIN_ADMIN_TOKEN (Vercel env), never cached
    if (p === "/v1/internal/usage") {
      if (!adminOk(req)) return send(res, 401, err("UNAUTHORIZED", "private endpoint"), undefined, "no-store");
      const days = Math.min(90, Math.max(1, Number(url.searchParams.get("days")) || 7));
      const u0 = await usageSummary(db as never, days, true);
      // all-time totals (migration 038): null until the founder's SQL step has run; the window summary still answers
      // weekly returning users (migration 039): null until the founder's SQL step has run
      const u = u0 ? { ...u0, all_time: await usageAllTime(db as never), weekly: await usageWeekly(db as never, 8) } : null;
      return send(res, u ? 200 : 503, u ? { data: u, meta: { as_of: new Date().toISOString() } } : err("UNAVAILABLE", "usage log unavailable"), undefined, "no-store");
    }
    // Usage truth (founder yes 2026-12-29): weekly active teams, funnel and noise; admin key only, never cached
    if (p === "/v1/internal/usage-truth") {
      if (!adminOk(req)) return send(res, 401, err("UNAUTHORIZED", "private endpoint"), undefined, "no-store");
      const weeks = Math.min(12, Math.max(1, Number(url.searchParams.get("weeks")) || 8));
      const u = await usageTeams(db as never, weeks, confirmedClientNames());
      return send(res, u ? 200 : 503, u ? { data: u, meta: { as_of: new Date().toISOString(), confirmed_names: confirmedClientNames() } } : err("UNAVAILABLE", "usage teams unavailable (SQL step 043 not run yet)"), undefined, "no-store");
    }
    // keldrin Investigations: the founder's queue (all submissions, private ones included) and moderation; admin key only
    if (p === "/v1/internal/investigations") {
      if (!adminOk(req)) return send(res, 401, err("UNAUTHORIZED", "private endpoint"), undefined, "no-store");
      if (isInvModerate) {
        const raw = await readBody(req, 4 * 1024);
        if (raw === null) return send(res, 413, err("TOO_LARGE", "request body over 4 KB"), undefined, "no-store");
        let body: unknown;
        try { body = JSON.parse(raw); } catch { return send(res, 400, err("BAD_REQUEST", "send a JSON object"), undefined, "no-store"); }
        const out = await moderateInvestigation(db as never, body);
        return send(res, out.status, out.body as Json, undefined, "no-store");
      }
      const out = await adminInvestigations(db as never);
      return send(res, out.status, out.body as Json, undefined, "no-store");
    }
    // keldrin Investigations, public and read-only: approved investigations only (a private one shows its ID and status)
    if (p === "/v1/investigations") {
      const out = await listInvestigations(db as never, { status: url.searchParams.get("status"), category: url.searchParams.get("category"), limit: url.searchParams.get("limit") });
      return send(res, out.status, out.body as Json, undefined, out.status === 200 ? "public, max-age=30, s-maxage=60, stale-while-revalidate=120" : "no-store");
    }
    if (p.startsWith("/v1/investigations/")) {
      const out = await getInvestigation(db as never, p.slice("/v1/investigations/".length));
      return send(res, out.status, out.body as Json, undefined, out.status === 200 ? "public, max-age=30, s-maxage=60, stale-while-revalidate=120" : "no-store");
    }
    if (p.startsWith("/investigations/") && INVESTIGATION_ID.test(p.slice("/investigations/".length))) {
      res.writeHead(302, { location: "/investigations?id=" + p.slice("/investigations/".length), "cache-control": "public, max-age=3600" });
      return res.end();
    }
    // Founder inbox (2026-12-15, founder: "build"): drafts waiting for approval and private totals; admin key only, show-only
    if (p === "/v1/internal/inbox") {
      if (!adminOk(req)) return send(res, 401, err("UNAUTHORIZED", "private endpoint"), undefined, "no-store");
      const out = await inbox(db);
      return send(res, out.status, out.body as Json, undefined, "no-store");
    }
    // Content Desk (founder-approved 2026-12-18): live post drafts for the week and "Today: new"; admin key only.
    // GET reads; POST records the founder's choice (approved / skipped with a reason / posted / reopened). Nothing posts.
    if (p === "/v1/internal/content-desk") {
      if (!adminOk(req)) return send(res, 401, err("UNAUTHORIZED", "private endpoint"), undefined, "no-store");
      // with `at`, the time this copy was built: the chart's read time is that, never the time the Desk was opened
      const deskOverview = async () => {
        if (lastOverview && Date.now() - lastOverview.at < 10 * 60_000) return { status: 200, body: lastOverview.body, at: lastOverview.at };
        const o = await overview(db);
        if (o.status !== 200) return o;
        lastOverview = { at: Date.now(), body: o.body as Json };
        return { ...o, at: lastOverview.at };
      };
      if (isDeskMark) {
        const raw = await readBody(req, 4 * 1024);
        if (raw === null) return send(res, 413, err("TOO_LARGE", "request body over 4 KB"), undefined, "no-store");
        let body: unknown;
        try { body = JSON.parse(raw); } catch { return send(res, 400, err("BAD_REQUEST", "send a JSON object"), undefined, "no-store"); }
        const out = await markItem(db as never, { overview: deskOverview }, body);
        return send(res, out.status, out.body as Json, undefined, "no-store");
      }
      const out = await contentDesk(db, { overview: deskOverview });
      return send(res, out.status, out.body as Json, undefined, "no-store");
    }
    // Founder's private notes on /admin (2026-12-15): read live from the private notes repository; admin key only
    if (p === "/v1/internal/notes" || p === "/v1/internal/notes/file") {
      if (!adminOk(req)) return send(res, 401, err("UNAUTHORIZED", "private endpoint"), undefined, "no-store");
      const out = p === "/v1/internal/notes" ? await listNotes() : await readNote(url.searchParams.get("path") ?? "");
      return send(res, out.status, out.body as Json, undefined, "no-store");
    }
    if (p === "/v1/stats") {
      const out = await stats(db);
      return send(res, out.status, out.status === 200 ? withMeta(out.body as Json) : (out.body as Json), undefined, out.status !== 200 ? "no-store" : (out.body as { data?: { x402_payments?: unknown } }).data?.x402_payments ? "public, max-age=60, s-maxage=600, stale-while-revalidate=600" : "public, max-age=30, s-maxage=60");
    }
    // status history (T049): every stored status-check run of the last 30 days, failed checks and missed runs
    // issuance events (freshness plan 2026-12-18): new contracts, first supply, supply back to zero
    if (p === "/v1/issuance/events") {
      const cp = await contractParam();
      if (cp.error) return send(res, cp.error[0], cp.error[1]);
      const out = await issuanceEvents(db, { contract: cp.contract, kind: url.searchParams.get("kind"), since: url.searchParams.get("since"), limit: url.searchParams.get("limit") });
      return send(res, out.status, out.body as Json, undefined, out.status === 200 ? "public, max-age=60, s-maxage=120, stale-while-revalidate=300" : "no-store");
    }
    // source comparison log (comparison plan 2026-12-18): Coinbase vs chain vs Chainlink vs keldrin
    if (p === "/v1/comparisons") {
      const cp = await contractParam();
      if (cp.error) return send(res, cp.error[0], cp.error[1]);
      const out = await comparisons(db, { contract: cp.contract, field: url.searchParams.get("field"), state: url.searchParams.get("state"), days: url.searchParams.get("days") });
      return send(res, out.status, out.body as Json, undefined, out.status === 200 ? "public, max-age=60, s-maxage=120, stale-while-revalidate=300" : "no-store");
    }
    if (p === "/v1/status/history") {
      const out = await statusHistory(db);
      return send(res, out.status, out.body as Json, undefined, out.status === 200 ? "public, max-age=60, s-maxage=300, stale-while-revalidate=600" : "no-store");
    }
    // public analytics (phase 3): one dated object for /analytics and agents; reuses this instance's recent overview
    if (p === "/v1/analytics") {
      const getOverview = async () => {
        if (lastOverview && Date.now() - lastOverview.at < 10 * 60_000) return { status: 200, body: lastOverview.body };
        const o = await overview(db);
        if (o.status === 200) lastOverview = { at: Date.now(), body: o.body as Json };
        return o;
      };
      const out = await analytics(db, getOverview);
      return send(res, out.status, out.body as Json, undefined, out.status === 200 ? "public, max-age=60, s-maxage=600, stale-while-revalidate=600" : "no-store");
    }
    if (p === "/v1/overview") {
      // one cache key: a client query string would make the CDN rebuild the whole overview live on every call
      // ...except ?client=NAME alone (2026-12-24, reported by ChipWorks): the redirect dropped the tag, so tagged pollers
      // never showed in usage. A tagged call is served from this instance's overview if it is under a minute old, so a
      // made-up name costs no rebuild; any other query string still redirects, keeping a valid client name.
      const qs = [...url.searchParams.keys()];
      const tag = url.searchParams.get("client") ?? "";
      const tagOk = /^[A-Za-z0-9._/-]{1,40}$/.test(tag);
      const tagged = tagOk && qs.length === 1 && qs[0] === "client";
      if (url.search && !tagged) { res.writeHead(308, { location: "/v1/overview" + (tagOk ? "?client=" + encodeURIComponent(tag) : ""), "cache-control": "public, max-age=3600", "access-control-allow-origin": "*" }); return res.end(); }
      if (tagged && lastOverview && Date.now() - lastOverview.at < 60_000) return send(res, 200, withMeta(lastOverview.body), undefined, "public, max-age=60, s-maxage=60");
      let out = await overview(db);
      if (out.status === 200) lastOverview = { at: Date.now(), body: out.body as Json };
      else if (lastOverview && Date.now() - lastOverview.at < 30 * 60_000) {
        // a slow rebuild must not blank the Explorer: serve this instance's last complete overview (≤ 30 min), labelled
        const b = lastOverview.body as { data: unknown; meta?: Record<string, unknown> };
        out = { status: 200, body: { ...b, meta: { ...(b.meta ?? {}), served_from: "last_complete_overview", built_at: new Date(lastOverview.at).toISOString(), rebuild_failed: (out.body as { error?: { code?: string } })?.error?.code ?? "error" } } };
      }
      return send(res, out.status, out.status === 200 ? withMeta(out.body as Json) : (out.body as Json), undefined, out.status === 200 ? "public, max-age=60, s-maxage=120, stale-while-revalidate=1800" : "no-store"); // served instantly from the CDN; refreshed in the background
    }
    if (p === "/health") {
      try {
        await db.query("SELECT 1");
      } catch (e) {
        console.error("keldrin health: database unavailable:", (e as Error).stack ?? e);
        return send(res, 503, { ...err("DB_UNAVAILABLE", "database unavailable", "see reason"), reason: dbFailureReason(e) });
      }
      const [a, r, c, run] = await Promise.all([
        db.query<{ n: number; verified: number }>("SELECT count(*)::int n, count(*) FILTER (WHERE identity_state='verified')::int verified FROM assets"),
        db.query<{ n: number }>("SELECT count(*)::int n FROM records"),
        db.query<{ n: number }>("SELECT count(*)::int n FROM confirmed_records"),
        db.query<Json>("SELECT run_id, kind, started_at, finished_at, head_block::text, outcome, summary FROM runs WHERE kind = 'discover' ORDER BY started_at DESC LIMIT 1" /* the robot's own run record; calendar completion markers are not runs (fix 2026-12-07) */),
      ]);
      const fr = await freshness(db);
      return send(res, 200, ok({
        status: fr.status,
        degraded_reasons: fr.degraded_reasons,
        chain_id: CHAIN_ID,
        assets: a.rows[0].n,
        assets_identity_verified: a.rows[0].verified,
        records: r.rows[0].n,
        records_confirmed: c.rows[0].n,
        last_run: run.rows[0] ?? null,
        freshness: fr.freshness,
        limitations: ["Issuance (new tokens, first supply) is checked every 15 minutes (see freshness.issuance); identity details and corporate actions refresh in the daily run (see last_run); NAV and DEX values are read live per request.", "Announcements without a multiplier effect are only covered when the issuer record lists them."],
      }));
    }

    if (p === "/v1/calendar") {
      const cp = await contractParam();
      if (cp.error) return send(res, cp.error[0], cp.error[1]);
      const contract = cp.contract;
      const state = url.searchParams.get("state");
      if (state && !["upcoming", "applied", "not_observed", "announced"].includes(state)) return send(res, 400, err("BAD_STATE", "state must be upcoming, applied, not_observed or announced"));
      const snap = (await db.query<{ snapshot_id: string; as_of: string }>("SELECT snapshot_id, max(as_of) AS as_of FROM calendar_entries GROUP BY snapshot_id ORDER BY 2 DESC LIMIT 1")).rows[0];
      if (!snap) return send(res, 200, ok([], { count: 0, snapshot_as_of: null }));
      const rows = (await db.query<{ payload: Json; review: Json }>(
        `SELECT payload, review FROM calendar_entries WHERE snapshot_id=$1 AND review_verdict='CONFIRMED'
         AND ($2::text IS NULL OR lower(contract_address)=lower($2)) AND ($3::text IS NULL OR state=$3) ORDER BY payable_date NULLS LAST, entry_id`,
        [snap.snapshot_id, contract, state],
      )).rows;
      return send(res, 200, ok(rows.map((r) => ({ ...r.payload, review: r.review })), { count: rows.length, snapshot_as_of: snap.as_of }));
    }
    if (p === "/v1/assets") {
      // ?type= (ETF plan 2026-12-18): Coinbase's own label for the underlying, stored with the registry entry
      const type = url.searchParams.get("type");
      if (type !== null && !/^[a-z_]{1,32}$/.test(type)) return send(res, 400, err("BAD_PARAM", "type must be a Coinbase instrument type", "for example type=etf, type=common_stock, type=adr or type=unknown"));
      const all = await db.query<Json>("SELECT chain_id, contract_address, symbol, name, isin, identity_state, multiplier_wad::text, observed_block::text, identity->>'total_supply_raw' AS total_supply_raw, COALESCE(identity->>'instrument_type', 'unknown') AS instrument_type FROM assets ORDER BY symbol");
      const types: Record<string, number> = {};
      for (const r of all.rows) types[r.instrument_type as string] = (types[r.instrument_type as string] ?? 0) + 1;
      const rows = { rows: type === null ? all.rows : all.rows.filter((r) => r.instrument_type === type) };
      const cov = await coverageMap(db as never);
      const data = rows.rows.map((r) => {
        const c = (cov && cov.get(String(r.contract_address).toLowerCase())) ?? UNKNOWN_COVERAGE;
        // issued = tokens exist onchain; registered = Coinbase lists the contract but no tokens have been issued yet
        const supply = typeof r.total_supply_raw === "string" ? r.total_supply_raw : null;
        const supply_state = supply === null ? "unknown" : BigInt(supply) > 0n ? "issued" : "registered_not_issued";
        const missing_explained = Object.fromEntries(Object.entries(c.missing ?? {}).map(([k, v]) => [k, (MISSING_REASONS as Record<string, string>)[v] ?? v]));
        return { ...r, supply_state, ...c, missing_explained };
      });
      const levels: Record<string, number> = {};
      for (const d of data) levels[d.coverage_level as string] = (levels[d.coverage_level as string] ?? 0) + 1;
      const supply: Record<string, number> = {};
      for (const d of data) supply[d.supply_state] = (supply[d.supply_state] ?? 0) + 1;
      // market label plan (2026-12-19): how many tokens a verified pool can price right now, and when that was checked
      const scan = await latestDexScan(db as never);
      const usableCount = scan && cov ? data.filter((d) => (d.capabilities as Record<string, unknown>).dex_price_usable === true).length : null;
      // ?summary=1 (speed fix 2026-12-28): the same counts in meta with an empty list, for pages that only show counts
      return send(res, 200, ok(url.searchParams.get("summary") === "1" ? [] : data, { count: data.length, ...(type !== null ? { type } : {}), instrument_types: types, instrument_type_note: "Coinbase's own label for what each token represents: common_stock, etf (exchange-traded fund) or adr (a foreign company's US depositary receipt); unknown = not read yet (it is stored with the next nightly registry run). instrument_types counts every tracked token, before any type filter.", supply_states: supply, supply_note: "issued = tokens exist onchain (totalSupply > 0 at observed_block); registered_not_issued = Coinbase lists the contract but no tokens have been issued yet, so nothing can be held or traded; unknown = not read yet.", coverage_levels: levels, missing_reasons: MISSING_REASONS, ...(cov ? {} : { coverage_unavailable_reason: "coverage records unavailable right now" }), coverage_note: "full = verified identity + independently CONFIRMED Chainlink NAV feed (NAV history, risk, market context, corporate actions; DEX price where a verified pool is usable); market = verified DEX pools without a verified NAV: the pools are real, but a DEX price is served only when one has at least $100 of 2% depth at a fee of 1% or less (capabilities.dex_price_usable, from the latest 15-minute check; capabilities.dex_price is the same value); identity = identity and corporate actions only; unverified = identity check not passed; unknown = coverage could not be read", dex_price_usable: usableCount, dex_scan: scan ? { checked_at: scan.checked_at, block: scan.block, max_age_hours: DEX_SCAN_MAX_AGE_MS / 3600_000 } : { unavailable_reason: "no DEX price check in the last 2 hours; dex_price_usable is null (unknown) per token" } }));
    }
    const meta = (body: Json) => ({ ...body, meta: { as_of: new Date().toISOString(), schema_version: SCHEMA_VERSION, ...((body.meta as Json) ?? {}) } });
    if (p === "/v1/reason-codes") return send(res, 200, reasonCodes() as Json);
    if (p === "/v1/market/session") return send(res, 200, meta({ data: marketNow(Math.floor(Date.now() / 1000)) }), undefined, "no-store"); // time-sensitive: never CDN-cached
    // Snapshot and report: 3 free complete answers per client per day, then 402 with the paid x402 links.
    if (p === "/v1/snapshot" || p === "/v1/report") {
      const client = fwd || req.socket?.remoteAddress || "unknown";
      // reserve the try first (atomic, refuses past the limit), give it back if the answer is incomplete
      const left = await reserveTry(db as never, client);
      if (left === "unavailable") return send(res, 503, trialUnavailable().body as Json, undefined, "no-store");
      if (left === "used") return send(res, 402, trialUsedUp().body as Json, undefined, "no-store");
      const out = p === "/v1/snapshot" ? await snapshot(db) : await report(db, url.searchParams.get("token") ?? "");
      if (out.status !== 200) await refundTry(db as never, client);
      if (out.status === 200) res.setHeader("x-keldrin-free-tries-left", String(left));
      const b = out.body as Json;
      const body = out.status === 200 ? { ...b, meta: { as_of: new Date().toISOString(), schema_version: SCHEMA_VERSION, ...((b.meta as Json) ?? {}), free_tries_left_today: left, paid: PAID } } : b;
      return send(res, out.status, body, undefined, "no-store");
    }
    // Asset Check (strategy v2 Phase 4): documented pre-execution checks composed from verified answers; read live, never cached
    const ck = p.match(/^\/v1\/assets\/([^/]+)\/check$/);
    if (ck) {
      const ckc = await toContract(ck[1]);
      if (!ckc) return send(res, 400, await badAddress(db, ck[1], p));
      const out = await assetCheck(db, ckc);
      if (out.server_timing) res.setHeader("server-timing", out.server_timing);
      return send(res, out.status, out.status === 200 ? withMeta(out.body as Json) : (out.body as Json), undefined, "no-store");
    }
    const dm = p.match(/^\/v1\/assets\/([^/]+)\/dex$/);
    if (dm) {
      const dmc = await toContract(dm[1]);
      if (!dmc) return send(res, 400, await badAddress(db, dm[1], p));
      const out = await liveDex(db, dmc);
      return send(res, out.status, out.status === 200 ? meta(out.body as Json) : (out.body as Json), undefined, "no-store"); // live onchain read
    }
    const cm = p.match(/^\/v1\/assets\/([^/]+)\/(market-context|corporate-actions)$/);
    if (cm) {
      const cmc = await toContract(cm[1]);
      if (!cmc) return send(res, 400, await badAddress(db, cm[1], p));
      if (cm[2] === "market-context" && process.env.NAV_HISTORY_PUBLIC !== "true") return send(res, 503, err("NAV_NOT_ENABLED", "market context with live NAV is not publicly enabled yet", "GET /v1/market/session gives the session alone"));
      const out = cm[2] === "market-context" ? await marketContext(db, cmc) : await assetCorporateActions(db, cmc);
      return send(res, out.status, out.status === 200 ? meta(out.body as Json) : (out.body as Json), undefined, cm[2] === "market-context" ? "no-store" : undefined);
    }
    const em = p.match(/^\/v1\/assets\/([^/]+)\/earnings$/);
    if (em) {
      const emc = await toContract(em[1]);
      if (!emc) return send(res, 400, await badAddress(db, em[1], p));
      const out = await assetEarnings(db as never, emc);
      return send(res, out.status, out.status === 200 ? meta(out.body as Json) : (out.body as Json));
    }
    const adm = p.match(/^\/v1\/assets\/([^/]+)\/adoption$/);
    if (adm) {
      const admc = await toContract(adm[1]);
      if (!admc) return send(res, 400, await badAddress(db, adm[1], p));
      const out = await assetAdoption(db, admc);
      return send(res, out.status, out.status === 200 ? meta(out.body as Json) : (out.body as Json));
    }
    if (p === "/v1/pairs" || p === "/v1/pairs/overview" || p === "/v1/adoption/leaderboard") {
      // /v1/adoption/leaderboard = the overview ranked by the last 7 days unless sort=all is given
      const qs = new URLSearchParams(url.searchParams);
      if (p === "/v1/adoption/leaderboard" && !qs.get("sort")) qs.set("sort", "7d");
      if (qs.get("sort") && !(p === "/v1/pairs" ? ["launch", "swaps"] : ["7d", "all"]).includes(qs.get("sort")!)) return send(res, 400, err("BAD_SORT", "sort must be 7d or all (overview), launch or swaps (pairs)"));
      const out = p === "/v1/pairs" ? await pairs(db, qs) : await pairsOverview(db, qs);
      return send(res, out.status, out.status === 200 ? meta(out.body as Json) : (out.body as Json));
    }
    const rm = p.match(/^\/v1\/assets\/([^/]+)\/risk$/);
    if (rm) {
      const rmc = await toContract(rm[1]);
      if (!rmc) return send(res, 400, await badAddress(db, rm[1], p));
      if (process.env.NAV_HISTORY_PUBLIC !== "true") return send(res, 503, err("NAV_NOT_ENABLED", "NAV-based risk is not publicly enabled yet"));
      const out = await assetRisk(db, rmc);
      return send(res, out.status, out.status === 200 ? meta(out.body as Json) : (out.body as Json));
    }
    const nm = p.match(/^\/v1\/assets\/([^/]+)\/nav\/history$/);
    if (nm) {
      const nmc = await toContract(nm[1]);
      if (!nmc) return send(res, 400, await badAddress(db, nm[1], p));
      // Off until the founder records a decision on Chainlink data rights (DECISIONS.md); set NAV_HISTORY_PUBLIC=true to serve.
      if (process.env.NAV_HISTORY_PUBLIC !== "true") return send(res, 503, err("NAV_NOT_ENABLED", "NAV history is not publicly enabled yet", "read the Chainlink feed onchain meanwhile; GET /llms.txt lists what is live"));
      const out = await navHistory(db, nmc, url.searchParams);
      const body = out.status === 200 ? { ...(out.body as Json), meta: { as_of: new Date().toISOString(), schema_version: SCHEMA_VERSION, ...((out.body as Json).meta as Json) } } : out.body;
      return send(res, out.status, body);
    }
    const am = p.match(/^\/v1\/assets\/([^/]+)$/);
    if (am) {
      const amc = await toContract(am[1]);
      if (!amc) return send(res, 400, await badAddress(db, am[1], p));
      const row = (await db.query("SELECT chain_id, contract_address, symbol, name, isin, identity_state, multiplier_wad::text, observed_block::text, identity FROM assets WHERE lower(contract_address)=lower($1)", [amc])).rows[0];
      if (!row) return send(res, 404, err("UNKNOWN_ASSET", `no tracked asset ${amc}`, "GET /v1/assets lists tracked tokens"));
      return send(res, 200, ok(row));
    }

    if (p === "/v1/actions") {
      const cp = await contractParam();
      if (cp.error) return send(res, cp.error[0], cp.error[1]);
      const contract = cp.contract;
      const limit = Number(url.searchParams.get("limit") ?? 50);
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) return send(res, 400, err("BAD_LIMIT", "limit must be an integer 1-200"));
      // Opaque composite cursor (effective_block, record_id): no record is skipped when several share a
      // block, and pending records (effective_block NULL, sorted last) stay reachable.
      const rawCursor = url.searchParams.get("cursor");
      let cur: [string | null, string] | null = null;
      if (rawCursor) {
        try {
          const c = JSON.parse(Buffer.from(rawCursor, "base64url").toString("utf8"));
          if (!Array.isArray(c) || c.length !== 2 || !(c[0] === null || /^\d+$/.test(c[0])) || typeof c[1] !== "string") throw new Error("shape");
          cur = c as [string | null, string];
        } catch {
          return send(res, 400, err("BAD_CURSOR", "cursor is opaque; pass meta.next_cursor back unchanged"));
        }
      }
      const rows = (await db.query<{ payload: Json; effective_block: string | null; record_id: string; review_id: string }>(
        `SELECT payload, effective_block::text, record_id, review_id FROM confirmed_records
         WHERE ($1::text IS NULL OR lower(contract_address)=lower($1))
           AND ($4::boolean IS NOT TRUE OR (
             CASE WHEN $2::bigint IS NULL THEN effective_block IS NULL AND record_id > $3
                  ELSE effective_block < $2::bigint OR (effective_block = $2::bigint AND record_id > $3) OR effective_block IS NULL END))
         ORDER BY effective_block DESC NULLS LAST, record_id LIMIT $5`,
        [contract, cur?.[0] ?? null, cur?.[1] ?? "", cur !== null, limit + 1],
      )).rows;
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const next = rows.length > limit && last ? Buffer.from(JSON.stringify([last.effective_block, last.record_id])).toString("base64url") : null;
      return send(res, 200, ok(page.map((r) => ({ ...r.payload, verification: { ...(r.payload.verification as Json), state: "confirmed", review_id: r.review_id } })), { count: page.length, next_cursor: next }));
    }
    const xm = p.match(/^\/v1\/actions\/(.+)$/);
    if (xm) {
      let id: string;
      try {
        id = decodeURIComponent(xm[1]);
      } catch {
        return send(res, 400, err("BAD_RECORD_ID", "record id is not valid percent-encoding"));
      }
      const rec = (await db.query<{ payload: Json; review_id: string; reviewed_at: string; revision: number }>("SELECT payload, review_id, reviewed_at, revision FROM confirmed_records WHERE record_id=$1", [id])).rows[0];
      if (!rec) return send(res, 404, err("UNKNOWN_RECORD", `no confirmed record ${id}`, "unreviewed, unsure and rejected records are never served"));
      const review = (await db.query("SELECT review_id, verdict, reviewer, claims, checked_at, payload_sha256 FROM reviews WHERE review_id=$1", [rec.review_id])).rows[0];
      const revisions = (await db.query("SELECT revision, payload_sha256, created_at FROM records WHERE record_id=$1 ORDER BY revision", [id])).rows;
      // Company context: the latest reconciliation whose own review CONFIRMED and which links THIS revision's hash.
      const recon = (await db.query<{ payload: Json; review: Json; created_at: string }>(
        `SELECT x.payload, x.review, x.created_at FROM reconciliations x JOIN records r ON r.record_id = x.record_id AND r.revision = $2
         WHERE x.record_id = $1 AND x.review_verdict = 'CONFIRMED' AND x.record_payload_sha256 = r.payload_sha256 ORDER BY x.created_at DESC LIMIT 1`,
        [id, rec.revision],
      )).rows[0];
      return send(res, 200, ok({ company_context: recon ? { ...recon.payload, review: recon.review, reconciled_at: recon.created_at } : null, record: { ...rec.payload, verification: { ...(rec.payload.verification as Json), state: "confirmed", review_id: rec.review_id, reviewed_at: rec.reviewed_at } }, review, revisions }));
    }
    if (/%7B|\{/i.test(p)) return send(res, 404, err("NOT_FOUND", "the path contains a {placeholder} from the docs", "replace {contract} with a token's contract address; GET /v1/assets lists them"));
    return send(res, 404, err("NOT_FOUND", `no route ${p}`, "see /llms.txt"));
  } catch (e) {
    // Never return internal details (SQL, hosts) to clients; log them server-side.
    console.error("keldrin api error:", (e as Error).stack ?? e);
    return send(res, 500, err("INTERNAL", "internal error", "retry later; if it persists the service is degraded (see /health)"));
  }
}

// ---------- keldrin's own x402 routes (Agentic Market listing, approved 2026-12-11) ----------
/** Requests made internally to answer a paid call: not rate-limited a second time. */
const paidInner = new WeakSet<object>();
type Captured = { status: number; headers: Record<string, string>; body: string };

/** Answers a paid route from the same code as its free route, captured instead of sent. */
async function paidAnswer(db: PGlite, req: IncomingMessage, p: string, url: URL, path: string): Promise<Captured> {
  const headers: Record<string, string> = {};
  if (p === "/x402/snapshot" || p === "/x402/report") {
    // the free routes count free tries; the paid answer must not use (or need) one
    const out = p === "/x402/snapshot" ? await snapshot(db) : await report(db, (url.searchParams.get("token") ?? "").trim());
    const b = out.body as Json;
    const body = out.status === 200 ? { ...b, meta: { as_of: new Date().toISOString(), schema_version: SCHEMA_VERSION, ...((b.meta as Json) ?? {}) } } : b;
    return { status: out.status, headers: { "content-type": "application/json" }, body: JSON.stringify(body, null, 1) };
  }
  const inner = Object.assign(Object.create(req) as IncomingMessage, { url: path, method: "GET" });
  paidInner.add(inner);
  const cap: Captured = { status: 200, headers, body: "" };
  const fake = {
    statusCode: 200,
    setHeader(k: string, v: unknown) { headers[k.toLowerCase()] = String(v); return fake; },
    getHeader(k: string) { return headers[k.toLowerCase()]; },
    removeHeader(k: string) { delete headers[k.toLowerCase()]; },
    writeHead(st: number, h: Record<string, unknown> = {}) { cap.status = st; fake.statusCode = st; for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = String(v); return fake; },
    end(b?: unknown) { cap.body = b == null ? "" : String(b); return fake; },
  };
  await handleRoute(db, inner, fake as unknown as ServerResponse);
  return cap;
}

function writeOut(res: ServerResponse, status: number, headers: Record<string, string>, body: string) {
  // one header per name: the library uses "Content-Type"/"Cache-Control", keldrin lowercase; the later value wins
  const one: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) one[k.toLowerCase()] = v;
  res.writeHead(status, { ...one, "x-content-type-options": "nosniff", "access-control-allow-origin": "*", "access-control-allow-methods": "GET, OPTIONS", "access-control-allow-headers": "PAYMENT-SIGNATURE, Content-Type", "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE, x-keldrin-resolved-symbol, x-keldrin-resolved-contract, x-keldrin-api-version" });
  res.end(body);
}

/**
 * x402 flow on one paid route: no payment -> 402 with the payment requirements (and the Bazaar declaration);
 * verified payment -> compute the answer; only a 200 answer is settled, anything else cancels and nothing is charged.
 */
/** The library's 402 / payment error, with the PAYMENT-REQUIRED header repeated (decoded) in the body for clients that read the body. */
function writePaymentError(res: ServerResponse, r: { status: number; headers: Record<string, unknown>; body?: unknown; isHtml?: boolean }) {
  const hdrs: Record<string, string> = Object.fromEntries(Object.entries(r.headers).map(([k, v]) => [k, String(v)]));
  let body = typeof r.body === "string" ? r.body : JSON.stringify(r.body ?? {});
  const pr = hdrs["PAYMENT-REQUIRED"] ?? hdrs["payment-required"];
  if (r.status === 402 && pr && !r.isHtml) { try { body = JSON.stringify(JSON.parse(Buffer.from(pr, "base64").toString("utf8"))); for (const k of Object.keys(hdrs)) if (k.toLowerCase() === "content-type") delete hdrs[k]; hdrs["content-type"] = "application/json"; } catch { /* keep the library's body */ } }
  if (!Object.keys(hdrs).some((k) => k.toLowerCase() === "content-type")) hdrs["content-type"] = r.isHtml ? "text/html; charset=utf-8" : "application/json";
  return writeOut(res, r.status, hdrs, body);
}

/**
 * Guard USDC top-up (founder approved 2027-01-02). Order: the one-time link is checked and taken BEFORE the payment is
 * settled (a bad link is refused and nothing is charged); the paid credit lot is written only AFTER settlement
 * succeeded, with the settlement transaction as its one-use receipt. If that write fails after the money moved, the
 * answer says so and the founder credits it by hand. After any failed or unknown settlement the link is closed, so a
 * retry needs a new link and can never charge twice from /admin (the robot shows it as "paid, not credited").
 */
/** Close a top-up link after a failed or unknown settlement; if even that fails, say so loudly (the founder checks). */
async function holdLink(db: PGlite, h: string, claimId: string) {
  try { if (await guardOne(db as never, GUARD_SQL.topup_hold, [h, claimId])) return; } catch { /* logged below */ }
  console.error("guard top-up: could not close a payment link after a failed or unpaid-credit settlement; it may reopen in 10 minutes");
}

async function handleTopup(db: PGlite, req: IncomingMessage, res: ServerResponse, p: string, url: URL) {
  const pack = TOPUP_PATHS[p];
  const t = url.searchParams.get("t") ?? "";
  const paying = Boolean(req.headers["payment-signature"]);
  if (paying && !TOPUP_TOKEN.test(t)) return send(res, 400, err("BAD_LINK", "this top-up needs its one-time payment link (?t=gtu_…); nothing was charged", "POST /v1/guard/credits/topup with your Guard key gives one"), undefined, "no-store");
  const cfg = guardConfig();
  if (!x402Configured() || !cfg) return send(res, 503, err("X402_NOT_CONFIGURED", "Guard top-ups are not switched on yet; nothing was charged"), undefined, "no-store");
  const unavailable = () => send(res, 503, err("X402_UNAVAILABLE", "the payment facilitator can't be reached right now; nothing was charged", "retry in a minute"), undefined, "no-store");
  let http: Awaited<ReturnType<typeof x402Server>>;
  try { http = await x402Server(); } catch { return unavailable(); }
  const ad = adapter(req, p, url);
  const context = { adapter: ad, path: p, decodedPath: p, method: req.method ?? "GET", paymentHeader: ad.getHeader("payment-signature") };
  let result: Awaited<ReturnType<typeof http.processHTTPRequest>>;
  try { result = await http.processHTTPRequest(context as never); } catch { return unavailable(); }
  if (result.type === "no-payment-required") return send(res, 500, err("X402_ROUTE_MISSING", "paid route is not configured"), undefined, "no-store");
  if (result.type === "payment-error") return writePaymentError(res, result.response);
  // payment verified, not settled: take the link for this payment
  const h = keyHash(cfg, t), claimId = randomBytes(16).toString("hex"); // this payment's own claim on the link
  const cancel = async (status: number, body: Json) => {
    const c = await result.cancellationDispatcher.cancel({ reason: "handler_failed", responseStatus: status }).catch(() => null);
    const fail = c ? http.createFailurePathSettlementHeaders(c as never, result.beforeHandlerSettlement, result.paymentPayload, "no-store") : null;
    return writeOut(res, status, { "content-type": "application/json", ...Object.fromEntries(Object.entries(fail ?? {}).map(([k, v]) => [k, String(v)])), "cache-control": "no-store" }, JSON.stringify(body));
  };
  let claim: Json | null;
  try { claim = await guardOne(db as never, GUARD_SQL.topup_claim, [h, pack, claimId]); } catch { return cancel(503, err("UNAVAILABLE", "keldrin's database can't be reached; nothing was charged", "retry in a minute")); }
  if (!claim || claim.error) return cancel(claim?.error === "BUSY" ? 409 : 400, err(String(claim?.error ?? "BAD_LINK"), String(claim?.detail ?? "this payment link is not valid") + "; nothing was charged"));
  let settled: Awaited<ReturnType<typeof http.processSettlement>>;
  const receiptBody = Buffer.from(JSON.stringify({ topup: true }));
  try {
    settled = await http.processSettlement(result.paymentPayload, result.paymentRequirements, result.declaredExtensions,
      { request: context as never, responseBody: receiptBody, responseHeaders: { "content-type": "application/json" } }, undefined, result.beforeHandlerSettlement);
  } catch {
    // unknown outcome (the library normally reports errors as !success, handled below): close the link
    await holdLink(db, h, claimId);
    return send(res, 402, err("SETTLEMENT_FAILED", "the payment could not be confirmed as settled, and this link is now closed. Check the payment transaction before asking for a new link: if it settled, keldrin credits it by hand."), undefined, "no-store");
  }
  if (!settled.success) {
    // a failure may be a timeout that still lands onchain, so the link is closed, never reopened: no second charge
    await holdLink(db, h, claimId);
    const r = settled.response;
    return writeOut(res, r.status, { "content-type": "application/json", ...Object.fromEntries(Object.entries(r.headers).map(([k, v]) => [k, String(v)])), "cache-control": "no-store" }, typeof r.body === "string" ? r.body : JSON.stringify(r.body ?? {}));
  }
  const tx = String(settled.transaction ?? "").toLowerCase();
  const settleHeaders = Object.fromEntries(Object.entries(settled.headers).map(([k, v]) => [k, String(v)]));
  let credit: Json | null = null;
  try { credit = await guardOne(db as never, GUARD_SQL.topup_credit, [h, claimId, tx, String(settled.payer ?? ""), newId("gcl")]); } catch { credit = null; }
  if (!credit || credit.error) {
    await holdLink(db, h, claimId); // closed, so the customer isn't charged again on retry
    console.error(`guard top-up: paid but not credited (tx ${tx}, ${credit?.error ?? "database error"})`);
    return writeOut(res, 202, { "content-type": "application/json", ...settleHeaders, "cache-control": "no-store" },
      JSON.stringify(err("PAID_NOT_CREDITED", `your payment settled (transaction ${tx}) but the credit could not be written yet; keldrin credits it by hand from the onchain payment`, "nothing else to do; GET /v1/guard/credits shows the balance once credited")));
  }
  return writeOut(res, 200, { "content-type": "application/json", ...settleHeaders, "cache-control": "private, no-store" }, JSON.stringify({ data: credit.ok, meta: { as_of: new Date().toISOString(), note: "Prepaid keldrin Guard credit; non-refundable, non-transferable." } }));
}

async function handlePaid(db: PGlite, req: IncomingMessage, res: ServerResponse, p: string, url: URL) {
  const fp = freePath(p, url);
  // A request without a payment always gets the 402 terms, even without a token: discovery (Agentic Market) and
  // validators call the bare resource URL. The token is checked before any payment is verified, so nothing is charged.
  const badToken = () => send(res, 400, err("BAD_REQUEST", "error" in fp ? fp.error : "bad request", "GET /v1/assets lists every tracked token; nothing was charged"), undefined, "no-store");
  if ("error" in fp && req.headers["payment-signature"]) return badToken();
  if (!x402Configured()) return send(res, 503, err("X402_NOT_CONFIGURED", "keldrin's direct x402 routes are not switched on yet; nothing was charged", `the same answer is free at ${("error" in fp ? X402_ROUTES[p].free : fp.path).split("?")[0]} (snapshot and report: 3 free a day), or pay through the Bankr links in /llms.txt`), undefined, "no-store");
  const unavailable = () => send(res, 503, err("X402_UNAVAILABLE", "the payment facilitator can't be reached right now; nothing was charged", "retry in a minute"), undefined, "no-store");
  let http: Awaited<ReturnType<typeof x402Server>>;
  try { http = await x402Server(); } catch { return unavailable(); }
  const ad = adapter(req, p, url);
  const context = { adapter: ad, path: p, decodedPath: p, method: req.method ?? "GET", paymentHeader: ad.getHeader("payment-signature") };
  let result: Awaited<ReturnType<typeof http.processHTTPRequest>>;
  try { result = await http.processHTTPRequest(context as never); } catch { return unavailable(); }
  if (result.type === "no-payment-required") return send(res, 500, err("X402_ROUTE_MISSING", "paid route is not configured"), undefined, "no-store");
  if (result.type === "payment-error") return writePaymentError(res, result.response);
  if ("error" in fp) return badToken(); // unreachable: a request with a payment and a bad token was answered above
  // payment verified (not yet settled): compute the answer first
  let answer: Captured;
  try { answer = await paidAnswer(db, req, p, url, fp.path); } catch { answer = { status: 500, headers: { "content-type": "application/json" }, body: JSON.stringify(err("INTERNAL", "unexpected error; nothing was charged")) }; }
  if (answer.status !== 200) {
    const cancel = await result.cancellationDispatcher.cancel({ reason: "handler_failed", responseStatus: answer.status }).catch(() => null);
    const fail = cancel ? http.createFailurePathSettlementHeaders(cancel as never, result.beforeHandlerSettlement, result.paymentPayload, "no-store") : null;
    return writeOut(res, answer.status, { ...answer.headers, ...Object.fromEntries(Object.entries(fail ?? {}).map(([k, v]) => [k, String(v)])), "cache-control": "no-store" }, answer.body);
  }
  try {
    const settled = await http.processSettlement(result.paymentPayload, result.paymentRequirements, result.declaredExtensions,
      { request: context as never, responseBody: Buffer.from(answer.body), responseHeaders: answer.headers }, undefined, result.beforeHandlerSettlement);
    if (!settled.success) {
      const r = settled.response;
      return writeOut(res, r.status, { "content-type": "application/json", ...Object.fromEntries(Object.entries(r.headers).map(([k, v]) => [k, String(v)])), "cache-control": "no-store" }, typeof r.body === "string" ? r.body : JSON.stringify(r.body ?? {}));
    }
    return writeOut(res, 200, { ...answer.headers, ...Object.fromEntries(Object.entries(settled.headers).map(([k, v]) => [k, String(v)])), "cache-control": "private, no-store" }, answer.body);
  } catch {
    return send(res, 402, err("SETTLEMENT_FAILED", "the payment could not be confirmed as settled, so no answer is given; check the payment transaction before paying again"), undefined, "no-store");
  }
}

export function serve(db: PGlite, port = 8787, host = "127.0.0.1") {
  const srv = createServer((req, res) => void handle(db, req, res));
  return new Promise<typeof srv>((resolve) => srv.listen(port, host, () => resolve(srv)));
}

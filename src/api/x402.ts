import type { IncomingMessage } from "node:http";
import { TOPUP_PATHS } from "../guard/topup.ts";

// Output examples are real answers from 11 Dec 2026, trimmed.
// Agentic Market listing (approved by the founder 2026-12-11): keldrin's own x402 routes on usekeldrin.co, settled by
// the Coinbase CDP facilitator and declaring the x402 Bazaar discovery extension, so each route is indexed on Agentic
// Market after its first settled payment. The answers are the same verified answers as the free routes; only a
// complete 200 answer is charged (anything else cancels the verified payment and nothing settles).
// The free API, the Bankr x402 endpoints and /v1/snapshot + /v1/report's 3 free tries are unchanged.
// Needs CDP_API_KEY_ID and CDP_API_KEY_SECRET (founder adds them in Vercel); without them every route answers 503.

import { parseAmount } from "./specialist.ts";
import { DIRECT_PAY_TO } from "../pipeline/payments.ts";
export const X402_PAY_TO = DIRECT_PAY_TO; // founder's public payout address, 2026-12-11 (one constant, shared with the payment counter)
export const X402_NETWORK = "eip155:8453"; // Base mainnet, USDC
export const X402_ORIGIN = "https://usekeldrin.co";
/** keldrin's Base builder code (ERC-8021, founder 2026-12-11): declared as the app code on every paid route, so a
 *  facilitator that supports the x402 builder-code extension appends it to the settlement transaction. Public, not a secret. */
export const KELDRIN_BUILDER_CODE = "bc_51yh7k8a";

type Json = Record<string, unknown>;
type Route = { name: string; price: string; what: string; free: string; token: "required" | "optional" | "none"; example: Json; description: string; input: string; alt: string };

const TOKEN_DESC = "Tokenized stock: exact symbol such as NVDAc, the ticker NVDA, or the contract address";
export const X402_DOCS = X402_ORIGIN + "/docs";
export const X402_ICON = X402_ORIGIN + "/icon.png";

/**
 * The listing text in the 3-part form registries grade (vAPI, 2027-01-01): what one call returns, what it takes, and
 * when to use another route instead; then the free alternative, the docs link and the charging rule (500 characters at
 * most: the facilitator rejects longer).
 */
const listing = (r: Omit<Route, "description">) =>
  `${r.name}: ${r.what} Takes ${r.input}. ${r.alt} Free: GET ${X402_ORIGIN}${r.free.replace("{token}", "NVDAc")}${r.token === "required" && r.free.endsWith("?token=") ? "NVDAc" : ""} (rate-limited${r.free.startsWith("/v1/snapshot") || r.free.startsWith("/v1/report") ? ", 3 a day" : ""}). Docs: ${X402_DOCS}. Not advice; only a complete answer is charged.`;

const ROUTES: Record<string, Omit<Route, "description">> = {
  "/x402/snapshot": {
    name: "keldrin Snapshot", input: "nothing", alt: "For one stock in depth, use keldrin Report.", price: "$0.05", token: "none", free: "/v1/snapshot",
    what: "every Coinbase tokenized stock on Base with a verified Chainlink NAV feed in one answer: latest NAV with round id and age, freshness, main DEX price and gap vs NAV, next corporate action, and the US market session.",
    example: { data: { market: { session: "open" }, count: 13, stocks: [{ symbol: "NVDAc", token: "0xb20000000000000000000078ee7ce2fE4908108C", nav: { nav: "124.97344201", round_id: "36893488147419105724", updated_at: "2026-12-11T14:37:14.000Z", age_s: 249 }, staleness: { state: "fresh" }, dex: { price_usd: "124.66571533", nav_premium_pct: -0.2462 }, next_corporate_action: { event_type: "dividend", expected_adjustment_date: "2026-12-23", per_share: "0.25" } }] } },
  },
  "/x402/report": {
    name: "keldrin Report", input: "a token (NVDAc, NVDA or contract)", alt: "For every stock at once, use keldrin Snapshot.", price: "$0.05", token: "required", free: "/v1/report?token=",
    what: "everything keldrin verifies about one tokenized stock on Base: corporate actions with SEC and onchain evidence, market context with live Chainlink NAV, 30 daily NAV closes with round ids, and every verified DEX pool.",
    example: { data: { token: "0xb20000000000000000000078ee7ce2fE4908108C", symbol: "NVDAc", corporate_actions: [], market_context: { nav: { nav: "124.97344201", round_id: "36893488147419105724", updated_at: "2026-12-11T14:37:14.000Z", age_s: 249 }, staleness: { state: "fresh" } }, nav_daily_30d: { data: [] }, dex_pools: { main: { venue: "uniswap_v3", price_usd: "124.66571533" } } } },
  },
  "/x402/check": {
    name: "keldrin Asset Check", input: "a token (NVDAc, NVDA or contract)", alt: "For one buy decision with an amount, use keldrin asset check.", price: "$0.001", token: "required", free: "/v1/assets/{token}/check",
    what: "every documented check on one tokenized stock on Base: identity, issuance, Chainlink price and freshness, DEX agreement, liquidity, session, corporate actions. Each is pass, review, fail or unknown, with evidence.",
    example: { data: { symbol: "NVDAc", status: "all_checks_passed", counts: { pass: 8, review: 0, fail: 0, unknown: 0, info: 2 }, checks: [{ id: "identity", result: "pass", code: "identity_verified", evidence: { observed_block: "68737743" } }] } },
  },
  "/x402/events": {
    name: "keldrin Corporate Actions", input: "an optional token", alt: "For earnings releases, use keldrin Earnings.", price: "$0.001", token: "optional", free: "/v1/events",
    what: "applied and upcoming dividends, splits and multiplier changes for Coinbase tokenized stocks on Base, each with its SEC filing link and the onchain multiplier before and after. Optional token filter.",
    example: { data: [{ ticker: "NVDAc", event_type: "dividend", status: "predicted", per_share: "0.25", record_date: "2026-12-02", payable_date: "2026-12-23", sec_filing_url: "https://www.sec.gov/Archives/edgar/data/1045810/000104581026000088/q3fy27pr.htm" }], meta: { count: 2 } },
  },
  "/x402/market-context": {
    name: "keldrin Market Context", input: "a token (NVDAc, NVDA or contract)", alt: "For pool depth and every pool, use keldrin DEX Price.", price: "$0.001", token: "required", free: "/v1/assets/{token}/market-context",
    what: "for one tokenized stock on Base: whether the US market is open (NYSE calendar, extended and overnight labels), the latest official Chainlink NAV with round id and age, fresh or stale, and the DEX price gap.",
    example: { data: { symbol: "NVDAc", market: { session: "open", next_close: "2026-12-11T21:00:00.000Z" }, nav: { nav: "124.97344201", round_id: "36893488147419105724", updated_at: "2026-12-11T14:37:14.000Z", age_s: 249 }, staleness: { state: "fresh" }, dex: { price_usd: "124.66571533", nav_premium_pct: -0.2462 } } },
  },
  "/x402/dex": {
    name: "keldrin DEX Price", input: "a token (NVDAc, NVDA or contract)", alt: "For NAV freshness and market hours, use keldrin Market Context.", price: "$0.001", token: "required", free: "/v1/assets/{token}/dex",
    what: "onchain DEX price for one tokenized stock on Base at one pinned block: the main verified pool's USD price, its 2% buy depth, whether other pools corroborate it, and every verified pool. Thin markets are flagged.",
    example: { data: { symbol: "NVDAc", block: "69048280", main: { venue: "uniswap_v3", quote: "WETH", price_usd: "124.83148936", depth_2pct_usd: 6844.79, corroborated: true, thin_market: false } } },
  },
  // keldrin asset check, the specialist agent (founder approved phase 1, 2026-12-31): the same answer as the free
  // /v1/agent/asset-check (optional amount_usd), with the fixed specialist shape and a receipt hash
  "/x402/agent/asset-check": {
    name: "keldrin asset check", input: "a token (NVDAc, NVDA or contract) and optional amount_usd", alt: "For full per-check evidence, use keldrin Asset Check.", price: "$0.001", token: "required", free: "/v1/agent/asset-check?token={token}",
    what: "the check before buying a tokenized stock on Base: one result (all_passed, review, failed, unknown), every check with evidence, optional amount_usd vs the main pool 2% depth, and a SHA-256 receipt.",
    example: { data: { agent: "keldrin asset check", symbol: "NVDAc", amount_usd: 250, result: "review", counts: { pass: 8, review: 1, fail: 0, unknown: 0, info: 2 }, receipt: { sha256: "9f2c…" } } },
  },
  "/x402/adoption": {
    name: "keldrin Adoption Intelligence", input: "nothing", alt: "For a stock's own price, use keldrin Market Context.", price: "$0.001", token: "none", free: "/v1/pairs/overview",
    what: "how tokenized stocks are used as the pair asset for token launches on Base, per stock and platform (Clanker v5, Bankr, BaseStonk, Feel.cash, Sento): launches, verified pools, swaps and volume. Not a stock price.",
    example: { data: [{ symbol: "NVDAc", label: "Bankr", launches: 4443, pools_traded: 138, swaps: { all: 40122, "7d": 78 } }] },
  },
  // vAPI integration (founder approved 2027-01-01): risk and earnings as paid routes, the same answers as the free ones
  "/x402/risk": {
    name: "keldrin Risk", input: "a token (NVDAc, NVDA or contract)", alt: "For the latest NAV and DEX gap, use keldrin Market Context.", price: "$0.001", token: "required", free: "/v1/assets/{token}/risk",
    what: "NAV-based risk for one tokenized stock on Base, from official Chainlink NAV daily closes: 30-day and 60-day annualized volatility and max drawdown, each with the dates and number of closes used. Facts, not a forecast.",
    example: { data: { symbol: "NVDAc", as_of_close: "2026-12-31", closes_used: 102, stale: false, volatility_30d_annualized: { value_pct: 109.25, returns_used: 30, from: "2026-11-17", to: "2026-12-31" } } },
  },
  "/x402/earnings": {
    name: "keldrin Earnings", input: "a token (NVDAc, NVDA or contract)", alt: "For dividends and splits, use keldrin Corporate Actions.", price: "$0.001", token: "required", free: "/v1/assets/{token}/earnings",
    what: "earnings releases for the company behind one tokenized stock on Base: SEC Form 8-K filings with item 2.02, SEC's exact acceptance time, filing and index links, each re-checked against the filing on sec.gov.",
    example: { data: [{ event_type: "earnings_release", form: "8-K", items: "2.02,9.01", accepted_at: "2026-11-17T21:20:51Z", sec_filing_url: "https://www.sec.gov/Archives/edgar/data/1045810/000104581026000088/nvda-20261117.htm", verification: { verdict: "CONFIRMED" } }] },
  },
};

/** Paid route -> name, price, listing description and the free route it mirrors. */
export const X402_ROUTES: Record<string, Route> = Object.fromEntries(Object.entries(ROUTES).map(([p, r]) => [p, { ...r, description: listing(r) }]));

/**
 * GET /.well-known/x402: the x402 discovery fan-out file (x402scan "compatibility" format: version + resources;
 * also read by Agent402). Lists only keldrin's own direct paid routes on this origin, generated from X402_ROUTES.
 * The Bankr-hosted /api/snapshot and /api/report are left out: their 402 is Bankr's and crawlers skip it.
 */
export const X402_WELL_KNOWN = { version: 1, resources: Object.keys(X402_ROUTES).map((p) => X402_ORIGIN + p) };

export const isX402Path = (p: string) => Object.prototype.hasOwnProperty.call(X402_ROUTES, p);

/** The free path a paid request mirrors, or an error when the token parameter is missing or malformed. */
export function freePath(p: string, url: URL): { path: string } | { error: string } {
  const r = X402_ROUTES[p];
  const token = (url.searchParams.get("token") ?? "").trim();
  if (r.token === "required" && !token) return { error: "token is required (symbol such as NVDAc, ticker NVDA, or contract address)" };
  if (token && !/^(0x[0-9a-fA-F]{40}|[A-Za-z][A-Za-z0-9.]{0,11})$/.test(token)) return { error: "token must be a symbol, ticker or contract address" };
  if (p === "/x402/report") return { path: `/v1/report?token=${encodeURIComponent(token)}` };
  if (p === "/x402/events") return { path: token ? `/v1/events?symbol=${encodeURIComponent(token)}` : "/v1/events" };
  if (p === "/x402/agent/asset-check") {
    const amount = (url.searchParams.get("amount_usd") ?? "").trim();
    const amt = parseAmount(amount);
    if (!amt.ok) return { error: amt.error };
    return { path: `/v1/agent/asset-check?token=${encodeURIComponent(token)}${amount ? `&amount_usd=${amount}` : ""}` };
  }
  return { path: r.free.replace("{token}", encodeURIComponent(token)) };
}

export const x402Configured = () => Boolean(process.env.CDP_API_KEY_ID && process.env.CDP_API_KEY_SECRET);

/** A shallow JSON Schema inferred from a real example answer, so registries can show agents the response shape. */
export function schemaOf(v: unknown, depth = 0): Json {
  if (Array.isArray(v)) return { type: "array", ...(v.length && depth < 4 ? { items: schemaOf(v[0], depth + 1) } : {}) };
  if (v === null) return { type: "null" };
  if (typeof v === "object") return { type: "object", ...(depth < 4 ? { properties: Object.fromEntries(Object.entries(v as Json).map(([k, x]) => [k, schemaOf(x, depth + 1)])) } : {}) };
  return { type: typeof v === "number" ? "number" : typeof v === "boolean" ? "boolean" : "string" };
}

/** Route configs for x402HTTPResourceServer (exported for tests). */
export async function routeConfigs(): Promise<Json> {
  const { declareDiscoveryExtension } = await import("@x402/extensions/bazaar");
  const { declareBuilderCodeExtension, BUILDER_CODE } = await import("@x402/extensions/builder-code");
  const out: Json = {};
  for (const [path, r] of Object.entries(X402_ROUTES)) {
    const query = r.token === "none" ? {} : {
      input: { token: "NVDAc" },
      inputSchema: { properties: { token: { type: "string", description: TOKEN_DESC }, ...(path === "/x402/agent/asset-check" ? { amount_usd: { type: "string", description: "Optional planned buy size in US dollars, compared with the main pool's 2% depth" } } : {}) }, ...(r.token === "required" ? { required: ["token"] } : {}) },
    };
    out[`GET ${path}`] = {
      accepts: { scheme: "exact", price: r.price, network: X402_NETWORK, payTo: X402_PAY_TO, maxTimeoutSeconds: 60 },
      resource: X402_ORIGIN + path,
      description: r.description,
      mimeType: "application/json",
      serviceName: r.name, // each service listed on its own, all under the keldrin brand (32 printable ASCII max)
      tags: ["keldrin", "tokenized-stocks", "base", "verification", "chainlink"],
      iconUrl: X402_ICON,
      extensions: { ...declareDiscoveryExtension({ ...query, output: { example: r.example, schema: schemaOf(r.example) } }), [BUILDER_CODE]: declareBuilderCodeExtension(KELDRIN_BUILDER_CODE) },
    };
  }
  // Guard credit top-ups (2027-01-02): payable by any x402 wallet with a one-time link (?t=), but not a data product,
  // so no Bazaar declaration (never listed on Agentic Market or other catalogs) and not in X402_ROUTES / well-known.
  for (const [path, micros] of Object.entries(TOPUP_PATHS)) {
    const usd = micros / 1_000_000;
    out[`GET ${path}`] = {
      accepts: { scheme: "exact", price: `$${usd}.00`, network: X402_NETWORK, payTo: X402_PAY_TO, maxTimeoutSeconds: 60 },
      resource: X402_ORIGIN + path,
      description: `keldrin Guard credit: $${usd} of prepaid credit for one Guard team, paid in USDC on Base. Needs a one-time payment link (?t=) from POST /v1/guard/credits/topup; without a valid link nothing is charged. Non-refundable; not advice.`,
      mimeType: "application/json",
      serviceName: "keldrin Guard credit",
      extensions: { [BUILDER_CODE]: declareBuilderCodeExtension(KELDRIN_BUILDER_CODE) },
    };
  }
  return out;
}

type HttpServer = import("@x402/core/server").x402HTTPResourceServer;
let serverPromise: Promise<HttpServer> | null = null;

/** Builds (once per instance) the resource server: CDP facilitator, exact EVM scheme, Bazaar extension. */
export const CDP_FACILITATOR_URL = "https://api.cdp.coinbase.com/platform/v2/x402";

/**
 * Coinbase's CDP facilitator client, as @coinbase/cdp-sdk/x402's createCdpFacilitatorClient builds it (a JWT per
 * endpoint from the CDP API key), using only the SDK's auth module: the x402 entry point also loads optional Solana
 * packages keldrin doesn't use. The key authenticates keldrin to the facilitator; it holds no funds.
 */
async function cdpFacilitator(HTTPFacilitatorClient: typeof import("@x402/core/server").HTTPFacilitatorClient) {
  const { generateJwt } = await import("@coinbase/cdp-sdk/auth");
  const apiKeyId = process.env.CDP_API_KEY_ID as string, apiKeySecret = process.env.CDP_API_KEY_SECRET as string;
  const u = new URL(CDP_FACILITATOR_URL);
  const base = u.pathname.replace(/\/$/, "");
  const auth = async (path: string, method: string) => ({
    Authorization: `Bearer ${await generateJwt({ apiKeyId, apiKeySecret, requestMethod: method, requestHost: u.host, requestPath: path })}`,
    "Correlation-Context": "sdkLanguage=typescript,source=keldrin",
  });
  return new HTTPFacilitatorClient({
    url: CDP_FACILITATOR_URL,
    createAuthHeaders: async () => {
      const [verify, settle, supported] = await Promise.all([auth(`${base}/verify`, "POST"), auth(`${base}/settle`, "POST"), auth(`${base}/supported`, "GET")]);
      return { verify, settle, supported };
    },
  });
}

let facilitatorOverride: unknown = null;
/** Tests only: use this facilitator instead of Coinbase's CDP facilitator (and drop the cached server). */
export function useFacilitator(f: unknown) { facilitatorOverride = f; serverPromise = null; }

export function x402Server(): Promise<HttpServer> {
  serverPromise ??= (async () => {
    const core = await import("@x402/core/server");
    const { ExactEvmScheme } = await import("@x402/evm/exact/server");
    const { bazaarResourceServerExtension } = await import("@x402/extensions/bazaar");
    const { builderCodeResourceServerExtension } = await import("@x402/extensions/builder-code");
    const fac = facilitatorOverride ?? (await cdpFacilitator(core.HTTPFacilitatorClient));
    const rs = new core.x402ResourceServer(fac as never);
    rs.register(X402_NETWORK as never, new ExactEvmScheme());
    rs.registerExtension(bazaarResourceServerExtension);
    rs.registerExtension(builderCodeResourceServerExtension);
    const http = new core.x402HTTPResourceServer(rs, (await routeConfigs()) as never);
    await http.initialize();
    return http;
  })().catch((e) => { serverPromise = null; throw e; });
  return serverPromise;
}
/** Tests only: drop the cached server and any test facilitator. */
export function resetX402Server() { serverPromise = null; facilitatorOverride = null; }

/** HTTPAdapter over a raw Node request (path and query from the already-normalised URL). */
export function adapter(req: IncomingMessage, path: string, url: URL) {
  const h = (n: string) => { const v = req.headers[n.toLowerCase()]; return Array.isArray(v) ? v[0] : v; };
  return {
    getHeader: h,
    getMethod: () => req.method ?? "GET",
    getPath: () => path,
    getUrl: () => X402_ORIGIN + path + url.search,
    getAcceptHeader: () => h("accept") ?? "",
    getUserAgent: () => h("user-agent") ?? "",
    getQueryParams: () => Object.fromEntries(url.searchParams),
    getQueryParam: (n: string) => url.searchParams.get(n) ?? undefined,
    getBody: () => undefined,
  };
}

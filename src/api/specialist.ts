import { createHash } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { assetCheck } from "./assetCheck.ts";

// keldrin asset check: the specialist agent (founder approved phase 1, 2026-12-31;
// keldrin-private plans/2026-12-31-asset-check-specialist-plan.md). One job: "check this tokenized stock before you buy
// it". It is today's Asset Check in a fixed answer shape for other agents, plus an optional amount compared with the
// measured 2% depth and a receipt hash so a buyer agent or an escrow can prove what it received. No new data source,
// no verdict beyond the documented status rule, never "safe to buy".

export const SPECIALIST_NAME = "keldrin asset check";
export const SPECIALIST_VERSION = "1";
export const NOT_ADVICE = "keldrin checks facts with sources. It is not a trade signal, a recommendation or advice, and never says a trade is safe.";
export const MAX_AMOUNT_USD = 1e9;

export type SpecialistResult = "all_passed" | "review" | "failed" | "unknown";
const RESULT: Record<string, SpecialistResult> = {
  all_checks_passed: "all_passed", review_required: "review", verification_failed: "failed", insufficient_information: "unknown",
};

type Json = Record<string, unknown>;
type Check = { id: string; result: string; code: string; detail: string; observed_at: string | null; evidence: Json | null };
type Out = { status: number; body: Json; server_timing?: string };
type AssetCheckFn = (db: PGlite, contract: string) => Promise<Out>;

/** amount_usd from a query string or JSON body: absent -> null; present -> a positive finite number, else an error. */
export function parseAmount(raw: unknown): { ok: true; value: number | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === "") return { ok: true, value: null };
  const s = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  if (!/^\d+(\.\d{1,6})?$/.test(s)) return { ok: false, error: "amount_usd must be a positive number of US dollars, such as 250 or 1000.50" };
  const v = Number(s);
  if (!(v > 0) || v > MAX_AMOUNT_USD) return { ok: false, error: `amount_usd must be above 0 and at most ${MAX_AMOUNT_USD}` };
  return { ok: true, value: v };
}

/** The amount check: the planned buy compared with the main pool's measured 2% buy depth (the liquidity check's evidence).
 *  pass: at or under the depth; review: above it (a buy this size likely moves the main pool more than 2%); unknown: no depth. */
export function amountCheck(amountUsd: number, liquidity: Check | undefined, at: string): Check {
  const depth = Number(liquidity?.evidence?.depth_2pct_usd);
  const base = { id: "amount_vs_depth", observed_at: liquidity?.observed_at ?? at };
  const measured = liquidity?.evidence?.depth_2pct_usd;
  if (liquidity && typeof measured === "number" && measured === 0) {
    return { ...base, result: "review", code: "amount_above_2pct_depth", detail: "The main pool's measured 2% buy depth is about $0: any buy likely moves that pool's price more than 2% (other pools and routers are not counted)", evidence: { amount_usd: amountUsd, depth_2pct_usd: 0, ratio: null, depth_scope: "main_pool" } };
  }
  if (!liquidity || !Number.isFinite(depth) || depth <= 0) {
    return { ...base, result: "unknown", code: "amount_depth_unknown", detail: "The amount cannot be compared: the main pool's 2% buy depth was not measured", evidence: { amount_usd: amountUsd, depth_2pct_usd: null } };
  }
  const within = amountUsd <= depth;
  return {
    ...base, result: within ? "pass" : "review", code: within ? "amount_within_2pct_depth" : "amount_above_2pct_depth",
    detail: within
      ? "The amount is at or under the main pool's measured 2% buy depth"
      : "The amount is above the main pool's measured 2% buy depth: a buy this size likely moves that pool's price more than 2% (other pools and routers are not counted)",
    evidence: { amount_usd: amountUsd, depth_2pct_usd: depth, ratio: Math.round((amountUsd / depth) * 1000) / 1000, depth_scope: "main_pool" },
  };
}

/** Overall result: the Asset Check status mapped to the specialist's words; an amount above depth turns all_passed into review. */
export function overall(status: string, amount: Check | null): SpecialistResult {
  // same order as the Asset Check itself: fail > unknown > review > pass
  const r = RESULT[status] ?? "unknown";
  if (r === "failed") return "failed";
  if (r === "unknown" || amount?.result === "unknown") return "unknown";
  if (r === "review" || amount?.result === "review") return "review";
  return r;
}

/** JSON with object keys sorted at every level, so the same answer always hashes the same. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v as Json).filter((k) => (v as Json)[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Json)[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}
export const receiptHash = (data: Json): string => createHash("sha256").update(canonical(JSON.parse(JSON.stringify(data)))).digest("hex");

/** The specialist answer for one token (contract already resolved) and an optional amount. */
export async function specialistAssetCheck(db: PGlite, contract: string, amountUsd: number | null, run: AssetCheckFn = (d, c) => assetCheck(d, c)): Promise<Out> {
  const ac = await run(db, contract);
  if (ac.status !== 200) return ac;
  const d = (ac.body as { data: Json }).data;
  const checks = (d.checks as Check[]) ?? [];
  const at = String(d.checked_at ?? new Date().toISOString());
  const amount = amountUsd === null ? null : amountCheck(amountUsd, checks.find((c) => c.id === "liquidity"), at);
  const all = amount ? [...checks, amount] : checks;
  const count = (r: string) => all.filter((c) => c.result === r).length;
  const data: Json = {
    agent: SPECIALIST_NAME, version: SPECIALIST_VERSION,
    token: d.token, symbol: d.symbol, amount_usd: amountUsd,
    result: overall(String(d.status), amount),
    result_rule: "failed if any check fails; unknown if any check is unknown; review if any check needs review (including an amount above the main pool's 2% depth); all_passed only when every check is pass or info",
    asset_check_status: d.status,
    counts: { pass: count("pass"), review: count("review"), fail: count("fail"), unknown: count("unknown"), info: count("info") },
    checks: all,
    coverage_level: d.coverage_level ?? null,
    as_of: at,
    not_advice: NOT_ADVICE,
  };
  return {
    status: 200, server_timing: ac.server_timing,
    body: {
      data: { ...data, receipt: { sha256: receiptHash(data), covers: "every field of data except receipt, as sent in this JSON, with keys sorted at every level and no spaces (meta is not covered)" } },
      meta: { source: "the same verified records and live reads as GET /v1/assets/{token}/check", docs: "https://usekeldrin.co/agents/asset-check", reason_codes: (ac.body as { meta?: Json }).meta?.reason_codes ?? null },
    },
  };
}

export const SPECIALIST_PATH = "/v1/agent/asset-check";
export const SPECIALIST_PAID_PATH = "/x402/agent/asset-check";
export const SPECIALIST_PRICE = "$0.001";

/** The agent card agent networks read at /.well-known/agent.json (A2A-style fields; HTTP, not A2A JSON-RPC). */
export const AGENT_CARD = {
  name: SPECIALIST_NAME,
  description: "Check a tokenized stock on Base before you buy it: identity, issuance, official Chainlink NAV and its freshness, DEX price agreement, liquidity (optionally against your amount), market session and corporate actions. Each check is pass, review, fail or unknown, with evidence and a receipt hash. Facts with sources, not advice; never says a trade is safe.",
  url: "https://usekeldrin.co" + SPECIALIST_PATH,
  documentationUrl: "https://usekeldrin.co/agents/asset-check",
  iconUrl: "https://usekeldrin.co/icon.png",
  version: SPECIALIST_VERSION,
  provider: { organization: "keldrin", url: "https://usekeldrin.co" },
  capabilities: { streaming: false, pushNotifications: false },
  defaultInputModes: ["application/json"],
  defaultOutputModes: ["application/json"],
  skills: [{
    id: "asset-check-before-buy",
    name: "Asset check before buy",
    description: "Input: token (symbol such as NVDAc, ticker NVDA, or contract) and optional amount_usd. Output: result (all_passed, review, failed or unknown), every check with evidence, as_of and a SHA-256 receipt.",
    tags: ["tokenized stocks", "base", "verification", "pre-trade check"],
    examples: ['{"token":"NVDAc","amount_usd":250}', "GET https://usekeldrin.co/v1/agent/asset-check?token=NVDAc&amount_usd=250"],
    inputModes: ["application/json"], outputModes: ["application/json"],
  }],
  interfaces: [
    { kind: "http", method: "POST", url: "https://usekeldrin.co" + SPECIALIST_PATH, body: { token: "NVDAc", amount_usd: 250 }, price: "free, rate-limited" },
    { kind: "http", method: "GET", url: "https://usekeldrin.co" + SPECIALIST_PATH + "?token=NVDAc&amount_usd=250", price: "free, rate-limited" },
    { kind: "x402", method: "GET", url: "https://usekeldrin.co" + SPECIALIST_PAID_PATH + "?token=NVDAc&amount_usd=250", price: SPECIALIST_PRICE + " USDC on Base (only a complete answer is charged)" },
    { kind: "mcp", url: "https://usekeldrin.co/mcp", tool: "asset_check_before_buy" },
  ],
  attribution: "Tag your calls with ?client=<your-name> or the x-keldrin-client header so keldrin can count usage by channel.",
  not_advice: NOT_ADVICE,
} as const;

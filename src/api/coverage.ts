import type { PGlite } from "@electric-sql/pglite";
import { CHAIN_ID } from "../config.ts";
import { verifiedThroughMap } from "./adoption.ts";

// Coverage level per token (ROADMAP Phase 1.3, POSITIONING §15: tracked tokens vs full coverage). Derived only from
// records keldrin already holds; never a promise of data that is not there.
//   full      identity verified + the token's newest Chainlink NAV feed has a latest independent review CONFIRMED
//             (NAV history, risk, market context, corporate actions; DEX price where verified pools exist)
//   market    identity verified + DEX pools whose latest independent review is CONFIRMED, no verified NAV
//   identity  identity verified only (corporate actions and multiplier)
//   unverified identity check failed or incomplete: nothing beyond the registry entry is served as verified
// Each capability that is false comes with a reason in `missing` (ASSET_COVERAGE_AUDIT.md §6.1), so a developer can
// tell "no source exists" from "not verified yet". `earnings` and `onchain_adoption` are capabilities too, but they
// don't change the level.

// unknown: capabilities are null (not false), so clients keep asking the endpoints themselves rather than hiding data
export const UNKNOWN_COVERAGE = { coverage_level: "unknown" as const, capabilities: { identity: null, corporate_actions: null, nav_history: null, risk: null, market_context: null, dex_price: null, earnings: null, onchain_adoption: null }, missing: {} as Record<string, string> };
export type Coverage = { coverage_level: "full" | "market" | "identity" | "unverified" | "unknown"; capabilities: Record<string, boolean | null>; missing: Record<string, string> };
export const MISSING_REASONS = {
  identity_not_verified: "the token's identity check failed or is incomplete; nothing else is served as verified",
  no_nav_feed_published: "Coinbase lists no Chainlink NAV feed for this token",
  nav_feed_pending_verification: "a NAV feed is listed but its independent review is not CONFIRMED yet",
  no_compatible_pool: "no plain DEX pool (Uniswap v3/v4 without hooks, Aerodrome) vs USDC/WETH/ETH found; hooked launch pools are excluded by design",
  pools_pending_verification: "plain pools were found and await their independent review",
  no_verified_pool: "pools were found but none passed the independent review",
  no_sec_company_match: "no SEC company resolved for this token",
  no_item_202_8k_since_2025: "no SEC 8-K with item 2.02 since 2025-01-01 (foreign issuers report results on Form 6-K, not covered yet)",
  earnings_pending_verification: "earnings releases found, none CONFIRMED yet",
  no_verified_launches: "no verified launch-platform pool paired with this stock",
} as const;

export const COVERAGE_SQL = `
  SELECT lower(a.contract_address) AS k, a.identity_state = 'verified' AS id_ok,
    COALESCE((SELECT COALESCE(r.verdict = 'CONFIRMED' AND jsonb_typeof(r.detail->'covered') = 'array', false) FROM nav_feeds f LEFT JOIN LATERAL (SELECT verdict, detail FROM nav_reviews n WHERE n.chain_id = f.chain_id AND n.feed_address = f.feed_address ORDER BY checked_at DESC LIMIT 1) r ON true
              WHERE f.chain_id = $1 AND lower(f.token_address) = lower(a.contract_address) ORDER BY f.discovered_at DESC LIMIT 1), false) AS nav_ok,
    COALESCE((SELECT d.verdict = 'CONFIRMED' AND jsonb_array_length(COALESCE(d.detail->'covered', '[]'::jsonb)) > 0 FROM dex_reviews d
              WHERE d.chain_id = $1 AND lower(d.token_address) = lower(a.contract_address) ORDER BY d.checked_at DESC LIMIT 1), false) AS dex_ok
  , EXISTS (SELECT 1 FROM nav_feeds f WHERE f.chain_id = $1 AND lower(f.token_address) = lower(a.contract_address)) AS nav_feed,
    EXISTS (SELECT 1 FROM dex_pools p WHERE p.chain_id = $1 AND lower(p.token_address) = lower(a.contract_address)) AS dex_pools,
    EXISTS (SELECT 1 FROM dex_reviews d WHERE d.chain_id = $1 AND lower(d.token_address) = lower(a.contract_address)) AS dex_reviewed,
    EXISTS (SELECT 1 FROM sec_companies c WHERE c.chain_id = $1 AND lower(c.contract_address) = lower(a.contract_address)) AS sec_company,
    EXISTS (SELECT 1 FROM earnings_releases e WHERE e.chain_id = $1 AND lower(e.contract_address) = lower(a.contract_address)) AS earn_found,
    EXISTS (SELECT 1 FROM earnings_releases e WHERE e.chain_id = $1 AND lower(e.contract_address) = lower(a.contract_address)
            AND (SELECT v.verdict FROM earnings_reviews v WHERE v.accession = e.accession AND lower(v.contract_address) = lower(e.contract_address) ORDER BY v.checked_at DESC LIMIT 1) = 'CONFIRMED') AS earn_ok
  FROM assets a`;
// stocks with a CONFIRMED launch pool inside the verified windows (the same rule /v1/assets/{c}/adoption serves by)
const ADOPTION_SQL = `SELECT DISTINCT lower(l.stock_token) AS k FROM platform_launches l
  WHERE l.chain_id = $1 AND l.launch_block <= COALESCE(($2::jsonb ->> (l.platform || ':' || l.version))::bigint, -1)
    AND (SELECT r.verdict FROM platform_pool_reviews r WHERE r.pool_ref = l.pool_ref ORDER BY r.checked_at DESC LIMIT 1) = 'CONFIRMED'`;
export type CoverageRow = { id_ok: boolean; nav_ok: boolean; dex_ok: boolean; nav_feed?: boolean; dex_pools?: boolean; dex_reviewed?: boolean; sec_company?: boolean; earn_found?: boolean; earn_ok?: boolean; adoption_ok?: boolean | null };

export function coverageOf(r: CoverageRow): Coverage {
  const id = Boolean(r.id_ok), nav = id && Boolean(r.nav_ok), dex = id && Boolean(r.dex_ok), earn = id && Boolean(r.earn_ok);
  const adopt = r.adoption_ok === null ? null : id && Boolean(r.adoption_ok); // null: adoption records unreadable right now
  const missing: Record<string, string> = {};
  if (!id) for (const k of ["identity", "corporate_actions", "nav_history", "risk", "market_context", "dex_price", "earnings", "onchain_adoption"]) missing[k] = "identity_not_verified";
  else {
    if (!nav) for (const k of ["nav_history", "risk", "market_context"]) missing[k] = r.nav_feed ? "nav_feed_pending_verification" : "no_nav_feed_published";
    if (!dex) missing.dex_price = !r.dex_pools ? "no_compatible_pool" : r.dex_reviewed ? "no_verified_pool" : "pools_pending_verification";
    if (!earn) missing.earnings = !r.sec_company ? "no_sec_company_match" : r.earn_found ? "earnings_pending_verification" : "no_item_202_8k_since_2025";
    if (adopt === false) missing.onchain_adoption = "no_verified_launches";
  }
  return {
    coverage_level: !id ? "unverified" : nav ? "full" : dex ? "market" : "identity",
    capabilities: { identity: id, corporate_actions: id, nav_history: nav, risk: nav, market_context: nav, dex_price: dex, earnings: earn, onchain_adoption: adopt },
    missing,
  };
}

/** Coverage for every tracked token, keyed by lowercase contract address. */
export async function coverageMap(db: PGlite): Promise<Map<string, Coverage> | null> {
  try {
    return await coverageRows(db);
  } catch {
    return null; // callers answer "unknown" with a reason; a coverage failure never takes down /v1/assets
  }
}
/** Coverage for one token (speed plan 2026-12-18: Asset Check no longer builds the map for every token). Same SQL and
 *  rules as coverageMap; launch-platform adoption is not read (adoption_ok null), so `coverage_level` and every `missing`
 *  reason except onchain_adoption equal the coverageMap entry. null when the token is unknown or coverage is unreadable. */
export async function coverageFor(db: PGlite, contract: string): Promise<Coverage | null> {
  try {
    const r = (await db.query<CoverageRow>(`${COVERAGE_SQL} WHERE lower(a.contract_address) = lower($2)`, [CHAIN_ID, contract])).rows[0];
    return r ? coverageOf({ ...r, adoption_ok: null }) : null;
  } catch {
    return null;
  }
}
async function coverageRows(db: PGlite): Promise<Map<string, Coverage>> {
  const rows = (await db.query<CoverageRow & { k: string }>(COVERAGE_SQL, [CHAIN_ID])).rows;
  let adopted: Set<string> | null = null;
  try {
    adopted = new Set((await db.query<{ k: string }>(ADOPTION_SQL, [CHAIN_ID, JSON.stringify(await verifiedThroughMap(db))])).rows.map((r) => r.k));
  } catch {
    adopted = null; // the rest of coverage still answers
  }
  return new Map(rows.map((r) => [r.k, coverageOf({ ...r, adoption_ok: adopted === null ? null : adopted.has(r.k) })]));
}

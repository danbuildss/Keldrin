import type { PGlite } from "@electric-sql/pglite";
import { CHAIN_ID } from "../config.ts";
import { TOPUP_PACKS_RAW } from "../guard/topup.ts";
import { snapshot } from "./trial.ts";

// Public product experience (approved 2026-11-28).
//  - GET /v1/stats     Transparency: counts read from real tables, plus keldrin's x402 payments counted onchain.
//  - GET /v1/overview  Explorer list: the snapshot's fields for every verified stock, free, CDN-cached and refreshed in the background (at most about 30 min old).
//                      The paid snapshot (x402) is the live, at-request version.
// Nothing here is typed by hand except the list of confirmed external integrations (founder-approved entries only).

type Out = { status: number; body: unknown };
export const CONFIRMED_INTEGRATIONS: { name: string; since: string; evidence: string }[] = [
  { name: "NAVigator", since: "2026-12-07", evidence: "Confirmed in writing by NAVigator's founder on 2026-12-07; its public repo calls keldrin's /v1/assets/{token}/check, /v1/events and /v1/overview, tagged x-keldrin-client: navigator (https://github.com/DeepFriedDog/NAVigator#readme)" },
  { name: "Sotano", since: "2026-12-10", evidence: "Confirmed in writing by Sotano to keldrin's founder (relayed 2026-12-10); its live coin pages show keldrin stock facts (US market hours, NAV freshness, token identity, next dividend) with a visible \"Source: keldrin\" link, every field matched keldrin on 2026-12-10 (e.g. https://sotano.xyz/coin/0xb8ce0c99c702ce328f556972a8ecba8f3d7b2222)" },
  { name: "Metraxia", since: "2026-12-21", evidence: "Confirmed in writing by Metraxia to keldrin's founder on 2026-12-21; its agent runs keldrin's Asset Check before each tokenized-stock buy and keeps keldrin's result in its signed decision receipts. The Chainlink NAV round, value, time, feed and pool in its first receipt matched keldrin's records on 2026-12-21" },
  { name: "agentSTAQ", since: "2026-12-21", evidence: "Confirmed in writing by agentSTAQ to keldrin's founder (relayed 2026-12-21); agentSTAQ also said publicly on X that it plugged keldrin into its /dozen product" },
  { name: "ZEUS", since: "2026-12-21", evidence: "Confirmed in writing by ZEUS to keldrin's founder (relayed 2026-12-21)" },
  { name: "Agent Launchpad", since: "2026-12-22", evidence: "Confirmed in writing by Agent Launchpad (agentlpad.xyz) to keldrin's founder on 2026-12-22 as live in production: Asset Check in its agent's launch preview for stock-paired launches, a stock card on token pages, and popular stock pairs from keldrin's /v1/pairs/overview" },
  { name: "ChipWorks", since: "2026-12-24", evidence: "Confirmed in writing by ChipWorks (getchipped.xyz) in its public announcement on X, relayed by keldrin's founder on 2026-12-24; checked by keldrin the same day: its live site credits \"data: keldrin\" for market session, price age, deepest pool and the dividends and splits of the eight stocks in its CHIPX index, and its public purchase receipt of 2026-12-23 (one Base transaction, nine stock buys) uses reference prices that match keldrin's Chainlink NAV records (AAPLc 342.31521 at 13:24:47 UTC)" },
  { name: "r0", since: "2026-12-24", evidence: "Confirmed in writing by r0 (app.r0.computer) to keldrin's founder on 2026-12-24, with a demo, and in r0's public announcement on X the same day: when a message names a tokenized stock on Base, r0's private AI chat fetches keldrin's record (identity, onchain price, NAV, market hours) and the model answers from it, saying unknown when something cannot be verified; r0 says its calls are tagged x-keldrin-client: r0" },
  { name: "Bibbvy", since: "2026-12-28", evidence: "Confirmed in writing by Bibbvy (bibbvy.xyz) to keldrin's founder on 2026-12-28, with permission to list it: agents bound to a tokenized stock pull keldrin's market context and Asset Check (NAV with round id, freshness, next corporate action, DEX vs NAV gap, check summary) into a live data panel and their replies. Checked by keldrin the same day: its NVDAc values matched keldrin, and its public homepage shows agent replies quoting the same Chainlink NAV round id (36893488147419106072)" },
];

/**
 * The self-declared client names (x-keldrin-client / ?client=) that count as a confirmed team in usage_teams: each
 * confirmed integration's own name, lower-cased. A name only counts here once the team confirmed in writing.
 */
export function confirmedClientNames(): string[] {
  return CONFIRMED_INTEGRATIONS.map((c) => c.name.toLowerCase());
}
import { DIRECT_PAY_TO, DIRECT_ROUTER, PAYOUT } from "../pipeline/payments.ts";
import { channelOf } from "../pipeline/builderCodes.ts";
import { usageAllTime, usageSummary } from "./usage.ts";

/** keldrin's own wallets: the payout wallet plus any founder/test wallets listed in KELDRIN_INTERNAL_WALLETS
 *  (comma-separated). Payments from these are internal tests, never external revenue (strategy v2). */
export function internalWallets(env = process.env.KELDRIN_INTERNAL_WALLETS ?? ""): Set<string> {
  return new Set([PAYOUT.toLowerCase(), DIRECT_PAY_TO.toLowerCase(), ...env.split(",").map((w) => w.trim().toLowerCase()).filter((w) => /^0x[0-9a-f]{40}$/.test(w))]);
}

export async function stats(db: PGlite): Promise<Out> {
  const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];
  const [assets, feeds, rounds, records, calendar, pools, runs] = await Promise.all([
    one<{ n: number; issued: number; not_issued: number }>("SELECT count(*)::int AS n, count(*) FILTER (WHERE (identity->>'total_supply_raw')::numeric > 0)::int AS issued, count(*) FILTER (WHERE (identity->>'total_supply_raw')::numeric = 0)::int AS not_issued FROM assets"),
    one<{ n: number; confirmed: number }>("SELECT count(*)::int AS n, count(*) FILTER (WHERE v.verdict = 'CONFIRMED')::int AS confirmed FROM nav_feeds f LEFT JOIN LATERAL (SELECT verdict FROM nav_reviews r WHERE r.feed_address = f.feed_address ORDER BY checked_at DESC LIMIT 1) v ON true WHERE f.chain_id = $1", [CHAIN_ID]),
    one<{ n: number; first: string | null; last: string | null }>("SELECT count(*)::int AS n, to_char(min(updated_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS first, to_char(max(updated_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS last FROM nav_rounds"),
    one<{ n: number; tokens: number; applied: number; applied_tokens: number }>("SELECT count(*)::int AS n, count(DISTINCT lower(payload->'asset'->>'contract_address'))::int AS tokens, count(*) FILTER (WHERE payload->'action'->>'status' = 'applied')::int AS applied, count(DISTINCT lower(payload->'asset'->>'contract_address')) FILTER (WHERE payload->'action'->>'status' = 'applied')::int AS applied_tokens FROM confirmed_records"),
    one<{ n: number }>("SELECT count(DISTINCT entry_id)::int AS n FROM calendar_entries"),
    // served pools only: those in each token's latest CONFIRMED review (the same rule as /v1/assets/{c}/dex)
    one<{ n: number; tokens: number; discovered: number }>("SELECT count(*) FILTER (WHERE v.verdict = 'CONFIRMED' AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(v.detail->'covered') c WHERE lower(c) = lower(p.venue || ':' || p.pool_ref)))::int AS n, count(DISTINCT lower(p.token_address)) FILTER (WHERE v.verdict = 'CONFIRMED' AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(v.detail->'covered') c WHERE lower(c) = lower(p.venue || ':' || p.pool_ref)))::int AS tokens, count(*)::int AS discovered FROM dex_pools p LEFT JOIN LATERAL (SELECT verdict, detail FROM dex_reviews r WHERE r.chain_id = p.chain_id AND lower(r.token_address) = lower(p.token_address) ORDER BY checked_at DESC LIMIT 1) v ON true WHERE p.chain_id = $1", [CHAIN_ID]),
    one<{ n: number; ok: number; last_at: string | null; last_outcome: string | null }>("SELECT count(*)::int AS n, count(*) FILTER (WHERE outcome = 'ok')::int AS ok, to_char(max(finished_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS last_at, (SELECT outcome FROM runs WHERE kind = 'discover' ORDER BY started_at DESC LIMIT 1) AS last_outcome FROM runs WHERE kind = 'discover'"),
  ]);
  // payments: counted onchain by the research robot (pipeline/payments.ts) and stored; never scanned at request time
  let payments: unknown = null;
  let payments_unavailable_reason: string | undefined;
  try {
    const scan = (await db.query<{ to_block: string | null; at: string | null }>(`SELECT max(to_block)::text AS to_block, to_char(max(scanned_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at FROM x402_payment_scans WHERE chain_id = $1`, [CHAIN_ID])).rows[0];
    if (!scan?.to_block) payments_unavailable_reason = "not counted yet: the research robot has not completed its first payment scan";
    else {
      const all = (await db.query<{ tx_hash: string; payer: string; amount_raw: string; router: string; block_number: string }>("SELECT tx_hash, payer, amount_raw::text AS amount_raw, router, block_number::text AS block_number FROM x402_payments WHERE chain_id = $1 ORDER BY block_number", [CHAIN_ID])).rows;
      // Guard credit top-ups ($10 / $50 / $200, 2027-01-02) are counted apart, so API-call revenue stays readable
      const isPack = (r: { amount_raw: string }) => TOPUP_PACKS_RAW.includes(BigInt(r.amount_raw));
      const rows = all.filter((r) => !isPack(r)), packs = all.filter(isPack);
      const wallets = new Set(rows.map((r) => r.payer.toLowerCase()));
      const internal = internalWallets();
      const ext = rows.filter((r) => !internal.has(r.payer.toLowerCase()));
      const usdc = (rs: typeof rows) => { const raw = rs.reduce((a, r) => a + BigInt(r.amount_raw), 0n); return `${raw / 1_000_000n}.${(raw % 1_000_000n).toString().padStart(6, "0")}`; }; // 6-decimal USDC
      const rail = (rs: typeof rows) => ({ bankr: rs.filter((r) => r.router !== DIRECT_ROUTER).length, direct: rs.filter((r) => r.router === DIRECT_ROUTER).length });
      // vAPI integration (2027-01-01): the channel each outside payment came through, from the builder codes on its
      // settlement transaction (x402_payment_codes, read by the robot). Null until the founder's SQL step has run.
      let by_channel: Record<string, unknown> | null = null;
      try {
        const codes = new Map((await db.query<{ tx_hash: string; services: string[] | null }>("SELECT tx_hash, services FROM x402_payment_codes WHERE chain_id = $1", [CHAIN_ID])).rows.map((r) => [r.tx_hash, r.services ?? []]));
        const groups = new Map<string, typeof rows>();
        for (const r of ext) {
          const ch = codes.has(r.tx_hash) ? (channelOf(codes.get(r.tx_hash)) ?? (r.router === DIRECT_ROUTER ? "direct" : "bankr")) : "not_read_yet";
          const g = groups.get(ch); if (g) g.push(r); else groups.set(ch, [r]);
        }
        // a returning wallet's first and last payments are at least a day apart (Base makes a block every 2 s: 43,200 a day)
        const returning = (rs: typeof rows) => { const span = new Map<string, [bigint, bigint]>(); for (const r of rs) { const w = r.payer.toLowerCase(), b = BigInt(r.block_number), s = span.get(w); span.set(w, s ? [s[0] < b ? s[0] : b, s[1] > b ? s[1] : b] : [b, b]); } return [...span.values()].filter(([lo, hi]) => hi - lo >= 43_200n).length; };
        by_channel = Object.fromEntries([...groups].map(([ch, rs]) => [ch, { payments: rs.length, revenue_usdc: usdc(rs), paying_wallets: new Set(rs.map((r) => r.payer.toLowerCase())).size, returning_wallets: returning(rs) }]));
      } catch { /* table not created yet */ }
      payments = { external_revenue_usdc: usdc(ext), internal_test_usdc: usdc(rows.filter((r) => internal.has(r.payer.toLowerCase()))), by_rail: { all: rail(rows), external: rail(ext) }, payments: rows.length, paying_wallets: wallets.size, internal_test_payments: rows.filter((r) => internal.has(r.payer.toLowerCase())).length, external_payments: rows.filter((r) => !internal.has(r.payer.toLowerCase())).length, external_paying_wallets: [...wallets].filter((w) => !internal.has(w)).length, ...(by_channel ? { external_by_channel: by_channel, channel_note: "Outside payments by the channel named in the builder codes on each settlement transaction (vapi = paid through vAPI). direct / bankr = no known channel code. Returning = first and last payment at least a day apart (by block). not_read_yet = builder codes not read yet (unknown)." } : {}), credit_top_ups: { payments: packs.filter((r) => !internal.has(r.payer.toLowerCase())).length, usdc: usdc(packs.filter((r) => !internal.has(r.payer.toLowerCase()))), internal_test_payments: packs.filter((r) => internal.has(r.payer.toLowerCase())).length, note: "Guard credit bought with USDC ($10, $50 or $200 packs); payments and usdc count outside payers only, internal_test_payments counts keldrin's own test wallets. Prepaid credit, not included in the API-call figures above." }, transactions: rows.slice(-50).map((r) => r.tx_hash), transactions_shown: Math.min(rows.length, 50), to_block: scan.to_block, counted_at: scan.at };
    }
  } catch {
    payments_unavailable_reason = "payment records unavailable right now";
  }
  // measured API usage (strategy v2 Phase 3): aggregates only, external = not keldrin's own checks or its website
  const usage = await usageSummary(db as never, 7, false);
  // all-time totals since logging began (founder, 2026-12-25: the 7-day number was being read as the total); aggregates only
  const at = usage ? await usageAllTime(db as never) : null;
  const all_time = at && Number(at.requests_external) > 0 ? { since: at.since, requests_external: at.requests_external, users_approx: at.users_approx, mcp_tool_calls: at.mcp_tool_calls } : null;
  return {
    status: 200,
    body: {
      data: {
        usage: usage ? { ...usage, all_time, note: "Requests that reached keldrin's API in the last 7 days, from its private request log (since " + String(usage.since ?? "logging start") + "). External excludes keldrin's own checks and requests made by keldrin's website. Answers served from the CDN cache are not counted, so the busiest routes are undercounted. 'clients' are hashed network addresses, not people: shared servers and changing IPs make them approximate." } : null,
        assets_tracked: assets.n,
        // null unless every token's supply has been read: a partial count would understate issued tokens
        assets_issued: assets.n > 0 && assets.issued + assets.not_issued === assets.n ? assets.issued : null,
        assets_registered_not_issued: assets.n > 0 && assets.issued + assets.not_issued === assets.n ? assets.not_issued : null,
        nav_feeds: { total: feeds.n, independently_confirmed: feeds.confirmed },
        nav_rounds_indexed: { count: rounds.n, first: rounds.first, last: rounds.last },
        corporate_action_records_confirmed: records.n,
        corporate_actions_applied_confirmed: records.applied,
        tokens_with_confirmed_corporate_actions: records.tokens,
        tokens_with_applied_corporate_actions: records.applied_tokens,
        tokens_monitored_for_corporate_actions: assets.n,
        calendar_entries: calendar.n,
        dex_pools_verified: { count: pools.n, tokens: pools.tokens, discovered: pools.discovered },
        research_runs: { total: runs.n, ok: runs.ok, last_finished_at: runs.last_at, last_outcome: runs.last_outcome },
        x402_payments: payments,
        ...(payments_unavailable_reason ? { x402_payments_unavailable_reason: payments_unavailable_reason } : {}),
        confirmed_external_integrations: CONFIRMED_INTEGRATIONS,
      },
      meta: { note: "Counts read from keldrin's database at request time (cached up to about 20 min); x402 payments are counted onchain from USDC transfers by keldrin's research robot once a day and stored (to_block and counted_at say how far). `external_paying_wallets` excludes keldrin's own wallets (the Bankr payout wallet, the direct x402 payout wallet and listed founder/test wallets); `external_revenue_usdc` is the gross USDC paid by everyone else (before Bankr's or Coinbase's fees); `by_rail` splits Bankr-routed from direct payments (direct = EIP-3009 USDC transfers of exactly $0.05 or $0.001 into keldrin's direct x402 payout address; the facilitator is not identified onchain); payments from those are internal tests (`internal_test_payments`), not revenue. `dex_pools_verified.count` is the pools served (latest CONFIRMED review); `discovered` is every pool found." },
    },
  };
}

/** Free Explorer list: the snapshot without the free-try counter, cached at the CDN, at most about 30 minutes old. */
export async function overview(db: PGlite): Promise<Out> {
  const s = await snapshot(db);
  if (s.status !== 200) return s;
  const b = s.body as { data: unknown; meta?: Record<string, unknown> };
  return { status: 200, body: { data: b.data, meta: { ...(b.meta ?? {}), freshness: "cached at the CDN and refreshed in the background: normally a few minutes old, at most about 30 minutes (market session included); the paid snapshot (x402) and the per-stock routes are read live" } } };
}

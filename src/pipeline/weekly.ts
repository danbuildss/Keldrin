import { createHash } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { stats } from "../api/stats.ts";
import { pairsOverview } from "../api/adoption.ts";
import { listEvents } from "../api/events.ts";
import { coverageMap } from "../api/coverage.ts";
import { snapshot } from "../api/trial.ts";
import { batchRead } from "../api/dex.ts";

// Strategy v2 Phase 5: the weekly "State of Tokenized Equities" dataset. Built only from keldrin's served (verified)
// records and live reads of verified feeds and pools, with the same rules as the API. Stored append-only in
// weekly_reports; liquidity and NAV/DEX divergence are point-in-time observations that exist only from the first
// edition on (they were never stored before), so week-over-week comparison starts with the second edition.

type J = Record<string, any>;
const SITE = "https://usekeldrin.co";
const num = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0));
const round = (v: number, d = 2) => Number(v.toFixed(d));

export async function buildWeekly(db: PGlite, now = new Date(), opts: { live?: boolean } = { live: true }): Promise<J> {
  const end = now, start = new Date(now.getTime() - 7 * 86_400_000);
  const st = ((await stats(db)).body as J).data as J;
  const ov = (await pairsOverview(db, new URLSearchParams({ sort: "7d" }))).body as J;
  const events = await listEvents(db);
  const cov = await coverageMap(db);

  // adoption (Clanker v5 + Bankr), verified pools only; 7d ends at each platform's verified block
  const rows: J[] = ov.data ?? [];
  const byPlatform: J = {};
  for (const r of rows) {
    const p = (byPlatform[r.label] ??= { launches_all: 0, launches_7d: 0, swaps_all: 0, swaps_7d: 0, stocks: 0 });
    p.launches_all += num(r.launches); p.launches_7d += num(r.launches_7d); p.swaps_all += num(r.swaps?.all); p.swaps_7d += num(r.swaps?.["7d"]); p.stocks += 1;
  }
  const perStock = new Map<string, J>();
  for (const r of rows) {
    const s = perStock.get(r.token) ?? { symbol: r.symbol, token: r.token, launches_7d: 0, swaps_7d: 0, launches_all: 0, swaps_all: 0, platforms: [] as string[] };
    s.launches_7d += num(r.launches_7d); s.swaps_7d += num(r.swaps?.["7d"]); s.launches_all += num(r.launches); s.swaps_all += num(r.swaps?.all); s.platforms.push(r.label);
    perStock.set(r.token, s);
  }
  const mostUsed = [...perStock.values()].sort((a, b) => b.swaps_7d - a.swaps_7d || b.launches_7d - a.launches_7d).slice(0, 10);

  // corporate actions: applied in the period (confirmed onchain) and expected in the next 14 days
  const inPeriod = events.filter((e) => e.adjusted_at && Date.parse(e.adjusted_at) >= start.getTime() && Date.parse(e.adjusted_at) <= end.getTime());
  const horizon = new Date(end.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
  const upcoming = events.filter((e) => !e.adjusted_at && (e.status === "late" || (e.expected_adjustment_date && e.expected_adjustment_date <= horizon)));
  const ev = (e: J) => ({ ticker: e.ticker, event_type: e.event_type, status: e.status, per_share: e.per_share, expected_adjustment_date: e.expected_adjustment_date, adjusted_at: e.adjusted_at, sec_filing_url: e.sec_filing_url, onchain_tx: e.onchain_tx });

  // live, point-in-time: liquidity of every token with verified pools; NAV vs DEX for every NAV-backed token
  let liquidity: J = { unavailable_reason: "not measured in this run" };
  let divergence: J = { unavailable_reason: "not measured in this run" };
  if (opts.live !== false) {
    const dexTokens = cov ? [...cov.entries()].filter(([, c]) => c.capabilities?.dex_pools_verified).map(([t]) => t) : [];
    try {
      const b = await batchRead(db, dexTokens, []);
      const depths: { token: string; depth: number; thin: boolean }[] = [];
      for (const t of dexTokens) {
        const main = ((b.dex.get(t.toLowerCase())?.body as J | undefined)?.data as J | undefined)?.main;
        if (main && typeof main.depth_2pct_usd === "number") depths.push({ token: t, depth: main.depth_2pct_usd, thin: !!main.thin_market });
      }
      depths.sort((x, y) => y.depth - x.depth);
      const total = depths.reduce((s, d) => s + d.depth, 0);
      const sym = (t: string) => (rows.find((r) => r.token.toLowerCase() === t.toLowerCase())?.symbol) ?? null;
      liquidity = {
        observed_block: b.block.toString(), tokens_with_verified_pools: dexTokens.length, tokens_priceable: depths.length,
        total_depth_2pct_usd: Math.round(total), median_depth_2pct_usd: depths.length ? Math.round(depths[Math.floor(depths.length / 2)].depth) : null,
        top5_share_pct: total ? round((depths.slice(0, 5).reduce((s, d) => s + d.depth, 0) / total) * 100, 1) : null,
        thin_market_tokens: depths.filter((d) => d.thin).length, tokens_over_10k_depth: depths.filter((d) => d.depth >= 10_000).length,
        top: depths.slice(0, 10).map((d) => ({ token: d.token, symbol: sym(d.token), depth_2pct_usd: Math.round(d.depth) })),
        depth_calc: "tick-walk-2026-12-27",
        method: "Main-pool 2% buy depth: USD needed to push each token's price up 2% in its main verified pool (Uniswap v3, hookless v4, Aerodrome vs USDC/WETH/ETH), walked over the pool's real initialized ticks at one block (since 27 Dec 2026). Not total liquidity or a routed quote; the total is a sum of main pools.",
      };
    } catch (e) {
      liquidity = { unavailable_reason: "live read failed: " + String((e as Error).message).slice(0, 80) };
    }
    process.env.NAV_HISTORY_PUBLIC ??= "true";
    const s = await snapshot(db, now);
    if (s.status === 200) {
      const d = (s.body as J).data;
      const stocks = (d.stocks as J[]).map((x) => ({ symbol: x.symbol, token: x.token, nav: x.nav?.nav ?? null, nav_round_id: x.nav?.round_id ?? null, nav_updated_at: x.nav?.updated_at ?? null, staleness: x.staleness?.state ?? null, dex_price_usd: x.dex?.price_usd ?? null, gap_pct: typeof x.dex?.nav_premium_pct === "number" ? x.dex.nav_premium_pct : null }));
      const gaps = stocks.filter((x) => x.gap_pct !== null).map((x) => Math.abs(x.gap_pct as number));
      divergence = {
        observed_at: now.toISOString(), market_session: d.market?.session, gap_reflects_market_closure: d.market?.session !== "open",
        nav_backed_tokens: stocks.length, with_gap: gaps.length, median_abs_gap_pct: gaps.length ? round(gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)]) : null,
        over_2pct: stocks.filter((x) => x.gap_pct !== null && Math.abs(x.gap_pct as number) > 2).map((x) => ({ symbol: x.symbol, gap_pct: x.gap_pct })),
        stocks,
        method: "Main verified DEX price vs the latest official Chainlink NAV, read live. Withheld when the NAV is unexpectedly stale. Outside the regular session the NAV may still update in extended hours (observed Sunday 20:00 to Friday 20:00 ET) or be held (weekends, holidays), so a gap may reflect the session rather than mispricing.",
      };
    } else divergence = { unavailable_reason: "live snapshot incomplete at generation time" };
  }

  const prev = (await db.query<{ report_id: string; payload: J }>("SELECT report_id, payload FROM weekly_reports ORDER BY report_id DESC LIMIT 1").catch(() => ({ rows: [] as { report_id: string; payload: J }[] }))).rows[0];
  const headline = {
    registered: st.assets_tracked, issued: st.assets_issued, registered_not_issued: st.assets_registered_not_issued,
    with_official_nav: st.nav_feeds?.independently_confirmed, with_verified_dex_pools: st.dex_pools_verified?.tokens, verified_pools: st.dex_pools_verified?.count,
    nav_rounds_indexed: st.nav_rounds_indexed?.count, stock_paired_launches: rows.reduce((s, r) => s + num(r.launches), 0), stock_paired_trades: rows.reduce((s, r) => s + num(r.swaps?.all), 0),
    stocks_with_launches: perStock.size, corporate_actions_applied_in_period: inPeriod.length, corporate_actions_upcoming_30d: upcoming.length,
  };
  const p = typeof prev?.payload === "string" ? JSON.parse(prev.payload) : prev?.payload;
  const change = p?.headline ? Object.fromEntries(Object.entries(headline).map(([k, v]) => [k, typeof v === "number" && typeof p.headline[k] === "number" ? v - p.headline[k] : null])) : null;

  return {
    title: "State of Tokenized Equities on Base",
    edition: now.toISOString().slice(0, 10),
    period: { start: start.toISOString(), end: end.toISOString(), note: "Rolling 7 days ending at generation. Adoption windows end at each platform's verified block (see adoption.verified_through)." },
    generated_at: now.toISOString(),
    headline,
    change_vs_previous: change ? { previous_edition: prev!.report_id, ...change } : { note: "first edition: no previous edition to compare" },
    adoption: { by_platform: byPlatform, most_used_stocks_7d: mostUsed, verified_through: (ov.meta?.platforms ?? []).map((x: J) => ({ platform: x.label, block: x.verified_through_block, time: x.verified_through_time })) },
    liquidity, nav_dex_divergence: divergence,
    corporate_actions: { applied_in_period: inPeriod.map(ev), upcoming_30d: upcoming.map(ev) },
    usage: st.usage ? { requests_external_7d: st.usage.requests_external, external_clients_approx: st.usage.external_clients_approx, returning_external_clients_approx: st.usage.returning_external_clients_approx, note: st.usage.note } : null,
    verification: "Every count uses keldrin's served records only: identity checked onchain, NAV feeds and DEX pools independently verified, corporate actions confirmed by a separate verifier, launch pools CONFIRMED pool by pool within contiguous verified scan windows. Live values were read at generation time from verified feeds and pools.",
    sources: [`${SITE}/v1/stats`, `${SITE}/v1/pairs/overview`, `${SITE}/v1/events`, `${SITE}/v1/assets`, "Base mainnet (chain 8453): Chainlink NAV feeds and DEX pools, read live", "SEC EDGAR (dividend declarations)"],
    methodology: `${SITE}/docs#verification`,
    limitations: [
      "Base only; Coinbase tokenized stocks (B20) only.",
      "Launch platforms covered: Clanker v5, Bankr (Doppler), BaseStonk (from 2026-11-30), and Feel.cash (Doppler) and Sento (from 2026-12-01). Other launchers are not attributed; further stock-paired Uniswap v4 pools exist behind unidentified launchers (docs/research/LAUNCHPADS.md).",
      "Bankr, Feel.cash and BaseStonk volume is gross stock volume (their fee is not indexed as a number); Sento volume covers its bonding curve only (post-graduation Uniswap v4 swaps are not indexed yet). Volume is in stock tokens, not USD.",
      "Liquidity and NAV/DEX divergence are point-in-time observations at generation; no history before the first edition.",
      "Indexed launches and trades are coverage of onchain activity, not activity generated by keldrin.",
      "Usage counts are approximate (hashed addresses, CDN-cached answers not counted).",
    ],
    not_advice: "Facts with provenance, not investment advice.",
  };
}

export function renderMarkdown(r: J): string {
  const h = r.headline, c = r.change_vs_previous ?? {};
  const d = (k: string) => (typeof c[k] === "number" ? ` (${c[k] >= 0 ? "+" : ""}${c[k].toLocaleString("en-US")})` : "");
  const n = (v: unknown) => (typeof v === "number" ? v.toLocaleString("en-US") : "n/a");
  const L: string[] = [];
  L.push(`# ${r.title}: ${r.edition}`, "", `Period: ${r.period.start.slice(0, 10)} to ${r.period.end.slice(0, 10)} (rolling 7 days). Generated ${r.generated_at}. ${r.not_advice}`, "");
  L.push("## Headline", "", "| Measure | Value |", "|---|---|");
  for (const [label, k] of [["Registered tokenized stocks", "registered"], ["Issued (tokens exist)", "issued"], ["Registered, not issued", "registered_not_issued"], ["With an official Chainlink NAV", "with_official_nav"], ["With verified DEX pools", "with_verified_dex_pools"], ["Verified DEX pools", "verified_pools"], ["NAV rounds indexed", "nav_rounds_indexed"], ["Stock-paired launches (Clanker v5 + Bankr)", "stock_paired_launches"], ["Stock-paired trades", "stock_paired_trades"], ["Stocks with launches", "stocks_with_launches"], ["Corporate actions applied this period", "corporate_actions_applied_in_period"], ["Corporate actions expected in 30 days", "corporate_actions_upcoming_30d"]] as const)
    L.push(`| ${label} | ${n(h[k])}${d(k)} |`);
  L.push("", c.previous_edition ? `Changes are versus the edition of ${c.previous_edition}.` : "First edition: no comparison yet.", "");
  L.push("## Launch activity by platform (verified pools)", "", "| Platform | Launches (7d) | Launches (all) | Trades (7d) | Trades (all) | Stocks |", "|---|---|---|---|---|---|");
  for (const [p, v] of Object.entries(r.adoption.by_platform as J)) L.push(`| ${p} | ${n(v.launches_7d)} | ${n(v.launches_all)} | ${n(v.swaps_7d)} | ${n(v.swaps_all)} | ${n(v.stocks)} |`);
  L.push("", "## Most used stocks this week", "", "| Stock | Trades (7d) | Launches (7d) | Platforms |", "|---|---|---|---|");
  for (const s of r.adoption.most_used_stocks_7d) L.push(`| ${s.symbol} | ${n(s.swaps_7d)} | ${n(s.launches_7d)} | ${s.platforms.join(", ")} |`);
  const q = r.liquidity;
  L.push("", "## Liquidity (point in time)", "");
  if (q.unavailable_reason) L.push(`Not available: ${q.unavailable_reason}.`);
  else L.push(`${n(q.tokens_priceable)} of ${n(q.tokens_with_verified_pools)} tokens with verified pools were priceable at block ${q.observed_block}. Sum of main-pool 2% buy depth $${n(q.total_depth_2pct_usd)}; median $${n(q.median_depth_2pct_usd)}; the top 5 tokens hold ${q.top5_share_pct}% of it. ${n(q.tokens_over_10k_depth)} tokens have at least $10,000 of main-pool 2% buy depth; ${n(q.thin_market_tokens)} are flagged thin.`, "", "| Token | Main-pool 2% buy depth (USD) |", "|---|---|", ...q.top.map((t: J) => `| ${t.symbol ?? t.token} | ${n(t.depth_2pct_usd)} |`));
  const v = r.nav_dex_divergence;
  L.push("", "## NAV vs DEX (point in time)", "");
  if (v.unavailable_reason) L.push(`Not available: ${v.unavailable_reason}.`);
  else L.push(`Market session at generation: ${v.market_session}${v.gap_reflects_market_closure ? " (outside the regular session: the NAV may update in extended hours or be held, so gaps may reflect the session)" : ""}. ${n(v.with_gap)} of ${n(v.nav_backed_tokens)} NAV-backed tokens had a comparable DEX price; median absolute gap ${v.median_abs_gap_pct ?? "n/a"}%.${v.over_2pct.length ? " Over 2%: " + v.over_2pct.map((x: J) => `${x.symbol} ${x.gap_pct}%`).join(", ") + "." : " None over 2%."}`);
  L.push("", "## Corporate actions", "");
  L.push(r.corporate_actions.applied_in_period.length ? "Applied this period:" : "None applied onchain this period.");
  for (const e of r.corporate_actions.applied_in_period) L.push(`- ${e.ticker}: ${e.event_type}${e.per_share ? ` $${e.per_share}/share` : ""}, applied ${String(e.adjusted_at).slice(0, 10)}${e.sec_filing_url ? ` ([SEC filing](${e.sec_filing_url}))` : ""}`);
  L.push("", r.corporate_actions.upcoming_30d.length ? "Expected in the next 30 days (or overdue):" : "None expected in the next 30 days.");
  for (const e of r.corporate_actions.upcoming_30d) L.push(`- ${e.ticker}: ${e.event_type}${e.per_share ? ` $${e.per_share}/share` : ""}, ${e.status === "late" ? "overdue" : "expected " + e.expected_adjustment_date}${e.sec_filing_url ? ` ([SEC filing](${e.sec_filing_url}))` : ""}`);
  L.push("", "## Verification, sources and limits", "", r.verification, "", "Sources: " + r.sources.join("; ") + ".", "", "Methodology: " + r.methodology, "", ...r.limitations.map((x: string) => "- " + x), "");
  return L.join("\n");
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

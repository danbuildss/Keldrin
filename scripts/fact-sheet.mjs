#!/usr/bin/env node
// Fact sheet from live public endpoints (phase 2, 2026-12-04). Every number is read at run time from usekeldrin.co
// and printed with its source and the source's own "as of"; nothing is typed by hand. A failed read prints
// "unavailable" with the reason, never a number. Usage: node scripts/fact-sheet.mjs [base-url] > fact-sheet.md
const BASE = (process.argv[2] || "https://usekeldrin.co").replace(/\/$/, "");
const get = async (p) => {
  try {
    const r = await fetch(BASE + p, { headers: { accept: "application/json", "user-agent": "keldrin-fact-sheet" }, signal: AbortSignal.timeout(45_000) });
    if (!r.ok) return { err: `HTTP ${r.status}` };
    return { j: await r.json() };
  } catch (e) { return { err: String(e?.message || e).slice(0, 80) }; }
};
const n = (x) => (typeof x === "number" ? x.toLocaleString("en-US") : x == null ? "unknown" : String(x));
const src = (p) => `[${p}](${BASE}${p})`;
const out = [];
const L = (...a) => out.push(...a);

const [stats, health, overview, late, matched, onchain, upcoming, board] = await Promise.all([
  get("/v1/stats"), get("/health"), get("/v1/overview"), get("/v1/events?status=late"), get("/v1/events?status=verified_matched"),
  get("/v1/events?status=confirmed_onchain"), get("/v1/events?within_days=30"), get("/v1/adoption/leaderboard"),
]);
const gen = new Date().toISOString();
L(`# keldrin fact sheet`, "", `Generated ${gen} from live public endpoints at ${BASE}. Re-run on the day; every line names its source.`, "",
  "keldrin is the verified record for tokenized stocks on Base: identity, official Chainlink NAV with round ids, corporate actions, verified DEX prices and pre-execution checks, through REST, MCP, CLI and x402. Read-only. Not advice, not a price oracle, not a trading agent.", "");

L("## Coverage", "");
if (stats.err) L(`Unavailable (${src("/v1/stats")}: ${stats.err}).`);
else {
  const d = stats.j.data, as = stats.j.meta?.as_of;
  L(`Source: ${src("/v1/stats")}, as of ${as}.`, "",
    `- Tokenized stocks tracked (Coinbase registry, identity-checked): ${n(d.assets_tracked)}`,
    `- Issued (supply above zero onchain): ${n(d.assets_issued)}; registered but not issued: ${n(d.assets_registered_not_issued)}` + (d.assets_issued + d.assets_registered_not_issued === d.assets_tracked ? "" : " (WARNING: does not add up to tracked)"),
    `- Official NAV feeds independently confirmed: ${n(d.nav_feeds?.independently_confirmed)} of ${n(d.nav_feeds?.total)}`,
    `- NAV rounds indexed: ${n(d.nav_rounds_indexed?.count)} (${d.nav_rounds_indexed?.first?.slice(0, 10)} to ${d.nav_rounds_indexed?.last?.slice(0, 10)})`,
    `- Verified DEX pools: ${n(d.dex_pools_verified?.count)} across ${n(d.dex_pools_verified?.tokens)} tokens`,
    `- Confirmed corporate-action records: ${n(d.corporate_action_records_confirmed)}`,
    `- Research robot runs ok: ${n(d.research_runs?.ok)} of ${n(d.research_runs?.total)}, last finished ${d.research_runs?.last_finished_at}`, "");
  L("## Usage (honest numbers)", "");
  const u = d.usage ?? {}, ext = u.segments?.external ?? {}, rec = u.segments?.recurring_external ?? {};
  L(`- External API requests since ${u.since?.slice(0, 10) ?? "?"}: ${n(ext.requests)} from about ${n(ext.clients_approx)} hashed network addresses (an address is not a person); about ${n(rec.clients_approx)} seen on 2 or more days`,
    `- x402 paid calls: ${n(d.x402_payments?.payments)} total, ${n(d.x402_payments?.external_payments)} external (internal tests: ${n(d.x402_payments?.internal_test_payments)}), counted onchain at ${d.x402_payments?.counted_at}`,
    `- Confirmed external integrations: ${Array.isArray(d.confirmed_external_integrations) ? d.confirmed_external_integrations.length : "unknown"}`, "");
}

L("## Corporate actions: applied on time?", "");
const cnt = (r) => (r.err ? `unavailable (${r.err})` : n(r.j.data?.length));
L(`- Applied onchain on the company's declared payable date: ${cnt(matched)} (${src("/v1/events?status=verified_matched")})`,
  `- Applied late: ${cnt(late)} (${src("/v1/events?status=late")})` + (late.j?.data?.length ? ": " + late.j.data.map((e) => `${e.ticker} payable ${e.payable_date}, applied ${String(e.adjusted_at).slice(0, 10)}`).join("; ") : ""),
  `- Applied and verified, no dated company declaration matched: ${cnt(onchain)} (${src("/v1/events?status=confirmed_onchain")})`,
  `- Expected in the next 30 days: ${upcoming.err ? `unavailable (${upcoming.err})` : n(upcoming.j.data?.filter((e) => e.status === "predicted").length)} (${src("/v1/events?within_days=30")})`, "");

L("## Official NAV right now", "");
if (overview.err) L(`Unavailable (${src("/v1/overview")}: ${overview.err}).`);
else {
  const o = overview.j.data, by = {};
  for (const s of o.stocks ?? []) by[s.staleness?.state ?? "unknown"] = (by[s.staleness?.state ?? "unknown"] ?? 0) + 1;
  L(`Source: ${src("/v1/overview")}, US session "${o.market?.session}" at ${o.market?.ny_date} ${o.market?.ny_time} New York.`, "",
    `- Feeds by freshness: ${Object.entries(by).map(([k, v]) => `${k} ${v}`).join(", ")}`,
    "- The NAV feeds update about 24/5 (Sunday 20:00 to Friday 20:00 ET), not only in the regular session (docs/research/SESSION_23_5.md).", "");
}

L("## Stocks used as pair assets on launch platforms", "");
if (board.err) L(`Unavailable (${src("/v1/adoption/leaderboard")}: ${board.err}).`);
else {
  const rows = board.j.data ?? [];
  const top = [...rows].sort((a, b) => (b.launches ?? 0) - (a.launches ?? 0)).slice(0, 5);
  L(`Source: ${src("/v1/adoption/leaderboard")}. Launches and swaps against a stock token; not a stock price and not a recommendation.`, "",
    ...top.map((r) => `- ${r.symbol} on ${r.label}: ${n(r.launches)} launches, ${n(r.swaps?.all)} swaps (7 days: ${n(r.swaps?.["7d"])})`), "");
}

L("## Freshness", "");
if (health.err) L(`Unavailable (${src("/health")}: ${health.err}).`);
else L(`- Last research run ${health.j.data?.last_run?.finished_at}, outcome ${health.j.data?.last_run?.outcome} (${src("/health")})`, "");

L("## Say it this way", "",
  "- \"tokenized stocks\", not \"Coinbase stocks\" (Coinbase only where the fact depends on it).",
  "- Requests and hashed addresses, never \"users\". Internal test payments are not revenue.",
  "- Asset Check never says a trade is safe; \"unknown\" is a valid answer.",
  "- No partnership or endorsement is implied by any platform named here.", "");
process.stdout.write(out.join("\n") + "\n");

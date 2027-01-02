// keldrin status check (Phase 13). Read-only, no secrets, no payments. Run by .github/workflows/status.yml and by
// hand: `node scripts/status-check.mjs`. Exits 1 if anything a user or agent relies on is broken, so GitHub notifies
// the owner. Checks the live site, API freshness, MCP, the agent guide, and that both paid x402 endpoints still ask
// for exactly the documented terms (an unpaid request only reads the 402; nothing is signed).
// Phase 3 (founder-approved 2026-12-04): data-integrity checks read from the same public endpoints (robot run ok,
// coverage and corporate-action sums add up, no NAV feed unexpectedly stale, external 5xx under 0.5%, no corporate
// action past its payable date that was never applied). With STATUS_RESULTS_FILE set, every result is also written
// to that file; scripts/status-record.mjs stores it (and runs the issued-count jump check, which needs history).
const SITE = process.env.KELDRIN_SITE || "https://usekeldrin.co";
const BANKR = "https://x402.bankr.bot/0xb98f0de777eea8c481b64e33d3e0066cea38fa91";
const TERMS = { x402Version: 2, scheme: "exact", network: "eip155:8453", amount: "50000", asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", payTo: "0x8aee621035d93deb3c0c1177fac252dc2dd501a0" };
// Longest payment window accepted on the Bankr-hosted paid routes (the payer's authorization lifetime). Bankr's terms changed from 60 s to
// 120 s (first seen in the 2026-12-22 23:00 UTC run). Bound set to exactly 120 s on 28 Dec 2026 after Bankr review; must match public/skill.md (drift test).
const MAX_PAYMENT_WINDOW_S = 120;
const MAX_RUN_AGE_H = 30; // the research run is once a day (cron-job.org, ~21:23 UTC, ~25 min) plus room for one late start
const MAX_5XX_SHARE = 0.005; // external server errors over external requests, in the usage window /v1/stats reports
const OVERDUE_GRACE_DAYS = 1; // the robot runs once a day (~21:23 UTC); an action applied on its payable date is seen that night
const results = [];
const metrics = {}; // numbers stored with the results (assets_issued feeds the issued-count jump check)
const check = async (name, fn) => {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail });
  } catch (e) {
    results.push({ name, ok: false, detail: String(e.message ?? e).slice(0, 200) });
  }
};
const json = async (path) => {
  const r = await get(SITE + path);
  must(r.status === 200, `${path} HTTP ${r.status}`);
  return JSON.parse(r.text);
};
const get = async (url, init) => {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20000) });
  return { status: r.status, headers: r.headers, text: await r.text() };
};
const must = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

await check("website", async () => {
  const r = await get(SITE + "/");
  must(r.status === 200 && /(keldrin, built by (<a [^>]*>)?SOMEHOW|A product of (<a [^>]*>)?Somehow Internet)/.test(r.text), `HTTP ${r.status}`);
  return "200";
});
await check("api freshness", async () => {
  const r = await get(SITE + "/health");
  must(r.status === 200, `HTTP ${r.status}`);
  const d = JSON.parse(r.text).data;
  const age = (Date.now() - Date.parse(d.last_run.finished_at)) / 3.6e6;
  must(d.last_run.outcome === "ok", `last run outcome ${d.last_run.outcome}`);
  // the robot-outage alert (verification integrity review, 2026-12-07): /health's last_run is the robot's discovery run
  // (identity + corporate actions + their independent re-check); if it is skipped, this fails within 30 h
  must(age < MAX_RUN_AGE_H, `ROBOT OUTAGE: discovery (identity, corporate actions and their independent re-check) last ran ${age.toFixed(1)} h ago; Asset Check reads identity unknown after 72 h`);
  // freshness plan (2026-12-18): /health is degraded when issuance has not been checked for over an hour; that must
  // reach a person, not sit behind an "ok" (16 Dec: ETF supply shown late for ~8 h). After the robot checks above, so a
  // nightly outage keeps its own, more specific message.
  must(d.status === "ok", `DATA STALE: /health is ${d.status}: ${(d.degraded_reasons ?? []).join("; ") || "no reason given"}`);
  return `last run ${age.toFixed(1)} h ago, issuance ${d.freshness?.issuance?.state ?? "?"}${d.freshness?.issuance?.age_min != null ? ` (${d.freshness.issuance.age_min} min)` : ""}, ${d.records_confirmed} confirmed records`;
});
// keldrin Guard (G2 plan, founder-approved 2026-12-29): only while the founder has switched Guard on (repository
// variable GUARD_ENABLED, passed in by status.yml). Fails when the Guard job has not run for 40 minutes, or when keldrin's
// own test receiver are failing (bad signature or not delivered). Off: no check at all.
if (process.env.GUARD_ENABLED === "true") await check("guard", async () => {
  // a private address (Guard is a private beta): needs keldrin's internal key, which the status job sends
  const r = await get(SITE + "/v1/internal/guard-health");
  must(r.status === 200, `HTTP ${r.status} (is KELDRIN_INTERNAL_KEY set on the site and in this job?)`);
  const g = JSON.parse(r.text).data;
  must(g.state === "ok", `GUARD STOPPED: the Guard job last ran ${g.last_run_at ?? "never"}${g.age_min != null ? ` (${g.age_min} min ago)` : ""}; alerts are not being made or sent`);
  must(!g.test_hook || g.test_hook.failing === 0, `GUARD DELIVERY: ${g.test_hook?.failing} alerts to keldrin's own test receiver are failing (a bad signature shows as 401)`);
  // USDC top-ups (2027-01-02): a paid credit with no matching onchain payment, or a pack payment with no credit
  must(g.topups && !g.topups.error, `GUARD TOP-UP CHECK OFF: ${g.topups?.error ?? "no top-up check in the Guard health answer"}; payments are not being reconciled`);
  must(g.topups.mismatch === 0, `GUARD TOP-UP MISMATCH: ${g.topups?.mismatch} paid credit(s) have no matching onchain payment after 36 h; check /admin → Guard → Top-ups`);
  must(g.topups.paid_not_credited === 0, `GUARD TOP-UP NOT CREDITED: ${g.topups?.paid_not_credited} credit pack payment(s) arrived but no credit was written; credit them from /admin → Guard → Top-ups`);
  return `last run ${g.age_min} min ago${g.test_hook ? `, test receiver ${g.test_hook.received_6h} in 6 h` : ""}`;
});
await check("mcp", async () => {
  const r = await get(SITE + "/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  const tools = JSON.parse(r.text).result.tools.map((t) => t.name);
  must(tools.includes("get_snapshot") && tools.includes("get_market_context"), `tools: ${tools.join(",")}`);
  return `${tools.length} tools`;
});
await check("agent guide", async () => {
  const r = await get(SITE + "/skill.md");
  must(r.status === 200 && r.text.includes("50000") && r.text.toLowerCase().includes(TERMS.payTo), `HTTP ${r.status}`);
  return "200";
});
// keldrin Investigations (2026-12-24): the public queue answers, its counts add up, and it serves only approved reports
await check("investigations", async () => {
  const d = await json("/v1/investigations?limit=200");
  const c = d.meta?.counts_by_status ?? {};
  must(Object.keys(c).length === 7, `statuses ${Object.keys(c).join(",")}`);
  const sum = Object.values(c).reduce((x, y) => x + Number(y), 0);
  must(sum === d.meta.total, `counts ${sum} != total ${d.meta.total}`);
  must(d.data.every((i) => i.public === true && !["submitted", "rejected"].includes(i.status)), "a private or rejected report is listed publicly");
  return `${d.meta.total} total, ${c.submitted} waiting`;
});
await check("market context (live chain read)", async () => {
  const r = await get(SITE + "/v1/assets/0xb20000000000000000000078ee7ce2fE4908108C/market-context");
  must(r.status === 200, `HTTP ${r.status}`);
  const d = JSON.parse(r.text).data;
  must(d.nav !== null, `NAV unavailable: ${d.nav_unavailable_reason}`);
  return `NVDAc NAV ${d.nav.nav}, ${d.staleness.state}`;
});
for (const [name, url] of [["paid snapshot terms", `${BANKR}/keldrin-snapshot`], ["paid report terms", `${BANKR}/keldrin-report`], ["paid snapshot via usekeldrin.co", `${SITE}/api/snapshot`]]) {
  await check(name, async () => {
    const r = await get(url);
    must(r.status === 402, `expected 402, got HTTP ${r.status}`);
    const raw = r.headers.get("payment-required");
    const req = raw ? JSON.parse(Buffer.from(raw, "base64").toString("utf8")) : JSON.parse(r.text);
    const a = req.accepts?.[0] ?? {};
    must(req.x402Version === TERMS.x402Version, `x402Version ${req.x402Version}`);
    for (const k of ["scheme", "network", "amount"]) must(String(a[k]) === TERMS[k], `${k} ${a[k]}`);
    for (const k of ["asset", "payTo"]) must(String(a[k]).toLowerCase() === TERMS[k], `${k} ${a[k]}`);
    must(Number(a.maxTimeoutSeconds) > 0 && Number(a.maxTimeoutSeconds) <= MAX_PAYMENT_WINDOW_S, `maxTimeoutSeconds ${a.maxTimeoutSeconds} (over ${MAX_PAYMENT_WINDOW_S})`);
    return `402 · $0.05 USDC · payTo Bankr router`;
  });
}

// ---- data integrity (phase 3) ----
const stats = await json("/v1/stats").catch((e) => ({ err: e }));
const need = () => {
  if (stats.err) throw stats.err;
  return stats.data;
};
await check("robot runs ok", async () => {
  const r = need().research_runs ?? {};
  must(r.last_outcome === "ok", `last outcome ${r.last_outcome}`);
  // only the latest run decides (one old failure must not alarm forever); the totals are shown for the record
  return `last run ok; ${r.ok} of ${r.total} runs ok in total`;
});
await check("coverage adds up", async () => {
  const d = need();
  metrics.assets_issued = d.assets_issued;
  metrics.assets_tracked = d.assets_tracked;
  must([d.assets_tracked, d.assets_issued, d.assets_registered_not_issued].every(Number.isInteger), "coverage counts missing");
  must(d.assets_issued + d.assets_registered_not_issued === d.assets_tracked, `issued ${d.assets_issued} + not issued ${d.assets_registered_not_issued} != tracked ${d.assets_tracked}`);
  return `${d.assets_issued} + ${d.assets_registered_not_issued} = ${d.assets_tracked}`;
});
await check("external 5xx under 0.5%", async () => {
  const u = need().usage ?? {};
  must(Number.isInteger(u.requests_external) && Number.isInteger(u.external_errors), "usage counts missing");
  const share = u.requests_external ? u.external_errors / u.requests_external : 0;
  metrics.external_5xx_share = share;
  must(share < MAX_5XX_SHARE, `${u.external_errors} of ${u.requests_external} external requests were 5xx (${(share * 100).toFixed(2)}%)`);
  return `${u.external_errors} of ${u.requests_external} (${(share * 100).toFixed(2)}%, ${u.window_days} days)`;
});
const events = await json("/v1/events").catch((e) => ({ err: e }));
await check("corporate-action timing adds up", async () => {
  if (events.err) throw events.err;
  const applied = events.data.filter((e) => e.adjusted_at);
  const by = (s) => applied.filter((e) => e.status === s).length;
  const sum = by("verified_matched") + by("late") + by("confirmed_onchain");
  const confirmed = need().corporate_action_records_confirmed;
  must(Number.isInteger(confirmed), "confirmed record count missing");
  metrics.records_confirmed = confirmed; // stored; a fall between runs is flagged by status-record (a record dropped out)
  must(sum === applied.length, `${applied.length - sum} applied event(s) with another status`);
  must(sum === confirmed, `on time ${by("verified_matched")} + late ${by("late")} + undated ${by("confirmed_onchain")} = ${sum}, confirmed records ${confirmed}`);
  return `${by("verified_matched")} + ${by("late")} + ${by("confirmed_onchain")} = ${confirmed}`;
});
await check("no corporate action overdue", async () => {
  if (events.err) throw events.err;
  const cut = new Date(Date.now() - OVERDUE_GRACE_DAYS * 864e5).toISOString().slice(0, 10);
  // Overdue only after the payable (or expected) date + OVERDUE_GRACE_DAYS, so a same-day evening run does not flag an
  // action the issuer applies that night (NEMc, 21 Dec). An undated "late" event still counts (fail closed).
  const due = (e) => e.payable_date ?? e.expected_adjustment_date ?? null;
  const overdue = events.data.filter((e) => !e.adjusted_at && (due(e) ? due(e) < cut : e.status === "late"));
  must(!overdue.length, overdue.slice(0, 5).map((e) => `${e.ticker} ${e.event_type} payable ${due(e)}`).join("; ") + " not applied onchain" + (overdue.length > 5 ? ` (+${overdue.length - 5} more)` : ""));
  return `${events.data.filter((e) => !e.adjusted_at).length} upcoming, none past payable date + ${OVERDUE_GRACE_DAYS} day`;
});
await check("no NAV feed unexpectedly stale", async () => {
  const o = (await json("/v1/overview")).data;
  // an RPC hiccup is not a data fault; these reasons are keldrin's own checks failing closed
  const OWN = new Set(["no_nav_feed", "feed_review_stale", "feed_not_verified", "phase_not_reviewed", "aggregator_decimals_differ_from_proxy"]);
  // regular-session rhythm, plus (phase 3) the extended-hours rhythm once the robot has measured it
  const stale = o.stocks.filter((s) => s.staleness?.state === "unexpectedly_stale" || s.staleness?.extended?.state === "unexpectedly_stale").map((s) => s.symbol + (s.staleness?.state === "unexpectedly_stale" ? "" : " (extended hours)"));
  const own = o.stocks.filter((s) => OWN.has(s.nav_unavailable_reason)).map((s) => `${s.symbol} ${s.nav_unavailable_reason}`);
  must(!stale.length && !own.length, [stale.length ? `unexpectedly stale: ${stale.join(", ")}` : "", own.join(", ")].filter(Boolean).join("; "));
  return `${o.stocks.length} feeds, session ${o.market?.session}${o.market?.extended_session ? ` (${o.market.extended_session})` : ""}`;
});

const bad = results.filter((r) => !r.ok);
if (process.env.STATUS_RESULTS_FILE) {
  const { writeFileSync } = await import("node:fs");
  writeFileSync(process.env.STATUS_RESULTS_FILE, JSON.stringify({ checked_at: new Date().toISOString(), results, metrics }, null, 1));
}
for (const r of results) console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name}: ${r.detail}`);
console.log(bad.length ? `\n${bad.length} check(s) failed` : `\nall ${results.length} checks passed`);
process.exit(bad.length ? 1 : 0);

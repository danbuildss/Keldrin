// Watchdog (T049, founder-approved 2026-12-15). The status check (status.yml) and the research robot are both started
// by cron-job.org; if that stopped, nothing would run and so nothing would fail. This script runs on GitHub's own
// schedule (watchdog.yml), independent of cron-job.org, and fails, which emails the owner, when:
//   - the last completely stored status-check run is older than STATUS_MAX_HOURS (two 6-hourly runs missed), or
//     the status history cannot be read;
//   - the research robot's last run (from /health) is older than ROBOT_MAX_HOURS or did not end ok;
//   - the 15-minute issuance watch (from /health freshness.issuance) is stale.
// Read-only, public endpoints, no secrets. Use: node scripts/watchdog.mjs [site]
export const STATUS_MAX_HOURS = 13;
export const ROBOT_MAX_HOURS = 30;
const SITE = process.argv[2] ?? process.env.KELDRIN_SITE ?? "https://usekeldrin.co";
const hoursSince = (iso, now) => (now - Date.parse(iso)) / 3.6e6;

/** Pure check of the two answers (exported for tests). Returns a list of problems; empty means all good. */
export function judge(history, health, now = Date.now()) {
  const problems = [];
  const h = history?.data;
  if (!h) problems.push("status history: no data");
  else if (!h.last_run?.checked_at) problems.push(`status history: no stored run (${h.state ?? "unknown state"})`);
  else {
    const age = hoursSince(h.last_run.checked_at, now);
    if (!(age <= STATUS_MAX_HOURS)) problems.push(`status checks stopped: last stored run ${h.last_run.checked_at} is ${age.toFixed(1)} h old (limit ${STATUS_MAX_HOURS} h)`);
  }
  const r = health?.data?.last_run;
  if (!r?.finished_at) {
    // a run that started but never finished (still running, or crashed): alarm only once it is older than the limit
    const age = r?.started_at ? hoursSince(r.started_at, now) : NaN;
    if (!(age <= ROBOT_MAX_HOURS)) problems.push(r?.started_at ? `research robot stuck: last run started ${r.started_at} (${age.toFixed(1)} h ago) and has not finished` : "research robot: /health has no last run");
  } else {
    const age = hoursSince(r.finished_at, now);
    if (r.outcome !== "ok") problems.push(`research robot: last run outcome ${r.outcome}`);
    if (!(age <= ROBOT_MAX_HOURS)) problems.push(`research robot stopped: last run ${r.finished_at} is ${age.toFixed(1)} h old (limit ${ROBOT_MAX_HOURS} h)`);
  }
  // freshness plan (2026-12-18): the 15-minute issuance watch is also started by cron-job.org; once it has run, an
  // hour without an ok pass is an outage (not_started is not, so the code can ship before its schedule exists)
  const iss = health?.data?.freshness?.issuance;
  if (iss?.state === "stale") problems.push(`issuance watch stopped: last ok check ${iss.checked_at ?? "none"} (limit ${iss.degraded_after_min ?? 60} min)`);
  const cmp = health?.data?.freshness?.comparison;
  if (cmp?.state === "stale") problems.push(`source comparison stopped: last ok comparison ${cmp.compared_at ?? "none"} (limit ${cmp.degraded_after_min ?? 60} min)`);
  // usable DEX price check (roadmap v4 price-check alarm, 2026-12-19): same job, same one-hour rule
  const dex = health?.data?.freshness?.dex_price_check;
  if (dex?.state === "stale") problems.push(`DEX price check stopped: last ok check ${dex.checked_at ?? "none"} (limit ${dex.degraded_after_min ?? 60} min); usable-price flags go unknown after 2 h`);
  return problems;
}

async function getJson(path) {
  for (let i = 0; i < 2; i++) {
    try {
      const res = await fetch(SITE + path, { headers: { "x-keldrin-internal": process.env.KELDRIN_INTERNAL_KEY || "1", "cache-control": "no-cache" }, signal: AbortSignal.timeout(20_000) });
      if (res.ok) return await res.json();
      if (i) return { error: `HTTP ${res.status}` };
    } catch (e) {
      if (i) return { error: String(e?.message ?? e) };
    }
    await new Promise((ok) => setTimeout(ok, 5000));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [history, health] = await Promise.all([getJson("/v1/status/history"), getJson("/health")]);
  const problems = judge(history, health);
  if (history?.error) problems.unshift(`status history unreadable: ${history.error}`);
  if (health?.error) problems.unshift(`/health unreadable: ${health.error}`);
  for (const p of problems) console.log("FAIL " + p);
  if (!problems.length) console.log(`ok: status checks and research robot both ran recently (${SITE})`);
  process.exit(problems.length ? 1 : 0);
}

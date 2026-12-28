// Keeps the website's numbers ready (speed fix, founder report 2026-12-28). Reads every shared summary the pages show,
// as keldrin's own request (x-keldrin-internal via scripts/internal-preload.mjs), so the server refreshes its stored
// answer and stays awake. Read-only: GET requests only, no writes, no payments, excluded from usage counts.
// Use: NODE_OPTIONS="--import ./scripts/internal-preload.mjs" node scripts/warm.mjs [rounds] [seconds between rounds]
const SITE = process.env.KELDRIN_SITE ?? "https://usekeldrin.co";
const PATHS = [
  "/health", "/v1/stats", "/v1/analytics", "/v1/overview", "/v1/assets", "/v1/assets?summary=1", "/v1/stockid/stats",
  "/v1/investigations", "/v1/status/history", "/v1/events?within_days=7",
  "/v1/pairs/overview?sort=all", "/v1/pairs/overview?sort=7d",
  "/v1/comparisons?state=all&days=1", "/v1/comparisons?state=all&days=7", "/v1/comparisons?state=all&days=30",
];
const rounds = Number(process.argv[2] ?? 1), gap = Number(process.argv[3] ?? 90);
let failed = 0;
for (let i = 0; i < rounds; i++) {
  if (i) await new Promise((ok) => setTimeout(ok, gap * 1000));
  // one at a time, so the warm-up never adds a burst of database load
  for (const p of PATHS) {
    const t0 = Date.now();
    try {
      // _warm=<time> makes every read miss Vercel's CDN and reach the server, which drops the parameter for its own requests
      const r = await fetch(SITE + p + (p.includes("?") ? "&" : "?") + "_warm=" + Date.now(), { headers: { "user-agent": "keldrin-warm" }, signal: AbortSignal.timeout(20_000) });
      await r.arrayBuffer();
      console.log(`${new Date().toISOString()} ${r.status} ${Date.now() - t0}ms ${p}`);
      if (r.status !== 200) failed++;
    } catch (e) {
      failed++;
      console.log(`${new Date().toISOString()} ERR ${Date.now() - t0}ms ${p} ${e.name}`);
    }
  }
}
// a failed read is reported in the log but does not fail the job: outages are the status check's and watchdog's job
console.log(`done: ${rounds} round(s), ${failed} failed read(s)`);

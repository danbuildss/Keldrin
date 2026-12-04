// Marks keldrin's own checks as internal so they never count as external usage (strategy v2 Phase 3).
// Use: NODE_OPTIONS="--import ./scripts/internal-preload.mjs" node scripts/status-check.mjs
const original = globalThis.fetch;
const OWN = new Set(["usekeldrin.co", "www.usekeldrin.co", "x402.bankr.bot" /* forwards to keldrin */, process.env.KELDRIN_SITE ? new URL(process.env.KELDRIN_SITE).host : ""]);
globalThis.fetch = (input, init = {}) => {
  // only keldrin's own site gets the marker (the weekly check also reads sec.gov and github.com)
  const host = (() => { try { return new URL(input instanceof Request ? input.url : String(input)).host; } catch { return ""; } })();
  if (!OWN.has(host)) return original(input, init);
  const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined));
  headers.set("x-keldrin-internal", "1");
  return original(input, { ...init, headers });
};

// Marks keldrin's own checks as internal so they never count as external usage (strategy v2 Phase 3).
// Use: NODE_OPTIONS="--import ./scripts/internal-preload.mjs" node scripts/status-check.mjs
const original = globalThis.fetch;
globalThis.fetch = (input, init = {}) => {
  const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined));
  headers.set("x-keldrin-internal", "1");
  return original(input, { ...init, headers });
};

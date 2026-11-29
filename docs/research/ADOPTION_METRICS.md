# Adoption metrics (strategy v2 Phase 3, built 2026-11-29)

## What is measured, and how
| Metric | Source | Reliability |
|---|---|---|
| External x402 payments and paying wallets | Onchain USDC transfers to keldrin, excluding keldrin's own wallets (payout + `KELDRIN_INTERNAL_WALLETS`) | Exact |
| Requests per route, status, latency | Private request log (`api_requests`), one row per request that reaches the function | Exact for uncached requests; **CDN-cached answers are not counted** |
| Client kind (website, browser, CLI, MCP, script) | User-Agent, Origin/Referer, MCP route | Good; user agents can be changed |
| MCP tool calls | `tools/call` tool name | Exact for calls that reach the function |
| External clients / returning clients | Distinct salted hashes of the network address (stable salt), seen on 1 / 2+ days | **Approximate:** an address is not a person (shared servers, NAT, changing IPs) |
| Named integrations | Optional `x-keldrin-client` header | Exact when sent; self-declared |
| Confirmed external integrations | The developer confirms in writing (CUSTOMER_DISCOVERY.md) | Exact; manual |

## What counts as external
Not marked internal (`x-keldrin-internal: 1`) and not made by keldrin's own website.

keldrin's checks mark themselves:
- `status-check` via the fetch preload;
- `docs-examples` via the preload, `~/.curlrc` and a Python opener;
- manual checks run with `NODE_OPTIONS=--import ./scripts/internal-preload.mjs`.

The founder's own curl or CLI use should send `x-keldrin-internal: 1`, otherwise it counts as external.

## Where the numbers are
- **Public:** `/v1/stats` → `usage` (aggregates, last 7 days) and the Transparency page "Measured API usage".
- **Private (founder):** `usekeldrin.co/usage` with the admin key (`KELDRIN_ADMIN_TOKEN` in Vercel). It shows named clients, errors by route and daily series, with a 7, 30 or 90 day window.

## Privacy
- **Stored:** route template, status, latency, client kind, tool name, optional client name, salted address hash.
- **Never stored:** IP address, request contents, query values, headers.
- **Retention:** rows older than 90 days are deleted.
- **Access:** no app login can read rows, only aggregates through `usage_summary`.
- **Disclosure:** privacy page updated 2026-11-29 (founder approved).

## Limits to state wherever numbers appear
- **Cached answers:** the busiest routes are undercounted.
- **Approximate clients:** "clients" are approximate.
- **Start date:** logging starts at deploy (2026-11-29), with no history before that.

# Launch readiness (updated 2026-11-29)

Living checklist for Stocks Maxxing (deadline 2026-12-12). It covers only what can be measured; targets live in
docs/STRATEGY_V2.md. Traction classes are in CUSTOMER_DISCOVERY.md ("Evidence classes").

## New-developer time to first answer (measured 2026-11-29, clean machine, empty npm cache, production)
| Path | Command | Time to first successful answer |
|---|---|---|
| REST | `curl https://usekeldrin.co/v1/assets/0xb200…108C/market-context` | 2.0 s |
| CLI, first run | `npx -y keldrin context NVDAc` (downloads the package) | 2.6 s |
| CLI, later runs | same | 1.5 s |
| MCP | handshake + tools/list + get_market_context (`scripts/mcp-demo.mjs`) | 3.2 s |

The bottleneck is finding the command, not the API. So the docs open with "First request in 60 seconds"
(`/docs#start60`), and the homepage hero links there.

## Documented examples are tested
- `scripts/docs-examples.mjs` runs every example marked on the live docs page exactly as pasted: curl, Node fetch,
  Python stdlib, MCP over HTTP and the CLI.
- It runs every 6 hours in `status.yml` and after each deploy.
- Result on 2026-11-29: 8/8 pass.

## Production checks
- `scripts/external-tests.mjs`: 37/37 on both domains.
- `scripts/mcp-demo.mjs`: 7/7.
- Role tests against real Postgres in CI: 5/5.

## Known limits (honest list)
- A fresh overview build takes about 4–5 s; most visitors get the CDN copy.
- Reconciliations and calendar entries still carry their verdict in the same row as the data, written by the robot's
  login. Separating them needs a table redesign, planned for after the hackathon.
- Usage measurement does not exist yet (Phase 3).

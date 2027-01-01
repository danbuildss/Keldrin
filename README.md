<p align="center">
  <img src="docs/assets/hero.svg" alt="keldrin: Know a tokenized stock is real before you act on it. The verified record for tokenized stocks on Base." width="100%">
</p>

<p align="center">
  <a href="https://usekeldrin.co">usekeldrin.co</a> ·
  <a href="https://usekeldrin.co/explorer">Explorer</a> ·
  <a href="https://usekeldrin.co/built-with">Built with keldrin</a> ·
  <a href="https://usekeldrin.co/adoption">Adoption</a> ·
  <a href="https://usekeldrin.co/playground">Playground</a> ·
  <a href="https://usekeldrin.co/analytics">Analytics</a> ·
  <a href="https://usekeldrin.co/status">Status</a> ·
  <a href="https://usekeldrin.co/start.md">5-minute start</a> ·
  <a href="https://usekeldrin.co/skill.md">Agent guide</a>
</p>

<p align="center">
  <strong>Know a tokenized stock is real before you act on it.</strong> keldrin is the verified record for tokenized stocks
  on Base (today, those issued by Coinbase). One call to <strong>Asset Check</strong> runs every documented check on a token
  before an app or agent acts on it: identity, issuance, official NAV and its freshness, market session, verified DEX price,
  the gap between them, liquidity and the next corporate action. Behind it: historical NAV (Chainlink, with the round id behind every point), corporate actions (dividends, splits,
  multiplier changes), freshness and onchain DEX prices, through one integration. Every value names its source, and you
  can re-check it yourself.<br/>
  <strong>Free API, MCP and CLI. Optional paid x402 answers on Base, charged only on a complete answer.</strong>
</p>

> **🤖 Using an AI agent?** Point it here: **read https://usekeldrin.co/skill.md and follow it.**

<div align="center">

[![CI](https://img.shields.io/github/actions/workflow/status/danbuildss/Keldrin/starter-ci.yml?branch=main&style=flat-square&label=CI&color=0000FF&labelColor=111111)](https://github.com/danbuildss/Keldrin/actions/workflows/starter-ci.yml)
[![npm](https://img.shields.io/npm/v/keldrin?style=flat-square&color=0000FF&labelColor=111111)](https://www.npmjs.com/package/keldrin)
[![x402](https://img.shields.io/badge/x402-%240.05%20USDC%20on%20Base-0000FF?style=flat-square&labelColor=111111)](#how-payment-works)
[![MCP](https://img.shields.io/badge/MCP-remote-0000FF?style=flat-square&labelColor=111111)](#quick-start)

</div>

## Built with keldrin

Teams using keldrin in production, each confirmed in writing (details and evidence: [usekeldrin.co/built-with](https://usekeldrin.co/built-with), live list in [`/v1/stats`](https://usekeldrin.co/v1/stats)).

| | Team | Uses keldrin for | Since |
|---|---|---|---|
| | **NAVigator** | Asset Check, corporate-action events and the market overview | 7 Dec 2026 |
| <img src="public/logos/sotano.png" width="28"> | **Sotano** | Stock facts on its coin pages (market hours, NAV freshness, token identity, next dividend) | 10 Dec 2026 |
| <img src="public/logos/metraxia.png" width="28"> | **Metraxia** | Asset Check before each tokenized-stock buy, kept in its signed decision receipts | 21 Dec 2026 |
| <img src="public/logos/agentstaq.png" width="28"> | **agentSTAQ** | keldrin data in its /dozen product | 21 Dec 2026 |
| <img src="public/logos/zeus.png" width="28"> | **ZEUS** | Confirmed live in writing | 21 Dec 2026 |
| <img src="public/logos/agentlaunchpad.png" width="28"> | **Agent Launchpad** | Asset Check in launch previews, stock cards on token pages, popular stock pairs | 22 Dec 2026 |
| <img src="public/logos/chipworks.png" width="28"> | **ChipWorks** | Market session, price age, deepest pool and dividends ([case study](https://usekeldrin.co/built-with/chipworks)) | 24 Dec 2026 |
| <img src="public/logos/r0.png" width="28"> | **r0** | keldrin's record inside its private AI chat when a message names a tokenized stock | 24 Dec 2026 |

Building on keldrin? Tell us at [usekeldrin.co/contact](https://usekeldrin.co/contact).

## Vision

**Research once. Verify independently. Serve many.**

Tokenized stocks are programmable, but the facts around them are scattered: corporate actions in SEC filings,
multipliers onchain, NAV in Chainlink rounds, prices across DEX pools. Every app and agent rebuilds the same plumbing
and guesses at the gaps. keldrin collects and verifies that intelligence once and serves it to developers, apps and
autonomous agents, with "unknown" as a valid answer and never a guess. Stop rebuilding financial data infrastructure.
Integrate keldrin. Don't just trust the data: verify it.

keldrin is not an exchange, trading agent, portfolio manager, lending protocol, adviser or execution-critical price
oracle, and is not affiliated with Coinbase, Chainlink or Base. Positioning: [POSITIONING.md](POSITIONING.md).

## How it works

```
 SEC filings ──┐
 Coinbase B20  ├─▶ research (daily) + issuance watch ─▶ independent verification ─▶ Supabase ─▶ API · MCP · CLI · x402
 Chainlink NAV │   (every 15 min), deterministic,        second provider,               read-only, live reads
 DEX pools ────┤   append-only                           fail closed
 Launchpads ───┘   (Clanker v5, Bankr, BaseStonk, Feel.cash, Sento)
```

- **Corporate actions** are matched to the issuer's SEC filing and the onchain multiplier event, then re-verified.
- **Chainlink NAV** rounds are re-read with `getRoundData` through a second RPC provider; only rounds the proxy officially served count.
- **DEX pools** are re-derived from canonical factories; prices are read at one block, with depth capped by what each pool holds.
- **Asset Check** (`/v1/assets/{token}/check`, MCP `check_asset`) combines these into one answer with a status and a reason
  code per check. Missing, old or inconsistent data is never a pass: it is `unknown` or `review_required`.
- **Sources are compared** every 15 minutes (Coinbase's list, the Base chain, Chainlink and keldrin's own records); every
  disagreement is public on the [mismatch board](https://usekeldrin.co/mismatches).
- **keldrin checks itself** every 6 hours; every run, including failures, is on [/status](https://usekeldrin.co/status).
  Anyone can report a data problem through [Investigations](https://usekeldrin.co/investigations).
- **Freshness** is judged in NYSE trading time against each feed's own update rhythm.
- **Onchain adoption:** tokens launched on Clanker v5, Bankr, BaseStonk, Feel.cash and Sento with a stock as their pair, and the swaps in those pools, re-derived pool by pool (pool id, Clanker's hook and factory, launch receipt) and recounted window by window. These pools price the community token in the stock, never the stock itself. Read from public chain data; keldrin is not affiliated with these platforms.

## Quick start

```bash
# free, no key
curl "https://usekeldrin.co/v1/assets/0xb20000000000000000000078ee7ce2fE4908108C/market-context"
curl "https://usekeldrin.co/v1/assets/0xb20000000000000000000078ee7ce2fE4908108C/nav/history?interval=daily&from=2026-11-01"
curl "https://usekeldrin.co/v1/overview"
```

```bash
# AI agents (remote MCP, 14 tools)
claude mcp add --transport http keldrin https://usekeldrin.co/mcp
```

```bash
# CLI, zero dependencies; verify-* re-checks served values against Base yourself
npx -y keldrin context NVDAc
npx -y keldrin verify-nav NVDAc
```

```bash
# one-call answers: 3 free a day, then x402
curl "https://usekeldrin.co/v1/snapshot"
curl -i "https://usekeldrin.co/api/snapshot"   # → 402 with the x402 terms in the payment-required header
```

## A real example

`GET /v1/assets/{NVDAc}/market-context` on production, 2026-11-28 (trimmed):

```json
{
  "symbol": "NVDAc",
  "market": { "session": "closed" },
  "nav": { "nav": "149.61143864", "round_id": "36893488147419105210", "updated_at": "2026-11-27T18:35:16.000Z", "age_s": 23326 },
  "staleness": { "state": "expected_closed" },
  "dex": { "price_usd": "148.71075720", "venue": "uniswap_v3", "block": "63187341", "depth_2pct_usd": 9860.72, "nav_premium_pct": -0.602 }
}
```

The round id re-reads onchain on feed `0x04689a41629776563E6822F76f2e57D148d28513`; the DEX price is pinned to block
63,187,341. Explore it on the [stock page](https://usekeldrin.co/explorer?token=NVDAc).

## What the fields mean

| Field | Meaning |
|---|---|
| `nav` | Chainlink's last published total-return NAV (dividends and splits included). A reference, not a live equity price. |
| `staleness.state` | `fresh`, `expected_closed` (market closed, correctly held), `unexpectedly_stale` (don't rely on it), `unknown` |
| `dex.nav_premium_pct` | Main DEX price vs NAV; withheld (`null` + reason) when the NAV is stale or unknown |
| corporate action `status` | `verified_matched`, `confirmed_onchain`, `predicted` (announced, not applied), `late` |
| `multiplier_*_wad` | Shares per token × 1e18. Balances never change; the multiplier does. |

Full guide: [skill.md](https://usekeldrin.co/skill.md) · contract: [openapi.json](https://usekeldrin.co/openapi.json).

## How payment works

`/api/snapshot` and `/api/report?token=` (hosted on Bankr x402 Cloud) cost **$0.05 USDC on Base**: x402 v2, scheme
`exact`, network `eip155:8453`, amount `50000`, payTo Bankr's fee router `0x8AEE621035D93Deb3C0C1177fac252dC2dd501a0`.
Only a complete answer (2xx) is charged; anything incomplete is a free 503. Sign once and never re-sign automatically.
The same answers are also sold directly on usekeldrin.co (Coinbase CDP facilitator, listed on Agentic Market):
`/x402/snapshot` and `/x402/report` at $0.05, and `/x402/check`, `/x402/events`, `/x402/market-context`, `/x402/dex`,
`/x402/adoption`, `/x402/agent/asset-check`, `/x402/risk`, `/x402/earnings` at $0.001 each. Terms: [llms.txt](https://usekeldrin.co/llms.txt).
A first real payment settled on 2026-11-28 ([tx](https://basescan.org/tx/0x5c3665fc952fb619bd869e4641ad391e30e2396281ea7a458596006bd7caab05)).

## Coverage, limits and privacy

- As of 25 Dec 2026: 569 tokens tracked (247 issued); 13 Chainlink NAV feeds, all independently confirmed; 943 DEX pools
  verified across 114 tokens. Live counts: [Analytics](https://usekeldrin.co/analytics).
- NAV history starts at each feed's first official round (August 2026; ANTc November 2026).
- Free and keyless, 300 requests per minute per IP. Live values come from public RPC at request time; a failed read is
  `null` with a reason.
- No request content is stored. The free-try counter keeps a salted hash of the client address for 2 days.
- Facts with provenance, not investment advice. Not affiliated with Base, Coinbase or Chainlink.

Live numbers and methodology: [Analytics](https://usekeldrin.co/analytics).

## Community

- Website: https://usekeldrin.co
- X: https://x.com/usekeldrin
- Telegram: https://t.me/usekeldrin

## $KELD

keldrin's token is **$KELD** on Base, launched through Clanker on 8 Dec 2026.

- Official contract: `0xc9aC8ABB30A5b390433DF02f285BB771fb2fCccC`. It is also published at
  [usekeldrin.co/token](https://usekeldrin.co/token). Any other address is fake: check it character by character.
- Creator fees help fund keldrin. The data stays free. The token is optional: holding it unlocks nothing, pays
  nothing and is not a share in keldrin.
- keldrin will never DM you, ask for a seed phrase or ask you to connect a wallet to claim anything.
- Facts, not investment advice.

## Docs

| | |
|---|---|
| [5-minute start](https://usekeldrin.co/start.md) | feeds, coverage, cURL |
| [Agent guide](https://usekeldrin.co/skill.md) | when to use keldrin, how to read answers, how to pay |
| [llms.txt](https://usekeldrin.co/llms.txt) · [OpenAPI](https://usekeldrin.co/openapi.json) | every route |
| [docs/LAUNCH_REPORT.md](docs/LAUNCH_REPORT.md) | what is built, verified and open |
| [BACKEND_PROOF.md](BACKEND_PROOF.md) | evidence for each phase |

## Development

```bash
npm ci
npm test                      # offline; set KELDRIN_TEST_PG_ADMIN for the real-Postgres role tests
npm run build:api             # the deployed Vercel function is the committed bundle (CI checks it)
node scripts/status-check.mjs # live checks, including the x402 terms
node scripts/external-tests.mjs
```

Governance for contributors and agents working in this repository: [CLAUDE.md](CLAUDE.md), [DECISIONS.md](DECISIONS.md),
[STATUS.md](STATUS.md). Earlier workspace notes: [docs/WORKSPACE.md](docs/WORKSPACE.md).

## License

No open-source licence has been granted yet: the code is public to read, all rights reserved. keldrin, built by [SOMEHOW](https://somehowinternet.app/).

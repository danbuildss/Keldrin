# keldrin products

Generated from `public/products.json`, the one product catalog behind the site menu, the product pages and /ecosystem. Founder-approved structure, 26 Dec 2026 (DECISIONS.md). Stages are honest: nothing planned is presented as live. Prices are not published until separately approved. Timeline: `public/roadmap.json` and https://usekeldrin.co/roadmap.

| Product | Stage | One line | Page |
|---|---|---|---|
| keldrin Core | Live | Verified financial data infrastructure | https://usekeldrin.co/core |
| keldrin Terminal | Planned | Intelligence workspace for tokenized equities | https://usekeldrin.co/terminal |
| keldrin Guard | Planned | Continuous monitoring for the assets your app depends on | https://usekeldrin.co/guard |
| keldrin Investigations | Live | Open verification and evidence | https://usekeldrin.co/investigations |
| keldrin Requests | Planned | Financial intelligence on demand | https://usekeldrin.co/requests |
| Stock ID | Live | Your onchain stock identity | https://usekeldrin.co/stockid |

## keldrin Core (Live)

**Verified financial data infrastructure.** For: Every app, agent and product built on keldrin.

Apps and agents acting on tokenized stocks need to know the asset is real and the data is fresh, with proof.

What's inside:
- Asset Check: every documented check on one token in one call (Live)
- Asset identity and issuance verification (Live)
- Chainlink NAV history with round ids, market-aware freshness (Live)
- DEX prices from independently verified pools (Live)
- Corporate actions: dividends, splits, multipliers, SEC links (Live)
- Earnings releases, risk metrics, stock-paired launch data (Live)
- Evidence and source verification on every record (Live)

What it is not:
- Facts with sources, never a trading signal or a "safe to trade" verdict.
- Existing API, MCP and CLI access stays as it is, with no payment needed. Snapshot and Report: 3 a day, then x402.

## keldrin Terminal (Planned)

**Intelligence workspace for tokenized equities.** For: Researchers, analysts, RWA teams, treasury managers and research agents.

Understanding the tokenized-stock market means connecting onchain markets, company events and evidence that usually live in separate places.

What's inside:
- Market overview and stock research pages (Live)
- Stock-paired launch adoption across launchpads (Live)
- Research editions from keldrin's own data (Live)
- Saved watchlists, history and exports (Planned)
- Corporate-action and earnings calendar (Planned)
- NAV vs DEX comparisons with history (Planned)
- Research reports grounded in verified sources (Planned)

What it is not:
- Facts with sources, never trading signals, picks or advice.
- No naming or tracking of individual holders.

## keldrin Guard (Planned)

**Continuous monitoring for the assets your app depends on.** For: Agents and applications that hold, trade, launch or display tokenized stocks.

When something changes about a stock your app depends on (a dividend, a stale price, thin liquidity, a supply change), you need to know right away, with evidence of what changed and when.

What's inside:
- Portfolio asset monitoring: you choose the assets and conditions once (Planned)
- Corporate-action alerts: upcoming, applied, late (Data live in Core)
- Stale NAV and reference-price detection (Data live in Core)
- NAV vs DEX price gaps and current liquidity depth (Data live in Core)
- Issuance, identity and source-health changes (Data live in Core)
- Signed, retried, deduplicated webhooks; email and Telegram (Planned)
- Alert history, incident reports with evidence, dashboard (Planned)

What it is not:
- Monitors assets you list. It does not track personal wallets.
- Reports facts. It does not manage money, execute trades or guarantee against losses.

## keldrin Investigations (Live)

**Open verification and evidence.** For: Anyone who sees something wrong in the record.

Financial data can conflict or go wrong. Verification should be open, with evidence and a public record of corrections.

What it is not:
- Public investigations and corrections never require payment.

## keldrin Requests (Planned)

**Financial intelligence on demand.** For: Agents and applications that need information keldrin doesn't serve yet.

When an agent can't find the financial information it needs, it guesses or gives up. Requests turns that missing information into a request that can be fulfilled and verified.

What's inside:
- Phase 1: submit a request, see similar requests, track it (Planned)
- Phase 2: research, independent verification, delivery by API or report (Planned)
- Phase 3: externally funded requests and independent providers (Planned)

What it is not:
- Built on the reverse x402 idea: demand first, then fulfilment, payment only after verified delivery.
- Phase 3 only after demand is proven and payment, legal and security reviews are done.

## Stock ID (Live)

**Your onchain stock identity.** For: Anyone who holds tokenized stocks on Base.

---
To change a product, edit `public/products.json`; tests keep the menu, footer and this structure in agreement. Regenerate this file after editing.

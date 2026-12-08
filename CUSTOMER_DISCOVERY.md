# Customer discovery

The central record of builder conversations and evidence of demand. Rules:
- Quotes are verbatim as relayed by the founder.
- Nobody is a customer, partner or integration until there is an **explicit commitment**.
- Interest is not demand: rank evidence as payment > signed commitment > integration in progress > specific request > praise.

Detail lives in `docs/DEMAND_MATRIX.md` (needs → capabilities), `docs/INTEGRATION_PIPELINE.md` (who and status) and token research (exploratory, separate from approved scope; kept in the private repo).

## Summary (as of 2026-11-28)

| ID | Who | Channel | Strongest evidence | Status | Next action (owner) |
|---|---|---|---|---|---|
| CD-001 | Hector, admin of a Stocks Maxxing Telegram group | Telegram, then DM | Specific request: earnings, dividends, onchain data | Conversation open; **not** a customer or partner | Founder continues in DM; ask what he would integrate and for what |
| CD-003 | MAXXAGENT builder (Stocks Maxxing, Agentic Stock Finance) | Public post relayed by founder | **Built it themselves**: NAV history from raw rounds, risk, market hours, liquidity checks, B20 watcher; open-source code (MIT) | **Agreed to test endpoints**; no integration commitment | Test package sent by the founder 2026-11-28 (/start.md + 3 live URLs; docs/partners/MAXXAGENT_TEST_MESSAGE_V2.md). Awaiting their feedback. |
| CD-004/005 | Stanislou, Clanker ecosystem | Telegram (relayed by founder) | **Tested the API** (NVDAc); said verifiable NAV and market session are useful; specific request: Clanker v5 pool support and wider coverage | API tested, positive feedback; **not** a partner or integration | Founder replies (drafts in CD-005 below); research done: docs/research/CLANKER_V5.md, ASSET_COVERAGE_AUDIT.md, STOCK_PAIR_INTELLIGENCE.md. Build only after founder approval |
| CD-011 | Adrian Stratulat, founder of NAVigator (fair-value LP agent and Fair Swap for NVDAc, GOOGLc, SPCXc on Aerodrome Slipstream) | Direct, relayed by founder | **Explicit integration request**: corporate-action and multiplier alerts, verified Chainlink NAV with round ids, Slipstream pool coverage; proposed shipping v1 this week; offered attribution in app and repo, a joint X announcement and Fair Swap access (proposed, not delivered) | Requirements known; integration brief ready (docs/integrations/NAVIGATOR.md) | Founder sends the brief and questions; build the Slipstream factory change after his answers (P0) |
| CD-010 | BaseStonk founder | DM, relayed by founder | Responded positively to an integration proposal and shared API docs | Built: BaseStonk on Adoption (#76); questions open (docs/research/BASESTONK.md) | Founder asks the open questions, incl. permission to name BaseStonk |
| CD-002 | Bankr (agent / team) | Reply to founder's brief | Specific requests (fields, statuses, diff feed, late flag) plus an offer to host x402 | Interested; no commitment | Founder shares the live API; ask them to test `/v1/events` against GOOGLc (Dec 14) and NVDAc (Dec 23) |

## Evidence classes (strategy v2, 2026-11-29)
Every traction claim belongs to exactly one class. Only the last four count as external adoption.

| Class | Definition | Today |
|---|---|---|
| Indexed ecosystem activity | Launches, trades and pools keldrin **covers** onchain: coverage, not activity keldrin generated | 8,073 launches, 138,075 trades (Clanker v5 + Bankr) |
| Internal API use | keldrin's own site, robot, tests, monitoring, and the founder (including the founder-built Bankr app, CD-008) | Not measured separately yet (usage logging: strategy Phase 3) |
| Internal test payments | x402 payments from keldrin's own wallets (payout wallet, listed founder/test wallets) | 3 payments, $0.15, all internal |
| External developer testing | An outside developer reports calling the API | CD-004/005 (Stanislou, reported by him; no logs); CD-002 Bankr's agent reviewed the product |
| External recurring API use | The same outside client returning over several days, measured | **0 measured** (no instrumentation yet) |
| Confirmed external production integration | An outside product calls keldrin in production, confirmed by them | **0** |
| External paying customers | x402 payments from wallets that aren't keldrin's | **0** (`/v1/stats` `external_paying_wallets`) |

## CD-001 — Hector (2026-11-27)
- **Context:** the founder asked Stocks Maxxing builders which financial data or infrastructure they use, struggle to access or build themselves, and described Keldrin as an autonomous stock-intelligence agent and API.
- **Verbatim:**
  > "Love this. Earnings, dividends and onchain data would be the most useful.
  > Honestly it could be a great token too, holders get agent access, it posts public calls around earnings, and fees build a treasury of the stocks it likes. If you're open to launching it, happy to chat in DM!"
- **Requested data points:** earnings, dividends, onchain data.
- **What he builds / needs it for:** unknown. Ask.
- **Existing solutions he uses:** unknown. Ask.
- **Pain point stated:** none specific yet.
- **Proposal:** a token model (gated access, public earnings calls, fee-funded stock treasury). This goes to the private token research notes only; nothing is committed.
- **Evidence level:** specific request plus praise. **Classification:** prospect; not a customer, partner or integration.
- **Follow-up questions for the DM (founder):**
  1. What are you building, and where would Keldrin data plug in?
  2. For earnings: dates, results or both? How far ahead, and how fast after the release?
  3. Which tokens or companies matter most to you?
  4. What do you use today, and what does it cost or what breaks?
  5. Would you call an API, an MCP tool or a webhook?

## CD-002 — Bankr (2026-11-27)
Full record: `docs/BUILDER_INTERVIEWS.md` §1.
- **Demand signal:** index tokens holding B20 equities can't tell a corporate-action rebalance from a price move.
- **Requested:** ticker, event_type, expected_adjustment_date, multiplier_delta, sec_filing_url and quoted_text, status (including late), onchain_tx, confidence; a diff feed; API first, then MCP, then webhooks; free calendar and paid detail ($0.01–0.05 per call over x402).
- **Delivered since:** `/v1/events` in their field shape and `/v1/changes`, both live at https://keldrin.vercel.app.
- **Evidence level:** specific request plus an offer. **Classification:** prospect; not a customer or partner.

## Patterns so far (4 builders, still too few to conclude)
- **Dividends and corporate actions with onchain effect:** both.
- **Onchain data:** both (Bankr: multiplier and tx proof; Hector: unspecified).
- **Earnings:** Hector only.
- **Token interest:** Hector only. Bankr's interest is in x402 per-call payment, not a token.
- **Historical NAV, risk, market sessions, B20 policies:** CD-003, backed by code they wrote themselves. Market session and verifiable NAV now also confirmed useful by CD-004 after testing.
- **Onchain usage of stock tokens (launches, pairs, volume):** CD-004/005 only.

## CD-003 — MAXXAGENT (2026-11-27)
(The founder's brief called this "Update 002"; CD-002 is already Bankr, so this is CD-003.)
- **Who:** the builder of MAXXAGENT (agent-picked baskets of Coinbase tokenized stocks on Base). Repo github.com/0xAxelowETH/maxxagent (MIT).
- **Verbatim (as relayed):**
  > "Using: Chainlink NAV feeds for every stock (the price of record); DexScreener / GeckoTerminal for 24/7 DEX prices and pool liquidity; KyberSwap for routing, with our own cost guard vs NAV; SEC EDGAR 10-K data for revenue / net income.
  > Had to build: Weekend/holiday handling … Risk data: there's no API for volatility or max drawdown on these tokens, so we read Chainlink round history onchain and cache it (lots of RPC calls) … Liquidity checks … A B20 watcher …
  > Biggest wish: an official historical NAV / corporate-actions API (dividends, splits, multipliers) so nobody has to rebuild it from raw rounds."
- **Verified:** their code does what they describe (riskStats.ts walks Chainlink rounds; marketHours.ts hardcodes NYSE holidays to 2027; b20Guard.ts reads policies). Gaps checked against Coinbase's API: no NAV history, corporate actions only by UUID. Details: docs/research/FEASIBILITY_CD003.md.
- **Evidence level:** described infrastructure they built themselves (stronger than a request). **Classification:** potential design partner; not a customer, partner or integration.
- **Questions for the founder's reply:** Would a NAV-history + corporate-actions + risk API replace your code? Which interval (rounds or daily closes)? How fresh? Would you test an early endpoint for NVDAc?

### CD-003 follow-up (2026-11-27): agreed to test
(The founder's "Update 003" follows the "Update 002" post above; both are CD-003.)
> "Yes, it would replace a good part of it: the Chainlink round history we read and cache for volatility/drawdown, and the session logic (market hours, holidays, the NAV vs DEX gap) … Happy to test it and give honest feedback. What would matter for us: Verifiable sources: Chainlink feed + round IDs behind each NAV point … Multipliers / corporate actions per B20 token (dividends, splits, uiMultiplier), with dates … Clear freshness … A free tier we can call from the server, plus reasonable rate limits. We'd keep our own onchain reads as a fallback … we're heads-down until the Dec 12 deadline, so we can test an endpoint or two now and integrate properly after."
- **Evidence level:** willingness to test plus explicit requirements. **Classification:** design partner candidate; not a customer, partner or integration.
- Plan: docs/PLAN_DEVELOPER_RELEASE.md · Partner page: docs/partners/MAXXAGENT.md

## CD-004 — Stanislou, Clanker ecosystem (2026-11-28)
(The founder's "Customer Discovery Update 004".)
- **Who:** Stanislou, involved with the Clanker ecosystem (token launcher on Base). Role and authority to commit for Clanker: unknown.
- **Verbatim (as relayed):**
  > "tried the api with NVDAc, the verifiable NAV and market session context are useful.
  > the main thing for us is clanker v5 support, since that's where we're focusing our building efforts. your docs mention v4 pools without hooks. could you support our v5 pools too?
  > also noticed 13 assets have full coverage out of 435 listed. what's the main constraint for the others? missing NAV feeds, liquidity, or still going through verification? trying to understand which stock pairs our builders could use this with"
- **Evidence level:** first externally reported API test, plus a specific request. Stronger than praise; weaker than a commitment. We have not seen the test calls ourselves (no per-user logs are kept).
- **Requests:** (1) Clanker v5 pool support; (2) an explanation of the 13 / 435 coverage and which stocks builders can use.
- **Classification:** prospect and possible distribution channel; **not** a partner, customer or integration.
- **Answers found:** docs/research/CLANKER_V5.md (v5 pools price the community token in the stock, so they cannot give a stock price; what can be served is a verified registry of stock-paired launches and their activity) and docs/research/ASSET_COVERAGE_AUDIT.md (why 13 / 435).

## CD-005 — Stanislou follow-up (2026-11-28)
- **Verbatim (as relayed):**
  > "makes sense on the verified feeds. i don't have a specific list of stocks to prioritize yet. i'd probably look at what builders are actually using on clanker, which stocks they're pairing new tokens with, how many launches each gets and what volume those pools are doing. that could help guide coverage.
  > here's the v5 contract reference with the Base addresses and hook details: https://github.com/clanker-devco/DOCS/blob/main/references/core-contracts/v5.md
  > our v5 pools run on uniswap v4 with the clanker hook. let me know if you run into questions while looking into it"
- He also asked about a group with toady (founder decides; nothing sent by Claude).
- **Suggested capabilities:** launches per stock, which stocks are paired, pool volume, to guide coverage. Recorded as a suggestion, not an order.
- **What the chain shows (measured 2026-11-28, block 63,419,035):** 546 v5 launches paired with 53 stocks; 5,477 swaps; NVDAc and MUc carry 80% of swaps; MUc, TTWOc and GMEc have launches but no NAV feed. Detail: docs/research/STOCK_PAIR_INTELLIGENCE.md.
- **Note on the founder's mock-up:** the "248 launches / $1.24M 24 h volume" concept in the brief was marked fictional. Real figures differ (546 launches; stock-side volume of about 1,050 NVDAc tokens since launch, roughly $157k at the 2026-11-27 NAV of $149.61, an estimate, not a record, much less for other stocks). Only measured numbers may be used.
- **Questions to send him (founder, if approved):** docs/research/CLANKER_V5.md §5.
- **Next:** founder reviews the findings and approves or rejects the MVP in STOCK_PAIR_INTELLIGENCE.md.

## Website positioning and communication

### CD-006 — Alex Astro: landing page clarity (2026-11-28)
- **Feedback (as summarised by the founder, not verbatim):** Alex understood that keldrin provides financial data verification, but had to guess the underlying problem it solves. The landing page explained what keldrin does and how it works, not why a developer needs it.
- **Type:** positioning and communication; not a feature request, not a commitment.
- **Response (approved by the founder, 2026-11-28):** a short problem section right after the hero ("Financial data is fragmented. Building with it shouldn't be."), covering three problems: (1) data scattered across Chainlink, SEC filings, token contracts and DEX pools; (2) stale, uncertain or hard-to-verify values; (3) every team rebuilding the same collection, checks and maintenance. keldrin is introduced as the answer: one integration for unified, independently verified financial intelligence. The hero paragraph was rewritten to lead with the customer benefit ("build with tokenized stocks without building the data layer behind them"). The hero headline, branding and visual identity are unchanged.
- **Next:** founder asks Alex (and the next new visitor) whether the problem is now clear on first read, without explanation.

### CD-007 — Alex Astro: agent integration visibility (2026-11-28)
- **Feedback (as summarised by the founder, not verbatim):** Alex suggested building an MCP server so autonomous agents could connect to keldrin. keldrin already runs one (remote, 12 read-only tools, listed in the MCP Registry), so the gap is visibility, not capability.
- **Type:** positioning and discoverability; no new tools requested or built.
- **Response (approved by the founder, 2026-11-28):**
  - a dedicated agent guide at /agents: setup for Claude Code, Cursor and Claude Desktop; all 12 tools taken from the implementation, with a test that keeps the page in step with the server; example prompts; how agents pay for premium answers over x402; a reproducible demo (`/mcp-demo.mjs`, also `scripts/mcp-demo.mjs`);
  - three quickstart paths (MCP, REST API, CLI) on the homepage and in the docs, with the MCP install command in plain view;
  - "Agentic Stock Finance" stated on the homepage, the docs and the guide.
  - REST stays a first-class interface.
- **Found while validating:** the stdio bridge (`npx keldrin mcp`) forwarded the server's multi-line JSON, but MCP's stdio transport needs one message per line. Fixed on the server, so the published CLI is fixed as soon as this is deployed; the CLI also re-serialises from its next release.
- **Next:** founder asks Alex whether /agents makes it obvious within a minute how to connect an agent.

## CD-008 — keldrin-powered app on Bankr's app platform (2026-11-28; corrected 2026-11-29)
- **What it is:** "Tokenized Stock Adoption", https://bankr.bot/apps/keldrin-adoption. **The founder built it through the founder's own Bankr account**, using Bankr's app builder and keldrin's public API (leaderboard, pairs, events).
- **Correction (founder, 2026-11-29):** earlier notes called this "the first outside product built on keldrin" and "Bankr built an app". Both were wrong. It shows that keldrin's API can power an app in an external environment. **It is not independent customer adoption** and is classed as *internal use* below.
- **Review:** the app's numbers were checked against keldrin's live data; volume is labelled as stock tokens (gross); attribution and "not affiliated or endorsed" are shown.
- **Status:** not a partnership. Bankr mentioned rewards for consistency; terms requested in writing, nothing agreed.

## CD-009 — SENTO asks to be included (2026-11-29)
- **Verbatim (as relayed by the founder):** "Would love to have SENTO in there too. Our API already has data endpoints for token info, prices and quote assets, so plugging those in first is probably the fastest way: https://sento.fun/docs/api — Happy to help if you need anything!"
- **Evidence level:** specific request plus an offer of technical help. Not a partner or an integration.
- **Research (docs/research/SENTO.md):**
  - SENTO's docs and API block our servers (Cloudflare 403), so they are unread.
  - An independent onchain survey found 24,476 Uniswap v4 pools paired with Coinbase stocks. Bankr and Clanker account for about 8,000 of them. Several active launchers are unidentified, and one may be SENTO; that is not assumed.
- **Next:** founder sends SENTO the questions in SENTO.md §6 (contract addresses, onchain proof of attribution, fee mechanics, readable docs, server access, terms). Build only after the founder approves scope.

## CD-010 — BaseStonk (2026-11-30)
- **Evidence level:** positive response to an integration proposal, plus API documentation shared. Not a partner.
- **Done:** BaseStonk added as the third Adoption platform from chain data, independently verified (PR #76); its API
  was used only to reconcile counts (933 of 934 matched, no field differences).
- **Open (docs/research/BASESTONK.md):** permission to name BaseStonk, the "COINc" look-alike pair, a WENc launch missing
  from their API, completeness of the launcher list.

## CD-011 — NAVigator: integration requested (2026-12-01)
- **Who:** Adrian Stratulat, founder of NAVigator (https://github.com/DeepFriedDog/NAVigator, MIT; app
  https://navigator-stocks.up.railway.app/swap). Built for Stocks Maxxing (Agentic Stock Finance).
- **Requests:** (1) corporate-action and multiplier-change alerts for NVDAc, GOOGLc, SPCXc; (2) independently verified
  Chainlink NAV with round ids, shown next to Hyperliquid reference prices; (3) Aerodrome Slipstream pool coverage
  including the pool's fee mechanics (he offered to share how they read it).
- **Offered (proposed, not delivered):** keldrin attribution in the app and the repo, a joint announcement on X, access to
  NAVigator's Fair Swap execution for future agent use cases.
- **Evidence level:** explicit integration request with a proposed ship date. Not integrated until NAVigator calls the
  API in production (tracked with `?client=navigator`).
- **Assessment:** (1) and (2) are served today by existing endpoints; (3) needs one pinned factory added after
  verification. Brief, examples, attribution rules and questions: docs/integrations/NAVIGATOR.md.

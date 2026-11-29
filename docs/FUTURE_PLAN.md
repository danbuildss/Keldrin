# keldrin after Stocks Maxxing: long-term plan (DRAFT)

**Status: provisional post-Stocks-Maxxing strategy (founder, 2026-11-29).** Revisit after the competition based on
actual traction, available capital and developer interviews. The decisions recorded in DECISIONS.md (2026-11-29) are the
only approved parts; everything else here is a proposal or hypothesis. Written from the founder's research and a separate
ChatGPT "keldrin" conversation, plus Claude's review. Claims about other companies (e.g. Financial Datasets' YC backing,
x402 use) are unverified here.

**Initiative status (founder, 2026-11-29):** Stock ID Genesis Edition: approved · keldrin Research: approved · Telegram
community: established · Token launch: no current plans · Continuous intelligence monitoring: future research priority
(do not implement yet) · Builder Program: proposed · Contributor Program: proposed · Technical founding partner: future
consideration · Cross-issuer expansion: long-term direction · YC application: future consideration.

**Immediate focus:** 1. production reliability, 2. Stock ID Genesis Edition, 3. official public launch, 4. community
growth, 5. developer adoption, 6. Stocks Maxxing. No unnecessary feature expansion.

> Don't confuse tomorrow's attention with tomorrow's business. Use the attention to discover the business.

## 1. The stance
- A hackathon prize is keldrin's first non-dilutive capital, not a payout to move on from.
- Winning is not product-market fit. Stock ID gives distribution; recurring developer usage decides the business.
- Use the money to buy 3–6 months to test the opportunity properly. Stay lean: two committed people, AI-assisted
  engineering, a few contributors, a small group of developers who depend on keldrin.

## 2. Where we actually are (baseline, 2026-11-29, from /v1/stats)
- Confirmed external integrations: **0**. External x402 payments: **0** (3 internal tests).
- API traffic since logging began (29 Nov): MCP 462, script 222, browser 153, unknown 86 requests. This includes our own
  testing; it is not yet evidence of outside dependency.
- So every target below starts from zero. Targets are operating goals, not forecasts.

## 3. Prize allocation (proposal; check real prize terms, tax and any team-sharing first)
Example on a $10,000 unrestricted prize: personal 30% ($3,000) · infrastructure and data 20% ($2,000) · technical
contributor 20% ($2,000) · marketing and distribution 15% ($1,500) · builder grants and bounties 10% ($1,000) ·
reserve 5% ($500). Keep personal and company money in separate accounts.

Claude's notes:
- $2,000 for infrastructure is likely more than today's run cost (Vercel Pro, Supabase, Alchemy free tiers + plans);
  check actual monthly spend before fixing the split. Unused infrastructure money can move to the technical trial.
- $2,000 buys roughly one to two weeks of an experienced engineer. Use it as a scoped, paid trial with a clear
  deliverable (see section 4), not as a salary.

## 4. Founding team
- Founder: product direction, customers, partnerships, distribution, fundraising, operations.
- Missing: a technical partner (founding engineer / potential CTO): data engineering, onchain infrastructure,
  reliability, security, financial data systems.
- Start with a paid 4–8 week trial on one real problem (suggested: the event/monitoring pilot in section 7). No
  co-founder title or equity until the working relationship is proven; then a formal arrangement with vesting.

## 5. Builder Program (proposed; pilot, manual)
- Free API access, technical help, distribution support and small milestone grants (illustrative $100–$300) for useful
  apps: agent integrations, portfolio dashboards, corporate-action alerts, stock-pair analytics, risk tools, SDKs.
- Pay on meaningful deliverables, never on API call counts or volume.
- Pay the last part of a grant only if the integration is still in use 30 days later.
- Classification (founder refinement, 2026-11-29): a grant-funded project can become a real customer.
  | Situation | Classification |
  |---|---|
  | Paid to build an integration | Incentivized adoption |
  | Keeps using keldrin after the grant ends | Organic retention |
  | Independently pays for keldrin | Paying customer |
  Grants remove initial integration friction; they never permanently subsidise usage.

## 6. Contributor Program (proposed; pilot, manual)
- Bounties in USDC for accepted contributions: new tokenized equities, missing corporate actions, unsupported
  stock-paired platforms, data corrections, verification adapters, historical gaps, security findings, docs.
- Flow: discover → submit with source evidence → keldrin verifies independently → accept → reward. Contributors never
  approve their own records; every contribution passes the existing verification, licensing and quality rules.
- Start with GitHub issues or a form. No token needed.
- Claude's additions:
  - First three categories (founder, 2026-11-29): missing or incorrectly recorded corporate actions; verifiable
    financial and onchain data corrections; responsible security disclosures. Before accepting any submission, publish
    contribution standards, evidence requirements, duplicate-submission rules and maximum bounty budgets. Platform and
    issuer coverage come later.
  - Verification takes our time per submission; cap bounties per period and publish clear rejection reasons.
  - Paying people raises tax/identity questions; check what is required before the first payout.
  - Security findings follow the existing private-disclosure rules, never public issues.

## 7. Product direction: from answers to monitoring (future research priority, not to be implemented yet)

Three stages (founder framing, 2026-11-29):
1. **Current: financial data infrastructure.** Developers request verified information (REST API, MCP, CLI, x402).
2. **Potential next step: continuous intelligence infrastructure.** keldrin monitors programmable equities and tells
   applications when important financial or onchain conditions change (monitoring, events, webhooks, notifications).
   A business that depends on continuous monitoring has an ongoing need: a stronger, recurring commercial relationship.
3. **Long-term ambition: a programmable equity intelligence network.** Applications, researchers and independent
   contributors help maintain trustworthy financial intelligence.
The strongest idea in the conversation: developers depend on keldrin to tell them when something important changes,
not only when they ask.

Candidate verified events: corporate action detected · multiplier changed onchain · NAV feed unexpectedly stale · pool
liquidity changed · new issuance (a registered stock gets supply) · identity mismatch · large NAV/DEX divergence · a new
platform adopts a stock.

Claude's view:
- This builds on what exists: /v1/changes?since=, /v1/events (predicted → confirmed_onchain), staleness states,
  issuance checks, the Clanker/Bankr adoption indexers. A webhook or "subscribe" layer is a natural next step.
- It must keep keldrin's rules: events are verified facts with evidence, fail closed, never an execution-critical
  oracle or a trading signal. Lending protocols are the most valuable but most demanding customers; do not promise
  latency or uptime guarantees we cannot meet.
- Validate before building: offer the event list to interviewed developers and see who asks for it.

## 8. The moat question
- Not defensible alone: REST, MCP, x402, raw NAV and DEX prices (public, replicable).
- Promising: corporate-action verification (complex), the historical lifecycle record (grows with time), continuous
  monitoring embedded in customers' operations, cross-platform adoption coverage, ecosystem relationships.
- Positioning to test: "the company that understands what happens to equities after they become programmable":
  identity, issuance, valuation, liquidity, corporate actions, composability, adoption, risk.
- Dependency test for every feature: "If keldrin disappeared tomorrow, what would break for this customer?"
- Differentiation focus (founder, 2026-11-29): independent financial verification; historical tokenized-equity lifecycle
  intelligence; cross-platform and eventually cross-issuer intelligence; continuous monitoring of important financial
  and onchain events; genuine developer dependency.
- Strategic assessment, not established advantage: official NAV prices and basic identity: low; independent source
  reconciliation: medium; historical corporate-action verification: medium–high; cross-platform adoption, cross-issuer
  intelligence and continuous monitoring: high potential; historical lifecycle records: value grows over time.
- Customer segments to explore after the competition (hypotheses; willingness to pay not validated): lending protocols
  (collateral and asset-condition monitoring; very high potential, but their reliability, latency and security bar may
  be beyond what we can responsibly provide now, so not automatically first); portfolio platforms (corporate actions,
  valuation; high); autonomous financial agents (pre-execution intelligence; high); tokenized-equity issuers
  (independent adoption intelligence; high); launchpads (stock-pair and liquidity intelligence; medium–high);
  researchers (historical and cross-platform data; medium–high); individual traders (medium).
- Claude's addition, platform risk: keldrin depends on Coinbase's tokenized stock programme and Chainlink's feeds. If
  Coinbase or Chainlink ship an official data API, the easy parts of keldrin compress. The defensible parts are the
  ones they are unlikely to build: independent verification, cross-platform adoption and history.

## 9. Customer discovery (the next real step)
Talk to 20–30 developers building with tokenized stocks or agents. Ask:
1. What financial data does your product depend on?
2. What is hardest to collect or verify?
3. What happens when it is wrong or outdated? (Claude: ask for the last time it actually broke.)
4. How much engineering goes into maintaining it?
5. If keldrin handled it reliably, would you integrate it and eventually pay?
Several developers describing the same problem = signal. Integration = validation. Continued use and payment = a
business. docs/BUILDER_INTERVIEWS.md holds the earlier interview work.

## 10. Distribution
Stock ID attracts attention; keldrin Research builds authority; the Builder Program converts both into integrations.
Prefer compounding channels (research, open source, technical content, partnerships, workshops) over paid ads or
influencers.

## 11. First 90 days after Stocks Maxxing (targets, not forecasts)
- Month 1: stabilise, interview developers, find first recurring users, identify the technical partner.
- Month 2: pilot Builder and Contributor programmes, weekly research, deepen platform integrations.
- Month 3: measure retention, introduce commercial plans, find a repeatable acquisition channel, assess fundraising.
- Targets: 50 interviews · 20 recurring API consumers · 10 production integrations · 5 paying customers · 3–5 ecosystem
  collaborations · 12 weekly reports · 5 active contributors · a 2-person core team.
- Claude's note: from a baseline of zero, the interview and research targets are within our control; integrations and
  paying customers depend on demand. Review the commercial targets at the end of month 1 against what interviews show.

## 12. Fundraising
YC is worth considering once there is traction: a working product, developers who depend on it, platforms consuming
the data, a growing historical dataset, recurring revenue and a capable team. Customer adoption strengthens the story
more than a hackathon win.

## 13. Token: no
- No keldrin token now. It would turn attention to price instead of data and integrations.
- A token could only make sense later if keldrin becomes a decentralised network (e.g. staking by independent
  verifiers, incentives for verified contributions), after real decentralised architecture, incentive design, security
  analysis and legal review. Paying for data or gating access does not need a token; USDC works.
- Do not tie Stock ID to any airdrop, allocation or future reward (already the campaign rule).
- Say clearly at launch that keldrin has no official token, because someone may launch a fake one under our name. Done
  2026-11-29: the home page, Stock ID, the Stock ID stats page, README and llms.txt state that keldrin has no official
  token and that Stock ID is not associated with any airdrop or financial reward.
- Standard reply: "No plans for a token right now. We're focused on building reliable financial intelligence
  infrastructure and getting real developers and agents to use keldrin."
- Ticker ideas ($KELDRIN, $KELD) are hypothetical only, not checked, not announced. See also docs/TOKEN_RESEARCH.md.

## 14. Avoid
An office, a large team, a token, an expensive conference, paid influencer attention, expanding to every chain.

## 15. The growth loop to validate
Contributors improve coverage → better intelligence attracts developers → developers build apps → apps create recurring
demand → revenue funds more research and contributions. Each link is a hypothesis until measured.

**Guiding research question after the competition:** what is the hardest recurring financial intelligence problem
facing developers building with programmable equities, and how can keldrin solve it better than anyone else?

## 16. Launch analytics (founder, 2026-11-29)
A clean public-launch baseline, never by deleting history. Stock ID events stay complete (pre-launch testing included);
a named reporting period (`campaign_periods`, `stockid_public_launch`) makes /v1/stockid/stats and the stats page report
from the launch time, with all-time totals still shown. keldrin's own checks (header `x-keldrin-internal: 1`) are not
counted as campaign activity. API usage already separates internal requests, and x402 payments already separate internal
test payments from external ones. After launch, measure: Stock IDs generated since launch, external developer requests,
campaign referrals, returning clients, confirmed external integrations, genuine external payments.

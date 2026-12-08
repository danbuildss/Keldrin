# Stock ID: verified stock discovery and onboarding (PROPOSED, not approved)

Founder brief 2026-12-07. Post-Stocks Maxxing (January). Feasibility study first, then a proposal for approval.
Nothing is built until the founder approves it (DECISIONS.md).

## Positioning
- keldrin is the verified record for developers and agents. Stock ID is the consumer face: "Stock ID by keldrin".
- Feature name: **Explore verified stocks**. The word "Buy" is never used.
- One line on every card: **"Verified by keldrin. Available on Base App · Bankr."** We verify; the purchase
  happens elsewhere.
- Look: Stock ID's dark carbon style; keldrin blue only on the "verified" badge (blue means checked).
- A trust feature that drives growth, not a sales funnel.

## End-to-end workflow

### 1. The visitor (what they see)
1. They open Stock ID and paste a Base address. No wallet connection.
2. Stock ID shows their card: holdings, first held, holder rank, history (as today).
3. Under the card, one button:
   - No tokenized stocks held (Early Explorer): **"Explore your first stock →"**,
     with the line "Your Stock ID starts with your first stock."
   - Already a holder: **"Explore more stocks →"**
4. The button opens a light panel on the same page (mobile: a bottom sheet). It shows:
   - Before the list: "Tokenized stocks are not available in every country. Check eligibility on the platform."
     and "Verification is not advice and does not promise performance or a safe trade."
   - 5–8 stock cards that pass every check (step 2 below). Each shows the name, ticker, official NAV, DEX price,
     NAV-to-DEX gap, pool liquidity, market status and data age.
   - Sorting: A–Z (default) or liquidity, with "liquidity is not a recommendation".
5. They tap a stock. The card expands to show the verified contract address, a link to its keldrin Explorer page
   ("see the evidence"), and two buttons: **Base App** and **Bankr**.
   - A platform button appears only if that platform officially supports the token. Where an official link to the
     exact token exists, use it. Otherwise link to the platform's general page and say so. No invented links.
6. They tap a platform. A small note says "You're leaving keldrin. keldrin does not sell, hold or recommend."
   Then the platform opens in a new tab.
7. Later they come back to Stock ID. If they now hold a stock, their card shows it, along with their new rank.

### 2. Which stocks appear (server side, reusing keldrin's API)
A stock is listed only if, at that moment, it passes all of these:
1. Identity: a verified, issued token (registry and chain agree; supply > 0).
2. Official NAV: a verified Chainlink feed that is fresh for the current session (not unexpectedly_stale).
3. DEX pool: an independently verified pool (CONFIRMED review).
4. Liquidity: measured 2% depth above a floor (value set in the proposal from live data), not a thin market.
5. Price data: the DEX price was read at a recent block, with the NAV-to-DEX gap computed.
6. Platform support: at least one of Base App or Bankr confirmed for that token.
- The list is never hardcoded. If fewer than 5 pass today, show fewer, with "only N stocks pass every check right
  now". If none pass, show no list, only the explainer.
- One endpoint built from existing pieces (Asset Check, /dex, NAV freshness): for example GET /v1/discovery.
  Cached a few minutes, so a busy Stock ID day can't overload the database.

### 3. Analytics (internal dashboard)
| Metric | How it is counted |
|---|---|
| Panel opens | One event per open (aggregate count) |
| Unique visitors opening the panel | Salted hashed client, like the request log (no IP, no address) |
| Stocks selected | Ticker counts (aggregate) |
| Base App clicks / Bankr clicks | Outbound click events (aggregate). Labelled "clicks", never "purchases" |
| Returning Stock ID visitors | Salted hashed client seen on another day |
| Early Explorers who later hold a stock | Privacy question for the proposal: see below |

- Clicks are not purchases. We never claim a purchase without evidence.
- Conversion without storing who looked up which address (to propose): count, per day, how many looked-up
  addresses held 0 stocks. Later, the robot can check whether the share of zero-holders in the holder index fell.
  That is an aggregate signal, not per-person attribution. Per-address tracking would need a privacy-page change and
  the founder's decision.

### 4. Guardrails (always)
Free · no token gating · no token promotion · no wallet connection · no custody · no execution · no
recommendations · no ranking by expected return · no undisclosed affiliate deals (none planned) · issuer and
eligibility information · "verification is not a guarantee" on the panel itself · platforms named as destinations,
never partners unless they formally agree.

### 5. Feasibility study (January, before any build)
1. Base App and Bankr: official token-specific links, which tokenized stocks each supports, and how onboarding works.
   Sources: their official docs only.
2. Eligibility: where Coinbase tokenized stocks can be bought; the wording to show.
3. Live count: how many stocks pass the six checks on several days; propose the liquidity floor.
4. Privacy: an aggregate conversion method (above) versus per-address tracking.
5. Cost: endpoint, panel, events, dashboard, tests. Estimate in days.
6. Risks: link breakage (the weekly check tests the links), thin markets, user complaints, platform changes.
Output: one proposal with options. The founder approves, then: build, independent review, tests, PR.

### 6. Rollout after approval
1. Discovery endpoint and tests (no list ever shows a stock that fails a check; fault tests like test/bad-data-rejected).
2. Panel on the Stock ID result page (mobile first; existing design).
3. Events and the dashboard section.
4. Link check in the weekly verification.
5. Soft launch, then a post with real numbers after 2 weeks (clicks, not purchases).

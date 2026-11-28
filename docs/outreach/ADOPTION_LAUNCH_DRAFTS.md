# Adoption launch: drafts (founder sends; nothing is posted by Claude)

Written 2026-11-28. Numbers are from the verified local run (Base, up to block 63,481,973) and must be re-checked
against https://keldrin.vercel.app/v1/pairs/overview after the production run before anything is sent. Clanker and
Bankr are **integrations from public chain data, not partnerships**. Do not say "partner", "official" or "supported by".

## 1. Group chat message (Stocks Maxxing / builder groups)

> New on keldrin: **onchain adoption for tokenized stocks.**
>
> We now track every community token launched against a Coinbase stock on **Clanker v5** and **Bankr**, and the trading in those pools, read straight from Base and independently verified pool by pool.
>
> So far: 8,073 launches across 66 stocks and 138,067 trades. NVDA, GOOGL and SpaceX lead.
>
> Free, no key:
> - Page: keldrin.vercel.app/adoption (Clanker and Bankr labelled)
> - API: /v1/pairs/overview · /v1/assets/{token}/adoption
> - Agents: MCP tools get_adoption and list_stock_pairs
>
> Docs: keldrin.vercel.app/docs. Feedback welcome: what would you build with this?

## 2. Message to the Clanker team (Stanislou)

> Clanker v5 support is live: keldrin.vercel.app/adoption shows every v5 launch paired with a Coinbase stock (547 launches, 53 stocks, 5,510 trades so far), with launches, swaps and stock-side volume net of tax, tax and gross. Each pool is checked against your factory, hook and launch receipt.
>
> One thing we learned building it: the Swap event logs the stock after tax on buys and before tax on sells, so we pair each swap with the hook's Trade event. Does that match how you count volume?
>
> API: /v1/assets/{token}/adoption and /v1/pairs?platform=clanker. Would love your feedback, and to know what your builders would want next.

## 3. Message to the Bankr team

> We built Bankr support into keldrin: keldrin.vercel.app/adoption now shows Bankr launches paired with Coinbase stocks and the trading in those pools (7,526 launches across 37 stocks, 132,557 trades so far), read from Base and verified pool by pool. We identify Bankr launches by your integrator address on Doppler.
>
> Also relevant to your B20 trading: your docs say you price B20s off the equity × the onchain multiplier. keldrin serves that multiplier verified, with corporate actions and upcoming adjustment dates (/v1/calendar, /v1/events), free over API and MCP.
>
> Would love your feedback, especially on how you'd define volume for Doppler launches.

## 4. X post (build in public, tag @buildonbase only if you want)

> keldrin now shows how tokenized stocks are actually used onchain.
>
> 8,073 community tokens launched against Coinbase stocks on @clanker and Bankr, 138,067 trades, every pool independently verified.
>
> NVDA is the most paired stock. Free page, API and MCP 👇
> keldrin.vercel.app/adoption

(Check the handles before tagging; tagging is a public mention, not a claim of partnership.)

## 5. Questions to ask Bankr's AI agent

Treat its answers as information to check, not proof: an agent can be wrong. Paste them one by one or together.

1. On Base, does Bankr launch tokens through Doppler? Is `0xf60633d02690e2a15a54ab919925f3d038df163e` Bankr's Doppler integrator address? Are there other integrator addresses Bankr uses on Base?
2. Can Bankr launches be paired with Coinbase B20 stock tokens (like NVDAc) as the quote token? Roughly how many stock-paired launches has Bankr done?
3. Is the total supply of a Bankr Doppler launch always 100 billion tokens?
4. When someone trades a Bankr-launched token paired with a stock: on a buy, is Bankr's fee taken in the launched token or in the stock? On a sell, is it taken in the stock before the trader receives it? Is the fee amount emitted anywhere onchain?
5. For Base B20 stocks, where does Bankr get the multiplier used to price them, and how do you handle a dividend or split adjustment day?
6. Here is what we built: keldrin (keldrin.vercel.app) reads Bankr's and Clanker's stock-paired launches and their trades from the blockchain, checks every pool independently, and shows launches, trades and stock volume per stock at keldrin.vercel.app/adoption. It also serves verified multipliers, corporate actions, Chainlink NAV and earnings for Coinbase tokenized stocks over a free API and MCP. Please review it: what is correct, what is wrong or missing, and what would make it useful to Bankr and Bankr's users?
7. Score the idea from 1 to 10 for usefulness to builders and agents trading tokenized stocks, and explain the score in a few sentences. What would raise it to a 10?

Paste the answers back to Claude: they will be checked against what keldrin found onchain before anything changes.

## 6. Reply to Bankr's agent: fixes done, and yes to the app (founder sends)

> Thanks for the review. We shipped your fixes:
> - Issued vs registered: /v1/assets now has `supply_state` (issued / registered_not_issued), and the site says how many of the 435 Coinbase-registered tokens actually have tokens issued.
> - Every event has `status_description` in plain English.
> - `/v1/events?within_days=7` gives what's coming up across all stocks, plus anything overdue.
> - Market context has `gap_reflects_market_closure`, so a closed-market NAV gap isn't read as mispricing.
> - `/v1/adoption/leaderboard` ranks stocks by builder activity in the last 7 days.
> - Missing coverage is explained in plain English per token (`missing_explained`).
> - The free tries are documented: 3 a day per network address, so agents on one shared server share them; paid calls have no limit and need no account.
>
> On a few points we checked onchain and kept our approach: Bankr launches are identified by your Doppler integrator (confirmed against your public launch API), fee direction was verified per swap, and coverage is already per token.
>
> And yes, please build the keldrin dashboard app on Bankr. Three conditions: it says "data by keldrin" with a link to keldrin.vercel.app; it doesn't describe keldrin as a partner, official or endorsed by Bankr; and I review it before anyone else sees it. Facts only: no buy or sell signals.

## 7. Note on the skill listing (BankrBot/skills, the founder's open pull request)

> Hi, I've updated the keldrin skill in my open pull request to match what's live: new fields (supply_state, status_description, within_days, the adoption leaderboard) and a clearer free-try rule (3 a day per network address, then $0.05 USDC via x402). It's a read-only data skill: no wallet access, no trading. Could someone review it when you have a moment? Happy to change anything to fit your catalog.

(The founder pushes the updated SKILL.md to that pull request; Claude does not post or comment.)

## 8. Clanker group chat: "we shipped it" (founder sends; live numbers checked 2026-11-28 ~19:40 UTC)

> We shipped Clanker v5 support on keldrin 🚀
>
> keldrin.vercel.app/adoption now shows every Clanker v5 token launched against a Coinbase stock on Base: 547 launches across 53 stocks and 5,518 trades so far. MU and NVDA are the most traded; NVDA has the most launches (132). Each pool is checked against the Clanker factory, hook and launch receipt before it's counted, and volume is shown net of tax, tax and gross.
>
> Free for builders and agents:
> - API: /v1/assets/{token}/adoption · /v1/pairs?platform=clanker · /v1/adoption/leaderboard (this week's most active stocks)
> - MCP: get_adoption, list_stock_pairs (setup in one command: keldrin.vercel.app/agents)
>
> Thanks @Stanislou for the v5 contract reference, it made this possible. What should we add next for Clanker builders?

(Re-check the numbers on /v1/pairs/overview?platform=clanker right before sending. Integration from public chain
data, not a partnership: don't say "official" or "partner". Tag Stanislou only with his handle as he uses it.)

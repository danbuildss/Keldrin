# keldrin demo script (Stocks Maxxing), about 2 minutes 30 seconds

Record on a weekday between 15:30 and 22:00 WAT (US market open). Outside those hours the "market session" check
reads `review`. That's correct behaviour, but it's easier to show `all_checks_passed` while the market is open.

Before recording, ask Claude to re-check the numbers that morning. Read only numbers shown live on screen.
Never say "partner", "guaranteed", "safe to trade" or "oracle". Nothing about the token.

Tabs to open before you start, in this order:
1. https://usekeldrin.co
2. https://usekeldrin.co/explorer?token=NVDAc
3. https://usekeldrin.co/verification
4. https://usekeldrin.co/adoption
5. https://usekeldrin.co/agents
6. A terminal with Node installed (for scene 4), or the screenshot Claude sends you that morning

---

## Scene 1. The problem (0:00–0:20) · Tab 1, homepage hero

**Say:**
"Hundreds of real stocks now exist as tokens on Base. Agents and apps are starting to use them. But when a stock pays
a dividend or splits, the token changes. If your app reads the wrong number, it acts on the wrong number.
keldrin is the verified record for tokenized stocks: every fact checked, with proof."

## Scene 2. One call before acting (0:20–0:50) · Tab 1, scroll to the live Asset Check

**Do:** run the Asset Check on NVDAc and let the checks load.

**Say:**
"This is Asset Check. One call, before an app or agent touches a token. Is it the real NVIDIA token? Is the official
Chainlink price fresh? Is the market open? Does the DEX price agree with the official price? Any dividend coming up?
Every line is pass, review or unknown, with evidence. And 'unknown' never means fine. keldrin never says a trade is safe.
It shows what was checked."

## Scene 3. Corporate actions with proof (0:50–1:15) · Tab 2, Explorer NVDAc

**Do:** point at the upcoming dividend and click the SEC link.

**Say:**
"Here's NVIDIA's upcoming dividend: the record date, the date it applies onchain, and the exact sentence from the SEC
filing. When it lands onchain, keldrin re-reads the chain and confirms it. Past ones show the transaction that
applied them."

## Scene 4. Wrong data is caught (1:15–1:45) · Tab 3 and the terminal (or the screenshot)

**Do:** type `npx keldrin verify-nav NVDAc` and press Enter. Wait for "match".
(If you can't use a terminal: show the screenshot Claude sends you, which has the same output.)

**Say:**
"Don't trust us: check us. Anyone can re-read every price we serve straight from the chain. All rounds match.
And when we feed keldrin wrong data on purpose, a number off by 1%, a dividend one block late, another stock's
contract, it's rejected. A separate checker, with its own code and its own data provider, has to confirm every
record before it's served."

**Do:** scroll /verification to "Wrong data is rejected: tested" and then "Limits, stated plainly".

**Say:** "And we publish our limits too."

## Scene 5. Real use on Base (1:45–2:10) · Tab 4, Adoption, then Tab 5, Agents

**Say (Adoption):**
"keldrin also tracks how these stocks are used onchain: verified launches and pools on Clanker, Bankr, BaseStonk,
Feel.cash and Sento."

**Say (Agents):**
"Agents connect over MCP in one line. And it's already in use: NAVigator shows keldrin's verified NAV and dividend
data in its app, with the SEC link."
(Only if NAVigator's post is still up and says the same. Check it before recording.)

## Scene 6. Close (2:10–2:30) · Tab 1

**Say:**
"keldrin: the verified record for tokenized stocks on Base. Research once. Verify independently. Serve many.
It's live now at usekeldrin.co."

---

## Shorter version (60 seconds)
Do scenes 1, 2, 4 and 6 only, about 15 seconds each.

## On the day
- Morning: Claude re-runs the fact sheet and the live checks and sends you the numbers and the screenshot for scene 4.
- Record scene by scene; you can cut between scenes.
- Submission text: docs/HACKATHON_SUBMISSION.md (numbers refreshed that morning).

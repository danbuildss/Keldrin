# Stocks Maxxing submission pack (phase 2; drafts for the founder, who submits)

Rewritten 2026-12-04. It replaces the 2026-11-28 draft, which had the old address, old counts and a private repo.
Rules re-read on 2026-12-04 from https://www.base.org/stocksmaxxing and https://www.base.org/stocksmaxxing/rules
(both HTTP 200). Re-read both on the day you submit: the page says the judging criteria "may change".

## 1. What the rules ask for (read 2026-12-04)

| Rule | keldrin |
|---|---|
| Deadline: 11:59 PM UTC, Sat 12 Dec 2026 | Aim for Thu 10 Dec |
| A public X post with a video demo (e.g. a Loom) explaining how it works, tagging @buildonbase | Founder records and posts (script in section 4) |
| The official Submission Form: X post link, track(s), other info | The page's only form is the "Apply Now" button (a Google Form). The rules call it the form "linked on the Quest Page"; confirm it is the submission form before filling it |
| Built on, or meaningfully integrating, Base | Base tokens, Chainlink feeds on Base, DEX pools on Base, x402 in USDC on Base |
| The form must clearly describe what was built during the Quest Period (5 Nov to 12 Dec) | All of it: the repository's first commit is 27 Nov 2026 |
| Projects that enable trading for US users are not eligible | keldrin enables no trading (read-only data). Whether a data product fits a track is the judges' call |
| One submission per track; one project in several tracks only if the Quest Page allows it (it does not say) | Enter one track |
| No misrepresenting a relationship with Base, partners, issuers or public companies; no manipulating traction metrics | No partnership claims. Usage is shown as requests and hashed addresses, internal tests are labelled |
| Judging criteria: "included on the Quest Page" | **Still not published** on either page (4 Dec). Weighted equally unless stated |
| Build-in-public award: $6,000, community vote; share the journey on X tagging @buildonbase | Voting rules are referenced but not published |
| Winners: 18+, not sanctioned, identity and tax forms, a wallet; prizes in USDC on Base | Founder's responsibility |

**Tracks (Base prize pools):** Agentic Stock Finance $20,000, "Build agents that research, earn or trade around
tokenized stocks in novel ways". Programmable Stock Markets $20,000, "net-new stock market primitives, e.g. …
market infrastructure". Meme and Community Economies $10,000. Partner launchpad prizes are separate and run under
each partner's own terms. keldrin indexes several of those launchpads read-only, but that implies no relationship.

**Track: Agentic Stock Finance** (founder's choice, 28 Nov). The demo therefore leads with an agent using keldrin.

## 2. Draft form answers (every number to be re-checked on the day)

**Project:** keldrin, the verified record for tokenized stocks on Base.

**One line:** Agents and apps get checked facts about tokenized stocks on Base (identity, official NAV with its
Chainlink round, corporate actions, verified DEX prices, how stocks are used on launch platforms), each with its
proof, or a clear "unknown".

**What it does:**
- **Asset Check:** one call that runs 10 documented checks before an agent acts on a tokenized stock: identity,
  issuance, official NAV feed and freshness, market session, verified DEX price, NAV/DEX gap, liquidity, corporate
  actions and multiplier. It never says a trade is safe. On 4 Dec it was hardened so missing, old or inconsistent
  data can never read as a pass. Every case is tested, and each test fails on the old code.
- **NAV history:** official Chainlink NAV history with the round id behind every point; anyone can re-read it
  onchain.
- **Corporate actions:** dividends, splits and multiplier changes for every token, matched to SEC filings and
  onchain events, including late and announced-but-undated actions.
- **Market context:** NAV freshness judged in NYSE trading time, DEX prices read at one block from independently
  verified pools, and NAV-based risk.
- **Adoption:** which stocks builders launch tokens against on Clanker v5, Bankr, BaseStonk, Feel.cash and Sento.
  Read from chain and checked by an independent verifier.
- **Verified before served:** a separate verifier, with no write access to records, re-reads everything through a
  second provider. "Unknown" is a valid answer.

**How agents use it:** a free REST API with no key; a remote MCP server (13 tools, listed in the official MCP
Registry as io.github.danbuildss/keldrin); a CLI (`npx keldrin`, v0.7.3) that re-checks served values against Base;
an agent guide at /skill.md; and a one-call snapshot or report at $0.05 USDC on Base through x402 (3 free a day).

**What was built during the Quest Period:** everything, from 27 Nov 2026 to submission. That is 372 commits and 102
merged pull requests (on 10 Dec) in a public repository (https://github.com/danbuildss/Keldrin), each phase independently
reviewed before release.

**Links:**
- Live: https://usekeldrin.co
- Explorer: https://usekeldrin.co/explorer
- Adoption: https://usekeldrin.co/adoption
- Docs: https://usekeldrin.co/docs
- Transparency: https://usekeldrin.co/transparency
- Agent guide: https://usekeldrin.co/skill.md
- Asset Check example: https://usekeldrin.co/v1/assets/0xb20000000000000000000078ee7ce2fE4908108C/check
- Code: https://github.com/danbuildss/Keldrin
- npm: https://www.npmjs.com/package/keldrin

**Say plainly:** 1 confirmed external integration (NAVigator, confirmed in writing by its founder on 7 Dec; its public
repo calls Asset Check, /v1/events and /v1/overview) and 0 external paying wallets so far (re-checked 10 Dec). The
3 x402 payments are our own tests. The Bankr app (bankr.bot/apps/keldrin-adoption) was built by the founder, so it
proves the API can power an app, not adoption. External usage is requests from hashed network addresses, not people.

## 3. Evidence list (generated from live data)

Generated with `node scripts/fact-sheet.mjs`. **Run it again on submission day and paste the new numbers**; a
number older than a day is not used.

Generated 2026-12-10T07:12:15.041Z from live public endpoints at https://usekeldrin.co. Re-run on the day; every line names its source.

keldrin is the verified record for tokenized stocks on Base: identity, official Chainlink NAV with round ids, corporate actions, verified DEX prices and pre-execution checks, through REST, MCP, CLI and x402. Read-only. Not advice, not a price oracle, not a trading agent.

## Coverage

Source: [/v1/stats](https://usekeldrin.co/v1/stats), as of 2026-12-10T07:12:10.741Z.

- Tokenized stocks tracked (Coinbase registry, identity-checked): 488
- Issued (supply above zero onchain): 236; registered but not issued: 252
- Official NAV feeds independently confirmed: 13 of 13
- NAV rounds indexed: 42,461 (2026-08-03 to 2026-12-09)
- Verified DEX pools: 791 across 83 tokens
- Confirmed corporate-action records: 15
- Research robot runs ok: 30 of 30, last finished 2026-12-09T21:28:21Z

## Usage (honest numbers)

- External API requests since 2026-11-29: 18,512 from about 1,323 hashed network addresses (an address is not a person); about 280 seen on 2 or more days
- x402 paid calls: 3 total, 0 external (internal tests: 3), counted onchain at 2026-12-09T21:50:56Z
- Confirmed external integrations: 1

## Corporate actions: applied on time?

- Applied onchain on the company's declared payable date: 7 ([/v1/events?status=verified_matched](https://usekeldrin.co/v1/events?status=verified_matched))
- Applied late: 1 ([/v1/events?status=late](https://usekeldrin.co/v1/events?status=late)): MRVLc payable 2026-10-29, applied 2026-11-06
- Applied and verified, no dated company declaration matched: 7 ([/v1/events?status=confirmed_onchain](https://usekeldrin.co/v1/events?status=confirmed_onchain))
- Expected in the next 30 days: 14 ([/v1/events?within_days=30](https://usekeldrin.co/v1/events?within_days=30))

## Official NAV right now

Source: [/v1/overview](https://usekeldrin.co/v1/overview), US session "closed" at 2026-12-10 02:12 New York.

- Feeds by freshness: expected_closed 13
- The NAV feeds update about 24/5 (Sunday 20:00 to Friday 20:00 ET), not only in the regular session (docs/research/SESSION_23_5.md).

## Stocks used as pair assets on launch platforms

Source: [/v1/adoption/leaderboard](https://usekeldrin.co/v1/adoption/leaderboard). Launches and swaps against a stock token; not a stock price and not a recommendation.

- NVDAc on Bankr: 4,441 launches, 40,089 swaps (7 days: 46)
- NVDAc on Feel.cash: 899 launches, 7,374 swaps (7 days: 64)
- AAPLc on Feel.cash: 784 launches, 39,285 swaps (7 days: 96)
- METAc on Bankr: 600 launches, 3,073 swaps (7 days: 0)
- GOOGLc on Bankr: 499 launches, 58,488 swaps (7 days: 7)

## Freshness

- Last research run 2026-12-09T21:28:21.241Z, outcome ok ([/health](https://usekeldrin.co/health))

Also show:
- **x402 transactions (internal tests, say so):** see /v1/stats `x402_payments.transactions`, each on basescan.org.
- **Published records re-verified (10 Dec, 07:14 UTC):** all 15 confirmed corporate-action records re-derived from
  Base by the independent verifier: 15/15 CONFIRMED.
- **Re-check it yourself:** `npx keldrin verify-nav NVDAc` and `npx keldrin verify-dex NVDAc`.
- **Verification audit (4 Dec):** an independent re-check of a sample of published records against primary sources.
  See docs/audit/VERIFICATION_AUDIT_2026-12-04.md once merged.

## 4. Demo video (Loom, about 90 s; record during US regular hours, 14:30 to 21:00 UTC on a weekday)

| Time | Screen | Say |
|---|---|---|
| 0–8 s | usekeldrin.co home | "keldrin: the verified record for tokenized stocks on Base, built for agents." |
| 8–35 s | Claude (or any MCP agent) with keldrin connected. Ask: "Before I act on NVDAc, run keldrin's asset check and tell me anything that isn't a pass." | "The agent calls check_asset: ten documented checks, each with evidence (the Chainlink round, the verified pool and block, the SEC filing). It reports what needs review and what is unknown. It never says 'safe to trade'." |
| 35–50 s | Ask: "Is a dividend coming, and was the last one applied on time?" | "Corporate actions are matched to SEC filings and the onchain multiplier change. Late ones are shown openly." |
| 50–62 s | Adoption page: NVDAc used as a pair asset | "Agents can also see how stocks are used onchain: launches and swaps against each stock on five launch platforms, each pool independently verified." |
| 62–75 s | Terminal: `npx keldrin verify-nav NVDAc` | "Don't trust us: one command re-reads our numbers from Base." |
| 75–90 s | Transparency page, then /skill.md | "Usage counted honestly, including what isn't there yet. Any agent can start from one file: usekeldrin.co/skill.md." |

Before recording, check that the Asset Check shows no unknown for NVDAc. The calendar change of 4 Dec makes the
corporate-action check unknown until the robot's next run.

## 5. Before submitting

- [ ] Re-read the rules page and look for judging criteria (Claude, on the day)
- [ ] Run `node scripts/fact-sheet.mjs`; update section 3 and the "say plainly" numbers (Claude)
- [ ] Production checks pass: status check and external tests (Claude)
- [ ] Confirm "Apply Now" is the submission form (founder)
- [ ] Record the video; post it on X tagging @buildonbase (founder)
- [ ] Submit the form with the X link and the track (founder)
- [ ] Record the submission in DECISIONS.md and HACKATHON.md (Claude, after the founder confirms)

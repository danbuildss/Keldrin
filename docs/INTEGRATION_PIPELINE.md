# Integration pipeline

Stages, in order: **identified → contacted → conversation → requirements known → testing the API → integrated (in production) → paying**. An entry moves only on evidence, such as a message, a test call in the logs, a commit or a payment.

| Builder | Use case (stated or assumed) | Stage | Evidence | Blocker / next step | Owner |
|---|---|---|---|---|---|
| Bankr (CD-002) | Index vaults holding B20 equities; swap routing; agent alerts | requirements known | Detailed field list and pricing view (docs/BUILDER_INTERVIEWS.md) | Founder sends the live API (`/v1/events`, `/llms.txt`) and asks them to test against GOOGLc Dec 14 / NVDAc Dec 23. x402 hosting offer to evaluate in Phase 5 | Founder |
| Hector (CD-001) | Unknown; Stocks Maxxing Telegram admin | conversation | Telegram reply; DM agreed | Ask what he builds and what he would integrate (CUSTOMER_DISCOVERY.md questions) | Founder |
| MAXXAGENT (CD-003) | Agent-picked baskets; would replace its NAV-history and session code | requirements known (agreed to test) | Written reply with 4 requirements | Ship nav/history (Phase 5) and market-context (Phase 6); send the test URL and docs | Claude builds; founder sends |
| Stanislou, Clanker ecosystem (CD-004/005) | Clanker builders launching tokens paired with stock tokens; wants v5 pools and wider coverage | **testing the API** (reported by him: NVDAc) | His messages relayed by the founder; we have no logs of his calls | Founder sends the reply and questions (docs/research/CLANKER_V5.md §5); stock-pair MVP awaits founder approval. Not a partner or integration | Founder sends; Claude builds after approval |
| SENTO (CD-009) | Token launches, possibly paired with tokenized stocks; asked to be included in keldrin Adoption | **interested, offered help** (their message, relayed by founder) | "Would love to have SENTO in there too…" + API docs link | Their docs are behind Cloudflare and block our servers; need contract addresses + readable docs (docs/research/SENTO.md §6). Founder approves scope before build. Not a partner | Founder asks; Claude builds after approval |
| **NAVigator (CD-011)** | Fair-value LP agent and Fair Swap for NVDAc, GOOGLc, SPCXc: verified NAV next to Hyperliquid, corporate-action alerts, Slipstream pools | **requirements known** (explicit request; proposed v1 this week) | Founder's message from Adrian; public repo read 2026-12-01 | Send docs/integrations/NAVIGATOR.md and its questions; build the Slipstream factory change after his answers; integrated once production calls carry `?client=navigator` | Founder (outreach), Claude (build) |
| BaseStonk (CD-010) | Launchpad data on keldrin Adoption | **integrated on keldrin's side** (their launches indexed and verified, PR #76) | Positive reply and API docs shared | Permission to name them; open questions in docs/research/BASESTONK.md | Founder |

Also named by the founder (2026-11-28): AUREN (contacted, awaiting a reply) and Maat (qualified prospect); no evidence recorded here yet.

Not yet contacted, all as hypotheses: the Stocks Maxxing partners (o1 Exchange, Stonks Exchange, BaseStonk, Hydrex, Sento, Feel.cash) and BStocks (no event data in its API). The founder decides on and sends every outreach message; Claude only drafts.

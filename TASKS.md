# Ordered backlog | updated 2026-11-27
| ID | Priority | Task | Status | Acceptance / dependency |
|---|---|---|---|---|
| T000 | P0 | Read workspace and confirm isolation | VERIFIED | Baseline commit 18eb2c0; secret scan clean; separate environment "Keldrin research" |
| T001 | P0 | Inspect Orric/Aeon, pin commits and licenses | VERIFIED | docs/REUSE_MATRIX.md (pinned SHAs, licenses, decisions) |
| T002 | P0 | Validate primary source access and rights | IN_PROGRESS (access VERIFIED; rights + SEC UA pending) | research/phase0/evidence/ledger.md. Remaining: SEC Archives UA (D2), Coinbase terms, Chainlink feed terms |
| T003 | P0 | Verify one B20 asset mapping | VERIFIED (token identity 435/435; share class pending) | GOOGLc / NVDAc registry + onchain match. Remaining: share-class evidence (SEC cover page or ADGM prospectus) |
| T004 | P0 | Fetch one historical or current official event | VERIFIED (13 real actions; BACKEND_PROOF.md) | Candidate: GOOGLc dividend e82812a6 ↔ Alphabet Q3 2026 dividend (PHASE0_PLAN.md §5) |
| T005 | P0 | Independent review and schema tests | VERIFIED (independent verifier; schema v0.2; 47 tests) | Phase 1 P1-06 |
| T006 | P0 | Build schema/store/migrations | VERIFIED locally (PGlite; Supabase in Phase 2) | Phase 1 subset P1-07; full in Phase 2 |
| T007 | P0 | Implement adapters and job state | IN_PROGRESS (adapters done; job leases/dead letter in Phase 2) | Phase 1 P1-03; job state in Phase 2 |
| T008 | P0 | Expand coverage to five approved assets | VERIFIED beyond scope (all 435 tokens; gold set pending) | Phase 2; needs log indexer + RPC decision (D9) |
| T009 | P0 | REST feed + sample consumer | VERIFIED locally (OpenAPI spec pending Phase 3) | Localhost subset in Phase 1 P1-08; full Phase 3 |
| T010 | P1 | Native Actions scheduling + health (Aeon pack later) | VERIFIED (Phase 4: GitHub Actions run #3 succeeded; BACKEND_PROOF.md) | Manual runs proven; separate credentials; founder enable |
| T011 | P1 | x402 one paid route | OPEN | Entitlement and cost approvals, testnet proof, replay/outage handling |
| T012 | P1 | Public evidence UI and docs | OPEN | Only after backend gate |
| T013 | P1 | Founder-led builder integrations / interviews | IN_PROGRESS (CD-001, CD-002; CUSTOMER_DISCOVERY.md) | Validates differentiation hypothesis |
| T014 | P1 | Demo and final submission | OPEN | Honest evidence, current rules, founder submits |
| T015 | P2 | MCP read-only adapter | OPEN | REST parity |
| T016 | P2 | Telegram and webhook delivery | OPEN | Demand validated |
| T017 | P3 | Additional market/sector analytics | OPEN | Separate licenses |
| T018 | P1 | Investigate multiplier anomalies SNDKc (8) and PMc (1.5588) | IN_PROGRESS (SNDKc = verified 8-for-1 split; PMc unexplained lead) | Needs log indexer; leads, not claims |
| T019 | P1 | Earnings calendar events (second event class) | PROPOSED (split into T020–T022) | After corporate actions (D5) |
| T020 | P0 | Earnings release events: detect 8-K item 2.02, exact filing time, link press release | BUILT 2026-11-28 (approved; /v1/assets/{c}/earnings, MCP get_earnings; migration 011 + grants 014 applied) | CD-001; SEC submissions (keyless); gold set of real releases; independent verifier |
| T021 | P0 (proposed) | Upcoming earnings dates, only when announced in a filing or release | PROPOSED | Unknown when not announced; no licensed calendars |
| T022 | P1 (proposed) | Headline results (revenue, EPS) quoted from release text; XBRL after 10-Q | PROPOSED | No interpretation; results vs expectations EXCLUDED (licensed consensus) |
| T023 | P0 (proposed) | Derived ex-dividend date (T+1 rule), labelled derived with the rule | PROPOSED | CD-001 implied; field `ex_date_basis` |
| T024 | P1 (proposed) | Dividend history endpoint per company | PROPOSED | SEC XBRL + 8-Ks |
| T025 | P1 (proposed) | `/v1/assets/{contract}/context`: Chainlink reference value + freshness | PROPOSED | Reference, not a price; market-hours caveat |
| T026 | P1 (proposed) | DEX liquidity/volume (own indexing or partner) and XBRL fundamentals | PROPOSED | Partner terms; sizeable |
| T027 | P2 | Token research (exploratory, no build) | OPEN (research only) | private repo; legal advice; founder approval before anything |

Phase 1 (approved 2026-11-27, re-sequenced): DONE locally, see BACKEND_PROOF.md. Proposed Phase 2 (needs approval):

| ID | Priority | Task | Acceptance / dependency |
|---|---|---|---|
| P2-01 | P0 | SEC company-event adapter: declared dividends/splits with record/pay dates (needs D2) + leading calendar | Gold set of 10+ real events |
| P2-02 | P0 | Log-capable RPC indexer for notice-only announcements (needs D9) | Coverage vs bisection compared |
| P2-03 | P0 | Supabase project + RLS + read-only API role | Migrations replayed; rollback test |
| P2-04 | P1 | Serve reconciliations via API; OpenAPI 3.1 spec | Consumer validates both |
| P2-05 | P1 | Pin GitHub Actions SHAs; manual-dispatch research workflow | No secrets in logs |
| P2-06 | P1 | Earnings dates (second event class) | After P2-01 |

Status vocabulary: OPEN, PROPOSED, APPROVED, IN_PROGRESS, BLOCKED, VERIFIED. VERIFIED requires reproducible evidence linked in BACKEND_PROOF.md or FINDINGS_INDEX.md. Do not silently promote tasks. Work on one approved phase at a time.

Phase 2 (2026-11-27): DONE — gate passed (BACKEND_PROOF.md). P2-01 SEC calendar VERIFIED; P2-02 Alchemy indexer VERIFIED; P2-03 Supabase VERIFIED; P2-04 reconciliations + OpenAPI VERIFIED; P2-05 pinned Actions + manual workflow VERIFIED; P2-06 earnings dates OPEN (deferred). Gold set: template ready, annotation OPEN (founder).
| T028 | P1 (proposed) | SKILL.md at /skill.md (agent guide, as in Breakra) | PROPOSED | docs/BREAKRA_STUDY.md lesson 4 |
| T029 | P1 (proposed) | Remote read-only MCP endpoint /mcp + MCP Registry listing | PROPOSED | Replaces the T015 shape; founder submits listings |
| T030 | P1 (proposed) | Public self-verification of records | PROPOSED | Lesson 6 |
| T031 | P1 | Decide the x402 host (Bankr x402 Cloud vs Vercel + facilitator) | OPEN (research) | Does Bankr support secrets? Phase 5 |
| T032 | P0 (proposed) | NAV history indexer + `…/nav/history` (NVDAc first, then 14 feeds) — first MAXXAGENT test milestone | BUILT (Phase 5; verified locally; switched off pending the rights decision) | docs/research/FEASIBILITY_CD003.md; Chainlink rights decision |
| T033 | P0 | Per-asset `…/corporate-actions` route | BUILT (Phase 6; not deployed) | Existing verified data |
| T034 | P1 (proposed) | `…/risk` NAV-based volatility and drawdown | BUILT 2026-11-28 (/v1/assets/{c}/risk + MCP get_risk; method risk-1; full windows only) | docs/research/RISK_METHODOLOGY.md |
| T035 | P0 | `…/market-context` + sessions calendar — first MAXXAGENT test milestone | BUILT (Phase 6; not deployed) | docs/research/MARKET_SESSIONS.md |
| T036 | P1 (proposed) | `…/transfer-policy` snapshot | PROPOSED | docs/research/B20_POLICIES.md |
| T037 | P0 | DEX price + depth + NAV gap (Phase 8) | BUILT + independently reviewed (not deployed) | BACKEND_PROOF Phase 8 |
| T038 | P0 | Developer testing package (docs/developers/*, real examples) | BUILT (examples from the local verified store; re-capture from production after deploy) | docs/PLAN_DEVELOPER_RELEASE.md |
| T039 | P1 (proposed) | Edge rate limit (Vercel Firewall) + documented limits | PROPOSED | Founder sets the rule |
| T041 | P0 | Remote MCP server /mcp (Phase 9) | LIVE: 8 tools, externally tested 2026-11-28 | BACKEND_PROOF Phase 9 |
| T042 | P0 | CLI npx keldrin (Phase 10) | DONE: keldrin@0.6.0 published by the founder 2026-11-27 | npm/README.md |
| T043 | P0 | x402 paid API (Phase 11) | LIVE: Bankr snapshot/report $0.05, origin forwards, 3 free tries; paid tx 0x5c3665fc…ab05 | bankr/README.md |
| T044 | P1 | Open-source the product: new public repo with code, tests, developer docs and a license; this repo stays private | DEFERRED by the founder (2026-11-27): build and prove the product first | Founder, 2026-11-27 |
| T045 | P0 | Phase 13 launch readiness | IN PROGRESS: agent guide, review fixes, external tests 30/30, paid tx, MAXXAGENT package, listings prep, ops audit, launch report done; founder actions open (docs/LAUNCH_REPORT.md §9) | docs/LAUNCH_REPORT.md |
| T046 | P1 | Bankr snapshot 1.0.1 redeploy | DONE 2026-11-28 (Bankr version 2; terms re-checked) | bankr/x402/keldrin-snapshot |
| T047 | P1 | Publish CLI 0.7.0 | DONE (founder; 0.7.0, then 0.7.1 on 2026-11-28) |
| T056 | P1 | Publish CLI 0.7.1 + MCP Registry 0.7.1 + Bankr descriptions | DONE (CLI 0.7.1 published, Bankr descriptions updated, MCP Registry 0.7.1 active, 2026-11-28) | npm/ |
| T048 | P0 | Public Explorer + API Playground + Transparency (/v1/stats, /v1/overview) | BUILT 2026-11-28 (approved); awaiting merge + outside test | docs/PUBLIC_PRODUCT_EXPERIENCE.md |
| T049 | P1 | Status history (status_checks) + Status page + incident log + watchdog; verified events feed | BUILT 2026-12-15 (founder: "I approve all"): /v1/status/history, /status, docs/incidents (log + template), watchdog.yml; awaiting merge. Verified events feed not built | docs/PUBLIC_PRODUCT_EXPERIENCE.md |
| T050 | P1 | Vercel Web Analytics (same-origin script) | DONE (founder enabled Vercel Analytics 2026-11-28); PR #22 closed 2026-11-28 | public/index.html |
| T051 | P1 | BankrBot/skills PR | OPEN at BankrBot/skills#879 (founder opened 2026-11-28; awaiting Bankr review) |
| T052 | P1 | README in Breakra's style | DONE (old workspace note moved to docs/WORKSPACE.md) |
| T053 | P1 | Review fixes for public pages (#26 follow-up) | DONE (#27 merged) | BACKEND_PROOF.md |
| T040 | P1 | Separate verifier database role (nav_reviews / reviews not writable by the indexer) | BUILT 2026-11-28: role keldrin_verifier (migration supabase/016 applied; NOLOGIN), robot uses KELDRIN_VERIFIER_URL when set. Founder: set password + add GitHub secret. Then step 2: revoke writer INSERT on review tables | Independent review 2026-11-27 finding 6 |
| T054 | P1 | x402 payment count on /transparency | BUILT 2026-11-28: robot step payments-index + tables x402_payments/x402_payment_scans (applied to Supabase); first stored count after merge and the next robot run | src/api/stats.ts |
| T055 | P1 | Launch kit: thread, video script, form text | DRAFTED (docs/LAUNCH_KIT.md); founder posts | docs/LAUNCH_KIT.md |
| T057 | P0 | Coverage level + capabilities per token (ROADMAP 1.3) | BUILT 2026-11-28 (/v1/assets, MCP list_assets, Explorer) | src/api/coverage.ts |
| T058 | P0 | Privacy and terms page (ROADMAP 1.1) | DONE: live at /legal, text approved by the founder 2026-11-28 | public/legal.html |
| T059 | P1 | Phase 3 outreach and build-in-public drafts | DRAFTED 2026-11-28 (docs/outreach/PHASE3_DRAFTS.md); founder sends |
| T060 | P1 | Reliable robot schedule via cron-job.org | DONE 2026-11-28: founder created the key and both jobs (test runs 204); GitHub schedules removed; warm-up job dropped (founder prefers no short intervals) |
| T061 | P1 | Link preview image (og:image, Twitter card) on every page | BUILT 2026-11-28 (public/og.png 1200x630) |
| T062 | P0 | Clanker v5 feasibility (CD-004/005) | RESEARCH DONE 2026-11-28 (docs/research/CLANKER_V5.md); nothing built | Founder decides on MVP |
| T063 | P0 | Asset coverage audit: why 13/435 | RESEARCH DONE 2026-11-28 (docs/research/ASSET_COVERAGE_AUDIT.md) | Founder decides on fixes |
| T064 | P0 | Stock-pair intelligence MVP: v5 launch + swap indexer, independent pool verifier, `/v1/assets/{c}/adoption`, `/v1/pairs`, `/v1/pairs/overview`, MCP tool, Explorer section | BUILT 2026-11-28 (approved); independently reviewed, review fixes done; awaiting migration 013/017 on Supabase, merge and the first robot run | docs/ECOSYSTEM_INTEGRATIONS.md |
| T065 | P1 | Coverage `reason` per missing capability in `/v1/assets` and Explorer; DEX discovery for non-NAV stocks | BUILT 2026-11-28 (approved), with the BRK.B fix | docs/research/ASSET_COVERAGE_AUDIT.md |
| T066 | P1 | Launch videos B and A | WAITING (after the Clanker work; ideas in docs/launch-video/IDEAS.md) | Founder |
| T067 | P0 | Bankr adapter (Doppler, Bankr integrator) with Clanker/Bankr labels | BUILT 2026-11-28, verified locally on the real chain; awaiting merge + robot backfill | docs/research/BANKR.md |
| T068 | P0 | Faster robot (batched inserts, incremental SEC reads, skip unchanged checks) | DONE: run 45+ min → 23 min | PR #39 |
| T069 | P1 | Checker on its own login; writer can't add reviews | DONE 2026-11-28 (supabase/018 applied, checked) | |
| T070 | P0 | Launch refinements: X, attribution, /docs, /contact, coverage labels, mobile | BUILT 2026-11-28; production audit after merge | |
| T071 | P0 | Bankr agent review fixes (supply_state, status_description, within_days, leaderboard, closure flag, free-try docs) | BUILT 2026-11-28; issued count appears after the next robot run | Founder approved |
| T072 | P2 | Bankr builds a keldrin dashboard app on Bankr | WAITING on Bankr; founder reviews before public | §6 drafts |
| T073 | P0 | Landing page problem section (CD-006) | BUILT; PR #42 | |
| T074 | P0 | Agent integration visibility: /agents, quickstart paths, MCP demo, single-line MCP replies (CD-007) | BUILT 2026-11-28 | |
| T075 | P2 | Publish keldrin CLI 0.7.2 to npm (stdio re-serialise fix) | WAITING: founder approval to publish | |
| T076 | P1 | Bankr app on keldrin's API (bankr.bot/apps/keldrin-adoption) | LIVE 2026-11-28; reviewed by founder | CD-008 |
| T077 | P1 | Audit follow-ups: free-try reserve-first, overview cache key (Vercel preview), writer review grants, role tests in CI | OPEN | docs/audit |
| T078 | P0 | Strategy v2 Phase 1: traction corrections, reserve-first free tries, overview cache key, verifier login for corporate-action reviews (step 1; step 2 revoke after a robot run), role tests, small fixes | BUILT 2026-11-29 | docs/STRATEGY_V2.md |
| T079 | P0 | Strategy v2 Phases 2–7 (onboarding, usage measurement, Asset Check, weekly dataset, SENTO, demo) | APPROVED, queued | docs/STRATEGY_V2.md |
| T080 | P0 | Phase 3 usage measurement: request log, public aggregates, private /usage, privacy page | BUILT 2026-11-29; founder sets KELDRIN_ADMIN_TOKEN | docs/research/ADOPTION_METRICS.md |
| T081 | P0 | Phase 4 Asset Check: REST + MCP check_asset, docs, OpenAPI, skill.md, tests | BUILT 2026-11-29 | docs/research/ASSET_CHECK.md |
| T082 | P0 | Phase 5 weekly dataset (robot step, storage, /research routes, docs) | BUILT 2026-11-29; first edition on next robot run | docs/research/WEEKLY_INTELLIGENCE_REPORT.md |
| T083 | P0 | Stock ID: Genesis Edition (generator, cards, share pages, holder index + daily update, counters) | BUILT 2026-11-29; launch after founder check | DECISIONS 2026-11-29 |
| T084 | P0 | Stock ID landing page redesign: standalone campaign microsite (own header/footer, hero, identity collection, reveal overlay, Genesis snapshot, methodology for Base 100k vs keldrin count), campaign OG image /stockid/og.png, Pioneer = first 7 days | BUILT 2026-11-29; founder to review PR | founder brief 2026-11-29 |
| T085 | P1 | Stock ID public stats page /stockid/stats: tiles (revealed, page views, share clicks, downloads, visitors), cards-revealed chart (24 h / 30 d), identities breakdown; stockid_series() (migration 023 + grants 029, applied) | BUILT 2026-11-29; founder to merge PR | founder approval 2026-11-29 (public) |
| T086 | P1 | Main site redesign (lessons from Stock ID): step 1 homepage (live Try-it Asset Check reveal, live counts, three doors, folded proof, coverage colours, closing portal, footer glow); step 2 shareable stock cards; step 3 coverage colours on Explorer/stock pages; step 4 phone pass + independent review | STEPS 1-3 MERGED (#61, #62, #63); STEP 4 BUILT 2026-11-29 (phone pass + independent review fixes) | founder approval 2026-11-29 |
| T087 | P1 | Launch partners on Adoption: Feel.cash (Doppler integrator), Sento; o1 Exchange built but OFF (founder, 2026-12-04: "not add O1 yet"), Sento (bonding curve); independent verifiers; o1 hook fees (net/fee/gross) after review; Sento quote parsing and Feel.cash `fee1` check hardened | BUILT 2026-12-04; founder to merge PR | founder: "approve the launchpad adapters" (2026-12-01); Hydropump and Stonks Exchange await links |
| T088 | P1 | Adoption speed before the o1 merge: robot refreshes table statistics and computes per-pool totals once per run (migration 029, `platforms-totals`); API uses them only at the exact verified point, else the live sum. Checker loophole: robot login can no longer add corporate-action reviews (035) | BUILT 2026-12-04; founder runs the one Supabase SQL step, then merges | founder: "phase one to phase three" incl. "check out loopholes" (2026-12-04) |
| T089 | P1 | Helpful errors: a ticker in an address slot gets its contract address and the corrected URL (ambiguous tickers are never guessed); a docs {contract} placeholder says to fill it in; guessed MCP paths (/sse, /api/mcp, /mcp/v1, …) get WRONG_MCP_PATH with the real endpoint; private log records unknown paths only by kind (MCP path, scanner probe, docs placeholder, /v1/<word>, other) | BUILT 2026-12-04 | founder: "error breakdown ... I don't want us to have any issues" (2026-12-04) |
| T090 | P1 | Asset Check fail-closed: a fixture token that passes every check, broken one thing at a time (38 tests). Two independent reviews found 11 ways it could still pass with bad data (no/old calendar, unreviewed or undated corporate actions, old NAV review, feed decimals, old identity, stale multiplier, missing thin flag, gap outside the calendar, calendar run that skipped issuer announcements or stopped halfway → completion marker in runs); all fixed, each test failed before the fix. 42 tokens with an issuer-announced undated action now show review_required | BUILT 2026-12-04 | founder: "merged, start the Asset Check tests" (2026-12-04), phase 1 |
| T091 | P2 | Public /roadmap (four columns + changelog from one data file, also served as /roadmap.json) and public /analytics (every metric with definition, source, last updated and how to verify; invariants; "not yet measured" where nothing is measured). Spec received 2026-12-04; part of phase 3 | BUILT 2026-12-04 (in review): /analytics, /roadmap, GET /v1/analytics, public/roadmap.json, menu, /transparency link; no token section before launch | founder decisions 2026-12-04 (DECISIONS.md) |
| T092 | P1 | 23/5 readiness: public facts (expected Sun 6 Dec 21:00 ET, pending SIP readiness); keldrin's own NAV rounds show the feeds already update about 24/5 (Sun 20:00 to Fri 20:00 ET) with new values; wording that said the NAV is held whenever the market is closed corrected everywhere; Monday observation query ready (docs/research/SESSION_23_5.md). Proposals (not built): extended-hours staleness rhythm, `extended_session` field | BUILT 2026-12-04; observation Mon 7 Dec | founder: phase 1 "23/5 readiness check" (2026-12-04) |
| T093 | P1 | Stocks Maxxing pack rewritten from live data (rules re-read 4 Dec; form answers; evidence list from `scripts/fact-sheet.mjs`; 90 s demo script) | BUILT 2026-12-04; re-run the fact sheet on submission day | founder: "Stock maxi pack … evidence list from live data" (2026-12-04) |
| T094 | P1 | SEC declarations scanned for every issued token (calendar scope), reusing stored CIKs; ~3 s per token | BUILT 2026-12-04 | founder: option c (2026-12-04) |
| T095 | P1 | Independent verification audit: a sample of published records re-checked against primary sources. 0 onchain mismatches; SEC side blocked (needs an approved contact); follow-ups in the report | DONE 2026-12-04 | founder: "verification audits, do that as well" (2026-12-04) |
| T096 | P1 | Amount check on applied cash dividends: does the multiplier change fit the declared dividend at the NAV just before the adjustment? `amount_check` on /v1/events, warning + confidence cap when it does not; `verified_matched` documented as a timing match | BUILT + REVIEWED 2026-12-04; band widened to [0.25, 2] after calibration (measured events 0.50–0.66), only CONFIRMED feeds and official rounds ≤ 4 days old | founder 2026-12-04 |
| T097 | P1 | Daily data-integrity checks in the 6-hourly status checker; results stored in `status_checks` (030 + supabase/036) for public uptime; issued-count jump check | BUILT + REVIEWED 2026-12-04; store runs in a separate job; founder SQL step pending; dedicated status login = founder decision | founder 2026-12-04 |
| T098 | P1 | Weekly independent verification workflow: verify-nav/verify-dex on 3 rotating stocks, SEC quoted clauses re-checked with SEC_USER_AGENT, roadmap proof links | BUILT + REVIEWED 2026-12-04; first run Monday 7 Dec 06:17 UTC or by hand | founder 2026-12-04 |
| T099 | P1 | `extended_session` label + `overnight_session.status`; extended-hours NAV staleness (`staleness.extended`, Asset Check `nav_stale_extended_hours`); `session` and `staleness.state` unchanged | BUILT + REVIEWED 2026-12-04 (longest-gap term capped at 16 h); rhythm measured from the robot's next run; set `confirmed_live` only after a primary-source check | founder: "yes to both" (2026-12-04) |
| T108 | P1 | Aero's newer Slipstream factory (0x9cb2…7a76) in DEX discovery and the pool verifier | BUILT 2026-12-15 (founder: "I approve all", step 2): both factories asked; verifier checks pool.factory() against the two pinned ones and the swap hook against Aero's published fee hook; live fee() + 1% rule in the price reader; 8 stocks get CONFIRMED USDC pools in a chain dry run; reviewed; awaiting merge | FINDINGS_INDEX dex-aero-slipstream-operator-2026-12-15 |
| T100 | P0 | Verification week P0: robot fix (#92), independent provider for the corporate-action checker (fails closed on a shared host), "bad data is rejected" suite, robot-outage and confirmed-drop alerts | BUILT 2026-12-07 (in review); live 13/13 CONFIRMED with distinct hosts | DECISIONS.md 2026-12-07 |
| T101 | P1 | /verification methodology page, `scripts/demo-wrong-data.ts` live demo, verification graphic content | BUILT 2026-12-07 (page + demo in review; graphic content sent to founder, designer makes the visual) | DECISIONS.md 2026-12-07 |
| T102 | P1 | Usage fixes: faster pairs/leaderboard/overview, MCP leads to check_asset, 5xx and 404 breakdown | BUILT 2026-12-07 (in review); breakdown query with founder | DECISIONS.md 2026-12-07 |
| T103 | P2 | Second Aerodrome Slipstream factory (0x9CB2…7a76) in /dex, requested by NAVigator; verify factory and fee hook onchain first | PLANNED after the Stocks Maxxing submission (founder 2026-12-07) | NAVigator message 2026-12-07 |
| T104 | P3 | Split "(not found: other)" into a few more labels (browser icons, robots.txt, bots), still without storing path text | PLANNED after the Stocks Maxxing submission (founder 2026-12-07) | STATUS.md error breakdown 2026-12-07 |
| T105 | P2 | Stock ID verified discovery and onboarding: "Explore your first stock" panel (5-8 stocks that pass identity, NAV, DEX pool, liquidity and freshness checks), outbound links to Base App and Bankr only, panel and click analytics. Free, no wallet connection, no custody, no execution, no recommendations, no affiliate fees, no token promotion | PROPOSED (founder brief 2026-12-07): feasibility study after the Stocks Maxxing submission (deep links, eligibility, privacy of conversion metric, cost), then a proposal for approval. Nothing built | founder brief 2026-12-07 |
| T106 | P1 | Dark mode on every page: follows the visitor's system setting, with a toggle; same layout and brand blue; screenshots for founder approval first (asked for by a builder in the Stocks Maxxing group) | APPROVED 2026-12-08, first item after the Stocks Maxxing submission (founder: "put dark mode first after submission") | Claude |
| T107 | P1 | Agentic Market: own x402 routes on usekeldrin.co (CDP facilitator, Bazaar discovery): /x402/snapshot, /x402/report ($0.05); /x402/check, /x402/events, /x402/market-context, /x402/dex, /x402/adoption ($0.001); direct payments counted; internal vs external split | MERGED 2026-12-11 (PR #109), live but switched off; payout 0x0AC6…9726 confirmed. Founder next: CDP key in Vercel, KELDRIN_INTERNAL_WALLETS, merge, validate, one paid call per route (AGENTIC_MARKET.md) | DECISIONS.md 2026-12-11 |
| T109 | P1 | Founder inbox: private /admin page behind the admin key; shows unpublished report editions (preview links, title options, the words to approve), the latest status run, partner campaign totals (counts only; stockid_campaign_summary(), migration 033 + supabase/039) and 7-day usage. Show-only, no publish button | BUILT 2026-12-15, awaiting review and merge; founder then runs the one SQL step (033 + 039) for campaign totals | DECISIONS.md 2026-12-15 |
| T110 | P1 | Private notes on /admin: to-do list kept by Claude, growth lists and copy-ready messages, strategy notes, read live from the private notes repository (read-only key in Vercel env) behind the admin key | BUILT 2026-12-15, awaiting review and merge; founder then adds KELDRIN_NOTES_REPO and KELDRIN_NOTES_TOKEN in Vercel | DECISIONS.md 2026-12-15 |
| T111 | P0 | Issuance freshness: 15-minute issuance watch + issuance_events log, Asset Check live supply re-read, /health data age and degraded rule, status check and watchdog alarms, founder inbox "new on Base (48 h)", GET /v1/issuance/events | DONE 2026-12-18: merged (#131), SQL applied, first watch run ok | DECISIONS.md 2026-12-18 |
| T112 | P1 | Source comparison log: Coinbase list vs chain vs Chainlink verified NAV vs keldrin's own records every 15 min (inside the issuance watch); append-only source_disagreements (opened/ended); GET /v1/comparisons; inbox "Sources disagree (48 h)"; /health freshness.comparison + watchdog | BUILT 2026-12-18, awaiting review and merge; founder applies the SQL first | DECISIONS.md 2026-12-18 |
| T113 | P1 | Faster Asset Check (founder: "Approve speed plan"): DEX and NAV reads side by side in market context, calendar/coverage/market reads in parallel, one-token coverage instead of the all-token map, Server-Timing header per step. No change to any answer. | BUILT 2026-12-18, awaiting review and merge; production bench after deploy | src/api/assetCheck.ts, src/api/marketContext.ts, src/api/coverage.ts |
| T114 | P1 | Asset Check speed step 2 (founder: "Approve speed plan 2"): Vercel function region set to fra1, next to the database (Supabase eu-central-1, confirmed by the founder 18 Dec). Was iad1 (Washington): every DB read crossed the Atlantic (~93 ms). | BUILT 2026-12-18, awaiting merge; bench after deploy | vercel.json |

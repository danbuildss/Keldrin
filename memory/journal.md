# Session journal (append-only)
2026-11-27 — Build kit v0.2 prepared. No implementation or live source testing claimed. Founder application submitted; next phase is read-only audit and plan. Add future dated entries using templates/SESSION.md.

2026-11-27 — Phase 0 research session (Claude).
- Scope: Phase 0 read-only research as instructed by the founder; no production features.
- Commit: baseline 18eb2c0, then the Phase 0 docs commit.
- Sources: see research/phase0/evidence/ledger.md (retrieval 07:07–07:25 UTC).
- Created a separate "Keldrin research" environment (host allowlist) with founder approval.
- Inspected Aeon d6c66c0, orric-aeon 449479e and breakra-research 3a3760f read-only.
- Reproduced the GOOGLc dividend action from Base. Found SEC XBRL $0.22 Q3 2026 dividend. Confirmed BStocks has no event data.
- Failures: SEC Archives 403 (UA); public RPC log-scan limit; Blockscout 403; Node fetch needed NODE_USE_ENV_PROXY=1.
- Review: none yet. Costs: $0 spent.
- Decisions needed: D1–D9 in PHASE0_PLAN.md §13.
- Next: founder approval, then Phase 1.

2026-11-27 (later) — Founder asked to apply garrytan/gstack (306ff23, MIT). Read, not installed (setup edits ~/.claude and CLAUDE.md, adds hooks/telemetry). Applied office-hours, plan-eng-review and plan-devex-review by hand → docs/GSTACK_REVIEW.md. Main result: no real user outcome yet; recommend re-sequencing so Phase 1 ships a keyless corporate-action feed for all tokens, with GOOGLc↔SEC as the deep proof; founder to contact 3 named builders. Proposal only; not approved.

2026-11-27 — Phase 1 session (Claude). Approved scope: re-sequenced Phase 1 (founder: "I approve the new order, start Phase 1"; later "keep going, finish Phase 1 and give me the PR too").
- Built: registry/identity, multiplier bisection discovery, evidence + records (schema v0.2), independent verifier, PGlite store (append-only), read-only API, sample consumer, GOOGLc↔SEC reconciliation.
- Evidence: research/phase1/runs (3 controlled runs ok; 13/13 CONFIRMED each; idempotent). Tests 47/47.
- Failures found and fixed: public RPC refuses eth_getLogs (redesigned discovery); jsonb key reordering broke idempotency (fixed + regression test); reconciliation called missing data "inconsistent" (fixed: unknown); 10 code-review findings (fixed).
- Costs: $0 spent. Decisions needed: D2, D9, default branch, Phase 2 approval.

2026-11-27 — Phase 2 session part 2 (Claude). Approved: "approve Phase 2"; SEC contact provided by founder; Alchemy chosen; PR #1 merged by founder; Phase 2 is PR #2.
- Built: SEC CIK resolution (efts + submissions), declaration candidates, deterministic dividend declaration extraction from filing text, generalised reconciliation, leading calendar (/v1/calendar), company_context, OpenAPI, pinned Actions, RPC URL redaction.
- Results: 13/13 reconciliations CONFIRMED; 9 dated declarations; 8/9 adjusted on payable date; MRVLc 8 days late; upcoming GOOGLc 2026-12-14 and NVDAc 2026-12-23. Tests 68/68.
- Blocked: Alchemy key (network secret must be added by founder; secure form tool unavailable), Supabase project.

2026-11-27 — Phase 2 completed (Claude). Founder: "keep going and finish Phase 2". Keys added by founder (Alchemy, Supabase). Built Alchemy indexer, Supabase schema/hardening/primary store, issuer-announced calendar, not-applicable rule. Gate: 3/3 runs passed against Supabase (research/phase2/runs). Bugs fixed: revision divergence on sync; SQL literal corruption. Costs: Alchemy and Supabase free-tier usage only; $0 billed to my knowledge (not verified on the providers' dashboards).

2026-11-27 — Customer Discovery 001 (Claude). Founder decisions recorded: production API, data rights handled, Vercel Pro, x402 later. Created CUSTOMER_DISCOVERY.md (CD-001 Hector, prospect only; CD-002 Bankr), DEMAND_MATRIX, INTEGRATION_PIPELINE, TOKEN_RESEARCH. Proposed (not approved) T020–T026; token kept exploratory. Nothing built.

2026-11-27 — Phase 4 approved ("approve Phase 4 and watch the PR"). Built the keldrin_writer role (live, NOLOGIN), the pg writer adapter, the 6-hourly schedule and a real-Postgres test; full pipeline proven as the writer role locally. Founder asked to study Breakra: read danbuildss/breakra@1ebe6a5 (read only) → docs/BREAKRA_STUDY.md. Key lessons: free usage before x402 (Breakra had 0 external payers by day 7); Bankr x402 Cloud hosts one dependency-free file, so a DB-backed route needs a different design; SKILL.md and a cheap MCP.

2026-11-27 — Phase 4 live. Founder did the setup step by step (writer password, environment secrets, variables). Run #1 skipped (on-switch added as a secret, not a variable); run #2 failed (I had dropped BASE_RPC_BEARER; fixed in PR #11); run #3 succeeded in 8m51s and the live API showed it right away. Lesson: the founder is not technical; give one step per message, with exact clicks, and explain the why in plain words.

2026-11-27 — CD-003 MAXXAGENT research. Read their MIT repo (995c4a2), the Base B20/Denim posts, BaseHub's Coinbase API reference and the Chainlink historical-data docs; measured all 14 NAV feeds onchain (36k rounds since 2026-08-03). Wrote the feasibility report and 5 research docs. The web-fetch helper couldn't resolve allowlisted hosts; curl from the session worked. maxxagent.xyz isn't on the allowlist. Nothing built; awaiting the founder's choice of plan.

2026-11-27 — CD-003 follow-up: MAXXAGENT agreed to test. Reviewed the implementation vs their 4 requirements (no restart needed); wrote PLAN_DEVELOPER_RELEASE.md with acceptance criteria, developer docs (live vs planned) and a partner page. Nothing built.

2026-11-27 — Phase 5 built: NAV indexer, independent verifier, session calendar, /nav/history (off by default). 13/13 feeds CONFIRMED locally (36,375 rounds). Fixed 7 of 8 review findings; the independent-context review is still owed.

2026-11-27 — Phases 8–10. Phase 8 independent review found a blocker (depth estimates from liquidity math can be inflated without real backing); fixed by capping depth with balanceOf and requiring corroboration for Uniswap v4 pools, plus 7 smaller fixes. Re-ran discovery and the verifier on live Base: 416 pools, 13/13 CONFIRMED. With honest depths, AAPLc's main market moved from a deep but uncorroborated v4 pool to a v3 pool. Phase 10 CLI tested offline (help, symbols, withheld gap, verify-nav match/mismatch exit codes, MCP bridge). Lesson: a "deepest pool" rule needs a depth number that can't be faked.

2026-11-28 — Phase 13 launch readiness. Independent launch review (resumed after a usage limit) found no auth bypass; fixed the fail-open free-try counter, a public-salt fallback, overclaiming provenance wording and docs mismatches. While building the MAXXAGENT package found that NAV history reported pre-coverage days as "missing" (fixed) and that server.json broke the MCP Registry's 100-character limit (fixed + test). External tests 30/30 on production; a real paid x402 call through our own origin settled (tx found onchain, since Bankr's reply gave no hash). Paybox refused a session payment (no agent signer): nothing spent. Lesson: check every outside requirement (schemas, limits, rules pages) against the source, not memory; and look up hashes onchain rather than trusting a summary.

2026-11-28 — #26 merged before its independent review finished; the review found 7 fixes (no blockers), done in a follow-up. Production showed the payment count unavailable (public RPC throttling) and cached as success. Lesson: a fallback that returns 200 must not be cached like a real answer; and finish review before asking for a merge, saying so clearly.

2026-11-28 — Roadmap approved; Phase 1 built: risk endpoint, coverage levels, robot-stored payment count, privacy/terms. Competitor and issuer research changed the plan: the onchain adoption layer is free elsewhere (StocksOnChain, Pegproof), so keldrin doubles down on NAV history plus corporate-action reconciliation, with Robinhood then Ondo as the next issuers. Lesson: read competitors' live machine files before prioritising; my first P0 (supply/mint-burn) would have rebuilt a free product.

2026-11-28 — CD-004/005 (Stanislou, Clanker ecosystem) research: Clanker v5, coverage audit, stock-pair intelligence. Nothing built. Lesson: check token decimals before computing volume (stock tokens are 8 decimals), and never assume block time (Base is 0.2 s now).

2026-11-28 — Built the Clanker v5 stock-pair integration and the coverage fixes. Lesson: the independent review caught that Clanker's swap event logs the stock after tax on buys but before tax on sells; always test both trade directions against real ERC-20 transfers before publishing volume.
- 2026-11-28: Bankr published an app on keldrin's API (bankr.bot/apps/keldrin-adoption); launch audit done; Explorer fixed (306→96 DB round trips) after a redirect-loop hotfix; CLI 0.7.2 published; video A rendered.

2026-12-04 — Built Feel.cash, o1 Exchange and Sento as Adoption platforms. Lesson (again): the independent review caught that o1's hook takes its fee before the Swap is logged on buys, exactly as Clanker's does. Any new v4 hook platform must have both trade directions checked against real ERC-20 transfers before volume is called gross or net. Also: one busy pool group returned more logs than a function call can take as arguments, so never spread RPC results into push().

2026-12-04 — Adoption speed: the 11 s pool list was stale planner statistics after a 600k-row load, not the sum itself (0.2 s with fresh statistics). Lesson: after any big backfill, refresh statistics before judging a query slow; time on a copy with ANALYZE and without. Closed the last checker loophole (writer INSERT on core reviews) after confirming the robot already writes reviews through the verifier login.

2026-12-04 — Asset Check fail-closed tests. My first pass of tests all passed, which proved little: the independent review found 9 ways bad data could still give all_checks_passed, mostly where a missing or old record was read as "nothing to report" (no calendar → "no action soon"). Lesson: for every "pass", ask what evidence it rests on and how old it is; then run the new tests against the old code to show they fail.

2026-12-04 — 23/5 prep. Before planning to watch the new night session, I looked at the NAV rounds we already store: the feeds have been updating overnight for weeks. Lesson: check our own data before assuming how a source behaves; the wording "the NAV is held when closed" had been wrong on weekday evenings since launch.

2026-12-04 — Phase 3. The independent review caught that the new store step put the robot's writer login in the same job that downloads and runs a package from npm; storage now runs in its own job with no third-party code. It also measured the amount check on live data: every measurable dividend sits at 0.50–0.66 of the NAV-implied change, so my [0.5, 1.5] band would have flagged NVDAc on day one. Lesson: calibrate any new threshold on the real events before shipping it, and when adding a secret to a workflow, list everything else that job executes.

2026-12-07 — Verification week P0/P1. A test that needed full git history broke the robot's shallow checkout, and a /health query that picked the wrong run row raised a false alarm every 6 h, so the real 3-day outage looked like the usual noise. Lesson: a check that cries wolf hides the wolf; each alert must read the exact thing it names. Also: the independent review found the new provider rule did not fail closed and some fault tests passed for the wrong reason; tightened so each fault case now gives the expected REJECTED, with the one offline limit stated.

2026-12-07 (later) — Usage fixes from the founder's traffic review. The founder's read-only query showed 11 of 13 server errors were slow adoption pages hitting the time limit (avg 10.5 s), not bugs in logic; the first fix (all platforms at once) would have traded slowness for connection-pool errors, which the independent review caught. Lesson: a speedup must respect the pool size, and PGlite tests can't show pool contention. Demo script written (docs/HACKATHON_DEMO_SCRIPT.md); 6-month plan shared with the founder in chat (based on ROADMAP.md and docs/FUTURE_PLAN.md; each step still needs approval).
2026-12-08 — Founder asked to move docs/FUTURE_PLAN.md and docs/TOKEN_RESEARCH.md out of the public repo into the private repo (danbuildss/keldrin-private, strategy/). Live pointers updated; older log and decision entries left as written.
2026-12-11 — Agentic Market routes. The validator showed the Bankr endpoints can't be listed (no resource object, no Bazaar extension), and Coinbase's docs say listing follows a payment settled by the CDP facilitator, so free routes can't be listed at all; cheap paid mirrors of the free routes are the way in. Lessons: cdp-sdk 1.62 pulled a zod with a high advisory (1.64.0 fixed it), and its x402 entry point loads optional Solana packages that broke the bundle at load time, so the facilitator client is built from the SDK's auth module only. Examples in listings use real trimmed answers, never invented values.
2026-12-11 (later) — Founder asked to pay into "the wallet ending 01a0"; that is Bankr's fee-router contract (it forwards inside Bankr's own call), so a direct USDC transfer to it would not reach keldrin. Kept the earlier payout and asked. Coinbase's listing icon must be PNG/JPG, not SVG; serviceName is 32 printable ASCII max, tags 5 max.

## 2026-12-11 — Agentic Market: four token routes not listed
- Vercel logs: all 7 routes got `bazaar: processing` from the CDP facilitator on settle (no rejection at settle time).
- Listed: snapshot, adoption, events. Missing: report, check, market-context, dex. Only difference in metadata: the missing four had `{token}` / `<token>` placeholders in their descriptions (likely tripping the async metadata screen). Replaced with a concrete example (NVDAc). Unconfirmed until re-paid and re-checked.
- Update (same day): all 7 now listed. Report was listed with the old `<token>` text, and dex/market-context from payments made before #112, so the placeholders were probably not the cause; Coinbase indexing took about an hour, not 15 minutes.

## 2026-12-11 — MCP Registry republish prep (0.7.4)
- Live registry latest (0.7.3) still shows the old description; server.json was edited after that publish. A republish needs a new version, and "one version everywhere" (drift test) ties it to the CLI, so everything moves to 0.7.4 (no code change besides the number).
- Order after merge: run "Publish CLI to npm" (0.7.4) first, because skill.md now pins keldrin@0.7.4, then "Publish to MCP Registry" (0.7.4).

## 2026-12-12 — Directory listings day
- Claude directory review: the portal flagged every tool for a missing `annotations.title` even though the top-level `title` was set; both are now sent. Anthropic's checklist also asks for reasonably sized answers: list_stock_pairs was ~160 KB, now top 25 rows by default.
- x402scan reads OpenAPI first and treats any route without `security: []` as paid; /.well-known/x402 is its fallback and Agent402's first read.
- Agent402 lists free OpenAPI routes too (as unpaid); its router buys only from sellers with outside settlement history, so our own test payments don't count (by design).
- The portal took the connector URL without our ?client tag, so directory users aren't counted separately.

## 2026-12-13 — Stock ID partner campaign check
- Built POST /v1/stockid/campaign-check (signed partner task; rule first_stock_v1; fails closed; answers recorded with evidence; out of the usage log). Migrations 031 + supabase/037, privacy row drafted.
- Found: Base blocks are now ~0.2 s (6.5 days ≈ 2.8M blocks), so block-count freshness rules are wrong; the check uses time. The public Base RPC refuses eth_getLogs ranges, so production needs CAMPAIGN_RPC_URL.
- Dry run on real Base (read-only) matched expectations. Supabase management token in this session has expired (401), so production DB reads went through the public API.

## 2026-12-13 (later) — Campaign check on; Bankr review
- Supabase SQL editor does not keep `SET LOCAL search_path` across statements as expected: hand-run SQL must name `keldrin.` on every object. Tested SQL locally before handing it over.
- Partner campaigns send their own campaign code, so keldrin's campaign row must use the partner's code; the test button sends "test" and uses the newest draft.
- keldrin's campaign window is set slightly wider than the partner's, since the partner only calls inside its own window (avoids time-zone cut-offs).
- Bankr reviewer asked for merchant/route allowlisting and authorization-based payment resolution (AuthorizationUsed topic0 0x98de5035…10a5). The CLI failed here only because this session's BASE_RPC_URL needs proxy auth; with it unset, verify-nav/verify-dex 0.7.4 pass on mainnet.base.org.

2026-12-15 — Reliability and DEX coverage (Claude). Founder approved the three-step plan ("I approve all"). Step 1 research: most identity-only issued stocks have no onchain trades at all; 8 trade on an unidentified Slipstream-style factory, not added. Step 3 built: /v1/status/history, /status, incident log + template, watchdog. Independent review corrected incident facts and a query order bug. Awaiting merge. Lesson: check each incident against its own log; a failing docs example is not always a network drop.
2026-12-15 — Aero Slipstream factory (Claude). Grok named the operator; each pointer re-checked at the source (Dromos Labs deployment file, Aero indexer, base.org/stocks) before building. Added to discovery and the verifier; 8 stocks now get verified USDC pools in a chain dry run. Lesson: an "unknown factory" can be a venue's newer deployment; check the venue's own deployment files, not only the docs page.
2026-12-15 — Site cleanup (Claude). Founder wanted fewer, shorter pages; showed screenshots of every changed page before any PR, as asked. Cards and Gaps kept: the founder uses them for content. Lesson: when trimming, keep the honest limits; cut repeats, not disclosures.

2026-12-15 — Founder inbox (Claude). The founder did not know two report editions were waiting: the approval step depended on Claude remembering to mention them. Built a private, show-only /admin page that lists what waits for the founder, behind the existing admin key; GitHub login judged not worth a new OAuth app for one person. Campaign totals come from a SECURITY DEFINER counts-only function, so the API login still cannot read campaign rows. Lesson: any step that needs the founder's word needs a place where the founder can see it is waiting.

2026-12-15 — Private notes on /admin (Claude). The founder could not see what was saved in the private repo. Rather than copy private content into the public codebase or the database, /admin reads the private notes live with a read-only key held in Vercel; the public code names neither the repository nor its content. Every draft message has a copy button.

2026-12-18 — Issuance freshness (T111), founder: "Approve freshness plan".
- Cause: nightly-only refresh; 16 Dec ETF first supply shown ~8 h late; /health only looked at the last run's outcome.
- Built: issuance watch (15 min), issuance_events, Asset Check live supply re-read, /health freshness + degraded rule, status check/watchdog alarms, inbox section, GET /v1/issuance/events; upsertAsset never goes back to an older block.
- Verified: tests 407/407; real-data dry run (local DB) 529 tokens, 283 watched, no false changes; live supply reads correct for IBITc/ETHBc.
- Not verified yet: production run (needs the SQL, merge and the cron-job.org job). Costs: $0.

2026-12-18 — Source comparison log (T112), founder: "Approve comparison plan".
- Built: compareSources inside the 15-minute job; source_disagreements (opened/ended, append-only); GET /v1/comparisons; inbox section; /health freshness.comparison; watchdog alarm.
- Verified: tests 414 pass/0 fail after review fixes; real-data dry run 529 tokens, 3,420 values, 0 disagreements; Coinbase nav_price = Chainlink latest round for 13 tokens.
- Not verified yet: production (needs SQL + merge). Costs: $0.

2026-12-18 — Faster Asset Check (T113), founder: "Approve speed plan".
- Cause: steps ran one after another (calendar before everything; DEX read before the NAV read) and coverage was built for all 529 tokens on every call. Public RPC round trip measured here ~60 ms, so the DB side dominated.
- Built: parallel reads, one-token coverage (coverageFor), Server-Timing header. Skipped for now: 60 s cache (added only if the bench needs it).
- Verified: full suite 424 tests, 417 pass, 0 fail, 7 skipped; new tests fail on the old code and pass on the new; independent review found no bugs.
- Not verified yet: production timing (bench after merge). Costs: $0.

2026-12-18 — Server region (T114), founder: "Approve speed plan 2".
- Found: x-vercel-id iad1::iad1 on every response; database in Frankfurt (founder screenshot of Supabase settings). The two-query calendar step took ~187 ms every time, ~93 ms per read.
- Change: vercel.json regions ["fra1"]. Rollback: remove the line.
- Not verified yet: production timing (bench after merge).

2026-12-18 — Phone check and docs refresh (T115), December plan.
- Checked: 22 public pages at 375×812 and 360×740 on production; no horizontal scroll anywhere. 24 example URLs in docs/README/skill/llms all answer on production (4 matches were cut-off templates, not examples).
- Fixed: /docs intro said usekeldrin.co twice (a script overwrote the old address); Explorer next-open shown as raw ISO; stock chart labels rendered at ~4 px on phones (moved out of the SVG). Added the speed note and exposed Server-Timing to browsers.
- Not changed (founder question): /status says "A check is failing" for an extended-hours NAV staleness flag.

2026-12-18 — Mismatch board (T116), December plan.
- Built /mismatches from GET /v1/comparisons; footer + sitemap + status link (menu kept at 8 links by test).
- Review: green state now needs a recent comparison with outcome ok; wording "first seen", NAV labelled as a reference, WAD hint, identity fields listed as exact.
- Verified: full suite 425/418/0/7; live data at phone and desktop width; mocked failed/none/open states.

## 2026-12-18 (night): ETF research + type label
- Research: no official ETF NAV feed on Base (Coinbase 14 feeds, Chainlink 202 feeds); 0 ETF corporate actions; Coinbase labels 496 common_stock, 12 etf, 21 adr.
- Built instrument_type on /v1/assets (?type=, counts), Explorer By type, docs/llms/OpenAPI; fills on next nightly run.
- Review: no bugs; fixed dated docs wording, other-label count, OpenAPI description. Suite 427/420/0/7; browser check at 375 px, no overflow.

## 2026-12-18 (evening): status wording + speed video
- Re-measured Asset Check live: 150/150 OK, median 0.311 s, p95 0.71 s (vs 1.84 s before) → ~6x. Timer video with synthesized sound approved; founder posts.
- /status data flags: classification in statusHistory.ts (narrow; cut details fail closed). Review found the cut-detail bug; fixed with a test. Suite 430/423/0/7.

## 2026-12-18 (end of day)
- Merged: #139 status data flags, #140 agent guide (Bankr-merged text + new lines), #141 weekly feed watch. Market-open recheck: 14/14 passed.
- Chainlink extra feeds: owner 0xf0db…5b1b same as official NAV feeds; 5 reference feeds since 3 Dec within 0.3% of DEX; 24/7 feeds 2–3 weekend updates. Recommendation: watch, don't build.
- Drafts (private, not sent): Bankr skill update, Docker/Cline/Circle listings, kit refresh.

## 2026-12-18 (night)
- Content Desk built (T121): live drafts in /admin, fixed templates, Approve re-reads, Skip with reason, approved text kept for "posted". Never posts.
- Learned: the 15-minute issuance watch already reads Coinbase's list; I had told the founder it was nightly only, and corrected that.
- Review: 8 findings, all fixed; key lesson: a draft's text must not contain anything that changes by the minute, or Approve can never match.
- Late night: #143 merged + SQL run. Grok check + homepage listings row (T122). Lesson: a fact check that compares a bag of numbers misses a value moved to the wrong stock; compare in order.

## 2026-12-18 (close)
- #144 merged and live: Grok check in /admin, homepage listings row with brand logos (official sources only, listed in /logos/SOURCES.md; logos checked for scripts).
- A push hung then GitHub returned 503 for a few minutes; a retry a minute later went through. Lesson: wrap pushes in a timeout and confirm the PR head sha.
- Open for Mon/Tue: /build page PR on "ready to post"; Bankr call 22 Dec.

## 2026-12-18 (late)
- Roadmap v3 (founder "Yes"): Instinct off; keldrin positioned as the data layer others build on, not a competitor to launchpads. Monitoring is next, but only after the founder hears from teams already using keldrin.
- Lesson: the old roadmap had drifted 9 days behind what shipped; each roadmap PR should add shipped items with their merged PRs.

## 2026-12-19
- Coverage audit: the gap is real and specific: busy tokens (AMD, MU, ORCL, HOOD) with no official NAV. Underlying stock prices need a licence that allows public serving; Financial Datasets terms forbid it via API without a written agreement.
- Our own label overstated: capabilities.dex_price meant "pools verified", not "price available". Fixed by splitting it, keeping the level. Lesson: a capability flag must mean what a reader would assume from its name.
- Correction to my own plan: I said the 15-minute robot already checked prices; it did not. The scan was added to it.
- PRs 148/149: I misread a pg-pool error ("timeout exceeded when trying to connect") as an RPC timeout and shipped the wrong fix first. Lesson: find where an error string comes from (grep node_modules) before fixing.
- Roadmap v4 approved: one plan, quarters, "priorities, not promises".
- Evening: founder saw one post and one image per new listing, and images mostly empty. Built one rolling "New on Base" post (24/48 h) and tile layouts for 1–3 items. Design choice: which listings a post covered is read back from the stored post text, so posting the approved (older) text never hides a listing that arrived later.
- Review caught: a stock listed and issued in the same check appeared twice ("not issued yet" and "has supply") in one post; and a posted post vanished so Undo was gone. Both fixed. Security audit claimed Actions minutes would run out; wrong, the repo is public (free minutes). Lesson: check an auditor's premise before passing it on.
- Night: founder wants posts that do not repeat the image: post = tickers + link. Security fixes approved. Checked the audit again before fixing: the live check routes are never cached, so "cache-busting" mattered only for images and share pages.
- Second review caught: a non-ASCII header could crash a response (characters vs bytes), and the key would have reached Bankr through the status check. Both fixed. The watchdog keeps no secrets (a test guards it).
- Late night: Metraxia now depends on our answers inside its agent; founder approved versioning. Contract test proven by renaming one reason code (it failed as intended). Past changelog entries only from merged PRs; #147 recorded honestly as a change in meaning before the promise existed.
- 2026-12-19 (versioning review): independent review found reason-code list gaps (phase_not_reviewed missing; identity_not_verified wrongly under NAV; premium, adoption and corporate-action codes absent; outlier/no_pool meanings inexact), a snapshot script that would accept removals, and an overclaim that "every answer" carries the version. Fixed all: list corrected and a test now scans src/api for emitted codes; the script refuses removals without a matured deprecation (proven); wording now "JSON answers" and the promise is scoped to the documented surface. Not covered by the test: undocumented response fields of /dex, market-context, overview, snapshot (stated in docs). 463 tests, 456 pass, 0 fail.
- 2026-12-19 (Aeon pack): built integrations/aeon. The live dry run showed noisy first runs (market_session and info checks), an unknown ticker returning BAD_ADDRESS rather than UNKNOWN_SYMBOL, and a gap reason missing when there is no NAV feed; all fixed. The independent review found new schemas claiming non-null for fields that are null live (nav, evidence, expected_adjustment_date, company, declaration): fixed before 1.1.0 ships, and a type check of live answers is now done. It also found events lost after 100 a day and the run-time cursor (now limit 500, newest detected_at cursor with a 1 h overlap, and dedupe), no contract match in corporate-actions, the @threshold parsed after the watchlist, alerts on every crossing (now a 1-point hysteresis) and a test that only matched leaf names (now full-path resolution). Not verified: running inside a real Aeon instance; that needs an Aeon repo with Actions.

## 2026-12-26
- Founder approved the 2027 plan: six products on one Core, Guard first. Shipped as two founder-reviewed PRs (#184 site structure, #185 roadmap and footer), each shown as screenshots before the PR.
- One catalog (public/products.json) feeds the product pages and /ecosystem; tests keep the menu, footer and catalog in agreement, so a product's stage can't drift between surfaces.
- Independent review caught: Guard "liquidity changes" overstated what Core does (we measure depth now, not changes over time) → "current liquidity depth"; "Live" items on Planned pages needed explaining; nav highlights broken by renamed items; /core vs /products canonical. All fixed before merge.
- Founder confirmed: "Register interest", not "Apply for the pilot", until conversations start.
- Lesson: when moving footer links, diff old vs new link sets (the /cards link went missing and a test caught it).
- Public roadmap carries dates and products only; revenue, customer and price targets stay in keldrin-private (test enforces).

## 2026-12-26 (late) / 2026-12-27
- Starter kits shipped (#188 + keldrin-skills#4): the founder approved the design, then the look from screenshots, then merged. The kits reuse the live Asset Check, with no new backend.
- Design rule held: the card fails closed (unavailable → "not checked"; 404/400 → "not tracked"). A test drives the card through simulated pass/review/fail/unknown/untracked/bad-ticker/down/hostile answers.
- Independent review caught: "is there real liquidity" overclaimed (liquidity is info; the caller decides) → "how deep is the main pool"; "launchpads/agents already…" in the plural overstated the evidence (one of each) → singular; the server snippet missed 400 BAD_ADDRESS; a red badge could appear with no failing row shown (the card now always lists non-pass checks); a CSS descendant selector broke a link.
- Lesson: check every "already used by" sentence against the integrations list (src/api/stats.ts) before shipping copy.
- Research run red: platforms-verify exits 1 on any REJECTED pool (fail-closed by design). Feel.cash rejections on 23 and 26 Dec need their reasons read from the review table before deciding between a correct rejection and a bug.
- Reasons read: the only failed claim was the fee1 ending; Feel.cash added a partner ending (a1a1, Agent Launchpad) to its docs on 23 Dec. Lesson: a pinned "documented" signal can go stale when the source updates its docs; a rejection that fails exactly one documented-convention claim while every onchain claim passes is worth checking against the source before treating it as final.

2026-12-27 (later) — Depth fix (T156).
- Trigger: external question (KOc ~$490 depth vs a $20k buy moving ~1.4%). Re-checked onchain at Base blocks 75884396–75886819: KOc pool holds ~1,151 KOc (~$108.9k) + ~$107k USDC; walking its ticks gives ~$38.8k for +2% and ~$18.7k for +1.4%, matching the outside quote.
- Cause: constant-liquidity shortcut over a 2% move; current band ~0.1% wide in that pool. Wrong both ways (NVDAc ~$2.1M shown vs ~$266k).
- Also misleading: `depth_capped_by_balance` was true whenever the balance was readable, not when it capped. Fixed (new `balance_checked`).
- Independent cross-checks: the outside quote; pool balance exhausted near +5% as the walk predicts; a separate float implementation in tests. Aerodrome QuoterV2 0x254c…15b0 serves only the old CL factory, not CL2; no quoter address guessed.
- Lessons: (1) a flag's name must match what the code proves; (2) any approximation in a published metric needs a test against real chain state, not only a closed form; (3) partner questions about our numbers are the cheapest audit there is: re-check before explaining.

2026-12-27 (evening) — T157 honest labels.
- Measured first on production (43 priced stocks): 27 single-pool prices all said "verified"; 8 "corroborated" only by pools under 1,000 USD depth; 0 WETH-quoted mains.
- Chainlink's Base directory lists three ETH/USD proxies (all SVR variants; the old standard proxy 0x71041d… is now the secondary proxy of the shared one). Chose the shared feed after review flagged that the first pick was Aave's dedicated proxy. Lesson: read the directory's labels, not only name and decimals.
- Review also caught that an unverified (v4) pool could vouch for another; corroboration now needs a balance-checked pool.

2026-12-28 — Payment window and previews.
- Bankr review: live terms maxTimeoutSeconds 120 vs registry skill "60 or less". Re-fetched both routes: every other field matched. Founder chose 120 (not 300) to match Bankr's wording; #196 merged, BankrBot/skills#947 updated (f776f71). Drift test now pins 120 and checks the Bankr copy.
- 402 description link moved to usekeldrin.co by the founder in Bankr chat (description only); verified live, word for word against bankr/bankr.x402.json. Handlers still read keldrin.vercel.app (same deployment); README corrected to say so.
- Guard preview: #194 gate (6-digit code + admin-token-keyed cookie, fail-closed 404 without config) and #195 v3. Independent review of v3 found a fail-open (failed API calls shown as LIVE "none"), Enter on buttons opening alerts, an unescaped rule id and unchecked link schemes; all fixed and re-reviewed.

2026-12-29 — Guard engine and admin login.
- #203 merged after two independent reviews (first CHANGES NEEDED: read-only API login, one slow webhook could stall all sends; fixed with writeOne allow-list, send deadline, claims and per-run budget).
- Re-review found the admin functions still on the website's login; #204 moved them to their own login. Review follow-up: a test now lists every callable function per role, so a future function without its REVOKE fails CI.
- Lesson: a review fix (PGlite class check) silently added ~0.7 MB to the deployed bundle; check api/index.mjs size after any new import on the server path.
- Lesson: I told the founder a deleted webhook keeps its address; the code already wiped it. Re-read the code before describing data handling.

2027-01-02 — Guard app, credits, instant tests.
- #223 rewrote app pages to "/app.html", but `cleanUrls: true` serves that file only at /app, so the rewrite fell through to the API catch-all (404). Lesson: with cleanUrls, rewrite to the clean path; test host-specific rewrites on production right after merge, because previews don't match the host condition.
- #225 merged before its migration was applied: one Guard run failed (column missing). For #226 the additive migration was applied first. Lesson: when new code needs new database objects and the objects are harmless to the old code, apply the migration before merging.
- Independent review of daily credits found a real bypass: a paused team switching its watchlists off for one run (nothing to pay) was set back to "ok". Fixed and tested. Review of instant tests found that the job's claim didn't re-check rows locked after its snapshot (double send). Both found by reading, not by tests: keep the independent review step.
- A cookie-tamper test replaced the last character with "A"; 1 in 64 signatures already end in "A", so it failed at random. Lesson: a tamper must always change the value.

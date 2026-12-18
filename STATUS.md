# Status | 2026-11-28 (Clanker + Bankr adoption, launch refinements)

**2026-12-18 (late): mismatch board built, PR open; #136 live; Bankr call brief saved privately.** /mismatches shows the comparison log live: today 8 brief disagreements in 7 days (7 supply, 1 NAV), all resolved within 15–30 min, 0 open. Independent review: one bug (green "agree" after a failed/absent run) fixed and tested with mocked states. Next: ETF research (week of 28 Dec), agent listing drafts.

**2026-12-18 (late): server in Frankfurt (#135) live; December plan approved; phone check + docs refresh PR open.** After #135: Asset Check p50 0.30 s, p95 0.82 s, 300/300 OK (target met). Phone check: 22 pages at phone widths, none scroll sideways; three fixes (docs intro address, Explorer next-open time, chart labels). Docs: 24 example URLs pass on production. Open question for the founder: /status headline turns red for an extended-hours NAV staleness flag (a data flag, not an outage). Next: Bankr call brief (Tue 22), mismatch board.

**2026-12-18 (night): server moved next to the database (founder: "Approve speed plan 2"), awaiting merge.** After #134 Asset Check was p50 1.26 s (from 1.84 s), short of 0.8 s. Responses showed the function in iad1 (Washington) while Supabase is eu-central-1 (Frankfurt, founder confirmed): ~93 ms per database read. vercel.json now sets regions ["fra1"]; no code change. Next: merge, bench, status check.

**2026-12-18 (evening): faster Asset Check built (founder: "Approve speed plan"), awaiting review and merge.** Production bench 18 Dec: p50 1.84 s, p95 2.2 s (≈1.5 s on the server). Changes: the DEX read now runs alongside the NAV read; calendar, coverage and market reads run in parallel; coverage is read for one token instead of all 529; each step's time is in a Server-Timing header. Answers unchanged (new test compares the whole answer, key order included; it fails on the old code). Independent review: no bugs; noted risk: one more query can queue on the 3-connection DB pool (a few ms). Not proven yet: the production speed (re-run the same bench after merge). The 60 s cache step was not needed for the code and is held until the bench shows it is. Next: founder reviews and merges; then bench.

**2026-12-18 (later): freshness merged (#131) and live; source comparison log built (founder: "Approve comparison plan"), awaiting review and merge.** Freshness: founder applied the SQL and merged; first watch run ok (06:50 UTC); /health issuance not_started until the cron-job.org job runs. Status check after merge: 13/14; the one failure is SPCXc's Chainlink NAV quiet overnight beyond its extended-hours rhythm (a data flag, not a code fault). Comparison log: every 15 minutes inside the same job, Coinbase vs chain vs Chainlink vs keldrin; dry run on real data: 529 tokens, 3,420 values compared, 0 disagreements; Coinbase's nav_price equals Chainlink's latest round (value and timestamp) for all 13 tokens that publish one. Tests 421 run, 414 pass, 0 fail; independent review fixes applied (window query, failure isolation, published-precision slack). Next: PR, founder applies 035+041 SQL then merges.

**2026-12-18: issuance freshness built (founder: "Approve freshness plan"), awaiting review and merge.** On 16 Dec ten iShares ETF tokens had supply from ~14:00 UTC but showed as registered, not issued until the nightly run (~21:26 UTC) while /health said ok. New: a 15-minute issuance watch (issuance-watch.yml, cron-job.org) and an append-only issuance_events log; Asset Check re-reads supply live for tokens stored as not issued; /health reports data age and goes degraded (status check and watchdog alarm); founder inbox "New on Base (48 h)"; GET /v1/issuance/events. Dry run on the real Coinbase list and Base (local database): 529 tokens, second pass watched 283 not issued, no changes, ~4 s. Live supply read: IBITc 103,000,000,000 raw, ETHBc 0. Tests 407/407. Checked 18 Dec: stored NAV history is current (last round 17 Dec 21:42 UTC); the outside note's "NAV last seen 15 Dec" did not hold. Next: founder applies the SQL, reviews and merges, then adds the cron-job.org job; Claude checks /health shows freshness.issuance ok.

**2026-12-15 (late): bounty pilot and private notes on /admin.** Founder approved a poidh builder-bounty pilot (three solo bounties $15/$10/$5, 21–31 Dec; text approved; founder posts and funds on 21 Dec). Builder list from the 132 Stocks Maxxing projects (private). /admin now also shows a to-do list and the private notes, read live with a read-only key, with copy buttons on draft messages. Independent review: no blockers; symlink hardening applied. **Next:** founder merges, then adds two Vercel settings (notes repo name and a read-only GitHub key).

**2026-12-15 (evening): growth-plan checks, usage audit, Founder inbox (founder: "So do it", then "build").** Base program claims checked on base.org (private note). Usage audit from the founder's SQL: the top 10 clients sent about half of all external requests; most MCP and x402 traffic is directory scanners; 144 clients used keldrin on 7+ days. Two report editions (6 and 13 Dec) were drafts the founder had not seen; the founder approved publishing 13 Dec (one SQL insert, founder runs it). Built the private Founder inbox at /admin (admin key, show-only) so drafts and private totals are never missed. **Next:** founder runs the 13 Dec publish SQL; reviews screenshots and merges the inbox PR; then runs SQL step 033 + 039.

**2026-12-15 (afternoon): site cleanup approved ("Approve cleanup pages").** Status added to the menu; Transparency merged into Analytics (redirect); Verification, Agents, Token and Products about a third to a half shorter; Cards and Gaps kept for content. PR #126 (Aero factory) merged; the new pools are stored at the next robot run (~21:23 UTC). Watchdog is active; GitHub skipped its first 14:41 UTC slot. **Next:** founder merges the cleanup PR; check the 8 stocks after tonight's robot run and the watchdog's first run.

**2026-12-15 (later): Aero's newer Slipstream factory added to DEX discovery (step 2, approved "I approve all", research now supports it).** The factory 0x9cb2…7a76 is Aero's (Dromos Labs deployment file, Aero indexer's LeafVoter, base.org/stocks). Discovery asks both Slipstream factories; the verifier reads each pool's factory(), accepts only the two pinned ones, requires no swap hook or Aero's published fee hook, then re-derives the pool from that factory. The price reader now reads each Slipstream pool's live fee and applies the 1% rule (the new factory has 1.5–2.5% tiers). Independent review: no bugs; its two should-fix items (fee rule, hook) are done. Dry run on chain data: LITEc, WDCc, SNOWc, NOWc, ADBEc, UBERc, MCDc, KOc each get a CONFIRMED USDC pool; 6 give a live price, ADBEc and UBERc are too thin right now. Tests pass. **Next:** founder reviews and merges the PR; the next robot run then stores these pools.

**2026-12-15: reliability (T049) built, awaiting merge; DEX coverage research (founder: "I approve all").** Research (read-only, robot's RPC): 135 of the 156 issued stocks without a verified DEX price had no onchain transfers in 14 days, so "no DEX price" is accurate for them; 8 trade on a Slipstream-style factory that is not on Aerodrome's published list and whose operator is unidentified, so it is not added (FINDINGS_INDEX). Built: GET /v1/status/history (every completely stored status run of the last 30 days, failed checks with detail, gaps over 8 h, state), the public /status page, docs/incidents (template + log of every failed run since 1 Dec, each checked against its Actions log) shown from public/incidents.json, and a GitHub-scheduled watchdog that alerts when the status checks or the robot stop. Independent review: incident facts corrected (2 Dec was an API internal error, not a dropped connection; 9 Dec MSFTc listed separately with cause unknown), query now newest-first. Tests 373 pass. **Next:** founder merges; founder asks Grok/Base who runs the factory; then step 2 only with an official source.

**2026-12-13 (later): campaign check switched on in production; Bankr skill review answered.** Founder merged danbuildss/Keldrin#120, applied the campaign tables in Supabase (schema-qualified SQL; the first version failed in the SQL editor because it relied on search_path), set STOCKID_CAMPAIGN_KEY and CAMPAIGN_RPC_URL in Vercel and redeployed. The endpoint now answers 401 to unsigned calls. One partner campaign is configured as a draft; the partner's test button got the expected signed answer (400, wallet already holds a tokenized stock) in about 1.4 s. Nothing is public: going live needs the founder to set the campaign live and launch it on the partner's side. BankrBot/skills#879 (keldrin skill): fixed all four review points (pay only the two allowlisted Bankr URLs after FREE_TRIES_USED and consent, no redirects; resolve unclear payments by the EIP-3009 authorization; callable {contract}/MCP examples; CLI pinned to 0.7.4), pushed to the PR branch; founder posted the reply and followed up. Live endpoints re-checked: all respond. **Next:** await Bankr's re-review; founder launches the campaign when ready, then one real claim test before any post.

**2026-12-13: Stock ID partner campaign check built (founder: "Alright, yes"; not live).** New POST /v1/stockid/campaign-check for a partner campaign's API task (GiftedStock's Partner API task, Zealy's format): signed with a shared key (x-api-key + HMAC-SHA256 of "<timestamp>.<raw body>", 5-minute window), then rule first_stock_v1: a wallet (not an app contract) that holds no issued Coinbase tokenized stock, never received one (holder index + live log search after it; index under 2 days old), was active on Base before the campaign's cut-off block, and has at least min_tx transactions (the account nonce; for an ERC-4337 smart account, only a canonical EntryPoint's nonce, so a contract cannot report its own count; Safes and other contracts are refused). Independent review fixed: self-reported smart-wallet counts, an eligible answer given without a stored record (now 503), retried requests (latest answer kept), signature over the exact bytes sent, a separate per-IP limit, required campaign RPC. Anything unknown answers 503 (partner shows "try again"), never a pass. Every answer is stored with its evidence (stockid_campaign_checks, written only through a security-definer function); these calls are kept out of the public usage log. Campaign settings live in stockid_campaigns (no campaign is configured yet). Real-chain dry run 2026-12-13 (read-only): old active wallets eligible, a fresh address and new senders refused, a current NVDA holder refused; 0.4–5.4 s per wallet. Privacy page: draft row for partner campaigns. Tests 358 (351 pass, 0 fail, 7 skipped). **Before it can go live (founder):** merge; apply migration 031 + supabase/037; set STOCKID_CAMPAIGN_KEY (a random 32+ character key, also typed into the partner's task form) and CAMPAIGN_RPC_URL (required; an RPC that serves wide eth_getLogs ranges, e.g. the Alchemy Base URL; the public Base RPC refuses them) in Vercel; add the campaign row; test with the partner's test button.

**2026-12-12: distribution listings (founder approved each step).** Live today: Agentic Market (all 7 /x402/* routes), official MCP Registry 0.7.4 and npm keldrin 0.7.4, x402scan (7 resources registered; /api/snapshot and /api/report show Bankr's "missing input schema", expected), Agent402 (listed: 34 routes read, 9 paid, prices match; its router won't buy until outside settlement history exists), Claude Connectors Directory (submitted, in review). Bankr skill PR BankrBot/skills#879 refreshed to 0.7.4 (still open). Code: #112 (concrete example tokens in listings), #113 (0.7.4), #114 (security [] on free routes, favicon, contact), #115 (contact email), #116 (list_stock_pairs top 25 by default, descriptive check_asset text), #117 (annotations.title), #118 (/.well-known/x402), #119 (OpenAPI /mcp lists 13 tools; adoption names 5 platforms; open). Tests 342 pass, 0 fail. All payments so far are our own test payments: no outside usage yet. **Next:** founder merges #119; watch claude.ai/directory/manage; check /v1/stats internal vs external split; remaining channels: ChatGPT, Docker, ClawHub, skills.sh, Circle; skill.md still lacks the /x402/* routes.

**2026-12-11: Agentic Market routes built (founder: "yes build it, use the same wallet").** New paid routes on usekeldrin.co, settled by Coinbase's CDP facilitator and declaring the x402 Bazaar discovery extension (the validator at agentic.market/validate failed the Bankr endpoints for the missing `resource` object and `extensions.bazaar`): /x402/snapshot and /x402/report?token= at $0.05, /x402/check, /x402/events, /x402/market-context, /x402/dex (token=) and /x402/adoption (listed as Adoption Intelligence) at $0.001, paid to 0x0AC6…9726. Same answers as the free routes; only a 200 answer is settled, anything else cancels. Without CDP_API_KEY_ID/SECRET every route answers 503 X402_NOT_CONFIGURED. Next (founder): create a CDP API key, add both values in Vercel, redeploy; then validate each route and make one real paid call per route (our own test payments) so Agentic Market indexes it. Founder's follow-up the same day: /x402/pairs renamed /x402/adoption (keldrin Adoption Intelligence); each route listed as its own keldrin service with a PNG icon, the free alternative and the docs link; the robot now also counts direct payments, and /v1/stats separates internal test payments from external revenue (by rail). Economics: Coinbase charges $0.001 per settlement after 1,000 a month, so the $0.001 routes earn about nothing after that (AGENTIC_MARKET.md). Payout confirmed by the founder: 0x0AC6…9726. Merged (PR #109) and checked live 2026-12-11: free API, MCP, docs, stats and Bankr /api/snapshot (402) all fine; /x402/* answer 503 X402_NOT_CONFIGURED until the CDP key is added.

**2026-12-09: ticker lookup + /products (founder: "Yes, build both now").** A ticker (NVDAc, nvdac, NVDA) now works wherever a contract address does: every /v1/assets/{x}/… route, contract= and new symbol= on /v1/events, /v1/changes, /v1/calendar, /v1/actions, MCP tools and /v1/report?token=. Only a ticker naming exactly one identity-verified token is accepted (headers x-keldrin-resolved-symbol/-contract say which); unknown, unverified or ambiguous tickers are refused with the reason. Before, /v1/events silently ignored symbol= and Asset Check rejected tickers. New /products page groups existing live endpoints into five families (no new data); playground gained Asset Check. Next: founder merges, announcement 10 Dec, submission 11 Dec.

**End of day 2026-12-07.** Merged: #93 (verification week), #94 (faster adoption pages, MCP starts with check_asset), #95 (invalid JSON on /mcp is a 400). Demo script: docs/HACKATHON_DEMO_SCRIPT.md (record weekdays 15:30–22:00 WAT). NAVigator integration live (their message 2026-12-07); second Aerodrome factory and extra 404 labels planned after submission. **Next:** Wed 9 rehearsal and "wrong data is caught" post; Thu 10 morning re-run fact sheet + live checks + scene-4 screenshot, founder records and submits; token work waits for the verified address.

**Error breakdown (2026-12-07, founder ran the read-only query; last 14 days, outside traffic).** Server errors 13: 11 were the slow pairs/leaderboard/overview pages hitting the time limit (avg 10.5 s, max 14.2 s; last 4 Dec), fixed in #94 (live after merge: leaderboard 7.2 → 4.6 s, pairs 6.2 → 3.6 s); 2 on /mcp were invalid JSON crashing in the host's body parser (reproduced; now a 400 Parse error); 2 on the Stock ID image (1 Dec, ~1 s, not reproduced; no stored cause). Not found 1,239: 744 before 4 Dec carry the old unsplit label; since then 428 "other" (outside /v1, from 102 clients; path text is not stored by design), 44 wrong MCP paths (helpful reply), 4 docs placeholders, 3 scanner probes, 15 real routes asked for an unknown token.

**Usage fixes (2026-12-07, founder: "approve 1, 2, 3").** 1) Pairs, leaderboard and platform overview: each platform's queries now run side by side and read only that platform's pool reviews (same answer; all-platform pages took 6–7 s against a 15 s server and 8 s query limit). Which pages produced the 13 server errors is in the private request log; a read-only query for the founder (5xx by page with time taken, and 404s by kind) gives the exact list and item 3's split. 2) MCP: check_asset is listed first ("Start here"), the server instructions start with it, and list_assets suggests it as the next step. Not changed: wrong-MCP-path and ticker replies (helpful since 4 Dec). Tests 321 pass. **Next:** founder runs the query and merges; second Aerodrome factory for NAVigator after submission.

**Verification week P0 + P1 (2026-12-07, founder: "approve the P0 and P1 list").** Robot fix merged (#92): the roadmap commit test had made the robot skip discovery on 4–6 Dec (shallow checkout) while /health read the calendar marker and raised a false alarm every 6 h that hid the real outage; the robot recovered on the 7 Dec rerun (27/27 steps ok, 13 confirmed actions). Built: the corporate-action checker now reads its own provider (VERIFY_RPC_URL, default Base's public RPC; never the indexer's key) and fails closed to UNSURE if both read the same host; live re-check with distinct hosts: 13/13 CONFIRMED. `test/bad-data-rejected.test.ts` (20 cases: wrong multiplier, ratio, contract, symbol, missing announcements → REJECTED; lying or down providers → REJECTED/UNSURE; DEX fake pool, stale NAV; the API never serves REJECTED/UNSURE or a review of another payload). Outage alerts: "ROBOT OUTAGE" when discovery is >30 h old, and "confirmed records not dropped" when the published count falls. /verification page (live results from /v1/analytics incl. the latest weekly run; limits stated, incl. the 4–6 Dec outage and that the public RPC is run by Base, part of Coinbase). Live demo `node scripts/demo-wrong-data.ts` (tampered NAV and DEX → MISMATCH exit 1; tampered record → REJECTED). Limit: the "applied one block later" case is REJECTED only on the live chain (offline the replay lacks the neighbouring block, so it reads UNSURE). Tests 321 pass, 0 fail; real Postgres 26/26. First weekly verification (run by hand 7 Dec): NAV 30/30, DEX 3/3, SEC 24/24, roadmap 36/36. **Next:** founder merges the PR (publishes /verification); graphic content to the founder; weekly job: add to cron-job.org or run by hand each Monday (GitHub skips its schedule).


**Phase 3 (2026-12-04, founder: "merged, yes to both, start phase 3").** Built: amount check on applied dividends (`amount_check` on /v1/events); daily data-integrity checks in the 6-hourly status checker, stored in `keldrin.status_checks` (030 + supabase/036) for public "all checks passed" uptime, plus an issued-count jump check; a weekly verification workflow (verify-nav/verify-dex on 3 rotating stocks, SEC quoted clauses with SEC_USER_AGENT, roadmap proof links); `extended_session` + `overnight_session` labels and extended-hours NAV staleness; `/v1/analytics`, /analytics and /roadmap (Product menu; /transparency links to /analytics; no token content). Independent review: 1 blocker (the store step held the robot's writer login in the same job that runs `npx keldrin` from npm) fixed by a separate store job; 4 should-fix fixed (amount band calibrated to [0.25, 2] because the 3 measurable events sit at 0.50–0.66 of the implied change, cause not established; only CONFIRMED feeds and official rounds ≤ 4 days; half-stored runs never count; not-found count null instead of 0; extended threshold's longest-gap term capped at 16 h); nits fixed. Tests 299 pass, 0 fail; real Postgres 7/7. **Next:** founder runs one SQL step (030 + 036), merges the PR (publishes /analytics and /roadmap). Open founder decision: a dedicated `keldrin_status` login (only the two status functions) instead of the writer login. Mon 7 Dec: first weekly run 06:17 UTC; after the robot run, the 23/5 observation query; `confirmed_live` only after a primary-source check. Not investigated: why observed dividend changes are ~0.5–0.66 of the NAV-implied size.

**Phase 2 (2026-12-04).** The Stocks Maxxing pack was rewritten from live data (docs/HACKATHON_SUBMISSION.md; regenerate the numbers with `node scripts/fact-sheet.mjs` on submission day). The calendar now scans SEC declarations for every issued token (option c, ~3 s per token). Independent verification audit (docs/audit/VERIFICATION_AUDIT_2026-12-04.md): 0 mismatches onchain across NAV, identity, all 13 applied actions and DEX. The SEC side is unchecked (sec.gov blocks automated requests without a contact). Finding: some multiplier jumps don't fit the matched dividend, so `verified_matched` is a timing match only (proposal in the report). Asset Check corporate_action reads unknown until tonight's robot run writes the first calendar marker. The read-only Supabase management token used for checks is no longer valid; renew it only when needed.

**23/5 readiness (2026-12-04, phase 1).** Nasdaq expects 23/5 trading from Sun 6 Dec 21:00 ET (Mon 03:00 WAT), still pending SIP readiness. keldrin's own data: the 13 NAV feeds already update about 24/5 (Sun 20:00 to Fri 20:00 ET; 1,707 overnight rounds in November, every one a new value). So texts saying the NAV is "held" whenever the market is closed were wrong; corrected (API notes, Asset Check reasons, docs, OpenAPI, future research editions). Session values and codes unchanged. **Next:** Mon 7 Dec, after the robot run, run the observation query in docs/research/SESSION_23_5.md; founder decides on the two proposals there. Also decisions recorded: phase 3 pages and automated checks approved.

**Asset Check fail-closed (2026-12-04, phase 1).** New test file builds a token that passes every check, then breaks one thing at a time; the status must never be `all_checks_passed`. The independent review found 9 real ways it still could (no or old corporate-action calendar, an unreviewed or undated issuer-announced action, a NAV review of any age, feed decimals not checked against the proxy, an identity record of any age, a multiplier that disagrees with the latest applied action, a missing thin-market flag, a gap computed outside the market calendar). All fixed; each new test failed on the old code. Maximum record age 72 h (daily run + one missed run). Effect on production: 42 tokens with an issuer-announced action that has no dated declaration (39 cash dividends, 3 reverse splits) now show `review_required`. A second review found two calendar gaps (a run that skipped issuer announcements, or stopped halfway, still counted); the robot now writes a completion marker and Asset Check trusts only marked runs. After merge, corporate_action reads unknown until the next robot run. Open (founder decision): SEC declarations are scanned for ~60 of 236 issued tokens; for the rest the pass rests on onchain issuer announcements and says `sec_declarations_checked: false`. **Next:** founder merges, then the 23/5 observation prep for Sunday 6 Dec night.

**Helpful errors (2026-12-04, phase 1; PR #86 merged before this).** Last week's 955 external client errors were mostly tickers in address slots, docs placeholders sent literally and guessed MCP paths. Each now answers with what to send (the contract address and corrected URL for a ticker; the real MCP endpoint). The private log now says what kind of wrong path was tried, never the path itself. Independent review: no blocker; fixed all should-fix items (the log now stores only known route shapes, whatever the status; preview tokens and dates are templated; the corrected URL is built from the address segment only; the rate limit applies before the MCP-path and method replies; MCP guesses are exact paths only). Security update: viem 2.21.54 → 2.58.2 and ws pinned to 8.23.0 (npm audit: 0 vulnerabilities; a live multicall read decoded correctly). **Next:** PR, then Asset Check false-pass tests and 23/5 prep.

**o1 Exchange off (2026-12-04, founder: "Let's not add O1 yet because it's a big exchange").** The o1 end-to-end check was stopped (indexing had finished: 4,662 launches, 605,124 swaps, 0 rejected; the verify stage had not reported). o1 is removed from the indexer, verifier, API, MCP and site text; its adapter, verifier and tests stay in the code, off. Launch partners in the PR: Feel.cash and Sento. **Next:** open the launchpad PR; founder merges.

**Adoption speed + checker loophole (2026-12-04, phase 1).** Founder ran the SQL step (all checks true; confirmed live). On a full copy with o1's 605k swaps the pool list took ~11 s (reader limit 8 s). Cause: stale table statistics after a big load (planner guessed 1 o1 launch, not 4,608); with fresh ones it takes ~0.2 s. Built: the robot refreshes the statistics and computes per-pool totals after each review (`platforms-totals`, migration 029); the API reads totals only for the exact verified point, otherwise the live sum (test: identical output). Checked live: the robot's login already cannot add NAV/DEX/earnings/platform reviews (018 applied); 035 closes the last one (corporate-action `reviews`), precondition seen in the 2026-12-03 run. **Next:** founder runs one Supabase SQL step (029 + 034 + 035), then merges the launchpad PR.

**Launch partners on Adoption (2026-12-01 → 12-04, founder: "approve the launchpad adapters").** Three more platforms built: Feel.cash (Doppler, its documented integrator), o1 Exchange (6 suite factories + hooks from o1's published registry) and Sento (Launchpad bonding curve). Each has its own independent verifier. Live-chain dry run into a throwaway DB: Feel.cash 4,000 launches / 81,403 swaps, o1 4,608 / 602,372, Sento 633 / 3,236; all pool and scan reviews CONFIRMED. The independent review found one real bug, now fixed: o1's Swap logs buys after the hook fee, so buy volume was ~1% low. o1 now indexes each hook's `Trade` fee like Clanker (net, fee and gross), and its verifier recounts fees. Also hardened: the Sento verifier parses the launch's own quote/weight arrays; the Feel.cash verifier also requires the documented `fee1` address ending; no array spreads on log responses; Sento pair rows say `protocol: bonding_curve` with null pool fee. Robot limit 75 → 150 min for the one-off backfill. **Next:** founder merges the PR; the robot backfills (o1 pool reviews take a few runs at 1,500 a run); the all-partners ranking image uses live verified production numbers only. Still unknown: Hydropump (Hydrex) and Stonks Exchange contracts (founder to share links).

**BaseStonk on Adoption (2026-11-30, founder: "approve BaseStonk").** Third launch platform built: adapter over BaseStonk's 11 pinned launchers (hook() checked on chain 11/11, both event shapes), independent verifier (own pinned addresses, launch receipt + launcher bind + pool id), API/MCP/Adoption page/docs labels; research edition pages now name platforms from each edition's own payload. Chain discovery found 934 Coinbase-stock-paired launches; BaseStonk's API lists 933 of them with 0 field differences (the extra one, a WENc launch, is on chain but not in their API). Public-RPC pool review: 61/61 CONFIRMED. Excluded: ST0x wrapped-stock pairs and a zero-supply "COINc" look-alike not in Coinbase's registry. Gross volume only (FeeTaken not indexed yet). Robot timeout 60 → 75 min for the one-off backfill. Open questions for BaseStonk in docs/research/BASESTONK.md.

**Stock ID builder fix (2026-11-30, founder: "we need the numbers to be right").** A builder reported a wrong "Stock Builder" card. Cause: Clanker lets a launcher name any wallet as creator; 101 of 551 launches were started by another wallet, so 79 of 295 "builders" never launched anything. Fixed: `platform_launch_starters` (append-only; migrations 026/027 + supabase/032 applied), robot records who started each launch every run, 551 existing launches backfilled; Builder only when the creator started the launch. All other card claims re-derived from raw chain data for 25 random wallets: 25/25 match (docs/research/STOCKID_DATA_AUDIT.md). Verifier step 2 is now supabase/033. Menu and Research list simplified (PR #71, merged).

**Now (2026-11-28 evening).** Bankr is built as the second Adoption platform (7,526 launches, 132,557 swaps, all
verified locally); website launch refinements built (X @usekeldrin, "A product of Somehow Internet.", /docs, /contact
with private storage, clearer coverage numbers, homepage menu with Adoption, mobile fixes). Checker separation finished
in production (writer can no longer add reviews). Robot run takes ~23 min. **Next:** founder merges the PR and runs the
robot once (Bankr backfill, ~12 extra minutes), then the launch audit on production.

**Latest (Bankr agent review fixes, approved).** Built: `supply_state` per token (the robot reads totalSupply; the
issued count shows on the site after its next run), `missing_explained`, `status_description` on every event,
`/v1/events?within_days=N`, `gap_reflects_market_closure`, `/v1/adoption/leaderboard` (sort=7d), free-try scope documented
(per network address), Bankr skill copy refreshed. 177 tests pass. Drafts for Bankr (fixes done, yes to the app with
three conditions; skill-listing note) in docs/outreach/ADOPTION_LAUNCH_DRAFTS.md §6–7. Webhooks deferred.

**Strategy v2 (2026-11-29):** Phase 1 (corrections, reliability) and Phase 2 (60-second onboarding, tested examples)
live. Phase 3 usage measurement built: private request log (migrations 018/024 applied), public `usage` in /v1/stats
and Transparency, private /usage page behind KELDRIN_ADMIN_TOKEN (founder sets it in Vercel), privacy page updated.

**Phase 4 Asset Check built:** `/v1/assets/{contract}/check` + MCP `check_asset` (13 tools), ten documented checks,
rule-based status, never "safe to trade" (docs/research/ASSET_CHECK.md).

**keldrin Research built (2026-11-29, founder: build now, launch together):** /research list, /research/{date} edition pages (server-rendered, og card), /research/{date}.png share card, /research/preview/{token} private draft preview (noindex, no-store). Public routes serve published editions only (report_publications, admin insert on the founder's word via scripts/research-publish.ts); the robot stores new editions as drafts with a preview token and no longer prints report content to the public run log (repo is public). Hook titles generated from each edition's numbers (founder may reword at review). Migration 025 + supabase/031 applied; edition 2026-11-29 published with the founder's approval quote. Research added to the menu, homepage nav/footer, sitemap and llms.txt. Verifier step 2 is now supabase/032.

**Research page approved (2026-11-29), build after launch.** First edition (2026-11-29) approved by the founder as edition 1 (stays public; marked published when the draft/publish step is built). Robot runs #16 and #17 both failed at the calendar step on malformed SEC search answers; a probe of all 138 issued stocks against SEC's entity search returned normal answers, so the cause is intermittent on SEC's side; #68 (retry + keep previous calendar + later steps still run) is merged; run #18 started 23:19 UTC. Verifier step 2 (revoke writer INSERT on reviews, would be supabase/031) deferred until after the launch: run #17 met the condition (verifier used its own login, 13 CONFIRMED) but no permission changes the night before launch.

**Robot run #17 failure (2026-11-29, manual run):** the calendar step crashed when SEC's entity search (efts.sec.gov) answered without a hit list (TypeError reading 'hits' in resolveCik); NAV history and DEX pool steps were then skipped because they had no `if: !cancelled()`. Corporate-action records, earnings, payments, Clanker/Bankr, the Stock ID holder index (+216 addresses, 78,414 wallets) and the first weekly report all ran. Previous calendar stayed in place. Fix: retry a malformed SEC answer once, then stop with a clear error (previous calendar kept); reconcile, NAV and DEX steps now run even if an earlier step fails.

**No-token statement and records (2026-11-29, founder direction):** no-token statement on home, Stock ID, stats page, llms.txt (README already). Stock ID stats stay one combined all-time count (founder: "old or new or test all should be one"); the campaign_periods table (migration 024 + supabase/030, already applied) is unused and its launch block stays null. Decisions recorded in DECISIONS.md; FUTURE_PLAN.md marked provisional with the founder's refinements. Monitoring/events: research only, not implemented. Note: the planned verifier step-2 migration is now supabase/031 (030 taken).

**Community links (2026-11-29):** official Telegram community https://t.me/usekeldrin added with X (https://x.com/usekeldrin) using the official X mark and Telegram paper-plane SVGs (monochrome, currentColor): homepage footer (icons + Company column), shared product-page footer (site.js), Stock ID footer and stats footer, contact and docs support lines, llms.txt, README (Community section incl. 'keldrin has no token'). Optional community line after a Stock ID reveal ('Optional. Your Stock ID never depends on it.'). Fixed the product-page menu 'Pricing' link (/#pricing → /#doors after the homepage redesign). t.me and x.com can't be fetched from the build environment; founder to confirm both links open.

**Long-term plan drafted (2026-11-29):** docs/FUTURE_PLAN.md captures the founder's post-hackathon thinking (prize as non-dilutive capital, technical partner via paid trial, Builder and Contributor programmes, monitoring/events direction, moat and dependency test, customer discovery, 90-day targets, YC later, no token) with Claude's review notes. DRAFT, not approved; nothing in it is a decision.

**Stock ID hero background (2026-11-29, founder-approved after Alex's feedback that the line web glitched and looked low-res):** replaced the SVG web (≈35 rings updated per frame under a mask) with a canvas pixel field: dark violet base, drifting blue/violet/white light, cursor spotlight, lean toward pointer/tilt, brighter glow while the address box has focus; drawn one pixel per 8px cell and scaled without smoothing; ~30 fps, paused off-screen, static for reduced motion.

**Main site redesign step 4 (2026-11-29):** phone pass on 14 live pages × 3 phones (iPhone SE, iPhone 13, Pixel 7): only real defect was /docs scrolling sideways on iPhone SE (long inline addresses), fixed with overflow-wrap. Independent review (separate context, read-only, re-fetched live JSON) found no security or blocking bug; fixed its honesty edge cases: overdue corporate actions shown as 'overdue since' (not 'none'); unknown checks print 'unknown'; failed reads say 'unavailable right now' and degraded cards cache 60 s; stale NAV marked; hero summary adds unknowns and the rule-based status; case-insensitive /stocks lookup; HTML 404 for people; canonical = og:url; market coverage wording. Not changed: hard-coded '13 read-only tools', '$0.05', '3 a day' (static copy, MCP test enforces the tool count).

**Main site redesign step 3 (2026-11-29):** one coverage palette (full #0000FF, market #6B5CF5, identity #6E6E7E, unverified #B04A4A) in site.css, the homepage and the share cards; Explorer shows a coverage bar and coloured pills (full → market → identity); stock pages use the shared covPill; market-level stocks no longer say 'corporate actions only'. Also fixed: /stocks/{symbol}.png returned 404 in production (route pattern), PR #63.

**Main site redesign step 2 (2026-11-29):** shareable stock cards: /stocks/{symbol}.png (1200×630, built from the Asset Check and corporate-action events: official NAV or, without a NAV feed, the verified DEX price; DEX vs NAV with 'above threshold' when it is; next corporate action or 'none on keldrin's calendar'; coverage colour; dated; 'Not advice') and /stocks/{symbol} share page (og:image, redirects to the Explorer). Explorer stock pages get Share on X / Copy link / Card image. Step 1 homepage merged (#61) and live.

**Main site redesign step 1 (2026-11-29, founder-approved plan):** new homepage: live 'Try it' Asset Check reveal for NVDAc/AAPLc/TSLAc (free route, steps shown immediately), live counts from /v1/stats, three doors (REST/MCP/x402) with copyable commands and pricing line, proof folded behind 'Read how we verify', coverage split from /v1/assets with one colour per level, closing portal, footer glow; feedback form, legal links and Somehow Internet credit kept. About 3,200 words down to under 600. Next: step 2 shareable stock cards, step 3 coverage colours on Explorer.

**Stock ID page polish (2026-11-29, PR #59, founder-approved after outside design feedback):** full-screen hero web; real example cards gliding (addresses hidden, data as of 29 Nov); about half the text cut, methodology folded; closing 'portal of light' call to action that returns to the address box; blurred web texture in the footer (own artwork, no AI images, founder's choice); card colour per identity (COLOURS in stockid.ts, contrast-tested). Founder launches the thread tomorrow from their personal account.

**Stock ID stats page (2026-11-29):** public page at /stockid/stats (founder approved, public), live from /v1/stockid/stats, which now includes `series` (cards revealed per UTC hour, last 24, and per day, last 30) from stockid_series() (SECURITY DEFINER, reader only; migration 023 + supabase/029 applied to production). Founder declined per-visitor limits and a Vercel spend cap (wants no limits if the campaign goes viral). Launch-day counters include team testing; no reset done. Note: the planned verifier step 2 migration is now supabase/030 (029 taken).

**Stock ID live audit (2026-11-29):** after #55/#56, live checks on iPhone profile pass (count-up, reveal for pioneer/diversified/builder/explorer/burn/contract, 1200×630 cards and OG, share text < 280 chars, Genesis numbers match the database, no errors). Founder confirmed Base's 100,000+ milestone date as 28 Nov 2026. Follow-up fix: Early Explorer card line was cut off; shortened, with a test that every identity line fits.

**Stock ID landing page redesigned (2026-11-29):** /stockid is now a standalone campaign page (no site nav): full-screen hero with Base's 100,000+ credited to Base, example identity collection, step-by-step reveal overlay, Genesis snapshot from /v1/stockid/stats (genesis_snapshot, index block), methodology table separating Base's figure from keldrin's Coinbase-only count, campaign OG image /stockid/og.png. Card is now horizontal 1200×630 (X link-preview shape) with fixed date format and tabular numbers; page fonts match the main site (Inter 400–700, JetBrains Mono); hero web animates (rings turn and breathe, lean toward pointer/phone tilt; off for reduced motion). Pioneer window changed 30 → 7 days (727 wallets); revertible in GENESIS.pioneer_days. Waiting on founder review.

**Stock ID: Genesis Edition built (2026-11-29):** /stockid generator, card PNG at /stockid/{address}.png, share page
with X preview, campaign counters and /v1/stockid/stats. Holder index (migrations 020–022 + grants 026–028 applied):
25.5M Transfers since block 49,874,556 → 78,248 wallets have held a Coinbase tokenized stock, 40,636 hold now, 2,398 app
contracts excluded (as of block 63,863,672). Smart wallets count as wallets (EIP-7702 / ERC-4337 entryPoint()). 7/7
sampled first-held dates match Alchemy's transfer history. Daily robot step `holders-index` keeps it current.

**Phase 5 weekly dataset built:** robot step `weekly-report` (first edition on the next robot run), served at
/research/latest.json|.md (docs/research/WEEKLY_INTELLIGENCE_REPORT.md). Migrations 019/025 applied.

**Domain (2026-11-29): usekeldrin.co is live.** DNS on Namecheap; Vercel: apex = Production, www → 308 → apex,
keldrin.vercel.app unchanged. All references moved to usekeldrin.co (PR); CLI 0.7.3 and MCP registry republish are founder
clicks. **Vercel shows an overdue invoice (payment failed): the founder must pay it or both domains go offline.**
SENTO research done (docs/research/SENTO.md); SENTO replied 2026-11-29 (own contracts from block 55,114,700, stock quote assets since 12 Nov, events-only history; recorded in section 9, unverified). Phase 6 stays on hold (founder, 2026-11-29: focus on the Stock ID campaign and launch).

**keldrin-powered app on Bankr's platform (2026-11-28, corrected 2026-11-29):** https://bankr.bot/apps/keldrin-adoption
was built by the founder through the founder's own Bankr account. It proves the API can power an external app; it is
**not** independent adoption (CUSTOMER_DISCOVERY.md evidence classes). External recurring users: 0 measured; external
paying customers: 0.
Video A rendered with live numbers (docs/launch-video). CLI 0.7.2 on npm. Open audit items: free-try race, overview
cache bypass (needs a Vercel preview test), writer review grants on core tables, role tests in CI.

**Explorer fix (audit finding 1).** /v1/overview took 12–13 s against a 13 s budget and often returned 503:
each build made 306 database round trips, 169 of them one reconciliation lookup per record per stock. Now 96
(events read once per answer; reconciliations and records batched). A failed rebuild serves the instance's last complete
overview (≤ 30 min, labelled); query strings redirect to the single cached URL. CLI 0.7.2 merged (PR #43); the
founder runs "Publish CLI to npm" (the session's GitHub token can't start workflows).

**Agent visibility (Alex Astro, CD-006/007).** Landing page problem section (PR #42). New /agents guide: MCP setup for
Claude Code, Cursor and Claude Desktop, the existing 12 tools (kept in step with the server by a test), example prompts,
x402 for agents, reproducible demo `scripts/mcp-demo.mjs` (7/7 steps pass against production). Quickstart in three
paths on homepage and docs. Fixed: MCP replies are now single-line JSON (the `npx keldrin mcp` stdio bridge needs one
message per line); a new npm release (0.7.2) would add the CLI-side fix too, and needs founder approval to publish.

**Production issue found and fixed (PR #41, merged):** after run #15 (success, 23 min) loaded Bankr, `/v1/pairs/overview`
(and so the Adoption page) answered 500: the per-stock query took longer than the reader's 8 s limit on 132,557 Bankr
swaps. Rewritten as grouped one-pass queries: 24 s → 0.4 s locally, `/v1/pairs` 7 s → 0.4 s, output identical row for
row. Clanker kept working throughout.

## Earlier on 2026-11-28

**Now (2026-11-28): Clanker v5 integration and coverage fixes BUILT** (approved: "Approve everything and build").
Real-chain run: 547 stock-paired launches on 53 stocks, 5,502 swaps, all 547 pools and the recount independently
CONFIRMED. Independent review found a sell-side tax error and 6 robustness gaps; all fixed. New: `/v1/assets/{c}/adoption`,
`/v1/pairs`, `/v1/pairs/overview`, MCP `get_adoption` / `list_stock_pairs` (12 tools), `/adoption` page, Explorer
section, a reason for every missing capability, DEX discovery for all 435 tokens. **Next:** apply migrations 013/017 on
Supabase, founder merges the PR, the robot backfills on its first run; then founder tells Stanislou (draft provided).
Not a partnership.

**Latest (2026-11-28, CD-004/005).** Stanislou (Clanker ecosystem) tested the API and asked for Clanker v5 support
and wider coverage. Research done, **nothing built**: docs/research/CLANKER_V5.md, ASSET_COVERAGE_AUDIT.md,
STOCK_PAIR_INTELLIGENCE.md. Key findings: v5 pools price the community token *in* the stock, so they can never give a
stock price (hooked pools stay excluded from DEX pricing); 546 stock-paired launches on 53 stocks, 5,477 swaps;
13/435 full coverage because Coinbase publishes only 14 NAV feeds and the 14th (COINc) is not yet in its token
registry. Corrected: Base blocks are 0.2 s, not 2 s (ONCHAIN_EQUITY_INTELLIGENCE.md). **Next:** founder approves or
rejects the stock-pair MVP and the coverage fixes; founder sends the reply and questions to Stanislou.
Launch video C is made; ideas A and B saved in docs/launch-video/IDEAS.md.

## Earlier on 2026-11-28 (roadmap approved; Phase 1 "launch ready")

**Current state.** Live at https://keldrin.vercel.app:
- REST API, remote MCP (10 tools), CLI 0.7.1 on npm, and the MCP Registry listing (0.7.1, active).
- x402 snapshot and report on Bankr ($0.05; 3 payments onchain, all keldrin's own tests).
- Website: Explorer (company logos), Playground and Transparency.
- Positioning locked (POSITIONING.md); roadmap approved (ROADMAP.md).
- No confirmed users, integrations or revenue. MAXXAGENT agreed to test. BankrBot/skills PR #879 is open.

**Phase 1 (ROADMAP.md): live since #32 (2026-11-28).** Payment count live (3, all own tests). Next on branch: earnings releases (Phase 6.2, approved) and Phase 3 outreach drafts.

**Phase 1 items:**
- risk endpoint (1.2);
- coverage levels (1.3);
- payment count stored by the robot (1.4; migration applied to Supabase);
- privacy and terms page (1.1; text needs the founder's approval).

**Open:**
- verifier login (1.5, founder creates it);
- independent review and external tests (1.8);
- listings (1.9);
- hackathon (Phase 2, deadline 2026-12-12).

---
## History: 2026-11-27 (Phase 3 done: production API live)

**Phase 2 gate passed** (BACKEND_PROOF.md). The read-only API is live in production (founder decision 2026-11-27). No confirmed users, integrations or revenue.

## What exists
- Corporate-action feed for all 435 Coinbase tokenized stocks on Base, independently verified (13 applied actions).
- SEC linkage: company identity, declaration filings, dated dividend declarations (9), reconciliations (13).
- Leading calendar: 13 upcoming dated adjustments (SEC + issuer-announced), 34 issuer-announced without a dated declaration yet.
- Alchemy log index: full coverage; 47 announced-not-applied actions; 0 undisclosed multiplier changes.
- Supabase (private `keldrin` schema, RLS, read-only role, append-only) as the primary store; local PGlite for tests.
- Read-only API live: /v1/events, /v1/changes, /v1/calendar, /v1/actions, /v1/assets, /health, /openapi.json, /llms.txt.
- 80 tests; CI green; manual research workflow (disabled until enabled).

## Findings
- 8 of 9 dated dividends adjusted on the payable date; MRVLc 8 days late; PMc ×1.5588 vs a $1.60 dividend (lead, not a claim).

## Waiting on founder
- Phase 4 approval (scheduled research so the live API stays fresh before GOOGLc Dec 14 / NVDAc Dec 23).
- Decision on the proposed scope changes from Customer Discovery 001 (below).
- Gold-set annotation (research/gold/README.md).
- DMs with Hector (CD-001) and the live-API test request to Bankr (CD-002); founder sends, Claude only drafts.

## Phase 3 progress (approved 2026-11-27)
- Done: /v1/events (integrator field shape: status predicted|confirmed_onchain|verified_matched|late, confidence never guessed, warnings), /v1/changes?since= diff feed, rate limit, CDN cache headers, generic 500s, OpenAPI 0.3.0, docs/API_QUICKSTART.md, Vercel function bundle (api/index.mjs, CI checks it matches source), read-only Postgres adapter, reader role defaults pinned in Supabase. 80 tests.
- Live check on Supabase data: 60 events (13 predicted high, 7 verified_matched, 1 late, 5 confirmed_onchain, 34 predicted without date); PMc flagged with a magnitude warning.
- Waiting on founder: reader login password + Vercel project + DATABASE_URL (docs/DEPLOY_VERCEL.md); then preview verification; production only on approval.

## Phase 3 deployment (2026-11-27)
- LIVE: https://keldrin.vercel.app (deployed by founder; read-only DB login; TLS verified). All endpoints verified (BACKEND_PROOF.md).
- Decided 2026-11-27 (DECISIONS.md): production API; data rights handled (founder); Vercel Pro; x402 later. Still open: custom domain after brand clearance.
- Next: Phase 4 — scheduled research (GitHub Actions) writing to Supabase so the live API stays fresh; batch Supabase writes.

## Customer Discovery 001 (2026-11-27)
- CD-001 Hector (Stocks Maxxing Telegram admin): asked for earnings, dividends and onchain data; suggested a token. Prospect only. CD-002 Bankr unchanged (prospect). See CUSTOMER_DISCOVERY.md, docs/DEMAND_MATRIX.md, docs/INTEGRATION_PIPELINE.md.
- Token: exploratory only (notes kept in the private repo). "Public calls" and "a treasury of stocks" conflict with CLAUDE.md; nothing built.
- Proposed scope changes (TASKS.md T021–T026; T020 earnings releases approved and built 2026-11-28): announced upcoming earnings dates; headline results; derived ex-dividend date; dividend history; asset context endpoint; DEX market data and fundamentals as P1. Excluded: results vs expectations (needs licensed consensus).
- Recommended order: Phase 4 scheduling first, then earnings.

## Phase 4 (approved 2026-11-27) — DONE
- Done: keldrin_writer role (live, NOLOGIN), writer adapter, 6-hourly schedule (disabled until RESEARCH_ENABLED), real-Postgres test, full pipeline proven as the writer role (BACKEND_PROOF.md).
- LIVE: GitHub Actions runs research every 6 hours (01:23, 07:23, 13:23, 19:23 UTC); first run succeeded (BACKEND_PROOF.md). Pause by setting RESEARCH_ENABLED=false.
- Next (agreed route): founder sends Bankr and Hector the live link (Claude drafts); then SKILL.md + MCP (needs approval of T028/T029); demo and submission Dec 5–12.
- Minor: GitHub warns that the pinned actions target Node 20 (still running on Node 24); bump the pins in a later PR.
- Breakra study: docs/BREAKRA_STUDY.md (lessons for x402, MCP, SKILL.md and metrics; proposals not approved).

## Customer Discovery CD-003 (2026-11-27)
- MAXXAGENT: strongest signal so far (they built NAV history, risk, sessions and a B20 watcher themselves). Feasibility report: docs/research/FEASIBILITY_CD003.md.
- Verified gaps: no NAV-history API; corporate actions only by UUID at Coinbase. Coverage limit: NAV feeds exist for 14 of 138 tokens.
- Proposed revised plan (awaiting approval): Phase 5 NAV history → Phase 6 per-asset intelligence + skill.md → Phase 7 front page + launch check (Monday); MCP after Monday.
- Open: Chainlink data rights; freshness (6-hourly vs hourly).
- CD-003 follow-up: MAXXAGENT agreed to test endpoints (not an integration). Plan with acceptance criteria: docs/PLAN_DEVELOPER_RELEASE.md. Developer docs drafted (live vs planned labelled). Waiting on founder: approve Phase 5; the Chainlink-data decision; rate-limit approach; DEX price now or later.

## Phase 5 (approved 2026-11-27): NAV history built and verified locally
- 13 feeds / 36,375 rounds / 0 missing / 13 of 13 independently CONFIRMED (BACKEND_PROOF.md). The endpoint is built and **switched off** (NAV_HISTORY_PUBLIC) until the founder decides on Chainlink data rights.
- Supabase tables are live (empty until the first scheduled run after merge).
- Next: founder merges the PR → the scheduled run fills Supabase → founder decides on rights → enable → send MAXXAGENT the test link. Independent reviewer pass before go-live. Then Phase 6 (market-context) on approval.

## Competitive review 001 (2026-11-27): Proof of Stock
- Complementary: they do authenticity plus the live premium and sessions; Keldrin does history, corporate actions, risk and research. In their public code, none of our 8 core capabilities were found (docs/research/PROOF_OF_STOCK.md). No direction change.
- Effect on Phase 6 (proposed): don't build DEX price or premium; keep market context focused on Chainlink round age and staleness, plus corporate actions per stock.

## Phases 5b + 6 (approved 2026-11-27)
- 5b: official NAV history (live windows; phase-1 decimals conflict excluded); verifier on Base's public RPC; 13/13 CONFIRMED. Independent re-review running.
- 6: market context, per-asset corporate actions, testing package built; 99 tests. Not deployed (needs a merge; NAV-based routes stay off until NAV_HISTORY_PUBLIC=true).
- Next, Phase 7 (approved): front page, final independent review, outside-in tests on the preview, go-live by the founder, message to MAXXAGENT. Founder inputs needed: feedback channel, name on the page.

## Phases 8–10 (approved 2026-11-27: "approve 8–13")
- Phase 8, DEX price: built, independently reviewed (1 blocker + 7 findings, all fixed: depth capped by real pool balances, uncapped v4 pools need corroboration, >1% fee pools excluded, gap vs NAV withheld when the NAV is stale). 416 pools, 13/13 CONFIRMED locally after the fixes. Not deployed: needs the PR merged, then one scheduled run fills dex_pools and dex_reviews in Supabase.
- Phase 9, remote MCP at POST /mcp (6 read-only tools) + server.json for the MCP Registry: built, not deployed (same PR).
- Phase 10, CLI `npx keldrin` (npm/): built, 4 offline tests, CI checks the bundle matches the source. The name `keldrin` was free on npm on 2026-11-27. The founder publishes (`npm publish` from npm/).
- Tests: 119 pass, 1 skipped.
- LIVE (2026-11-27): PR #16 merged, run #6 green; /dex live for 11/13 tokens and independently re-checked; /mcp live; CLI published as keldrin@0.6.0 on npm (founder). Next: Phase 11 x402 on approval of the host + payout address. Then Phase 11 (x402: needs payout wallet address, facilitator route, price), 12 (website from the founder's design + feedback form), 13 (launch).

## Phase 11 (approved 2026-11-27): paid x402 on Bankr + 3 free tries
- Live on Bankr (deployed by the founder from Bankr chat; Bankr's test calls cost $0.10): keldrin-snapshot and keldrin-report, $0.05 USDC on Base, payout to the founder's Bankr wallet 0xb98f…fa91. Self-contained (read the free API), never charged on incomplete answers. Bankr's reported answers match production data. Not verified from this session: the 402 terms (x402.bankr.bot is blocked by this session's network).
- LIVE: /v1/snapshot and /v1/report with 3 free complete answers per client per day (counted in Supabase), then 402 with the Bankr links (PRs #18–#20). Single-browser check by the founder pending.

## Phase 12 (approved 2026-11-27): website
- Built: public/index.html (keystone logo, lowercase wordmark, Base colours, halftone/flow/count/marquee/reveal animations with reduced-motion support, live numbers from /health, /mcp and one market-context call; never the metered snapshot), POST /v1/feedback (validated, honeypot, 5 per client per day, stored only through feedback_submit; IP never stored). API index also at /v1.
- LIVE: site at keldrin.vercel.app (PR #21); feedback storage approved, applied and checked. The founder reads submissions in Supabase → Table Editor → schema keldrin → feedback. Next: Phase 13 (launch).

## Phase 13 (approved 2026-11-27, expanded scope 2026-11-28): launch readiness, IN PROGRESS
- Done: /skill.md and /start.md; x402 forwards on our origin + OpenAPI paid paths; MCP/CLI snapshot+report (never auto-pay); status checks; payer counter; independent launch review (10 findings fixed or accepted); NAV before_coverage fix; MCP Registry description fix; external tests 30/30 + CLI; real paid x402 tx 0x5c3665fc…ab05; MAXXAGENT package; listings research; operations audit; launch report (docs/LAUNCH_REPORT.md); research schedule every 8 h (GitHub Free).
- Not complete until the founder actions in LAUNCH_REPORT §9 are done (rate-limit rule, Bankr redeploy, CLI 0.7.0, MAXXAGENT message, listings, hackathon submission).

- 2026-11-28: founder actions done: rate-limit rule live, MAXXAGENT package sent, Bankr snapshot redeployed (v2); CLI 0.7.0 publish running. Analytics added (same-origin). Next-phase proposal written (docs/PUBLIC_PRODUCT_EXPERIENCE.md), awaiting approval. Brand unchanged by founder's instruction.
- 2026-11-28 (later): approved public product built: snapshot batched into one multicall (1.3 s locally), /v1/overview + /v1/stats, Explorer, Playground, Transparency pages; README rewritten; Bankr skill PR prepared. Awaiting merge, then outside tests.

# Backend proof register — PHASE 1 PASSED LOCALLY (release pending)
No live event or implementation verified. This file is the frontend gate.

| Gate | Required evidence | State |
|---|---|---|
| Source access | live request and response shape, rights ledger | PARTIAL: live and reproducible (Coinbase registry/actions, Base RPC, SEC data.sec.gov); rights for Coinbase payloads still unknown; SEC Archives blocked (D2) |
| Asset identity | issuer record, chain/contract and underlying class | PASS for token identity (435/435 verified onchain ×3 runs); underlying share class not yet evidenced |
| Real event | source document, typed record, facts and locators | PASS: 13 real applied corporate actions, schema v0.2, every value with tx/block locator |
| Independent verification | reviewer context/run, claim verdicts and payload hash | PASS: separate code path, 39/39 reviews CONFIRMED (13 records × 3 runs), hash-bound; tamper tests REJECT |
| Storage and correction | migration, duplicate/revision tests | PASS: append-only triggers; 3 runs → 13 records, max revision 1 (idempotent); correction → revision 2 tested |
| REST | reproducible request, response and errors | PASS (localhost only): sample consumer validates schema, arithmetic, freshness for 4 tokens; 400/404/409 paths tested |
| Controlled runs | 3 successful runs, latency and failures | PASS: 3/3 runs ok, ~95 s and ~435 RPC calls each, 0 failures |
| Release | founder approves scope, entitlement, data policy and deploy | PENDING: not deployed; needs founder approval |

For each proof append date, commit, command, actual exit code, output path, source URL/retrieval time, review verdict, known limitations and next action. Do not use synthetic fixture as real proof. No polished frontend before the backend gate is accepted. A minimal local evidence page may be planned, not treated as product proof.

## 2026-11-27 Phase 0 observations (research probes, not backend proof)
- Commit: this session's Phase 0 commit. Commands: research/phase0/README.md. Outputs: research/phase0/evidence/onchain-observations-2026-11-27.md.
- Exit codes: onchain/receipt/nav scripts 0. Log-scan script failed (`-32011 request limit reached`, exit 2). SEC Archives HTTP 403.
- Review verdict: none (no independent review has run). These are probes by the plan's author, so they do not satisfy the "Real event" or "Independent verification" gates.
- Next action: Phase 1 after founder approval (PHASE0_PLAN.md).

## 2026-11-27 Phase 1 proof (local)
- Commands: `rm -rf data && npm run discover` ×3, `npm run proof:googl` after run 1, `npm test`, `npm run serve` + `node examples/consumer.ts`. Logs: research/phase1/runs/.
- Results: identity 435/435 verified each run; 13 corporate actions (12 cash dividends, 1 8-for-1 split); verdicts CONFIRMED 13/13 per run; DB after 3 runs: 13 records (max revision 1), 39 CONFIRMED reviews, 13 served. RPC calls 436 / 437 / 434. Tests 47/47 pass (offline, on recorded real responses).
- Deep proof: GOOGLc ↔ Alphabet XBRL $0.22 (accn 0001652044-26-000084); reviewer CONFIRMED all claims; status `partially_reconciled` (share class and record/pay dates unknown, D2).
- Coverage cross-check: the 13 actions found by onchain bisection are exactly the 13 tokens the issuer registry shows with multiplier ≠ 1.
- Independent code review (fresh context): 10 findings (7 important), all fixed with regression tests before the final runs.
- Limitations: notice-only announcements are included only when the issuer record lists them (no eth_getLogs on the public RPC); A→B→A multiplier changes between samples could be missed; not deployed; no external users.
- Next action: founder reviews the PR and decides D2, D9 and Phase 2 scope.

## 2026-11-27 Phase 2 gate — PASSED (Supabase primary store; local API only, not deployed)
- Command: `bash scripts/phase2-gate.sh` (3 runs: supabase migrate → discover → reconcile → calendar → supabase check; then API on Supabase + outside consumer). Logs: research/phase2/runs/.
- Per run: identity 435/435 verified; 13/13 issuer actions CONFIRMED; 13/13 SEC reconciliations (partially_reconciled) with reviews CONFIRMED; calendar 54 entries all CONFIRMED (13 upcoming, 34 announced-only, 7 applied; 9 pre-issuance declarations listed as not applicable). Step times ~600 s discover, ~80 s reconcile, ~400 s calendar.
- Idempotency: Supabase records 26 after runs 1, 2 and 3 (13 originals + 13 correction revisions created once when the RPC source changed to Alchemy); confirmed 13 each run; reviews/calendar snapshots append only.
- Security (each run): RLS on 8/8 tables; anon and authenticated denied; read-only role reads 13 confirmed and cannot write; records append-only; Data API exposes only public, graphql_public. Rollback test: migrations replay idempotently and the test schema drops.
- API on Supabase + consumer: /health 200, /v1/actions 200, /v1/calendar?state=upcoming 200 (13 entries, GOOGLc 2026-12-14 … CSCOc 2027-01-20), bad input 400; consumer schema-valid, confirmed, arithmetic-checked, fresh.
- Coverage: Alchemy log index (blocks 49851727–62907003): 60 actions; all 13 applied match bisection; 47 announced not yet applied; 0 undisclosed multiplier changes.
- Bugs found by the gate and fixed with regression tests: local/Supabase revision divergence (0 servable, fail-closed); SQL literal corruption in parameter inlining.
- Not done / limitations: gold set unannotated (0/16, needs a human); share class not evidenced; Supabase writes are one statement per request (~10 min per discover run; batch in Phase 4); API still localhost.

## 2026-11-27 Phase 3 — live deployment verified (https://keldrin.vercel.app)
- Deployed by the founder from `main` on Vercel; DATABASE_URL uses the read-only `keldrin_reader` login (transaction pooler); TLS verified with DATABASE_CA_CERT (Supabase root CA).
- Live checks: `/`, `/health` (status ok, 435/435 identities, 13 confirmed), `/v1/events` (60: 47 predicted, 7 verified_matched, 5 confirmed_onchain, 1 late), `/v1/events?status=late` (MRVLc), `/v1/changes?since=…`, `/v1/calendar?state=upcoming`, `/v1/actions`, `/v1/assets` all 200; bad input 400; unknown route 404; POST/PUT/DELETE/PATCH 405; headers `access-control-allow-origin: *`, `x-content-type-options: nosniff`, CDN cache HIT.
- Outside consumer (examples/consumer.ts) against the live URL for GOOGLc, MRVLc, NVDAc: schema-valid, confirmed, arithmetic re-checked, data fresh.
- PMc served as verified_matched/medium with warning `multiplier_change_unusually_large_for_cash_dividend`.
- Issues found during deployment and fixed: catch-all routing (PR #6), root path (PR #7), TLS verification needed the Supabase CA (config). 
- Limitations: data refreshes only when a research run writes to Supabase (no schedule yet — Phase 4); Coinbase registry rights still unknown while some registry-derived fields (symbol, ISIN, issuer status) are now publicly served; Vercel plan/commercial use to confirm before charging.

## Phase 4 — scheduled research (2026-11-27, in progress)
- Approved by the founder ("approve Phase 4").
- Built: least-privilege `keldrin_writer` role (supabase/006_writer.sql), a direct Postgres writer adapter (`--db=pg`, KELDRIN_WRITER_URL), and a 6-hourly schedule in research.yml (still gated by RESEARCH_ENABLED). Runbook: docs/PHASE4_SCHEDULE.md.
- Live Supabase: migration applied; `supabase check` shows the writer can read confirmed records and is denied DELETE, UPDATE on records, schema_migrations and CREATE TABLE; anon/authenticated still denied; records still append-only.
- Real Postgres 16 (local, throwaway): test/pg-writer.test.ts passes (writes, idempotent rerun, same payload hash as PGlite, 8 denied operations, reader sees the writer's rows). The full pipeline as keldrin_writer: discover 13/13 CONFIRMED → reconcile 13 (partially_reconciled/CONFIRMED) → calendar 54 entries (47 issuer-announced) → discover again added 0 revisions. 9m07s total.
- PROVEN in GitHub Actions (2026-11-27, run 46001591228, #3, success in 8m51s): discover wrote to Supabase as keldrin_writer (13/13 CONFIRMED, created=false: no duplicates), then reconcile and calendar. The live API showed it right away: /health last_run 12:47 UTC; /v1/calendar snapshot 12:51 UTC with 54 entries. Earlier runs: #1 skipped (RESEARCH_ENABLED added as a secret, not a variable); #2 failed at the first RPC call (BASE_RPC_BEARER dropped from the workflow; fixed in PR #11). Neither wrote anything.
- Known behaviour: changing the RPC provider changes `sources[].url`, which creates a new record revision (a correction, by design).

## Phase 5: NAV history (2026-11-27)
- Approved by the founder ("approve the direction and Phase 5"). Acceptance criteria: docs/PLAN_DEVELOPER_RELEASE.md §2.
- Built: `004_nav.sql` (nav_feeds, nav_rounds, nav_reviews; append-only), `supabase/007_nav_grants.sql` (RLS; reader SELECT; writer SELECT+INSERT), `src/pipeline/navIndex.ts` (Coinbase /nav-feeds discovery cross-checked onchain; every phase walked to its true last round: current phase = latestRoundData, closed phase = the aggregator's latestRound()), `src/verify/navVerify.ts` (independent transport and decoding), `src/lib/sessions.ts` (NYSE 2026–2027, fails closed outside), `GET /v1/assets/{contract}/nav/history` (round and daily intervals), CLI `nav-index`/`nav-verify`, and a step in the scheduled run.
- **Off in production** until the founder decides on Chainlink data rights: the route returns 503 `NAV_NOT_ENABLED` unless `NAV_HISTORY_PUBLIC=true` is set in Vercel.
- Proof (local store, live Base data, research/phase5/runs/):
  1. **NVDAc first:** 2,065 rounds (phase 1: 115 = aggregator latestRound 115; phase 2: 1,950 = aggregator latestRound 1950), 0 missing; verifier sample of 54 matched exactly; re-run added 0.
  2. **All feeds:** 13 feeds, 36,375 rounds, 0 missing; nav-verify 13/13 CONFIRMED (~700 rounds re-read, 0 mismatches). ANTc's feed is named "Coinbase ANT / USD" (accepted as one of two exact forms).
  3. One Coinbase-listed feed (token 0xb200…c85a) was rejected: the token wasn't in that local registry copy. It fails closed; the scheduled run uses a fresh registry.
  4. Endpoint served locally: daily closes skip Thanksgiving; the first round equals the onchain value measured earlier (206.70999999 on 2026-08-03); bad input → 400; no feed → 404; unverified → 503.
- Tests: 93 pass + the real-Postgres writer test (now covering the NAV tables). Supabase: migrations applied; rollback test replays cleanly; writer INSERT yes / UPDATE no; anon no access; RLS on.
- Review: an in-session code review found 8 issues; 7 were fixed (closed-phase truncation at a window gap, the public-before-rights gate, impossible dates, pre-market values as closes, an unbounded daily query, the summary file in records/, timestamp precision). **An independent reviewer context has not been run yet** (the founder asked not to re-run the review in this pass): still to do before go-live.
- Not yet proven: the GitHub Actions run filling Supabase (after merge) and the deployed endpoint (after merge + the founder's enable decision).

## Phase 5b: independent review fixes (2026-11-27)
- An independent reviewer (a separate context given only the diff and the acceptance criteria) found 1 blocker and 9 other items. Blocker: aggregators overlap in time (phase 2 published from 2026-08-05, the proxy switched at block 49,669,080 on 2026-08-07, and phase 1 kept publishing to about 08-14), so overlapping rounds were served as one history.
- Fixed: live window per phase (binary search on historical phaseId(), stored in `nav_phases`); aggregator decimals per phase (phase 1 = 18 vs proxy 8 → not official); "official" rounds only by default, `include=all` with flags; time-ordered round paging; review-covered rounds filtered by the max round id the review saw (not by timestamp); gaps retried every run; the verifier checks phase/aggregator/decimals per row, one aggregator per phase, the live-window boundary block and the aggregator decimals, and uses Base's public RPC (a different provider from the indexer); UNKNOWN_ASSET vs NO_NAV_FEED; quality fields (missing round ids, in-session gaps p99/max, overlap excluded, phases, coverage note); DST daily-close tests; CI symbols input.
- Not done: a separate verifier database role (nav_reviews is still written by keldrin_writer). It needs a new founder-created login; recorded as a follow-up.
- Live proof (local store, research/phase5/runs/2026-11-27-nav-verify-5b-public-rpc.log): all 12 two-phase feeds switched at block 49,669,080 (matches the reviewer's independent measurement for GOOGLc); 13/13 CONFIRMED via the public RPC; official rounds e.g. NVDAc 1,920 of 2,065 (30 overlap excluded; phase 1 excluded for its decimals conflict).
- Observation for Phase 6: the longest in-session gaps between rounds reach about 6 h on some feeds, so staleness must be judged per feed (p99), not by one fixed threshold.
- Tests: 94 pass + the real-Postgres test. Supabase migration 005/008 applied.

## Phase 5b re-review (2026-11-27)
- A second independent review found no blocker (the overlap blocker is resolved) and 5 should-fix items, all fixed: per-row decimals served from the round's own aggregator (phase-1 rows: 18 decimals, raw answer only, `nav: null` with a reason; found on TSLAc); phase-boundary search throws on transient errors, self-checks, and re-searches a stored boundary that fails; the review pins the phase rows it checked (`phase_observed_block` in `covered`) and the API serves only those; the verifier checks each window's end, that the current phase has none, and the stored times against block timestamps; the verifier marks UNSURE if it reads through the same RPC host as the indexer, and records its host.
- Not done (nits): `nav_feeds.decimals` is stored once (a proxy decimals change makes the verifier reject; it fails closed); no mocked-chain test of `indexFeed` gap retry; quality field names now `official_rounds` / `first_official_round_at` (plan wording updated).
- Live: 13/13 CONFIRMED with all new checks (research/phase5/runs/2026-11-27-nav-verify-5b-rereview-fixes.log).

## Phase 6: market context, per-asset corporate actions, testing package (2026-11-27)
- Approved by the founder ("i approve everything so start 5b and the rest").
- Built: `src/lib/marketSession.ts` (session open/pre/after/closed/weekend/holiday/calendar_not_covered, next open/close, last close; staleness classes with a per-feed threshold from the verified p99 in-session gap), `GET /v1/market/session`, `GET /v1/assets/{contract}/market-context` (latest NAV read live from Base's public RPC, round id, age, staleness; degrades to nav: null with a reason; no DEX price; behind the NAV switch), `GET /v1/assets/{contract}/corporate-actions` (per-asset verified events with multiplier/uiMultiplier before/after, effective time, announcement txs, evidence links). OpenAPI 0.5.0, llms.txt.
- Real outputs (local verified store + live Base reads) in docs/developers/examples/. The first capture showed NVDAc pre-market with NAV 152.84717833 (round 36893488147419105182, updated 13:23:06Z), expected_closed; the re-capture now in market-context-NVDAc.json shows 152.07176143 (round 36893488147419105183). Both were live reads at their times; the test fixture reuses the first values. Daily closes Nov 17–25 had no missing days; GOOGLc corporate actions with evidence links.
- Measured limitation: in-session gaps between official rounds are long (NVDAc p99 ≈ 3.7 h, max ≈ 6 h), so `unexpectedly_stale` is a conservative alarm. Documented in docs/developers/DATA_FRESHNESS.md.
- Tests: 99 pass (+ the real-Postgres test). Independent review of Phase 6: still to run in Phase 7.
- Testing package: docs/developers/QUICKSTART.md (rewritten), examples/, docs/partners/MAXXAGENT_TEST_MESSAGE.md (draft for the founder to send).

## Phase 6 independent review (2026-11-27)
- An independent reviewer found 1 blocker and 6 should-fix items (plus nits). Blocker: in an open session the staleness clock restarted at each open, so a NAV stuck for days read "fresh". Fixed with method v2 (trading seconds since the round, across days).
- Also fixed: the live round must come from a reviewed phase with matching decimals; impossible values refused; market-context and session never CDN-cached; corporate actions label issuer text (`issuer_context`), select the matching UIMultiplierUpdated, explain empty uiMultiplier fields (`legacy_event_only`) and state the calendar basis for unrecorded events; calendar edges explained (`note`, `calendar_coverage`); QUICKSTART `?ticker` corrected; the MAXXAGENT draft now says it must be sent only after switch-on; DST and edge tests added.
- Still to do at switch-on (Phase 7): re-capture the examples from production; record an independent latestRoundData comparison against market-context.
- Pre-existing, not changed: /v1/events recomputes `updated_at`, which makes /v1/changes noisy (to fix separately).

## Go-live of NAV history and market context (2026-11-27)
- The founder set NAV_HISTORY_PUBLIC=true after run #5 wrote pinned, CONFIRMED reviews for all 13 feeds (verifier host mainnet.base.org).
- Outside-in checks on production at about 14:43 UTC: market context for NVDAc → session open, NAV 146.90263224, round 36893488147419105190, age 68 s, staleness fresh. An **independent latestRoundData read through a different provider (Alchemy) returned the same round and answer (14690263224)**. Daily history: 9 trading days Nov 16–27, none missing, CONFIRMED. Audit view: phase-1 rows with 18 decimals and nav null. GOOGLc corporate actions: upcoming Dec 14 dividend (confirmed calendar entry) plus the applied one (legacy_event_only). Bad input 400, unknown asset 404, POST 405, market-context `cache-control: no-store`.
- Examples re-captured from production into docs/developers/examples/.

## Phase 8: DEX price, onchain (2026-11-27)
- Approved by the founder ("approve 8–13").
- Built: `006_dex.sql` (dex_pools, dex_reviews; append-only) + `supabase/009_dex_grants.sql`; `src/pipeline/dexPools.ts` (pools from the canonical Uniswap v3, Aerodrome v2 and Slipstream factories, plus plain no-hook Uniswap v4 pools from PoolManager Initialize events, against USDC/WETH/ETH); `src/verify/dexVerify.ts` (independent: factory getPool + token0/token1, v4 id = keccak(PoolKey) + StateView initialized; public RPC); `src/api/dex.ts` (live multicall at one pinned block: price per token, 2% depth estimate, main = deepest usable pool within 0.25x–4x of the median); `GET /v1/assets/{contract}/dex`; market context carries the DEX price and `nav_premium_pct`; CLI dex-index/dex-verify; a step in the scheduled run.
- Live proof (local store, live Base): 416 pools discovered for 13 tokens in 8 s; dex-verify 13/13 CONFIRMED, every pool re-derived (research/phase5/runs/2026-11-27-dex-verify-local.log). In session (≈14:5x UTC), DEX vs NAV: AAPLc −1.74% (v4 USDC, depth $7.8k), AMZNc −0.15%, ANTc +0.83%, CRCLc −0.28% (thin), GOOGLc +0.66%, METAc −0.15% (thin), MSFTc +0.84% (thin), MSTRc −0.23%, NVDAc +0.24% (v3 USDC, depth $8.6k), SNDKc −0.75% (thin), SPCXc +1.06% (thin). TSLAc and INTCc: no plain USD/ETH pool with usable depth; TSLAc's large pools are launchpad (hooked) pools paired with meme tokens, which are excluded by design. Uniswap v2 and PancakeSwap v3 were checked for both: none.
- Real v4 pool id reproduced in tests (NVDAc/ETH 0x08bc5d…e16).
- Tests: 108 pass + the real-Postgres test. Supabase migration applied.
- Independent review (separate context, re-read the code and chain): 1 blocker + 7 findings, all fixed:
  - Blocker, depth gaming: liquidity math alone can be inflated by unbacked liquidity. Depth is now capped by the stock the pool really holds (balanceOf) for Uniswap v3, Slipstream and Aerodrome v2. Uniswap v4 pools share one PoolManager balance, so their depth stays uncapped and a v4 pool can only be the main market if another pool agrees within ±2%. The outlier band is ±20% around the median of balance-capped pools (was 0.25x–4x).
  - Pools above 1% fee → `high_fee`, never main. `nav_premium_pct` is null with `premium_unavailable_reason` when the NAV is `unexpectedly_stale` or `unknown`; the note names the DEX block and the NAV round time.
  - v4 discovery reads logs in 2.5M-block chunks (halving a refused chunk), queries both currency orders, keeps factory pools if the log scan fails and reports `v4 log scan incomplete`; the start-block comment was wrong and is corrected (25,000,000, below the v4 launch on Base).
  - Coverage is keyed `venue:pool_ref` in the verifier and the API. 8 s in-process cache per token. Price math applies the decimal shift before dividing (full 18-decimal precision for either token order). `no_eth_usd` status; token decimals above 36 fail closed.
- Re-run after the fixes (live Base, block ≈63.07M, local store): dex-index 416 pools, 13 tokens; dex-verify 13/13 CONFIRMED with venue-keyed coverage. Main market now: AAPLc $358.07 v3 USDC (depth $1.6k; the deeper v4 pool is uncorroborated, so not main), AMZNc $252.62, ANTc $91.81, CRCLc $49.29 (thin), GOOGLc $274.37 (corroborated), METAc $630.21 (thin), MSFTc $494.21 (thin), MSTRc $81.68 (corroborated), NVDAc $149.78 (depth $9.4k, corroborated), SNDKc $683.19 (thin), SPCXc $132.35 (thin); TSLAc and INTCc none. Balance caps make depths smaller and more honest. Tests: 115 pass, 1 skipped.

## Phase 9: remote MCP server (2026-11-27)
- Built: `src/api/mcp.ts` (Streamable HTTP, stateless JSON-RPC; initialize/ping/tools/list/tools/call; 6 read-only tools calling the same functions as the REST API; tokens by address or exact symbol; API errors as isError with the same codes), POST /mcp as the only non-GET route (64 KB limit, rate limit, no-store), server.json for the MCP Registry, `src/version.ts` = package.json version.
- Smoke test against a locally served copy with live Base reads: get_market_context NVDAc → "market after; last NAV $149.61 (5 min old, expected_closed); DEX $149.78 (+0.1157% vs NAV)"; get_dex_price AAPLc → $350.35 on uniswap_v4 (USDC), 2% depth $7,848; get_nav_history TSLAc → 4 daily points, CONFIRMED.
- Fix found by the smoke test: a trading day after the newest indexed round was reported as "missing"; now reported as `not_yet_indexed_days`.
- Tests: MCP protocol, tools, errors, NAV switch, GET-only elsewhere.
## Phase 10: CLI `npx keldrin` (2026-11-27)
- Built: `src/npm/cli.ts` → `npm/cli.js` (zero runtime dependencies, Node ≥ 20): assets, actions, nav, context, dex, session, verify-nav (re-reads served rounds with getRoundData on Base and compares every field), verify-dex (re-reads the main pool's slot0 at the served block), mcp (stdio bridge to the remote /mcp). Exit codes 0 ok, 1 mismatch, 2 error.
- Earlier manual run against production: verify-nav matched every sampled round.
- Tests (offline, test/cli.test.ts): help/version/unknown command; symbol resolution; market context with the gap shown and withheld (never "null%"); verify-nav exit 0 on match and 1 on a 1-unit answer mismatch; MCP bridge answers requests and stays silent on notifications. CI rebuilds npm/cli.js and fails on any diff.
- `npm pack --dry-run`: 3 files, 4.7 kB. Not published: the founder publishes.

## Phase 8–10 go-live (2026-11-27)
- PR #16 merged by the founder; research run #6 (workflow_dispatch on 06e5655) succeeded in 18m 3s and filled dex_pools/dex_reviews in Supabase.
- Outside-in on https://keldrin.vercel.app (block ≈63,086,2xx): `/dex` serves a main market for 11/13 tokens (AAPLc $358.07, AMZNc $252.62, ANTc $91.81, CRCLc $49.37 thin, GOOGLc $274.37, METAc $629.63 thin, MSFTc $494.21 thin, MSTRc $81.80, NVDAc $149.78 depth $9.4k, SNDKc $683.19 thin, SPCXc $132.35 thin); INTCc and TSLAc `no_pool_with_usable_depth`. Matches the local post-review run.
- Independent re-check with the CLI (`verify-dex`) on a different provider (Alchemy) than the API's public RPC, at the served block: NVDAc, GOOGLc, MSTRc slot0 prices match the served price_quote.
- `POST /mcp` tools/list on production returns the 6 tools.
- Note: GitHub warns that the pinned checkout/setup-node/upload-artifact actions target Node 20 (forced to Node 24); harmless now, pin bump tracked as a follow-up.
- Published (2026-11-27): the founder ran "Publish CLI to npm" run #2; `keldrin@0.6.0` is on npm (latest). Run #1 stopped at publish (token lacked the 2FA bypass, nothing published); run #2 published, then its final npx check ran while npm was still processing the new package and failed. Fixed: the check now waits up to 10 minutes from an empty folder. Outside check from a clean folder: `npx -y keldrin@0.6.0 --version` → 0.6.0; `dex NVDAc` → $149.78 on uniswap_v3 (USDC); `verify-nav NVDAc --n=3` → 3/3 rounds match getRoundData via a different provider (Alchemy).

## Phase 11: paid x402 on Bankr + 3 free tries (2026-11-27)
- Bankr x402 Cloud (deployed by the founder from Bankr chat): keldrin-snapshot and keldrin-report at $0.05 USDC on Base, payout to the founder's Bankr wallet 0xb98f…fa91. Bankr's paid test calls ($0.10) returned values matching production (AAPLc NAV $358.33 / DEX $358.07; GOOGLc dividend Dec 14; NVDAc dividend Dec 23; 22 NAV closes; NVDAc depth $9,352). Not verified here: the 402 terms (x402.bankr.bot is blocked by this session's network).
- /v1/snapshot and /v1/report on Keldrin's API (PR #18). Outside test after the merge: 3 calls each said "2 left", because each request hit a fresh serverless instance and the count lived in memory. Fixed: the count now lives in Postgres (trial_usage, keyed on a salted 32-hex hash of the client IP, never the raw IP; rows older than 2 days deleted).
- Permission change approved by the founder ("approve the counter"): migrations 007_trial.sql + supabase/010_trial_grants.sql applied to Supabase. Checked as each role on Supabase: keldrin_reader can call trial_used (read-only) and trial_consume (only inside an explicit READ WRITE transaction; it fails in a read-only one); reader direct SELECT/INSERT on trial_usage → permission denied; reader UPDATE on assets → permission denied; keldrin_writer and anon cannot call trial_consume. Test row removed.
- Tests: 125 pass, 1 skipped (incl. two server instances sharing one count; the IP is not stored).
- Counter fix (PR #20): writeOne's guard did not match the statement it allows, so every write fell back to memory. Fixed with one shared constant; a real-Postgres test as keldrin_reader catches it (fails without the fix); CI now runs it on a Postgres service (127/127, 0 skipped in CI).
- Outside check after #20 (production): 4 calls → left 2, 1, 2, 2, and Supabase `trial_usage` holds 3 rows for today (n = 2, 1, 1): the database count works. This session's outgoing traffic leaves from rotating IP addresses (3 distinct client hashes for 4 calls), so a single-IP 2→1→0→402 sequence could not be shown from here; Vercel sets x-forwarded-for itself, so it can't be faked to test. To be confirmed from one browser by the founder.

## Phase 12: website + feedback (2026-11-27)
- PR #21 merged; https://keldrin.vercel.app/ serves the site (200, text/html); /v1, /health unchanged (200).
- Feedback storage approved and applied (008_feedback.sql, supabase/011_feedback_grants.sql). Per-role check on Supabase: keldrin_reader can call feedback_submit; reader and writer reading feedback → permission denied; anon → denied. Live check: a bad email → 400 BAD_EMAIL; one self-test submission through production → 200, stored (hashed client, 32 hex), then deleted.

## Phase 13: independent launch review (2026-11-27)
Reviewer in a separate context, branch claude/awesome-brahmagupta-9y3hiy; 133/133 tests; only unpaid GETs. Live 402 terms matched skill.md (v2, exact, eip155:8453, USDC, 50000, payTo 0x8AEE…01a0, 60 s).
1. Blocker: the live site predates this branch (/skill.md, /api/* 404). → Resolved by merging; status-check re-run after deploy.
2. skill.md misdescribed `late` (also means applied-late) and omitted `confirmed_onchain`. → Fixed.
3. Free-try check and count were separate; trial_consume never refused; DB failure fell back to per-instance memory. → trial_consume refuses past 3 (009 + supabase/012, applied; checked on Supabase: 1, 2, 3, then NULL; SECURITY DEFINER kept); counter fails closed (503 FREE_TRIES_UNAVAILABLE). Remaining race (parallel calls on the last try) accepted, bounded by the rate limit.
4. Salt fell back to a public string. → Salt is TRIAL_SALT or derived from the secret DATABASE_URL; refuses on Vercel with neither.
5. Overclaim: "every value independently re-checked". → Wording: records re-verified; NAV/DEX read live from independently checked feeds/pools (skill.md, site, llms.txt).
6. Snapshot included decimals-conflict stocks; list_assets said "verified". → Excluded in both snapshot builds; wording "indexed".
7. Error tables / Bankr report schema mismatched. → Fixed (NAV_NOT_VERIFIED, FREE_TRIES_UNAVAILABLE, BAD_ADDRESS scope; schema lists dex_pools).
8. Paid report does two DEX reads (two blocks possible). → Accepted, documented in its meta note.
9. Paid snapshot fan-out (~28 calls from Bankr's IP) vs per-instance 120/min. → Accepted; edge rule set at 300/min/IP.
10. status-check did not check maxTimeoutSeconds. → Added.
Tests after fixes: 137/137 with a real Postgres, 0 skipped. Bankr snapshot handler bumped to 1.0.1 (needs a redeploy from Bankr chat).

## Public pages: independent review after merge of #26 (2026-11-28)
Reviewer in a separate context; no blockers; 142/142 before fixes. Fixed on branch claude/awesome-brahmagupta-9y3hiy:
1. Snapshot could exceed Vercel's 15 s (8 s fast path + 12 s fallback). → One 13 s budget; fast path 6 s, fallback gets the rest.
2. One failed sub-call in the batch failed every stock. → Missing NAV round or DEX result falls back to that item's own live read.
3. A failed payment count was CDN-cached for up to 20 min; the scan had no deadline. → 8 s deadline; 60 s cache when payments are missing; per-instance block cursor so later counts scan only new blocks (test).
4. "DEX pools verified" counted discovered pools. → Counts pools in each token's latest CONFIRMED review (same rule as /dex); `discovered` shown separately (test).
5. "Cached up to 5 min" understated stale-while-revalidate. → "up to about 10 min old".
6. Unbacked page text ("one team testing", "13", "435"). → Removed / computed. External wallets: wording says only the payout wallet is excluded.
7. Filing links not checked. → Only https://(www.)sec.gov/ URLs are linked.
Nits fixed: playground no longer swaps a non-NAV token for NVDAc; keyboard focus and Enter on explorer rows; risk excludes provisional closes and says "last N returns"; v4 main pool links to Uniswap's pool page.
Checked onchain: tx 0x5c3665…ab05 status 1; payer = payout wallet 0xb98f…fa91 (founder's test, correctly not external).
Production at merge: /v1/stats returned x402_payments null (public RPC throttled; finding 3). Tests after fixes: 143 pass, 3 skipped (Postgres tests run in CI).

## Phase 1 of the approved roadmap (2026-11-28)
- **Risk** `/v1/assets/{c}/risk` and MCP `get_risk`:
  - Computed from the same official, non-provisional daily closes as /nav/history.
  - A window's figure is only computed from that full window (a 60-day value never comes from 30 days).
  - Drawdown names its peak and trough round ids.
  - Tests: closed-form volatility check, null-with-reason, drawdown and returns.
- **Coverage level** per token: full, market, identity or unverified, plus capabilities. Derived from identity_state and the latest CONFIRMED NAV and DEX reviews. Tests cover the pure rules and the SQL on the real schema.
- **x402 payment count:**
  - The robot step `payments-index` (Alchemy) scans incrementally from the last scanned block to head − 30 and appends to `x402_payments` and `x402_payment_scans`. /v1/stats reads the table instead of scanning at request time.
  - Migration 010 plus grants 013 applied to Supabase. Role checks: reader SELECT only; writer insert only, cannot delete; anon denied; RLS on.
  - A read-only dry run found 3 payments (0xe5e2213c…, 0x102877aa…, 0x5c3665fc…), all paid by the payout wallet (founder tests).
- **Privacy and terms** at /legal, linked from every footer and the feedback form. Its text awaits the founder's approval.
- Tests: 149 pass, 3 skipped (the Postgres tests run in CI).
- **Independent review (separate context):** 1 gate blocker (the legal text needs founder approval before going public), 7 should-fix and several nits. Fixed:
  - Legal claims now match the code: about 3 days of counter retention, the hash is reversible only with our secret key, payer wallet addresses of payments to keldrin are stored, the rate limits, the processors. Analytics now runs on every page.
  - The payments workflow step runs even after earlier failures, and evidence upload always runs.
  - /v1/assets survives a coverage failure (shown as "unknown").
  - Risk labels: `max_drawdown_last_90_closes`, `history_window` (400-day cap), `excluded_days_no_decimal_value`, and a `stale` flag (more than 2 trading days behind).
  - Coverage uses the newest feed (LEFT JOIN LATERAL, covered must be an array). "full" no longer claims DEX.
  - Payments scan only up to the finalized block, and a missing receipt fails the run. At most 50 tx hashes are listed.
- **Read-only check on Supabase with the new code:** coverage full 13 / identity 422 (1.4 s). NVDAc risk from 79 closes: 30-day volatility 104.59%, 60-day 76.02%, max drawdown −47.5% (2026-10-06 → 2026-11-20), not stale.
- Tests: 152 pass, 3 skipped.

## Earnings releases (ROADMAP 6.2, approved 2026-11-28)
- **Indexing:** SEC 8-K/8-K/A filings listing item 2.02 since 2025-01-01, read from the data.sec.gov submissions index *including its older pages*. Heavy filers keep only about a year in `recent`; GS's `recent` starts on 2025-11-26.
- **Re-check:** every release is checked against the filing's own -index-headers.html on www.sec.gov: form, item text, filed date, acceptance time (New York → UTC, DST-correct) and filer CIK. Only CONFIRMED releases are served.
- **Live check:** the latest release for NVDA, AAPL, GOOGL and MSTR was re-checked CONFIRMED (8, 8, 8 and 12 releases since 2025).
- **Database:** migration 011 + grants 014 applied to Supabase on 2026-11-28 (`supabase migrate` output: "applied 011_earnings.sql, supabase/014_earnings_grants.sql"). Role checks: reader SELECT only; writer insert only, cannot delete; anon denied; RLS on.
- **Independent review:** 1 blocker (the "since 2025" claim was false for heavy filers: fixed by reading the older pages), plus:
  - one company's SEC error no longer stops the others;
  - indexing and verifying are separate workflow steps;
  - verify is capped at 600 per run;
  - an UNSURE release is retried at most 3 times;
  - the filer CIK is checked;
  - a Z suffix is required on acceptance times;
  - `is_amendment` is added, and the wording is honest ("re-checked against the filing's own headers").
  - Still open (not a correctness issue): failed CIK lookups are not cached, so unresolved tokens repeat 2 efts calls per run.
- **First production run (2026-11-28, run 46124140712):** success. earnings-index: 435 tokens, 405 with releases, 3,355 releases, 30 not covered. earnings-verify: 600 CONFIRMED, 0 rejected. The run took 34 min, with 14 min of it spent on the earnings index.
- **Cost fix:**
  - Each company is re-read at most every 20 h (`earnings_scans`, migration 012 + grants 015 applied; role checks pass).
  - Failed SEC company lookups are recorded too, so they are no longer retried every run.
  - The verify cap is raised to 1,500 per run (600 took 3 min).
  - Expected steady-state run: about 18 min, the same as before earnings.

## Verifier login and link previews (2026-11-28, founder: "I approve, do what is left")
- **Verifier login.** Role `keldrin_verifier` created (supabase/016, applied; NOLOGIN until the founder sets a password).
  - What it can do: read the research tables, and append to nav_reviews, dex_reviews and earnings_reviews only.
  - Checked with SET ROLE: reading nav_rounds works (36,696 rows); appending a review works (rolled back).
  - Denied (permission denied): writing records, deleting nav_rounds, updating a review, reading feedback.
  - `nav-verify`, `dex-verify` and `earnings-verify` use `KELDRIN_VERIFIER_URL` when that secret exists, and otherwise log that they fall back to the writer login.
- **Link previews.** Every page has og:image (public/og.png, 1200×630, brand colours) plus a Twitter large-image card.
- **PR #22** (the superseded Vercel analytics PR) closed.

## Clanker v5 stock pairs and coverage fixes (2026-11-28, founder: "Approve everything and build")
- **Real-chain run on a fresh local database** (Base mainnet, Alchemy for the indexer, public RPC for the verifier):
  - `platforms-index`: blocks 53,331,374..63,455,122 → 547 launches paired with verified stocks, 5,502 swaps, 5,502 tax events, 0 rejected (~80 s).
  - `platforms-verify`: 547 of 547 pools CONFIRMED (pool id, pinned hook, `isLaunchToken`, the hook's own `poolConfig` token/stock/frozen tax, launch receipt); the scan window CONFIRMED (exact recount of launches, swaps, tax events, per-swap tax pairing with 0 unpaired, and gross volume; receipt spot checks on the public RPC). ~8 min, almost all of it public-RPC pacing.
  - Result through block 63,455,122: 53 stocks, 547 launches, 122 pools traded, 5,502 swaps; NVDAc 132 launches / 2,022 swaps / 1,070.22 NVDAc gross (20.04 tax); MUc 2,366 swaps.
- **Independent review** (separate context) found 1 blocker + 6 should-fix, all fixed:
  - Blocker: on sells the swap logs the stock BEFORE tax (buys: after). Confirmed on mainnet (sell tx 0x9123ad43…: pool released 15,902,377, tax 318,047, trader received 15,584,330). Volume is now computed per swap by direction; the verifier recounts gross with its own pairing. Real buy and sell receipts are test fixtures.
  - One bad window no longer freezes data (re-scan of REJECTED / thrice-UNSURE windows; newest scan per start block wins); the verified stock set is stored per scan and used by the verifier; a newly verified stock triggers one full re-scan; coverage's `onchain_adoption` uses the same verified windows as the endpoint; a coverage failure now gives `null` capabilities (Explorer keeps asking) instead of `false`; rejected pools are counted separately from pending ones; the hook's frozen tax is cross-checked; page parameters validated.
- **DEX discovery for all 435 tokens**, batched: ~30 s (was ~35 min one by one). Local run: 758 pools on 82 tokens; `dex-verify` CONFIRMED 82 of 82.
- **Tests:** 168 pass (11 new for platforms, 1 for coverage reasons, 1 for the SEC ticker).
- **Not yet in production:** migrations 013/017 must be applied before merging (the API reads the new tables); the robot backfills on its first run after merge.

## 2026-12-04 — Adoption totals and statistics (T088)
- **Measured on a full local copy** (all 4,608 o1 pools marked reviewed, 605k swaps): pool list 9.8–11.4 s with stale statistics; after `ANALYZE` 0.17–0.24 s; overview 0.05–0.12 s. `refresh_pool_totals`: o1 0.8 s (2,738 traded pools), Sento 0.1 s.
- **Equality:** overview, overview sort=7d, pairs, pairs sort=swaps: totals path deep-equal to the live path on the full copy and in `test/platforms.test.ts` ("pool totals"); a run for another block or time is never used; a tampered total shows through (no silent fallback).
- **Grants dry run** (scratch Postgres with the same roles, bundle applied twice): writer can refresh and analyze, cannot insert totals or core reviews; reader can read totals, cannot refresh.
- **Live read-only check:** 018 recorded; writer INSERT false on nav/dex/earnings/platform review tables, true on `reviews` (closed by 035).
- **Independent review** (separate context): no blocker. Fixed both should-fix items: `refresh_pool_totals` now refuses any point without a stored scan window ending exactly there whose latest review is CONFIRMED (the robot cannot freeze early or incomplete totals); the run is matched inside the same statement and a mismatch is answered from the live sum (no mixed-snapshot answers). Nit fixed: totals join swaps by pool only, exactly as the live sum. Tests added for both.
- **Tests:** 243 run, 237 pass, 0 fail.
- **Not yet in production:** the founder's SQL step (029 + 034 + 035); until then the API keeps the live sum.

## 2026-12-04 — Helpful errors and dependency update (T089)
- Ticker in an address slot → 400 with `did_you_mean` (contract and corrected URL, built only from the /v1/assets/<x> segment); ambiguous tickers never guessed; NVDA → NVDAc tolerated. Docs placeholder → told to fill it in. Guessed MCP paths → 404 WRONG_MCP_PATH (rate limit applies first). Tests: test/db-api.test.ts "helpful errors", test/usage.test.ts.
- Private log: only known route shapes are stored; anything else is stored as a kind (MCP path, scanner probe, docs placeholder, /v1/<listed word>, other). Preview tokens, dates and tickers are templated.
- viem 2.21.54 → 2.58.2 (released 2026-11-19), ws overridden to 8.23.0 (2026-11-12): npm audit 0 vulnerabilities. Two test helpers updated for viem's single-output encoding; a live multicall read on Base decoded correctly.
- Independent review: no blocker; all should-fix items fixed. Tests: 244 run, 238 pass, 0 fail.

## 2026-12-04 — Asset Check fail-closed (T090)
- `test/asset-check-failclosed.test.ts`: 42 tests. A healthy fixture reaches `all_checks_passed` (so the harness can pass), then 34 single-fault cases never do, each pinned to its own reason code and detail.
- Proof the tests bite: with the source changes stashed, 11 of them fail on the old code; with the fixes, all pass. A second review found two calendar-completeness gaps (skipped issuer side, half-written snapshot); fixed with a completion marker in `runs` (no new table, no SQL step); 6 more tests, which fail without the fix. Full suite: 280 pass, 0 fail.
- Production checks (read-only, 2026-12-04): calendar, NAV reviews and asset rows are all refreshed daily at ~21:25 UTC (so 72 h is safe); 13/13 tokens with an applied action have a matching stored multiplier; no nav_feeds row disagrees with its proxy decimals; 42 announced entries have no dated declaration.

## 2026-12-04 — Phase 3 (T096–T099, roadmap + analytics)
- Amount check: unit + DB tests (fits, does not fit, unknown; unreviewed/REJECTED feed and a 6-day-old round give unknown). Band [0.25, 2] chosen from the independent review's live measurement (AAPLc 0.66, GOOGLc 0.60, NVDAc 0.50).
- status_checks: PGlite tests (stored once per run id, numbers kept, details cut to 300, 120 rows/hour cap, half-stored runs excluded from uptime) and real Postgres 16 (writer stores only through status_check_record and reads history through status_check_last_value; no direct INSERT/UPDATE/DELETE/SELECT; the reader cannot store). Founder SQL step tested twice on a fresh Postgres (idempotent).
- status-check.mjs run against production: 14/14 checks passed. Weekly verifier dry run: NAV 30/30 matched, DEX 2 matched + 1 skipped, SEC 22/22 quoted clauses found, roadmap links ok.
- Not yet proven in production: the store job (needs the SQL step), /v1/analytics (deploys on merge), the extended-hours rhythm (measured from the robot's next run).
- Full suite: 306 tests, 299 pass, 0 fail, 7 skipped (Postgres tests, run separately: 7/7).

## 2026-12-07 — Verification week (T100–T101)
- Live, Base public RPC as the checker's provider, indexer host different: all 13 published corporate-action records re-derived → 13/13 CONFIRMED (17 claims each, incl. provider independence). Same host for both → UNSURE (fails closed).
- `node scripts/demo-wrong-data.ts` (live API + chain): verify-nav real → exit 0, one round +1% → MISMATCH exit 1; verify-dex real → match exit 0, price +5% → MISMATCH 4.76% exit 1; NVDAc record unchanged → CONFIRMED; multiplier +0.1%, block +1, another stock's contract → REJECTED.
- `npm test`: 321 pass, 0 fail, 7 skipped; real Postgres (pg-writer + bad-data-rejected) 26/26.
- First weekly verification (gh-47784500800-1): NAV 30/30, DEX 3/3, SEC 24/24, roadmap 36/36.

## 2026-12-11: Agentic Market x402 routes (PR, not deployed)

- Seven paid routes under /x402/*, settled by Coinbase's CDP facilitator, Bazaar discovery declared. Offline proof
  with a fake facilitator (test/x402-market.test.ts): no keys means 503 and no charge; no payment means 402 with the
  resource object and Bazaar info and schema; a verified payment settles only for a 200 answer; an error answer
  cancels; replaying the same payment is refused with no second settlement; an unreachable facilitator gives 503;
  credentials never appear in responses or docs; OpenAPI and llms.txt match the code.
- Direct payment counting (test/stats.test.ts): an EIP-3009 transfer of exactly $0.05 or $0.001 is counted;
  plain transfers, other amounts, reverted transactions and someone else's authorization are not; internal and
  external are split.
- Two independent reviews in separate contexts found no blockers. Fixed: duplicate headers, the CORS preflight,
  the retry wording after a lost settlement, token trimming, and tying each transfer to its authorization.
- Full suite: 344 tests, 337 pass, 0 fail, 7 skipped. `npm audit --omit=dev`: 0 vulnerabilities.
- Not proven yet: a real CDP settlement and the live validator (both need the founder's key and the merge).

- 2026-12-11, proven onchain: tx 0xc46f3c4a2dab9df3dbf824ddf10d9b997a5979f820a098bf187c709a8abe566b (Base block 69069479, status success). USDC transferWithAuthorization of 0.001 USDC from the Bankr wallet 0xb98f…fa91 to the direct payout 0x0AC6…9726, sent by the facilitator. The calldata carries the ERC-8021 suffix {a: "bc_51yh7k8a", w: "cdp_facil1"}: keldrin's builder code plus Coinbase's facilitator code.

- 2026-12-11: Coinbase discovery search for urlSubstring=usekeldrin.co (pasted by the founder) listed 3 of 7 routes: snapshot, events, adoption. The 4 that require a token were missing. Cause: a bare URL with no token answered 400 instead of 402. Fixed so that a request with no payment always gets 402, and a bad token is refused with 400 before any verification.

## 2026-12-18 — Faster Asset Check (T113, PR)
- Before (production, 18 Dec 07:26–07:39 UTC, 300 internal-marked calls, 6 stocks): p50 1.84 s, p95 2.2 s, max 9.6 s, 0 errors.
- Change: reads in parallel, one-token coverage, Server-Timing header (step names and ms only). Answers unchanged: a test compares the whole answer as JSON (key order included) with the DEX read delayed; it fails on the old code.
- Independent review (separate context): no bugs; risk noted: peak DB concurrency per request 3 → 4 on a 3-connection pool.
- Not proven yet: the production speed after deploy (same bench).
- 2026-12-18, after merge (#134), same bench: p50 1.26 s, p95 1.41 s, max 2.65 s, 300/300 OK (before: 1.84 / 2.2 / 9.6 s). Target p50 < 0.8 s not met. Server-Timing shows the market step (NAV + DEX reads) is now the slowest (0.7–1.5 s).
- 2026-12-18, after #135 (function region fra1, next to the database): same bench, p50 0.296 s, p95 0.823 s, max 0.969 s, 300/300 OK. Server-Timing sample: calendar 7 ms, events 52 ms, coverage 97 ms, market 288 ms, total 293 ms. Target met.

## 2026-12-18 — Content Desk (T121, PR)
- Backend first: GET/POST /v1/internal/content-desk (admin key only, no-store). Drafts come from listEvents, comparison episodes, issuance_events, assets counts, the overview (with its own build time) and usage_summary; nothing is typed in or generated by a model.
- Writes: one allow-listed statement, `content_desk_mark()` (security definer, EXECUTE only for keldrin_reader, append-only table, 300 a day cap). Approve rebuilds the draft server-side and compares its sha; posted/reopened act on the stored choice.
- Proof: test/content-desk.test.ts (12 tests: templates, fail-closed gaps, 409 on changed numbers, approve minutes later, posted keeps approved text, route auth, card templates kept off /cards). Full suite run before the PR. Not yet proven in production: needs the SQL step (036 + 042) after merge.

## 2026-12-28: x402 payment window pinned to 120 s

- Live terms fetched on keldrin-snapshot and keldrin-report?token=NVDAc: x402Version 2, one accept, exact, eip155:8453,
  USDC, amount 50000, payTo 0x8AEE…01a0, resource without query, maxTimeoutSeconds 120. All pass public/skill.md step 5.
- test/drift.test.ts: status-check MAX_PAYMENT_WINDOW_S == 120 == skill.md bound == Bankr skill copy == Bankr catalog.
- keldrin-snapshot 402 description links to https://usekeldrin.co/llms.txt (updated by the founder in Bankr chat,
  description only); matches bankr/bankr.x402.json word for word. Limitation: the handler code on Bankr was not
  re-verified by a paid call (no code change, no spend).

## 2026-12-29: Guard engine (#203) and admin login (#204)

- Proof: test/guard-api.test.ts, guard-tick.test.ts, guard-fixes.test.ts, guard-grants.test.ts (grants run under the real role names in PGlite: the API login reads no Guard table; the job updates only its columns; the admin login can call exactly the five guard_admin_* functions; the reader none of them). Full suite 572 run, 565 pass, 0 fail, 7 skipped.
- Production after merge: /v1/internal/guard 401 without the admin token; /v1/guard/usage 503 (Guard off); /health, /v1/assets 200.
- Not proven yet: the migrations on real Supabase (roles, RLS, pooler with a custom login); a live slow HTTPS webhook; delivery end to end with a real customer endpoint. All before any live key (G2).

## 2027-01-02: Guard daily credits (#225) and instant test alerts (#226)

- Proof in tests: test/guard-daily-credits.test.ts ($0 charges nothing; gifts first, once a day; low notice once; grace → paused with events kept and no alerts → top-up restart; zero-stock run does not end a pause; today only), test/guard-api.test.ts and guard-app.test.ts (instant webhook test signed with the endpoint's secret, Telegram through the bot, failure falls back to the job, another team can't claim), test/guard-grants.test.ts (050/056/051/057 under real role names). Full suite 630 run, 623 pass, 0 fail, 7 skipped.
- Production (read-only checks after applying 050 + 056 and 051 + 057): privileges as designed (guard_settings RLS on, no login has table rights; guard_credits_daily EXECUTE only for the writer; guard_admin_daily_price_set and guard_admin_billing only for the admin login; guard_test_claim/result only for the API login; all SECURITY DEFINER with a fixed search_path). Guard job 14:45 UTC: "credits: 0 charged, 0 state changes, 0 notices". Founder's wallet top-up recorded as one paid lot of 5.00 USD. Instant Telegram test delivered 0.1 s after it was created (the previous queued test took 497 s).
- Not proven yet: a non-zero daily amount in production (waits for G3); a grace → pause cycle on a real team.

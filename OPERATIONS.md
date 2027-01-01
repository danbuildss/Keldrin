# Operations and incident runbook
Proposed runtime: GitHub Actions/Aeon orchestrates bounded research jobs; TypeScript worker and Supabase store; REST via compatible host, Vercel candidate; UI only after backend proof. Confirm costs, region, quotas and runtime constraints. Cron is not a streaming feed. Use explicit environment variables, no default production credentials.

Set up separate repo and environment; run local tests; verify migrations in disposable DB; approve one real job; confirm private logs and source permissions; use staging; confirm kill switches; approve production. Monitor last successful fetch, verification lag, queue depth, stale observations, schema failures, cost/run and delivery errors. Alerts private first; Telegram optional with founder approval. Outage: pause source, mark unavailable/stale, do not silently serve old data as current, retry boundedly, reconcile and record recovery. Rollback: disable worker/paid routes, revert deployment, keep evidence and migrations reversible or forward-fix documented. Corrections: mark affected revision superseded/withdrawn, expose correction reference, draft public explanation for approval.

Session closure: log date/commit, tasks, files, test results, actual costs, failures, decisions requested, next action. Preserve Notes.MD. Do not call unverified tests passed. See memory/journal.md and templates/SESSION.md.

## keldrin Guard (T163, G1 founder-approved 2026-12-29; private beta, off until G2)
- Off by default: `/v1/guard/*` answers 503 until the server has `GUARD_KEY_PEPPER` (32+ characters) and
  `GUARD_SECRET_KEY` (32 random bytes, base64). The founder sets both in Vercel and in the `keldrin-research`
  environment; they never go in the repository, chat or logs. Changing `GUARD_SECRET_KEY` makes every stored webhook
  secret unreadable (deliveries fail with "signing secret unreadable"), so endpoints must then be re-created.
- Database: apply `044_guard.sql` then `supabase/050_guard_grants.sql`; then `045_guard_credits_codes.sql` then `supabase/051_guard_credits_codes_grants.sql` (beta codes, logins, credits).
- vAPI channel (2027-01-01): apply `046_x402_payment_codes.sql` then `supabase/052_x402_payment_codes_grants.sql`. The payment robot then reads the builder codes on each x402 payment (about 100 a run, older ones over a few runs); /v1/stats shows `external_by_channel` and /admin Channels shows "Paid calls by channel". Until then both show nothing for it and the payment count is unaffected. Publishing on vAPI is the founder's step (vAPI console key + payout-wallet signature), never the agent's.
- vAPI listings: claimed by origin with `vapi claim https://usekeldrin.co --well-known` (founder, on their computer). `/.well-known/vapi.json` names the founder's vAPI account wallet; vAPI re-reads it about daily and releases the listings after 3 failed days, so keep it served. Payouts stay on DIRECT_PAY_TO.
- Accounts and keys: `POST /v1/internal/guard` with the admin token, `{"action":"create_account","name":…,"plan":"pilot"}`
  then `{"action":"create_key","account":"ga_…"}`. The key is shown once; send it to the team privately.
  `{"action":"revoke_key","account":…,"prefix":…}` revokes. `GET` gives an overview without keys or secrets.
- Closing an account: `{"action":"close_account","account":"ga_…"}`. Keys stop and webhooks are wiped at once;
  the daily cleanup (03:00 UTC run, or `guard-tick --cleanup`) removes the rest after 30 days, and old alerts,
  deliveries and counts per the approved retention (docs/guard/API.md).
- The job holds only `GUARD_SECRET_KEY` (to sign webhooks); the API-key pepper stays on the website server.
- Admin login (independent re-review 2026-12-29): the admin functions run only as `keldrin_guard_admin`
  (supabase/050), which can run nothing else and read no table. The website's API login cannot run them.
  Setup before any live key: give the role a password in Supabase (`ALTER ROLE keldrin_guard_admin WITH LOGIN
  PASSWORD '…'`, typed by the founder in the SQL editor; then delete that query from the editor's history/snippets),
  build its pooler connection string like the reader's (no `sslmode=` in it, so the CA certificate setting applies),
  and set it in Vercel as `GUARD_ADMIN_DATABASE_URL`. Without it `/v1/internal/guard` answers 503.
- Job: `.github/workflows/guard.yml` (no schedule; runs only when `GUARD_ENABLED` is `true`), started every 5 minutes by
  the scheduler. Each run logs stocks, new events, queued, sent, retried, dead and switched-off endpoints.
- Load: per watched stock, 3 reads of keldrin's public answers per run (CDN-cacheable; not forced fresh).
- /admin "Guard (private beta)" section (G2 plan, founder-approved 2026-12-29): create a team, make a key (shown once
  with a copy button), cancel a key, close a team (type its name to confirm). Same admin token and admin login as
  `/v1/internal/guard`. Nothing there contacts a team.
- Test team for the dry run: /admin "Start test team" (or `{"action":"test_setup","symbols":["NVDAc","TSLAc","AAPLc"]}`)
  makes one team "keldrin test" with one watchlist at the lowest thresholds (gap 2%, liquidity 30%, no hold) and one
  webhook at `https://usekeldrin.co/v1/guard/test-hook/<endpoint id>`, keldrin's own receiver. No key is made; only one
  open test team at a time. The receiver checks every delivery's signature with that endpoint's secret and keeps only
  genuine ones (event id and type; 20 per endpoint, 24 h), shown in /admin. A bad signature gets 401 and is not stored, so
  it shows as a failing delivery. Close the test team when done.
- Health: each full job run stores a `runs` row of kind `guard`. `GET /v1/internal/guard-health` (keldrin's internal key
  only; not on the public /health, Guard being private) gives the last run and the test receiver's 6-hour counts. While
  the repository variable `GUARD_ENABLED` is `true`, the 6-hourly status check fails if the job has not run for 40 minutes
  or any alert to the test receiver is failing. Switching Guard off removes the check.
- Fair sending (G2 security review 2026-12-29): round-robin across accounts, at most 10 per account per run, an account
  whose endpoint times out twice gets no more sends that run, replays at most 20 an hour per account, and the sending
  budget (130 s) counts from the start of the run so the run finishes well inside the job's 5-minute limit.

## Short reuse of heavy reads (T162, founder-approved 2026-12-29)
- Each server instance keeps the coverage map (stored-record part), adoption totals, public usage counts and the Stock ID genesis snapshot for 2–5 minutes (`src/api/memo.ts`, `MEMO_TTL`). So a new review, launch or holder run can take up to 5 minutes to show on /v1/assets, /v1/pairs and /v1/stockid/stats. DEX usable-price flags and identity are not delayed (identity is read fresh on every call, so a failed identity shows at once). Failures are never kept.
- To turn it off (for example while debugging), set `KELDRIN_MEMO=off` in Vercel and redeploy.

## Automated checks (phase 3, founder-approved 2026-12-04)
Who runs what. A failed run emails the repository owner (GitHub's default notification); nothing is fixed automatically.
- **Every 6 hours** (`.github/workflows/status.yml`, started by cron-job.org): `scripts/status-check.mjs` reads public endpoints only. Service checks (site, API freshness under 30 h, MCP, agent guide, live chain read, x402 terms) plus data integrity: latest robot run ok; issued + not issued = tracked; on time + late + undated = confirmed records; external 5xx under 0.5% of external requests (usage window of /v1/stats); no corporate action past its payable date + 1 day unapplied; no NAV feed unexpectedly stale (regular-session or extended-hours rhythm) and none failing keldrin's own checks. Then a separate `store` job runs `scripts/status-record.ts`, which stores every result in `keldrin.status_checks` and checks the issued count against the last run: a fall, or a rise of more than 10 in one run, fails and needs a person. The store job uses the research robot's writer login (`KELDRIN_WRITER_URL`; its 006 grants, plus EXECUTE on the two status functions; nobody writes the table directly). It is kept apart from the check job, which has no secrets and is the only one that runs a package downloaded at run time (`npx keldrin`); the store job installs locked dependencies before any secret is set. A dedicated login with only the two functions would be tighter (founder decision, see the phase 3 PR). Every run ends with a `run stored` row holding the number of results before it. Until the founder SQL step (030 + 036) is run, storing prints a notice and the checks still alert.
- **Every 15 minutes** (`.github/workflows/issuance-watch.yml`, started by cron-job.org; freshness plan, founder-approved 2026-12-18): `node src/cli.ts issuance-watch` reads Coinbase's list and totalSupply of every token held as not issued (plus new contracts) in one batched read; only changed tokens get the nightly identity check and are saved; each change is logged in `issuance_events` (GET /v1/issuance/events). A Coinbase or RPC outage changes nothing and is stored as the run's outcome (exit 0); a database error fails the run. /health is `degraded` once no watch run has ended ok for 60 min (or the nightly run is over 30 h old or did not end ok); the status check fails on `degraded`, and the watchdog fails when `freshness.issuance.state` is `stale`. Before the first watch run the state is `not_started` and nothing alarms. Saves never go back in time (`upsertAsset` keeps the newer `observed_block`), so the nightly run cannot undo a newer watch read.
- **Every 15 minutes, same job** (comparison plan, founder-approved 2026-12-18): after the watch, `compareSources` compares Coinbase's list, the chain, Chainlink's CONFIRMED NAV feeds and keldrin's stored records (supply, multiplier, symbol, decimals, ISIN, NAV where Coinbase publishes nav_price, keldrin's issued state and multiplier) and logs each disagreement once when it opens and once when it ends (`source_disagreements`, GET /v1/comparisons). Unread values are not compared. A disagreement is data, not a failure; the comparison not running is (`freshness.comparison`, same 60-minute rule and watchdog alarm). On 18 Dec Coinbase's nav_price equalled Chainlink's latest round (value and time) for all 13 tokens that publish one.
- **Twice a day** (`.github/workflows/watchdog.yml`, GitHub's own schedule, so it does not depend on cron-job.org): `scripts/watchdog.mjs` fails, which emails the owner, when the last stored status run is older than 13 h (two missed runs) or the research robot's last run is older than 30 h, did not end ok, or started more than 30 h ago and never finished. Public endpoints only, no secrets. The stored history is public at /status (`/v1/status/history`); incidents are written up in `docs/incidents/` (template: `TEMPLATE.md`) and listed in `public/incidents.json`.
- **Weekly** (`.github/workflows/weekly-verify.yml`, Monday 06:17 UTC on GitHub's schedule, or by hand): `scripts/weekly-verify.ts` runs verify-nav / verify-dex on 3 stocks (rotating through every NAV feed) against Base's public RPC, re-opens every SEC filing linked from /v1/events with the repository variable `SEC_USER_AGENT` and checks its quoted clause is still there, and checks every proof link in `public/roadmap.json`. Results are stored as kind `weekly` by a separate job, as above (not counted in uptime). A stock with no usable pool is recorded as skipped.
- **All checks passed** (`uptime` on /v1/analytics) = share of 6-hourly runs in the last 30 days in which every check passed. Not classic uptime: a late corporate action or the 7-day 5xx share also fails a run. A run that did not happen, or was only partly stored (no matching `run stored` row), is not counted; "not yet measured" until runs are stored.
- **Monthly token checks:** only after launch, prepared by Claude and confirmed by the founder (not automated).
- **Content Desk** (/admin, founder-approved 2026-12-18): no job of its own. It reads live data when opened (corporate actions, comparisons, issuance events from the 15-minute watch, the overview, usage). Choices live in `keldrin.content_desk_marks` (append-only) through `content_desk_mark()`. If the table is missing the drafts still show and the buttons say "not set up yet". keldrin never posts.

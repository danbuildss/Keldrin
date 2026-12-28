# keldrin Guard: technical design (draft for gate G1)

Status: DRAFT for founder review at G1 (target 31 Dec 2026). Approved scope: founder G0, 27 Dec 2026.
Nothing here is migrated or deployed. Existing keyless endpoints, MCP and CLI are unchanged by every part of this design.

Guard watches a customer-supplied list of tokenized stocks and reports material changes with evidence, by signed
webhook and API. Facts with provenance, never signals or advice. Customer lists are assets, not wallets.

## 1. Event model

```json
{
  "event_id": "gev_01J…",                 // unique, stable; the idempotency key for consumers
  "type": "nav.stale",                     // see the table below
  "severity": "review",                    // info | review | resolved
  "asset": { "chain_id": 8453, "contract": "0x…", "symbol": "TSLAc" },
  "detected_at": "2026-12-28T14:05:12Z",   // when keldrin saw it
  "observed_at": "2026-12-28T14:00:03Z",   // block or round time of the source
  "before": { … }, "after": { … },         // the values that changed, typed per event type
  "evidence": [ { "source": "chainlink_nav", "ref": "round 18446744073709…", "url": "…", "block": "76…", "verification": "CONFIRMED" } ],
  "dedupe_key": "nav.stale:0x…:phase2:round123",
  "note": "Facts with provenance from keldrin's verified records. Not investment advice or a trading signal."
}
```

| Type | Fires when | Reuses |
|---|---|---|
| `corporate_action.upcoming` | a CONFIRMED calendar entry appears, or its date/amount/status changes | events.ts, calendar snapshots |
| `corporate_action.applied` | the onchain multiplier changes (`verified_matched`, or `review` if unmatched) | issuer action records, reconciliation |
| `nav.stale` / `nav.recovered` | staleness goes to `unexpectedly_stale` (regular or extended hours) / back to fresh | marketContext staleness |
| `price.gap_over` / `price.gap_back` | NAV vs main DEX gap crosses the threshold; back under threshold minus a hysteresis band | Asset Check gap logic |
| `liquidity.changed` | main-pool 2% buy depth changes by ≥ X% since the last emitted value, thin flag flips, or the main pool changes | dex.ts (tick walk) |
| `issuance.changed` | new_contract, first_supply, supply_to_zero | issuance_events |
| `source.degraded` / `source.restored` | a source fails / passes the status check | status checks |

Coverage per asset: not every stock has every input (dry run 27 Dec: 12 of 25 popular stocks have no NAV feed in
keldrin, so `nav.*` and `price.*` cannot fire for them). When a customer adds an asset, the API answers which event
types are `active` and which are `unavailable` with the reason, and the dashboard shows it. Guard never implies it
watches something it cannot see.

Rules: a detector that cannot read its source emits nothing for that asset and raises `source.degraded` (fail closed).
Every value comes from data keldrin already serves under its verification rules; Guard never emits from unverified data.

Implementation: pure detectors in `src/guard/detectors.ts`, input mapping in `src/guard/observe.ts`, dry run
`scripts/guard-dryrun.ts` (reads the public API only; writes nothing).

## 2. Detection loop ("detect once per asset, fan out")

`guard-tick` (GitHub Actions, started every 5 min by cron-job.org, like the issuance watch; watchdog extended):
1. Load the set of assets that at least one active watchlist contains (union).
2. Read each once at one block: `batchRead` (DEX), NAV round + staleness, calendar/events, issuance, status.
3. Compare with `guard_state` (last observed value per asset × detector); write new `guard_events` (append-only,
   unique `dedupe_key`), update `guard_state`.
4. Match events to watchlists (asset + type enabled + customer threshold) → `guard_deliveries` rows (pending).
5. Deliver pending webhooks (§4). A separate retry pass runs each tick for due retries.
Thresholds that differ per customer (gap %, depth %) are evaluated at fan-out time from the same observed values, so
detection cost does not grow with customers.

Latency stated publicly: typically within 5–10 minutes of keldrin being able to see the change; not real-time.

## 3. Data model (Supabase Postgres, new migration 042_guard.sql, not applied before G1)

| Table | Key columns | Notes |
|---|---|---|
| `guard_accounts` | id, public_id (`ga_…`), name, plan (`developer`/`team`/`business`/`pilot`), status, created_at | no email required in beta; contact kept privately by founder |
| `guard_api_keys` | id, account_id, prefix (first 8 chars, shown), hash (SHA-256 of the full key + server pepper), scopes, created_at, revoked_at, last_used_at | full key shown once at creation; never stored or logged |
| `guard_watchlists` | id, account_id, name, assets (contract list, max per plan), types enabled, thresholds jsonb, active | customer-supplied assets only; contracts must be in keldrin's asset registry |
| `guard_endpoints` | id, account_id, url (https), secret_hash + encrypted secret for signing, active, created_at, disabled_reason | secret shown once; rotation keeps old secret valid 24 h |
| `guard_state` | asset, detector, value jsonb, observed_at | internal, one row per asset × detector |
| `guard_events` | id, event_id, type, severity, asset, payload jsonb, dedupe_key UNIQUE, detected_at | append-only trigger, like investigations |
| `guard_deliveries` | id, event_id, account_id, endpoint_id, status, attempts, next_attempt_at, last_status_code, last_latency_ms, delivered_at | one row per event × endpoint |
| `guard_usage` | account_id, day, events, deliveries, api_calls | limits and billing evidence |

Isolation: every customer-facing query filters by the authenticated `account_id` in SQL (no client-supplied account
id is trusted); tests prove account A cannot read B's watchlists, events, endpoints or deliveries by any id.

## 4. Webhooks

- POST JSON, `content-type: application/json`, `user-agent: keldrin-guard/1`.
- Headers: `keldrin-event-id`, `keldrin-timestamp` (unix seconds), `keldrin-signature: v1=<hex HMAC-SHA256(secret, timestamp + "." + body)>`.
  Consumers reject if the timestamp is older than 5 min or the signature fails. Docs include verification snippets.
- Success = any 2xx within 10 s. Otherwise retry with backoff (1 m, 5 m, 15 m, 1 h, 3 h, 6 h, 12 h) up to 24 h, then
  `dead`; replay endpoint re-queues. Same `event_id` on every attempt (consumers dedupe).
- An endpoint failing for 72 h straight is disabled with a reason; the account sees it in the dashboard and API.
- SSRF: https only, port 443, resolve DNS and refuse private, loopback, link-local, CGNAT and metadata ranges, re-check
  at send time, no redirects followed, response body not stored beyond 512 bytes.

## 5. API (key required; all new, under `/v1/guard`)

`Authorization: Bearer kg_live_…` (or `kg_test_…` for the Developer plan). Rate limits per key.

| Method | Path | Purpose |
|---|---|---|
| GET/POST/PATCH/DELETE | `/v1/guard/watchlists[/{id}]` | manage assets, types, thresholds |
| GET | `/v1/guard/events?since=&type=&asset=&cursor=` | event history for this account's watchlists |
| GET | `/v1/guard/events/{event_id}` | one event with evidence |
| GET/POST/PATCH/DELETE | `/v1/guard/endpoints[/{id}]` | webhook endpoints; secret shown once |
| POST | `/v1/guard/endpoints/{id}/test` | send a signed `guard.test` event |
| POST | `/v1/guard/deliveries/{id}/replay` | re-queue a failed delivery |
| GET | `/v1/guard/usage` | plan limits and usage |

Errors follow the existing error shape and reason codes; OpenAPI and contract tests extended. MCP: read tools for
the caller's own events, behind the same key. Nothing changes for keyless callers.

## 6. Limits (beta values, to tune with measured cost)

| Plan | Assets | Endpoints | History | API calls/day |
|---|---|---|---|---|
| Developer (no payment) | 3 | 1 (test events + live) | 7 days | 1,000 |
| Pilot / Team | 50 | 5 | 90 days | 20,000 |
| Business | all covered | 20 | 1 year | 100,000 |

## 7. Security checklist for G2 (independent review)

Key hashing and one-time display; no secrets in logs, errors or analytics; account isolation tests; SSRF tests;
signature verification tests; replay window; rate limits; input validation on every field; append-only events;
admin actions only through the existing founder-authenticated /admin path; dependency review; no new third-party
services without approval.

## 8. Out of scope for v1

Personal wallet monitoring, P&L, email/Telegram delivery (only if pilots ask), card payments, any token logic,
real-time streaming.

## 9. Market-hours dry run (Mon 28 Dec 2026, founder-approved)
`scripts/guard-dryrun.ts`, 22 popular stocks, a pass every 5 min from 14:20 to 16:16 UTC (the NYSE open is 14:30).
It completed 23 of 24 passes; the job hit its 2-hour limit before the last pass. Read-only and public API only; nothing
was stored. Every event was hand-checked.

**Results**
- 22 events, all `liquidity.changed`. The baseline pass had 0, as required.
- No `nav.*`, `price.gap_*`, `corporate_action.*`, `issuance.changed` or `source.*` events.

**Open dip: 18 events in passes 3 and 4**
- At 14:31, nine main pools lost about 90% of their ±2% depth, and all nine were back by 14:36:
  TSLAc, AMDc, HOODc, NFLXc, AVGOc, LLYc, ORCLc, and INTCc and KOc (both flagged thin).
- Onchain check: `liquidity()` and `slot0` read at the block 1,500 before, the event block and the recovery block.
  - 7 of 9 pools: active liquidity really fell at the event block (NFLXc and INTCc to about 5%, KOc to 2%, AVGOc to 11%, HOODc to 18%, ORCLc to 29%, TSLAc to 39%) and was back for 5 of them.
  - AMDc and LLYc: active-tick liquidity alone doesn't settle the case either way, because depth is a tick walk over ±2%.
- Conclusion: these are true events (liquidity was pulled and replaced around the open), not detector errors. But a dip and recovery inside 5 minutes is noise for most customers.

**Slower increases: 4 events**
- AAPLc twice (from $31.7k to $41.5k to $54.1k), MSFTc ($13.0k to $17.9k) and METAc ($114k to $153k).
- Re-read live at 16:20 and still there: AAPLc $53.5k, MSFTc $18.3k, METAc $172k. True and persistent.

**False alarms**
- None found: no event contradicted its source.

**Held inputs (fail-closed, correct): 25 per pass**
- `nav` and `gap` for 12 stocks with no NAV feed (`no_nav_feed`, for example AMDc, PLTRc, NFLXc, JPMc).
- 1 unresolved ticker: QQQc returns 400 from market-context and is held, not guessed.

**Proposed for G1 (needs founder approval before build)**
1. `liquidity.changed` must persist for 2 consecutive passes (about 10 min) before it fires. In this run that removes the 18 open-dip events and keeps the 4 real increases.
2. Alternatively, offer a customer setting `liquidity_min_persist_minutes` (default 10), so a customer who wants the raw dip can still get it.
3. Remove QQQc from the default watchlist (it doesn't resolve).

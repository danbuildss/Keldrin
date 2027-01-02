# keldrin Guard API (private beta)

Status: built on a branch, not deployed. No outside team gets a key before G2 (security review + founder approval).
Design: [DESIGN.md](DESIGN.md). G1 decisions: approved 2026-12-29.

Guard watches the tokenized stocks **you** list and tells you, with evidence, when something material changes.
Events are facts with provenance from keldrin's verified records. They are not investment advice or a trading signal.

## Keys

- Every call: `Authorization: Bearer kg_live_…` (or `kg_test_…`). A key is shown once, when it is made.
  keldrin stores only a peppered fingerprint and the first 16 characters.
- No key, or a revoked key: `401`. Daily call limit used: `429` (resets 00:00 UTC). Guard not switched on: `503`.
- Every answer is `cache-control: no-store`.

## Plans (G1 D6)

| plan | stocks | endpoints | history | calls/day | watchlists |
|---|---|---|---|---|---|
| developer | 3 | 1 | 7 days | 1,000 | 1 |
| pilot, team | 50 | 5 | 90 days | 20,000 | 10 |
| business | 1,000 | 20 | 365 days | 100,000 | 50 |

## Routes

| method | path | what |
|---|---|---|
| GET | `/v1/guard/usage` | account, plan, limits, last 30 days of calls/events/deliveries |
| GET, POST | `/v1/guard/watchlists` | list; create (`201`) |
| GET, PUT, DELETE | `/v1/guard/watchlists/{gw_id}` | read; replace; delete |
| GET | `/v1/guard/events?type=&asset=&since=&before=&limit=` | your inbox, newest first; `meta.next` is the `before` for the next page |
| GET | `/v1/guard/events/{gev_id}` | one event with its delivery attempts |
| GET, POST | `/v1/guard/endpoints` | list; add a webhook (`201`, the signing secret is shown once) |
| PATCH, DELETE | `/v1/guard/endpoints/{ge_id}` | `{"active": false}` pauses; delete wipes the secret |
| POST | `/v1/guard/endpoints/{ge_id}/test` | send a `guard.test` event at once: `200` with `status: "delivered"`, or `202` with `status: "pending"` and the `error` when the send failed (the Guard job then retries it); at most 20 an hour |
| POST | `/v1/guard/deliveries/{gd_id}/replay` | send a failed or dead delivery again (at most 20 replays an hour per account; 429 after) |

Watchlist body:

```json
{ "name": "Main", "assets": ["0xb200…108c"], "types": ["corporate_action.upcoming", "nav.stale"],
  "thresholds": { "gap_pct": 2, "liquidity_change_pct": 30, "liquidity_persist_minutes": 10 }, "active": true }
```

- `assets`: contract addresses keldrin tracks (`GET /v1/assets`); anything else is refused (`UNKNOWN_ASSET`).
- `types` (default: all): `corporate_action.upcoming`, `corporate_action.applied`, `nav.stale`, `nav.recovered`,
  `price.gap_over`, `price.gap_back`, `liquidity.changed`, `issuance.changed`, `source.degraded`, `source.restored`.
- `thresholds` can only be stricter than detection: `gap_pct` 2–50, `liquidity_change_pct` 30–95.
  `liquidity_persist_minutes`: `10` (default) sends a liquidity change only when it is still there on the next check,
  at least about 5 minutes later; `0` sends every change at first sight, including short dips.

## Webhooks

- `https` on port 443, a host name (no IP literals, no user:password), resolving only to public addresses.
  The address is checked again on every attempt and the connection is pinned to it. Redirects are not followed.
- Headers: `keldrin-event-id`, `keldrin-timestamp` (Unix seconds), `keldrin-signature: v1=<hex>` where
  `<hex>` = HMAC-SHA256(your secret, `"{timestamp}.{raw body}"`). Reject anything older than 5 minutes.
- Any `2xx` within 10 s is success. Otherwise retries after 1 m, 5 m, 15 m, 1 h, 3 h, 6 h and 12 h, then the delivery
  is `dead` (replayable). An endpoint failing for 72 hours in a row is switched off, with the reason shown.
  Sends are shared fairly: each run serves every account's oldest delivery first, and an endpoint that times out twice
  in one run gets no more sends until the next run (nothing is lost; the attempt is not counted).
- The same event id is sent on every attempt: drop duplicates by `event_id`.

Verify (Node):

```js
import { createHmac, timingSafeEqual } from "node:crypto";
const ok = (secret, header, ts, body) => {
  const want = "v1=" + createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
  return Math.abs(Date.now() / 1000 - Number(ts)) <= 300 && header.length === want.length && timingSafeEqual(Buffer.from(header), Buffer.from(want));
};
```

## Keeping and deleting data (founder-approved 2026-12-29)

- Your alerts and delivery records: deleted after your plan's history window (7, 90 or 365 days).
- Daily counts: deleted after 13 months.
- A deleted webhook: its address and secret are wiped at once; the rest of its record goes 30 days later.
- Closing an account (ask keldrin): keys stop at once, webhooks are wiped at once, everything else is removed 30 days later.
- A daily cleanup at 03:00 UTC does this.

## Cadence

Every 5 minutes from 04:00 to 20:00 New York time on trading days (pre-market, session, after-hours); every 15 minutes
otherwise (G1 D4). Guard reads keldrin's own public answers, so an event never says more than those answers do.

# Nasdaq 23/5 readiness (phase 1, 2026-12-04)

## Public facts (re-check on the day)
- **Launch:** Nasdaq and NYSE Arca expect 23/5 trading to start on Sunday 6 Dec 2026. That is 21:00 ET Sunday, or 03:00 WAT on Monday 7 Dec.
  - The start is still "pending SIP readiness as well as any applicable SEC rule changes" (Nasdaq 23/5 hub, quoted by search results).
  - The SEC approved Nasdaq's 23/5 model on 10 Apr 2026 (Release No. 34-105199).
- **Hours:**
  - Overnight session: 21:00 to 03:55 or 04:00 ET. Nasdaq's hub gives 03:55; a law-firm memo gives 04:00.
  - A daily pause runs 20:00 to 21:00 ET.
- **Venues:** Nasdaq PSX and Nasdaq Texas do not take part at launch.
- **Sources:**
  - [Nasdaq 23/5 hub](https://www.nasdaq.com/23-5-trading). Direct fetch was blocked from keldrin's build environment; read through search results.
  - [Sullivan & Cromwell memo](https://www.sullcrom.com/insights/memo/2026/November/Preparing-Issuers-23-5-Trading)
  - [Databento](https://databento.com/blog/us-equities-overnight-trading)
  - [Jones Day](https://www.jonesday.com/en/insights/2026/09/nyse-and-nasdaq-move-to-23hour-trading-day-overnight-session-is-an-evolution-but-not-yet-a-revolution)

## What keldrin's own data already shows
These are read-only queries on production nav_rounds since 1 Nov 2026, covering 13 feeds. Hours are ET.

| When the round updated | Rounds | Value changed | Mean move |
|---|---|---|---|
| Regular session (09:30–16:00) | 8,561 | 8,561 | 0.63% |
| Pre-market (04:00–09:30) | 3,258 | 3,258 | 0.60% |
| After hours (16:00–20:00) | 1,567 | 1,567 | 0.59% |
| 20:00–21:00 | 332 | 332 | 0.53% |
| Overnight (21:00–04:00) | 1,707 | 1,706 | 0.52% |
| Sunday 20:00–21:00 | 200 | 200 | 0.83% |

The official NAV feeds already run **about 24/5, from Sunday 20:00 to Friday about 20:00 ET**. There are no updates from Friday night to Sunday 20:00, and since 1 Nov every update outside regular hours carries a new value. Holidays differ: there were no updates on Thanksgiving Day (25 Nov 19:58 to 26 Nov 20:00 ET), and updates stopped at about 15:00 ET on the early-close Friday 27 Nov.

An independent review re-derived these numbers with its own queries, per feed. All 13 feeds update overnight, from 35 changed rounds for AAPLc to 929 for SNDKc. It also matched one overnight round onchain (SNDKc, 2 Dec 02:11 ET) through getRoundData.

So the 23/5 launch does not newly make the NAV move overnight; it already does. What changes on 6 Dec is that the underlying stock trades on a lit exchange overnight.

## What was wrong, and what is fixed now
Several of keldrin's texts said that when the market is closed "the NAV is held at its last value" or "does not move". That is false for weekday extended hours. Corrected in:
- market-context `premium_note`;
- Asset Check reason texts `nav_held_market_closed` and `market_closed`;
- /docs;
- OpenAPI;
- the weekly research generator (future editions only; published editions are not edited).

The `session` values and reason codes are unchanged, so no client breaks.

## Known limits (proposals 1 and 2 approved and built 2026-12-04, phase 3)
1. **Staleness is judged only in regular-session time.** The Asset Check text for `nav_held_market_closed` now says so. A feed that stops overnight is not flagged until the next regular session. Proposal: a second rhythm for extended hours, measured from these rounds. **Built:** `staleness.extended` (src/lib/marketSession.ts). Limit found while building: inside their update windows the feeds are often quiet for hours (measured from the public round history to 4 Dec: longest quiet spell 2.9 h for ANTc up to ~14 h for AAPLc), so the threshold is never shorter than the longest normal quiet spell. A feed that stops for one night is therefore flagged only for the most active feeds; for slow feeds, only after a longer silence. It reads unknown until the robot's first run with this code measures the rhythm (at least 50 gaps since 1 Nov).
2. **Session labels.** `/v1/market/session` follows the NYSE regular-session calendar. From 6 Dec the overnight hours read "closed" while Nasdaq trades. Proposal: add an `extended_session` field (`pre` / `post` / `overnight` / `pause` / `weekend`) with the source and launch status. Keep `session` as it is. **Built:** `extended_session` (adds `regular` and `holiday`) and `overnight_session.status` (`not_started` → `announced_not_confirmed` from 6 Dec 21:00 ET; set to `confirmed_live` in code only after checking a primary source).
3. **Asset Check** keeps `market_closed` as review outside the regular session. Nothing changes until the founder decides. New: `nav_freshness` is a review (`nav_stale_extended_hours`) when the NAV is within its regular-session rhythm but past its extended-hours one.

## Observation plan for Sunday 6 Dec night
- **Monday 7 Dec:** after the robot's run (~21:23 UTC), re-run the query below for Sunday 20:00 ET to Monday 09:30 ET. Compare it with the four previous Sunday nights:
  - rounds per hour;
  - value changes;
  - mean move;
  - any feed that went quiet.
- **Re-check the launch:** confirm on the day that it actually happened (Nasdaq hub or news) before stating it anywhere.
- **No live polling is needed:** the nightly NAV indexer stores every round with its timestamp.

```sql
with r as (select f.symbol, n.answer, lag(n.answer) over (partition by n.feed_address order by n.updated_at) prev,
  n.updated_at at time zone 'America/New_York' t from keldrin.nav_rounds n join keldrin.nav_feeds f using (chain_id, feed_address)
  where n.updated_at >= '2026-11-01')
select date_trunc('hour', t) h, count(*) rounds, count(*) filter (where answer <> prev) changed,
  round(avg(abs(answer - prev) / nullif(prev, 0)) * 100, 4) mean_move_pct, count(distinct symbol) feeds
from r where extract(isodow from t) in (7, 1) group by 1 order by 1;
```

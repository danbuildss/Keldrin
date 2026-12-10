# Sotano integration (verified 2026-12-10)

Status: **integrated (in production)**, verified from the live site on 2026-12-10 (~10:10 UTC). Confirmed by Sotano to
the founder, who also saw the panel and its "Source: keldrin" link on the live coin page. Counted on /v1/stats from
2026-12-10 (founder-approved).

## What Sotano shows

A "stock facts" panel on Sotano coin pages, for the stock held by the coin's Sotano vault. Example page:
https://sotano.xyz/coin/0xb8ce0c99c702ce328f556972a8ecba8f3d7b2222

| Row on the page | keldrin field it comes from |
|---|---|
| US market (open/closed, next open or close, UTC) | `/v1/assets/{token}/market-context` → `data.market.next_open`, `next_close` |
| Price feed "Updated …", with a "Stale" label | `market-context` → `data.nav.updated_at`, `data.staleness.state` |
| Token identity: "Matches Coinbase list" / "Does not match Coinbase list" | `/v1/assets/{token}/check` → the `identity` check |
| Next dividend: "$X / share, date" | `/v1/assets/{token}/corporate-actions` → the predicted event's `per_share`, `payable_date` |

Attribution: "Source: keldrin", a link to https://usekeldrin.co under the panel, visible on the page.

How it calls keldrin: server side. The browser asks Sotano's own route `/api/stock-facts/{stock}`, and Sotano's server
reads keldrin. Sotano validates the keldrin responses with a schema (found in its public page script), so a malformed
answer shows "-" instead of a wrong value. Stocks Sotano does not support return 404 "Unsupported stock."

## Verification (2026-12-10, ~10:10 UTC; Sotano's route and keldrin read at the same moment)

| Stock | Field | Sotano | keldrin | Result |
|---|---|---|---|---|
| NVDAc | next open / close | 14:30 / 21:00 UTC | 14:30 / 21:00 UTC (session: pre) | match |
| NVDAc | feed updated | 09:01:26 UTC, not stale | `nav.updated_at` 09:01:26 UTC, `expected_closed` | match |
| NVDAc | identity | matches | `identity_verified` (pass) | match |
| NVDAc | next dividend | $0.25, 23 Dec | predicted $0.25, payable 2026-12-23 | match |
| TSLAc | next open / close | 14:30 / 21:00 UTC | 14:30 / 21:00 UTC | match |
| TSLAc | feed updated | 09:13:37 UTC, not stale | 09:13:37 UTC, `expected_closed` | match |
| TSLAc | identity | matches | `identity_verified` (pass) | match |
| TSLAc | next dividend | none | no events | match |

Supported stocks: of the 239 issued tokens keldrin tracks, Sotano's route answered for NVDAc and TSLAc only (one request
each, 2026-12-10).

## Limitations of this review

- The example coin is Sotano's own token (STNO). Its page also needs Sotano's separate data backend, which this review
  did not load; the founder confirmed the rendered panel and its link on the live page. The keldrin values were checked
  through Sotano's own route and its page script.
- Sotano's calls to keldrin are server side and carry no client tag, so keldrin cannot count them in its usage logs.
  Suggested: send `x-keldrin-client: sotano`.

## Wording notes (no issue found)

- "Closed" during pre-market is correct for the regular session.
- "$X / share" is per underlying share, as keldrin reports it. The token's multiplier is slightly above 1, so the
  amount per token differs slightly.
- keldrin's identity check confirms the token onchain against Coinbase's registry, so "Matches Coinbase list" is fair.

# Agentic Market listing: keldrin's own x402 routes

Approved by the founder 2026-12-11 (DECISIONS.md). Nothing is live until the founder merges the PR and adds the
Coinbase CDP key in Vercel. The routes are live (checked 21 Dec 2026: /x402/dex answers 402). Without the key every `/x402/*` route answers `503 X402_NOT_CONFIGURED` and charges nothing.

## Services (each listed on its own, under the keldrin brand)

| Route | Listed as | Price | Free alternative (unchanged) |
|---|---|---|---|
| `GET /x402/snapshot` | keldrin Snapshot | $0.05 | `GET /v1/snapshot` (3 a day) |
| `GET /x402/report?token=` | keldrin Report | $0.05 | `GET /v1/report?token=` (3 a day) |
| `GET /x402/check?token=` | keldrin Asset Check | $0.001 | `GET /v1/assets/{token}/check` |
| `GET /x402/events[?token=]` | keldrin Corporate Actions | $0.001 | `GET /v1/events` |
| `GET /x402/market-context?token=` | keldrin Market Context | $0.001 | `GET /v1/assets/{token}/market-context` |
| `GET /x402/dex?token=` | keldrin DEX Price | $0.001 | `GET /v1/assets/{token}/dex` |
| `GET /x402/adoption` | keldrin Adoption Intelligence | $0.001 | `GET /v1/pairs/overview` |

- x402 v2, scheme `exact`, `eip155:8453`, USDC `0x8335…2913`, payTo in `src/pipeline/payments.ts` `DIRECT_PAY_TO`
  (one constant, shared by the routes, the OpenAPI generator and the payment counter).
- Each 402 carries a `resource` object (url, description, mimeType, serviceName, tags, PNG iconUrl) and the Bazaar
  discovery extension (input example and schema, real output example). Listing text: what it returns, the free
  alternative, the docs link, "not advice; only a complete answer is charged". 500 characters at most (tested).
- Every 402 also declares keldrin's Base builder code `bc_51yh7k8a` (x402 builder-code extension, ERC-8021 app code `a`). A facilitator that supports the extension appends it to the settlement transaction's calldata; whether Coinbase's facilitator does is confirmed only by reading a settled transaction.
- Answers come from the same code as the free routes (no second data pipeline). Snapshot and report paid calls do
  not use a free try.
- Unchanged: every free REST route, MCP, CLI, the 3 free tries, and the Bankr x402 endpoints (`/api/snapshot`,
  `/api/report` rewrites and the `x402.bankr.bot` links).

## Payment safety

- No answer without a payment the facilitator verified. Only a complete 200 answer is settled; any other answer
  cancels the verified payment, so nothing is charged.
- One payment settles once: the payment is an EIP-3009 authorization with a one-time nonce, and the facilitator
  refuses a second settlement of the same authorization (Coinbase FAQ: reuse "is protected against replay"). A
  client that resends the same `PAYMENT-SIGNATURE` gets no second charge (tested with a nonce-tracking fake).
- Known limit (from the protocol): if settlement succeeds onchain but the facilitator's reply is lost, the payer is
  charged and gets `402 SETTLEMENT_FAILED`. The message tells them to check the transaction before paying again
  (Coinbase warns that a new payment while one is pending can charge twice).
- `CDP_API_KEY_ID` / `CDP_API_KEY_SECRET` live only in Vercel's environment; they sign a short-lived JWT per
  facilitator call and are never logged or returned (tested against responses, headers, llms.txt, OpenAPI, stats).
  The key holds no funds.

## Coinbase facilitator fees and economics (docs.cdp.coinbase.com, read 2026-12-11)

- Verification is free. Settlement: first 1,000 per month free, then $0.001 per successful settlement. A failed or
  declined settle is not billed. The facilitator pays Base gas out of that fee; USDC buyers need no gas token.
- Limits: no minimum or maximum amount found for `exact`; standard CDP API rate limits (429). Settlement about 1 s.
- Per call after the free 1,000 a month: $0.05 route keeps about $0.049; **a $0.001 route keeps about $0.000**
  (the fee equals the price). The $0.001 routes are for discovery and adoption, not revenue. If paid volume passes
  1,000 a month, the founder may want $0.002 for those routes (a price change needs approval).
- Listing upkeep: a route is dropped from Agentic Market after 30 days without a settlement.

## Internal tests vs revenue

The research robot (`payments-index`) now counts both rails onchain: Bankr-routed payments and direct payments (an
EIP-3009 USDC transfer of exactly $0.05 or $0.001 into the direct payout, with USDC's AuthorizationUsed event; a plain
transfer into the same wallet is not counted). Limit: the facilitator is not identified onchain, so if the payout address also receives other x402 payments of exactly those amounts, they would be counted too. **A dedicated payout wallet used only for keldrin keeps this figure clean.** `/v1/stats` shows `internal_test_payments` / `internal_test_usdc`
(keldrin's own wallets: Bankr payout, direct payout, and any wallet in `KELDRIN_INTERNAL_WALLETS`) apart from
`external_payments` / `external_revenue_usdc` (gross, before fees) and `by_rail`. **Add the wallet you test-pay from
to `KELDRIN_INTERNAL_WALLETS` in Vercel and in the robot's settings before the test payments.**

## Validation (after merge and the CDP key)

1. 402 terms (no payment, nothing charged), each should be HTTP 402 with a `payment-required` header:
   - https://usekeldrin.co/x402/snapshot
   - https://usekeldrin.co/x402/report?token=NVDAc
   - https://usekeldrin.co/x402/check?token=NVDAc
   - https://usekeldrin.co/x402/events?token=NVDAc
   - https://usekeldrin.co/x402/market-context?token=NVDAc
   - https://usekeldrin.co/x402/dex?token=NVDAc
   - https://usekeldrin.co/x402/adoption
2. Coinbase's validator (free, no key), once per route:
   `curl -s -X POST https://api.cdp.coinbase.com/platform/v2/x402/validate -H 'content-type: application/json' -d '{"resource":"https://usekeldrin.co/x402/check?token=NVDAc","method":"GET"}'`
   (or paste the URL at agentic.market's validate page).
3. One real paid call per route from a wallet listed in `KELDRIN_INTERNAL_WALLETS` (7 calls, $0.105 in total).
   Indexing on Agentic Market follows within about 15 minutes of each first settlement.

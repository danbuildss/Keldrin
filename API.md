# API proposal (v1, not implemented)
Canonical lookup is chain ID + contract address; ticker lookup is convenience only and rejects ambiguity. OpenAPI 3.1 contract, documented versioning and JSON schema. Cursor pagination, bounded limits, event time filters and stable IDs. All responses indicate as_of, schema_version and availability. Unknown values null, never zero or fabricated.

- GET /v1/assets — approved asset identity mappings, source and status.
- GET /v1/events?chain_id=8453&contract=...&since=... — verified corporate-event feed, cursor and timestamps. Primary MVP.
- GET /v1/events/{event_id} — evidence and revision history.
- GET /v1/assets/{chain_id}/{contract}/context — optional observed reference/freshness and relevant event summary, only after quality gate.
- GET /health — source health, lag and coverage; no secrets.

Canonical event fields: event_id, revision, schema_version, underlying {ticker, cik, share_class}, asset {chain_id, contract_address, issuer, mapping_source}, event_type, status (scheduled/announced/effective/cancelled), announced_at, effective_at (nullable), observed_at, facts (typed values, units, evidence IDs), interpretation (nullable), sources [{id,url,document_id,retrieved_at,locator}], verification {state,reviewed_at,limitations}, freshness {as_of,state}, supersedes (nullable). Observations separate from event facts. Reference semantics must distinguish total_return vs raw_equity; feed timestamp, currency and block when applicable.

Errors: 400 invalid request; 404 unknown asset/event; 409 ambiguous ticker; 429 rate limit; 503 unavailable critical source. Drafts never presented as verified. For x402 use documented 402 challenge and facilitator verification; quote fixed price only after cost/terms checks; demo target $0.02 per verified events request, proposed not committed. Free sample/health and approved paid endpoint. Do not represent x402 transfers as stock trading volume. Own x402 routes (approved 2026-12-11) for Agentic Market listing: /x402/snapshot and /x402/report?token= at $0.05; /x402/check, /x402/events, /x402/market-context, /x402/dex, /x402/risk, /x402/earnings (token=), /x402/agent/asset-check and /x402/adoption (listed as Adoption Intelligence) at $0.001 (risk and earnings added 2027-01-01 for the vAPI listing; each route's description answers what one call returns, what it takes and when to use another route); settled by the Coinbase CDP facilitator, payTo 0x0AC6f85C955c1658570e9d3d1CB3b3e72A1A9726, Bazaar discovery extension declared; same answers as the free routes; only a 200 answer is settled; 503 X402_NOT_CONFIGURED until CDP keys are set. MCP read-only tools mirror same REST results. API data is informational; not an oracle or order execution API.

v0.2: schemas/event-record.schema.json is an illustrative proposed contract, not an approved OpenAPI implementation. Keep schema, database projection and API response aligned. Payment is optional if blocked; no paid serving without rights and a tested settlement flow.

## Versioning and compatibility (approved 2026-12-19, live from API version 1.0.0)
- Within /v1 keldrin only adds (fields, reason codes, endpoints). Nothing is removed, renamed, or changed in type or meaning without at least 90 days' notice: an entry in public/changelog.json (/changelog) plus Deprecation (RFC 9745) and Sunset (RFC 8594) headers on every affected answer. A breaking change is /v2; /v1 keeps working at least 6 months after /v2 ships.
- API_VERSION (src/api/versioning.ts) is semver of the contract: minor = additions, patch = fixes, major = a new /vN. It is sent in the x-keldrin-api-version header on JSON answers and as meta.api_version when the answer has a meta object (not on images or redirects). The promise covers the OpenAPI description, the MCP tool list and /v1/reason-codes; undocumented fields may change. meta.schema_version ("0.2") and the npm package version are separate and unchanged.
- GET /v1/reason-codes lists every reason code. Codes are never reused or renamed; clients treat an unknown code as "review".
- test/contract.test.ts compares the live surface (routes, parameters, reason codes, Asset Check fields and check ids, coverage capabilities, MCP tools) with test/contract/v1.json. A disappearance fails unless deprecated with 90+ days that have passed; an addition fails until `node scripts/contract-snapshot.ts` is run with API_VERSION raised and a changelog entry added.

## Proposed endpoints (CD-003, 2026-11-27): NOT approved
Priority order by developer value ÷ effort:
1. `GET /v1/assets/{chain_id}/{contract}/nav/history?from&to&interval=round|daily`
2. `GET /v1/assets/{chain_id}/{contract}/corporate-actions`
3. `GET /v1/assets/{chain_id}/{contract}/risk`
4. `GET /v1/assets/{chain_id}/{contract}/market-context` (and `GET /v1/market/sessions`)
5. `GET /v1/assets/{chain_id}/{contract}/transfer-policy`
6. `GET /v1/assets/{chain_id}/{contract}/nav` (latest round with staleness classification)
Deferred: `…/liquidity` (third-party terms or own pool indexing).
Existing and unchanged: `/v1/assets`, `/v1/events`, `/v1/changes`, `/v1/calendar`, `/v1/actions`.

- CD-003 follow-up: first test milestone = `nav/history` and `market-context`; field lists and acceptance criteria in docs/PLAN_DEVELOPER_RELEASE.md. (Proposed.)

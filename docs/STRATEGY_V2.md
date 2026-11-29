# Strategy v2 (approved 2026-11-29)

Founder decision: until the Stocks Maxxing deadline (2026-12-12) engineering is driven by **developer adoption,
reliability, integration simplicity and measurable customer value**, not feature count. The full brief is the founder's
"KELDRIN — STRATEGIC DIRECTION & EXECUTION PLAN V2.0"; this file records what engineering committed to.

**Three objectives:** become dependable (product), discoverable (distribution), necessary (business).

**Roles:**
- Founder: decisions, customers, public communications, submission.
- Claude: engineering, verification, integrations, docs, onboarding, reliability, demo.
- ChatGPT: strategy and business development.
- Grok: content and social intelligence.

## Engineering phases (approved scope)
| Phase | Scope | Status |
|---|---|---|
| 1 | Traction corrections; free tries reserved before the answer; overview cache key; corporate-action reviews on the verifier login; role tests; small fixes | In progress (this PR) |
| 2 | Developer onboarding: 60-second start, copy-paste examples (curl, JS, Python, agent prompt), examples checked live | Next |
| 3 | Usage measurement: privacy page first, private request log (salted daily hash, 90-day retention), internal traffic excluded, optional `x-keldrin-client` header, private weekly summary, honest public usage section | Approved |
| 4 | Asset Check: `GET /v1/assets/{address}/check` + MCP `check_asset`, per-check results with reason codes, documented overall status, never "safe to trade" | Approved |
| 5 | Weekly dataset (JSON + Markdown) for "State of Tokenized Equities", from existing data, saved weekly | Approved |
| 6 | SENTO adapter + verifier, once SENTO provides addresses and readable docs (cut-off about Dec 5) | Blocked on SENTO |
| 7 | Reproducible hackathon demo on production (MCP, provenance, onchain re-check, an explicit "unknown") | Dec 9–11 |

**Deferred until after Stocks Maxxing:**
- new launch platforms beyond SENTO, unless a team asks and there is real activity;
- webhooks, dashboards, a research website.

## Where engineering disagreed with the brief
- **"3–4 launch platforms":** three at most, and platform count is not evidence of dependency.
- **Asset Check headline:**
  - an overall "checks passed" reads as "safe", so per-check results are the primary answer;
  - liquidity "sufficient/limited" depends on trade size, so keldrin reports measured depth and the agent decides.
- **Usage counts:**
  - CDN-cached answers never reach the function, so counts undercount the busiest routes;
  - a hashed address is not a person. Both limits are stated wherever counts appear.

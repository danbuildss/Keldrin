# keldrin launch audit (2026-11-28, evening UTC)

Production: https://keldrin.vercel.app, after PRs #41 and #42 were merged. The audit applies the frameworks of
garrytan/gstack's audit skills:
- `/qa`: browser, API, CLI and MCP;
- `/design-review`;
- `/review`: code, trust boundaries and gate integrity;
- a security-officer pass (OWASP and STRIDE style);
- `/office-hours`: product premise;
- a ship and ops check.

gstack itself was not installed; its checklists were used as the method. The code and security part was done by an
independent reviewer that did not share the author's reasoning. Everything below was measured, not assumed; the
limits are listed at the end.

## Follow-up (same evening)
- **Finding 1 fixed** (PRs #44 and #45). Uncached `/v1/overview` now takes 4.1–5.3 s, down from 12–13 s with frequent 503s; the Explorer
  and Playground load. #44's query-string redirect caused a redirect loop on Vercel and was removed in #45, so
  **finding 3 is still open**: it needs a fix tested on a Vercel preview.
- CLI 0.7.2 is published on npm and verified: `npx keldrin@0.7.2 mcp` returns the 12 tools on one line.

## Verdict
**Launchable after one fix.** Core data, API, MCP, CLI, Adoption and docs work and are fast. One user-facing
problem must be fixed before promoting: the Explorer's main list (and the free snapshot) often fails because building
it takes ~12–13 s against a 13 s budget. Two hardening items (free-try race, overview cache bypass) should follow.

## Scorecard
| Area | Grade | Basis |
|---|---|---|
| Data correctness and provenance | A | 435/435 identities verified; 13 confirmed corporate-action records; NAV with round ids; adoption totals match the verified run row for row |
| API (REST) | A− | 37 automated outside checks: 36 pass, 1 expected (version 0.7.2 not yet deployed). All routes 0.2–2.2 s except /v1/overview |
| MCP for agents | A | Handshake, 12 read-only tools, demo 7/7 on production, unknown token fails closed, single-line replies fixed |
| CLI | A− | Works; 0.7.2 adds a stdio fix (PR #43, publish pending) |
| Website (QA) | B | 10 pages × 2 widths: no horizontal scroll, no JS errors, all 86 internal links 200. Explorer list and Playground overview fail when /v1/overview times out |
| Design | B+ | Consistent system (Inter + JetBrains Mono, one blue accent), reduced-motion support, OG tags on every page; small issues below |
| Security | B+ | No secrets, parameterised SQL, escaped HTML, least-privilege roles, pinned actions; free-try race and two hardening gaps |
| Ops | B+ | Robot daily via cron-job.org, 23 min run, verifier on its own login; role tests don't run in CI |
| Product / demand | C+ | Strong build, little demand evidence yet: 3 x402 payments, all from our own test wallet (0 external payers); no committed integration |

## Findings, most severe first

### Must fix before promoting
1. **The Explorer list and the free snapshot often fail.** `GET /v1/overview` took 11.9–13.5 s uncached. Several
   tries returned `503 INCOMPLETE (deadline)`, and the Explorer showed "live overview unavailable" to visitors.
   - **Cause:** the answer is built live for 13 stocks: a multicall plus per-stock reads, inside a 13 s budget. The
     same code serves the free `/v1/snapshot`, MCP `get_snapshot` and the paid snapshot. A paid call that fails is
     not charged, but it is still a failed sale.
   - A 503 is not cached, and each deploy empties the CDN. So the first visitors after a deploy hit the slow path.
   - **Recommended fix:** the robot stores the overview after each run (it already reads the same data), and
     `/v1/overview` serves that stored copy instantly; the paid snapshot stays live. Alternatively, a cheaper first
     step: keep serving the last good overview when a rebuild fails, and strip query strings (finding 3).

### Should fix soon
2. **Free tries can be exceeded by parallel requests.**
   - *Reviewer, confidence 8; not tested on production, to avoid using real tries.*
   - The try is counted after the answer is built, so 50 simultaneous `/v1/report` calls with 1 try left all succeed.
   - **Fix:** reserve the try first, and give it back if the answer is incomplete.
3. **Any query string bypasses the overview cache.** `/v1/overview?x=<random>` recomputes live each time (~13 s
   of RPC and database work). That is free load amplification, and it gives away a live snapshot.
   - **Fix:** ignore query strings on this route.
4. **The writer login can still insert core corporate-action reviews.**
   - *From the migrations; live grants not inspected.*
   - The 018 separation covered the NAV, DEX, earnings and platform review tables, but not `reviews`,
     `reconciliations` or `calendar_entries`.
   - **Fix:** move those inserts to the verifier login, then revoke them from the writer.
5. **Role-boundary tests are skipped in CI.** `test/pg-writer.test.ts` needs an admin database URL, so a grant
   regression would still pass `npm test`.

### Minor
6. Feedback's daily limit has the same count-then-insert race that contact had before migration 015. Low impact.
7. `/v1/pairs` with no `platform` applies `limit`/`offset` per platform, so a page can hold up to 2× limit rows.
8. `HEAD` requests to API routes return 405; uptime monitors that use HEAD would report keldrin down.
9. The CSP allows inline scripts (`'unsafe-inline'`), so there is no second line of defence if an escape is ever
   missed. Every innerHTML use currently escapes.
10. `/health` still says "Local Phase 1 build; data is as fresh as the last run." in its limitations. It is stale
    wording on a public endpoint.
11. Design nits:
    - the Explorer list page has no `<h1>`;
    - the homepage and contact page skip a heading level;
    - a few links and buttons are under 24 px tall at desktop width (nav and copy buttons; 44 px is the touch
      target to aim for on mobile);
    - the homepage uses Arial for one element.
12. `/v1/stats` `assets_issued` is still null: the supply count appears after the next robot run (by design).

## What was checked and is clean
- **Routes:** all 86 internal links return 200; all public pages have a title, description and OG image; no horizontal
  scroll at 390 px or 1280 px; no JavaScript errors.
- **Latency (uncached):** most routes answer in 0.15–2.2 s: health, stats, calendar, events, assets, market-context,
  adoption, pairs, leaderboard and MCP. Bankr adoption went from timing out (24 s) to 1–2 s.
- **SQL:** parameterised everywhere; inputs allowlisted.
- **Reader writes:** the reader role can only run three fixed security-definer functions; contact and feedback storage
  is not readable by any app role; tables are append-only by trigger.
- **Body caps:** 4 KB (feedback), 24 KB (contact) and 64 KB (MCP).
- **Secrets:** none in the repo, git history or public files.
- **Workflows:** least-privilege permissions and actions pinned by SHA.
- **Headers:** CSP, HSTS, nosniff, Referrer-Policy and Permissions-Policy.
- **x402:** only a 2xx is charged; incomplete answers are free 503s.
- **MCP:** the 7-step demo passes against production.

## Product (office-hours lens)
- **Premise holds:** builders on tokenized stocks need verified multipliers, corporate actions, NAV freshness and
  adoption data, and each team would otherwise rebuild it. Two builders tested it and gave positive feedback
  (Clanker ecosystem, Bankr's agent at 7.5/10). One built the same thing themselves (MAXXAGENT).
- **Gap:** no external payer and no committed integration yet. The next proof point is one builder using keldrin in
  production, not more features.
- **Recommendation:**
  1. Fix finding 1.
  2. Ship the Clanker and Bankr announcements.
  3. Ask each warm contact one concrete question: "which call would you put in your product this week?"
  4. Measure external MCP and API usage.

## Limitations of this audit
- The reviewer had no database access, so grants were read from migrations, not live.
- The free-try race was not exercised on production.
- Screenshots were checked at 390 px and 1280 px only.
- External links to x.com, npm and somehowinternet.app could not be fetched from the audit machine (network policy),
  so the founder should click them once.
- Colour-contrast ratios were not measured.

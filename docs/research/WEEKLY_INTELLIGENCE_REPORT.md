# Weekly intelligence dataset: "State of Tokenized Equities on Base" (strategy v2 Phase 5, built 2026-11-29)

**Who does what:**
- Engineering provides the data: reliable, reproducible, every figure with its source.
- The founder, ChatGPT and Grok do the editorial work and distribution.

## How it is produced
- **Robot step:** `weekly-report` in research.yml. It generates an edition when the latest is older than 6.5 days;
  otherwise it skips. The first edition comes on the first robot run after deploy.
- **Contents:** built by `src/pipeline/weekly.ts` from the same functions the API serves (stats, pairs overview,
  events, coverage), plus live reads of verified pools (`batchRead`) and NAV-backed tokens (`snapshot`).
- **Storage:** `weekly_reports` holds JSON + Markdown + SHA-256 and is append-only by trigger.
- **Public addresses:**
  - `/research/latest.json`
  - `/research/latest.md`
  - `/research/{YYYY-MM-DD}.json|.md`
  - `/research/index.json`

## Contents
| Section | Source | Reproducible? |
|---|---|---|
| Headline: registered, issued, NAV feeds, verified pools, NAV rounds, launches, trades, corporate actions | DB (served records) | Yes, from the stored edition |
| Change vs previous edition | Previous stored edition | Yes |
| Launch activity by platform, most used stocks (7d) | Verified pools within verified scan windows | Yes, by block range |
| Liquidity: priceable tokens, total and median 2% depth, top-5 share, thin count, top 10 | Live multicall at one block | Point in time (block recorded) |
| NAV vs DEX divergence | Live snapshot of NAV-backed tokens | Point in time (session recorded) |
| Corporate actions applied (period) and expected (30 days) | Confirmed records + SEC-backed calendar | Yes |
| Usage (external requests, approximate clients) | Private request log aggregates | Approximate, labelled |

## Findings visible in the preview (production data, 2026-11-29)
- 435 registered, **138 issued**, 297 registered but not issued.
- 82 stocks have verified DEX pools, but only **15 have a usable price** (pools with usable depth).
  - Total 2% depth was about $27,000.
  - The top 5 tokens held 78% of it; NVDAc alone held about $10,000.
- Clanker v5: 165 launches and 1,171 trades in 7 days. Bankr: 198 launches and 250 trades in 7 days.
- One corporate action applied in the period (CAKEc, $0.30 dividend). Nine dividends expected in the next 30 days,
  each linked to its SEC filing.
- NAV vs DEX on a weekend: median absolute gap about 0.4% across 11 comparable tokens, with one over 2%. The market was
  closed, so the gaps reflect the closure.

## Limits (stated in every edition)
- Coverage limits:
  - Base only;
  - Clanker v5 and Bankr only (about 7,000 further stock-paired pools are unattributed);
  - Bankr volume is gross;
  - volume is in stock tokens, not USD.
- Liquidity and divergence history starts with the first edition.
- Indexed launches and trades are coverage, not activity keldrin generated.
- Usage counts are approximate.

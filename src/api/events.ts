import type { PGlite } from "@electric-sql/pglite";

// Consumer-facing event view (fields requested by an integrator, docs/BUILDER_INTERVIEWS.md).
// Built only from independently CONFIRMED data:
//   applied actions   ← confirmed issuer_action records (+ confirmed reconciliation for the latest revision)
//   upcoming/pending  ← CONFIRMED entries of the latest calendar snapshot
// status and confidence are derived from evidence; nothing is guessed.

export type EventType = "dividend" | "split" | "reverse_split" | "other";
export type EventStatus = "predicted" | "confirmed_onchain" | "verified_matched" | "late" | "unknown";
export type Confidence = "high" | "medium" | "unknown";

export type ConsumerEvent = {
  event_id: string;
  chain_id: 8453;
  ticker: string;
  contract_address: string;
  event_type: EventType;
  status: EventStatus;
  status_description?: string;
  confidence: Confidence;
  expected_adjustment_date: string | null;
  adjusted_at: string | null;
  multiplier_before_wad: string | null;
  multiplier_after_wad: string | null;
  multiplier_delta: string | null; // after / before, exact decimal
  per_share: string | null;
  record_date: string | null;
  payable_date: string | null;
  sec_filing_url: string | null;
  quoted_text: string | null;
  onchain_tx: string | null;
  issuer_corporate_action_uuid: string | null;
  record_id: string | null;
  basis: string;
  warnings: string[];
  /** Does the multiplier change fit the declared cash dividend at the official NAV? Facts, not a verdict on the issuer. */
  amount_check?: AmountCheck | null;
  updated_at: string;
};

export type AmountCheck = {
  result: "fits" | "does_not_fit" | "unknown";
  observed_delta: number | null; // multiplier_after / multiplier_before - 1
  expected_delta: number | null; // per_share / share price, share price = NAV per token / multiplier_before
  observed_vs_expected: number | null;
  reference: { feed: string; round_id: string; nav: string; updated_at: string } | null;
  reason?: string;
  method: string;
};

/** Documented band for "fits". Calibration (independent review, 2026-12-04): on the three applied dividends that can be
 *  measured (AAPLc 0.66, GOOGLc 0.60, NVDAc 0.50) the observed change is consistently below what the dividend implies at
 *  the NAV; the cause (withholding, fees or reinvestment pricing) is not established. So the band is wide and flags only
 *  gross mismatches (under a quarter, or over twice, the implied change), such as PMc's 55.9% jump for a $1.60 dividend. */
export const AMOUNT_FIT_BAND = { min: 0.25, max: 2 } as const;
/** The NAV round used must be at most this old at the adjustment (a long weekend plus a holiday). */
export const AMOUNT_NAV_MAX_AGE_S = 4 * 86_400;
const AMOUNT_METHOD = "expected = per_share / (NAV per token / multiplier_before), NAV = the last official Chainlink round (live phase, decimals matching the proxy) at or before the adjustment and at most 4 days older, of a feed whose latest independent review is CONFIRMED; fits when observed / expected is within [0.25, 2]. The band is wide on purpose: on the measurable events to 4 Dec 2026 the ratio was 0.50 to 0.66 (consistently below 1, cause not established), so only gross mismatches are flagged.";

export function amountCheck(perShare: string | null, ratio: string | null, multBeforeWad: string | null, nav: { answer: string; decimals: number } | null): Omit<AmountCheck, "reference" | "method"> {
  const unknown = (reason: string) => ({ result: "unknown" as const, observed_delta: null, expected_delta: null, observed_vs_expected: null, reason });
  if (!perShare || !ratio) return unknown("no declared per-share amount or multiplier change");
  if (!nav || !multBeforeWad) return unknown("no verified official NAV round within 4 days before the adjustment");
  const navPerToken = Number(nav.answer) / 10 ** nav.decimals, mult = Number(BigInt(multBeforeWad) / 10n ** 9n) / 1e9;
  const price = navPerToken / mult, observed = Number(ratio) - 1, expected = Number(perShare) / price;
  if (!(price > 0) || !(expected > 0) || !Number.isFinite(observed)) return unknown("NAV or amount not usable");
  const r = observed / expected;
  const round = (x: number, d = 6) => Number(x.toPrecision(d));
  return { result: r >= AMOUNT_FIT_BAND.min && r <= AMOUNT_FIT_BAND.max ? "fits" : "does_not_fit", observed_delta: round(observed), expected_delta: round(expected), observed_vs_expected: round(r, 4) };
}

export function eventType(description: string | null | undefined): EventType {
  const d = (description ?? "").toLowerCase();
  if (/reverse/.test(d) && /split/.test(d)) return "reverse_split";
  if (/split/.test(d)) return "split";
  if (/dividend/.test(d)) return "dividend";
  return "other";
}

const dayDiff = (a: string, b: string) => Math.round((Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / 86_400_000);

/** Above this, a "cash dividend" multiplier change is far outside normal dividend yields; flag it. */
export const LARGE_DIVIDEND_CHANGE = 0.1;

/**
 * Status/confidence for an applied action given its (optional) confirmed SEC declaration.
 * Status describes TIMING; warnings describe anything else that does not add up (e.g. magnitude),
 * and any warning lowers confidence so "high" is never shown on data that looks wrong.
 */
export function classifyApplied(adjustedAt: string, decl: { payable_date: string | null } | null, opts: { type?: EventType; ratio?: string | null } = {}): { status: EventStatus; confidence: Confidence; basis: string; warnings: string[] } {
  const warnings: string[] = [];
  if (opts.type === "dividend" && opts.ratio && Number(opts.ratio) - 1 > LARGE_DIVIDEND_CHANGE)
    warnings.push("multiplier_change_unusually_large_for_cash_dividend");
  const cap = (c: Confidence): Confidence => (warnings.length && c === "high" ? "medium" : c);
  if (!decl?.payable_date) return { status: "confirmed_onchain", confidence: cap("medium"), basis: "Applied onchain and independently verified; no dated company declaration matched.", warnings };
  const late = dayDiff(adjustedAt, decl.payable_date);
  if (late > 1) return { status: "late", confidence: cap("high"), basis: `Token adjusted ${late} days after the declared payable date ${decl.payable_date}.`, warnings };
  return { status: "verified_matched", confidence: cap("high"), basis: `Token adjusted on ${adjustedAt.slice(0, 10)}, matching the declared payable date ${decl.payable_date}.` + (warnings.length ? " The size of the multiplier change is not explained by the declaration." : ""), warnings };
}

/** Plain-English meaning of an event's status, so a client can show it without re-deriving the enum (Bankr agent review). */
export function statusDescription(e: { status: EventStatus; expected_adjustment_date?: string | null; adjusted_at?: string | null; payable_date?: string | null }): string {
  const day = (v?: string | null) => (v ? v.slice(0, 10) : null);
  switch (e.status) {
    case "predicted": return `Announced, expected to apply ${day(e.expected_adjustment_date) ? "on or around " + day(e.expected_adjustment_date) : "on a date not yet known"}; not yet applied onchain.`;
    case "late": return e.adjusted_at ? `Applied onchain on ${day(e.adjusted_at)}, more than a day after the declared payable date ${day(e.payable_date) ?? "?"}.` : `Overdue: expected ${day(e.expected_adjustment_date) ?? "earlier"} but not yet applied onchain. Prices derived from the current multiplier may be stale.`;
    case "verified_matched": return `Applied onchain on ${day(e.adjusted_at)}, matching the company's declared payable date (a timing match; see amount_check for the size).`;
    case "confirmed_onchain": return `Applied onchain on ${day(e.adjusted_at)} and independently verified; no dated company declaration was matched.`;
    default: return "Status unknown: keldrin could not classify this event.";
  }
}

export async function listEvents(db: PGlite, f: { contract?: string | null; status?: string | null; snapshot?: string | null } = {}): Promise<ConsumerEvent[]> {
  const out: ConsumerEvent[] = [];

  // Applied actions
  // one query per table (was one reconciliation lookup per record: ~170 round trips per snapshot)
  const applied = (await db.query<{ record_id: string; revision: number; payload: any; payload_sha256: string; reviewed_at: string }>(
    `SELECT record_id, revision, payload, payload_sha256, reviewed_at FROM confirmed_records WHERE payload->'action'->>'status' = 'applied'${f.contract ? " AND lower(payload->'asset'->>'contract_address') = lower($1)" : ""}`,
    f.contract ? [f.contract] : [],
  )).rows;
  const recons = new Map<string, { payload: any; created_at: string }>();
  if (applied.length) {
    // latest CONFIRMED reconciliation of each record's exact payload (same rule as before, in one query)
    for (const x of (await db.query<{ record_id: string; payload: any; created_at: string }>(
      `SELECT DISTINCT ON (r.record_id) r.record_id, r.payload, r.created_at FROM reconciliations r
         JOIN unnest($1::text[], $2::text[]) AS k(id, sha) ON r.record_id = k.id AND r.record_payload_sha256 = k.sha
        WHERE r.review_verdict = 'CONFIRMED' ORDER BY r.record_id, r.created_at DESC`,
      [applied.map((r) => r.record_id), applied.map((r) => r.payload_sha256)],
    )).rows) recons.set(x.record_id, x);
  }
  // official NAV at the adjustment, per token with a verified feed (for the amount check)
  // only feeds whose latest independent review is CONFIRMED
  const feeds = new Map((await db.query<{ k: string; feed_address: string; decimals: number }>(
    `SELECT lower(f.token_address) AS k, f.feed_address, f.decimals FROM nav_feeds f
       JOIN LATERAL (SELECT verdict FROM nav_reviews n WHERE n.chain_id = f.chain_id AND n.feed_address = f.feed_address ORDER BY checked_at DESC LIMIT 1) v ON v.verdict = 'CONFIRMED'`,
  ).catch(() => ({ rows: [] as { k: string; feed_address: string; decimals: number }[] }))).rows.map((x) => [x.k, x]));
  for (const r of applied) {
    const recon = recons.get(r.record_id);
    const a = r.payload.action;
    const decl = recon?.payload?.declaration ?? null;
    const cls = classifyApplied(a.effective.time, decl, { type: eventType(a.operator_description), ratio: a.ratio });
    let amount: AmountCheck | null = null;
    if (eventType(a.operator_description) === "dividend") {
      const f = feeds.get(String(r.payload.asset.contract_address).toLowerCase());
      const nr = f ? (await db.query<{ round_id: string; answer: string; updated_at: string }>(
        // an official round: its phase was live at that time and the aggregator's decimals match the proxy (as navStore)
        `WITH ph AS (SELECT DISTINCT ON (phase_id) phase_id, live_from_time, live_to_time, (aggregator_decimals IS NOT NULL AND aggregator_decimals = proxy_decimals) AS dec_ok
                     FROM nav_phases WHERE feed_address = $1 ORDER BY phase_id, observed_block DESC)
         SELECT r.round_id::text, r.answer::text, to_char(r.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
           FROM nav_rounds r JOIN ph ON ph.phase_id = r.phase_id AND ph.dec_ok
                AND (ph.live_from_time IS NULL OR r.updated_at >= ph.live_from_time) AND (ph.live_to_time IS NULL OR r.updated_at < ph.live_to_time)
          WHERE r.feed_address = $1 AND r.updated_at <= $2::timestamptz AND r.updated_at >= $2::timestamptz - make_interval(secs => $3) AND r.answer > 0
          ORDER BY r.updated_at DESC LIMIT 1`,
        [f.feed_address, a.effective.time, AMOUNT_NAV_MAX_AGE_S]).catch(() => ({ rows: [] as { round_id: string; answer: string; updated_at: string }[] }))).rows[0] : undefined;
      const c = amountCheck(decl?.per_share ?? null, a.ratio ?? null, a.multiplier_before_wad ?? null, nr && f ? { answer: nr.answer, decimals: f.decimals } : null);
      amount = { ...c, reference: nr && f ? { feed: f.feed_address, round_id: nr.round_id, nav: (Number(nr.answer) / 10 ** f.decimals).toString(), updated_at: nr.updated_at } : null, method: AMOUNT_METHOD };
      if (c.result === "does_not_fit") {
        cls.warnings.push("multiplier_change_does_not_fit_dividend_at_nav");
        if (cls.confidence === "high") cls.confidence = "medium";
      }
    }
    const applyTx = (r.payload.announcements ?? []).find((x: any) => (x.inner_events ?? []).some((e: string) => /Multiplier/.test(e)))?.tx_hash ?? null;
    out.push({
      event_id: r.record_id,
      chain_id: 8453,
      ticker: r.payload.asset.symbol,
      contract_address: r.payload.asset.contract_address,
      event_type: eventType(a.operator_description),
      status: cls.status,
      confidence: cls.confidence,
      expected_adjustment_date: decl?.payable_date ?? null,
      adjusted_at: a.effective.time,
      multiplier_before_wad: a.multiplier_before_wad,
      multiplier_after_wad: a.multiplier_after_wad,
      multiplier_delta: a.ratio,
      per_share: decl?.per_share ?? null,
      record_date: decl?.record_date ?? null,
      payable_date: decl?.payable_date ?? null,
      sec_filing_url: decl?.document_url ?? null,
      quoted_text: decl?.quote ?? null,
      onchain_tx: applyTx,
      issuer_corporate_action_uuid: a.corporate_action_uuid,
      record_id: r.record_id,
      basis: cls.basis,
      warnings: cls.warnings,
      amount_check: amount,
      updated_at: new Date(Math.max(Date.parse(r.reviewed_at), recon ? Date.parse(recon.created_at) : 0)).toISOString(),
    });
  }

  // Upcoming / announced from the latest calendar snapshot; first_seen = when this entry first appeared in this state.
  // the latest snapshot whose run finished (completion marker in runs); before the first marked run, the latest snapshot
  const snap = f.snapshot ? { snapshot_id: f.snapshot } : await latestCalendarSnapshot(db);
  if (snap) {
    const rows = (await db.query<{ payload: any; first_seen: string }>(
      `SELECT c.payload, (SELECT min(x.as_of) FROM calendar_entries x WHERE x.entry_id = c.entry_id AND x.state = c.state AND x.review_verdict = 'CONFIRMED') AS first_seen
       FROM calendar_entries c WHERE c.snapshot_id = $1 AND c.review_verdict = 'CONFIRMED' AND c.state IN ('upcoming','announced','not_observed')`,
      [snap.snapshot_id],
    )).rows;
    for (const { payload: e, first_seen } of rows) {
      const d = e.declaration;
      const ia = e.issuer_announcement;
      const both = !!d && !!ia;
      const status: EventStatus = e.state === "not_observed" ? "late" : "predicted";
      out.push({
        event_id: e.entry_id,
        chain_id: 8453,
        ticker: e.token.symbol,
        contract_address: e.token.contract_address,
        event_type: eventType(ia?.description ?? (d ? "dividend" : null)),
        status,
        confidence: status === "late" ? "high" : both ? "high" : "medium",
        expected_adjustment_date: e.expected_adjustment_date,
        adjusted_at: null,
        multiplier_before_wad: null,
        multiplier_after_wad: null,
        multiplier_delta: null,
        per_share: d?.per_share ?? null,
        record_date: d?.record_date ?? null,
        payable_date: d?.payable_date ?? null,
        sec_filing_url: d?.document_url ?? null,
        quoted_text: d?.quote ?? null,
        onchain_tx: ia?.announcements?.at(-1)?.tx_hash ?? null,
        issuer_corporate_action_uuid: ia?.corporate_action_uuid ?? null,
        record_id: null,
        basis: e.basis,
        warnings: [],
        updated_at: new Date(first_seen).toISOString(),
      });
    }
  }
  // An announced (predicted) entry is superseded once the same corporate action is applied.
  const appliedUuids = new Set(out.filter((x) => x.adjusted_at).map((x) => x.issuer_corporate_action_uuid));
  for (const x of out) x.status_description = statusDescription(x);
  return out
    .filter((x) => x.adjusted_at || !x.issuer_corporate_action_uuid || !appliedUuids.has(x.issuer_corporate_action_uuid))
    .filter((x) => !f.contract || x.contract_address.toLowerCase() === f.contract.toLowerCase())
    .filter((x) => !f.status || x.status === f.status)
    .sort((a, b) => (b.adjusted_at ?? b.expected_adjustment_date ?? "").localeCompare(a.adjusted_at ?? a.expected_adjustment_date ?? "") || a.ticker.localeCompare(b.ticker));
}

/** Latest calendar snapshot whose run wrote its completion marker; the latest snapshot if no run has written one yet. */
export async function latestCalendarSnapshot(db: PGlite): Promise<{ snapshot_id: string } | undefined> {
  const marked = (await db.query<{ snapshot_id: string }>("SELECT summary->>'snapshot_id' AS snapshot_id FROM runs WHERE kind='calendar' ORDER BY started_at DESC LIMIT 1")).rows[0];
  if (marked?.snapshot_id) return marked;
  return (await db.query<{ snapshot_id: string }>("SELECT snapshot_id FROM calendar_entries GROUP BY snapshot_id ORDER BY max(as_of) DESC LIMIT 1")).rows[0];
}

// GET /v1/issuance/events (freshness plan, founder-approved 2026-12-18): every time keldrin saw a tokenized stock
// appear on Coinbase's list (new_contract), get its first supply onchain (first_supply) or go back to zero supply
// (supply_to_zero), newest first, with the block it was read at and when keldrin detected it. Written by the
// 15-minute issuance watch and the nightly run after the full identity check. Facts with provenance, not signals.
import type { PGlite } from "@electric-sql/pglite";

type Out = { status: number; body: unknown };
const KINDS = ["new_contract", "first_supply", "supply_to_zero"] as const;
export const ISSUANCE_NOTE = "detected_at is when keldrin saw the change (the watch runs every 15 minutes, so it can be up to about 15 minutes after the block). observed_block is the Base block the supply was read at. identity_state is the full identity check at that block: only verified tokens are confirmed to match Coinbase's registry. Facts, not trading signals.";

export async function issuanceEvents(db: PGlite, q: { contract: string | null; kind: string | null; since: string | null; limit: string | null }, now = new Date()): Promise<Out> {
  const bad = (code: string, message: string) => ({ status: 400, body: { error: { code, message, hint: "see /openapi.json#/paths/~1v1~1issuance~1events" } } });
  if (q.kind !== null && !(KINDS as readonly string[]).includes(q.kind)) return bad("BAD_KIND", "kind must be new_contract, first_supply or supply_to_zero");
  const since = q.since === null ? null : Date.parse(q.since);
  if (since !== null && Number.isNaN(since)) return bad("BAD_SINCE", "since must be an ISO 8601 timestamp");
  const limit = q.limit === null ? 100 : Number(q.limit);
  if (!(Number.isInteger(limit) && limit >= 1 && limit <= 500)) return bad("BAD_LIMIT", "limit must be an integer 1..500");
  try {
    const rows = (await db.query<Record<string, unknown>>(
      `SELECT chain_id, contract_address, symbol, kind, total_supply_raw::text AS total_supply_raw, identity_state, observed_block::text AS observed_block, source,
              to_char(detected_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS detected_at
       FROM issuance_events
       WHERE ($1::text IS NULL OR lower(contract_address) = lower($1)) AND ($2::text IS NULL OR kind = $2) AND ($3::timestamptz IS NULL OR detected_at > $3)
       ORDER BY detected_at DESC, id DESC LIMIT $4`,
      [q.contract, q.kind, since === null ? null : new Date(since).toISOString(), limit],
    )).rows;
    return { status: 200, body: { data: rows, meta: { as_of: now.toISOString(), count: rows.length, limit, note: ISSUANCE_NOTE, ...(since !== null ? { since: new Date(since).toISOString() } : {}) } } };
  } catch (e) {
    console.error("keldrin issuance events:", (e as Error)?.message ?? e);
    return { status: 503, body: { error: { code: "ISSUANCE_EVENTS_UNAVAILABLE", message: "issuance events cannot be read right now", hint: "try again shortly; GET /health shows freshness.issuance" } } };
  }
}

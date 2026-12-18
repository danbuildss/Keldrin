// Issuance freshness (freshness plan, founder-approved 2026-12-18: "Approve freshness plan").
// On 16 Dec 2026 ten iShares ETF tokens had supply from about 14:00 UTC, but keldrin showed them as registered, not
// issued, until the nightly run about 8 hours later, while /health said ok. This module closes that gap:
//   - issuanceWatch() runs every 15 minutes. It reads Coinbase's list and, in one batched read, totalSupply of every
//     token keldrin holds as not issued (plus any contract new on the list). Only if something changed does it run the
//     SAME full identity check the nightly robot uses (verifyIdentities) on those tokens, and save them. A new contract
//     is never marked verified by a shortcut.
//   - diffIssuance() turns a before/after comparison into events (new_contract, first_supply, supply_to_zero), stored
//     append-only in issuance_events by both the watch and the nightly run.
// Fail closed: if Coinbase or the chain cannot be read, nothing is changed; the run is stored with its outcome, and
// /health turns degraded once no watch run has ended ok for an hour.
import type { PGlite } from "@electric-sql/pglite";
import { getAddress } from "viem";
import { CHAIN_ID } from "../config.ts";
import type { RegistryToken } from "../adapters/coinbase.ts";
import type { AssetIdentity } from "./registry.ts";

export type IssuanceKind = "new_contract" | "first_supply" | "supply_to_zero";
export type IssuanceEvent = {
  chain_id: number;
  contract_address: string;
  symbol: string;
  kind: IssuanceKind;
  total_supply_raw: string | null;
  identity_state: AssetIdentity["identity_state"];
  observed_block: string;
};
/** What keldrin held for one token before a run: its stored supply ("0" = not issued; null = never read). */
export type Prior = Map<string, { supply: string | null; block: string | null; state?: string | null }>;

const key = (a: string) => a.toLowerCase();
const positive = (s: string | null | undefined) => typeof s === "string" && /^\d+$/.test(s) && BigInt(s) > 0n;
const zero = (s: string | null | undefined) => s === "0";

export async function loadPrior(db: PGlite): Promise<Prior> {
  const rows = (await db.query("SELECT contract_address c, identity->>'total_supply_raw' s, observed_block::text b, identity_state st FROM assets WHERE chain_id = $1", [CHAIN_ID])).rows as { c: string; s: string | null; b: string | null; st: string | null }[];
  return new Map(rows.map((r) => [key(r.c), { supply: r.s ?? null, block: r.b ?? null, state: r.st ?? null }]));
}

/** Events from one comparison. An unknown supply (null: the read failed) never creates or ends issuance. */
export function diffIssuance(prior: Prior, next: AssetIdentity[]): IssuanceEvent[] {
  const out: IssuanceEvent[] = [];
  for (const a of next) {
    const before = prior.get(key(a.contract_address));
    const ev = (kind: IssuanceKind): IssuanceEvent => ({
      chain_id: a.chain_id, contract_address: a.contract_address, symbol: a.symbol_onchain || a.symbol_registry || "?", kind,
      total_supply_raw: a.total_supply_raw ?? null, identity_state: a.identity_state, observed_block: a.observed_block,
    });
    // a read older than what keldrin already holds says nothing new (the upsert keeps the newer row too)
    if (before?.block && /^\d+$/.test(before.block) && /^\d+$/.test(a.observed_block) && BigInt(a.observed_block) < BigInt(before.block)) continue;
    if (!before) {
      out.push(ev("new_contract"));
      if (positive(a.total_supply_raw)) out.push(ev("first_supply"));
    } else if (positive(a.total_supply_raw) && !positive(before.supply)) out.push(ev("first_supply"));
    else if (zero(a.total_supply_raw) && positive(before.supply)) out.push(ev("supply_to_zero"));
  }
  return out;
}

/** Append events, once each: new_contract once per contract; first_supply / supply_to_zero only when the contract's
 *  latest supply event is not already that kind. So a retry, or the watch and the nightly run seeing the same change at
 *  different blocks, never logs it twice. Callers insert events BEFORE saving the assets, so a failed insert is retried
 *  by the next run instead of being lost (independent review 2026-12-18). */
export async function insertIssuanceEvents(db: PGlite, events: IssuanceEvent[], source: "issuance_watch" | "discover", runId: string): Promise<number> {
  let n = 0;
  for (const e of events) {
    const r = await db.query(
      `INSERT INTO issuance_events (chain_id, contract_address, symbol, kind, total_supply_raw, identity_state, observed_block, source, run_id)
       SELECT $1::integer, $2::text, $3::text, $4::text, $5::numeric, $6::text, $7::bigint, $8::text, $9::text
       WHERE NOT EXISTS (SELECT 1 FROM issuance_events x WHERE x.chain_id = $1::integer AND lower(x.contract_address) = lower($2::text) AND $4::text = 'new_contract' AND x.kind = 'new_contract')
         AND ($4::text = 'new_contract' OR $4::text IS DISTINCT FROM (SELECT y.kind FROM issuance_events y WHERE y.chain_id = $1::integer AND lower(y.contract_address) = lower($2::text) AND y.kind IN ('first_supply', 'supply_to_zero') ORDER BY y.id DESC LIMIT 1))
       ON CONFLICT (chain_id, contract_address, kind, observed_block) DO NOTHING RETURNING id`,
      [e.chain_id, e.contract_address, e.symbol.slice(0, 32), e.kind, e.total_supply_raw, e.identity_state, e.observed_block, source, runId],
    );
    n += r.rows.length;
  }
  return n;
}

export type WatchDeps = {
  listTokens: () => Promise<{ tokens: RegistryToken[]; pages: { sha256: string; url: string; status: number; bytes: number; retrievedAt: string }[] }>;
  headBlock: () => Promise<bigint>;
  /** totalSupply per address at the block; null where the read failed. */
  readSupplies: (addresses: string[], block: bigint) => Promise<(bigint | null)[]>;
  verifyIdentities: (tokens: RegistryToken[], block: bigint) => Promise<AssetIdentity[]>;
  upsertAsset: (db: PGlite, a: AssetIdentity) => Promise<void>;
  recordSource?: (db: PGlite, s: { sha256: string; url: string; kind: string; status: number; bytes: number; retrievedAt: string; rights: string }) => Promise<void>;
};
export type WatchSummary = {
  outcome: "ok" | "source_unavailable";
  coinbase_tokens: number;
  watched: number;
  supply_unread: number;
  changed: string[];
  events: { symbol: string; kind: IssuanceKind }[];
  head_block: string | null;
  error?: string;
};

/** One watch pass. Stores a runs row (kind issuance_watch) whatever the outcome; throws only on a database error. */
export async function issuanceWatch(db: PGlite, deps: WatchDeps, now = new Date()): Promise<WatchSummary> {
  const runId = `watch-${now.toISOString().replace(/[:.]/g, "-")}`;
  const started = now.toISOString();
  let summary: WatchSummary = { outcome: "ok", coinbase_tokens: 0, watched: 0, supply_unread: 0, changed: [], events: [], head_block: null };
  let rpcHead: bigint | null = null;
  // Only the calls to Coinbase and the chain count as a source outage; anything the database throws propagates, so
  // the job fails and emails the owner (independent review 2026-12-18: classify by step, not by the error's shape).
  const source = async <T>(f: () => Promise<T>): Promise<T> => { try { return await f(); } catch (e) { throw new SourceError(e); } };
  try {
    const [{ tokens, pages }, head] = await source(() => Promise.all([deps.listTokens(), deps.headBlock()]));
    rpcHead = head;
    if (deps.recordSource) for (const p of pages) await deps.recordSource(db, { ...p, kind: "coinbase_registry", rights: "unknown" });
    const prior = await loadPrior(db);
    // watch: tokens new on the list, and every token keldrin holds as not issued (or never read)
    const watch = tokens.filter((t) => { const p = prior.get(key(t.contract_address)); return !p || !positive(p.supply); });
    const supplies = watch.length ? await source(() => deps.readSupplies(watch.map((t) => getAddress(t.contract_address)), head)) : [];
    const changed = watch.filter((t, i) => !prior.has(key(t.contract_address)) || (supplies[i] !== null && supplies[i]! > 0n));
    summary = { ...summary, coinbase_tokens: tokens.length, watched: watch.length, supply_unread: supplies.filter((s) => s === null).length, changed: changed.map((t) => t.symbol), head_block: head.toString() };
    if (changed.length) {
      // the same full identity check as the nightly run, at the same block, before anything is saved
      const ids = (await source(() => deps.verifyIdentities(changed, head))).filter((a) => {
        const p = prior.get(key(a.contract_address));
        if (!p) return true;
        if (a.total_supply_raw == null) return false; // supply re-read failed: leave the stored row; the next pass retries
        // a failed sub-read (symbol, ISIN, multiplier) must not downgrade a verified token; a mismatch is still saved
        if (p.state === "verified" && a.identity_state === "incomplete") return false;
        return true;
      });
      const events = diffIssuance(prior, ids);
      await insertIssuanceEvents(db, events, "issuance_watch", runId);
      for (const a of ids) await deps.upsertAsset(db, a);
      summary.events = events.map((e) => ({ symbol: e.symbol, kind: e.kind }));
    }
  } catch (e) {
    if (!(e instanceof SourceError)) throw e;
    summary = { ...summary, outcome: "source_unavailable", error: String((e.cause as Error)?.message ?? e.cause).slice(0, 300) };
  }
  await db.query("INSERT INTO runs (run_id, kind, started_at, finished_at, head_block, outcome, summary) VALUES ($1,'issuance_watch',$2,now(),$3,$4,$5)",
    [runId, started, rpcHead === null ? null : rpcHead.toString(), summary.outcome, JSON.stringify(summary)]);
  return summary;
}

class SourceError extends Error {
  constructor(cause: unknown) { super("source unavailable", { cause }); }
}

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getBlock, readMany, rpcCalls } from "./adapters/chain.ts";
import { listTokens } from "./adapters/coinbase.ts";
import { serve } from "./api/server.ts";
import { insertRecord, insertReview, openDb, recordSource, upsertAsset } from "./db/db.ts";
import { findChangePoints, gatherEvidence } from "./pipeline/discover.ts";
import { buildIssuerActionRecord, hashRecord, type IssuerActionRecord } from "./pipeline/records.ts";
import { hashReconciliation, reconcileAction } from "./pipeline/reconcile.ts";
import { verifyIdentities } from "./pipeline/registry.ts";
import { diffIssuance, insertIssuanceEvents, issuanceWatch, loadPrior } from "./pipeline/issuance.ts";
import { dexScan } from "./pipeline/dexScan.ts";
import { compareSources } from "./pipeline/compare.ts";
import { verifyDeclaration, verifyIssuerAction, verifyIssuerAnnouncement, verifyReconciliation } from "./verify/verify.ts";
import { buildCalendar, mergeIssuerAnnounced, deriveState, type CalendarEntry } from "./pipeline/calendar.ts";
import { scanLogs } from "./pipeline/indexer.ts";
import { getCorporateAction } from "./adapters/coinbase.ts";
import { canonicalJson } from "./lib/canonical.ts";
import { indexAll } from "./pipeline/navIndex.ts";
import { computeNavStats, insertNavReview, loadReviewInput } from "./pipeline/navStore.ts";
import { verifyNavFeed } from "./verify/navVerify.ts";
import { indexDexPools } from "./pipeline/dexPools.ts";
import { verifyDexPools } from "./verify/dexVerify.ts";
import { indexPayments } from "./pipeline/payments.ts";
import { indexEarnings } from "./pipeline/earnings.ts";
import { verifyEarnings } from "./verify/earningsVerify.ts";
import { rpc as chainRpc } from "./adapters/chain.ts";
import { CHAIN_ID, RPC_URL } from "./config.ts";
import { verifiedThrough } from "./api/adoption.ts";
import { indexPlatform } from "./pipeline/platforms/core.ts";
import { ADAPTERS } from "./pipeline/platforms/registry.ts";
import { verifyPools, verifyScans } from "./verify/platformVerify.ts";
import { DOPPLER_APPS, verifyBankrPools, verifyBankrScans } from "./verify/bankrVerify.ts";
import { verifySentoMarkets, verifySentoScans } from "./verify/sentoVerify.ts";
import { verifyBaseStonkPools, verifyBaseStonkScans } from "./verify/basestonkVerify.ts";

const args = process.argv.slice(2);
const cmd = args[0];
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
const DB_DIR = flag("db") ?? "data/db";
const OUT = "records";

async function run() {
  const started = new Date().toISOString();
  const runId = `run-${started.replace(/[:.]/g, "-")}`;
  const db = await openDb(DB_DIR);
  const head = await getBlock("latest");
  console.log(`run ${runId}: head block ${head.number}`);

  const { tokens, pages } = await listTokens();
  for (const p of pages) await recordSource(db, { sha256: p.sha256, url: p.url, kind: "coinbase_registry", status: p.status, bytes: p.bytes, retrievedAt: p.retrievedAt, rights: "unknown" });
  const only = flag("symbols")?.split(",");
  const scope = only ? tokens.filter((t) => only.includes(t.symbol)) : tokens;
  console.log(`registry: ${tokens.length} tokens (${pages.length} pages); scope ${scope.length}`);

  const assets = await verifyIdentities(scope, head.number);
  // issuance events (freshness plan 2026-12-18): the nightly run also logs what the 15-minute watch may have missed,
  // BEFORE the assets are saved, so a failed insert is found again next time instead of being lost. Never stops the run
  // (identity and corporate actions matter more): a failure is printed and kept in the summary.
  let issuanceEvents: number | string = 0;
  try { issuanceEvents = await insertIssuanceEvents(db, diffIssuance(await loadPrior(db), assets), "discover", runId); }
  catch (e) { issuanceEvents = `error: ${String((e as Error)?.message ?? e).slice(0, 200)}`; console.error(`issuance events not stored: ${issuanceEvents}`); }
  console.log(`issuance events: ${issuanceEvents}`);
  for (const a of assets) await upsertAsset(db, a);
  const byState = Object.groupBy(assets, (a) => a.identity_state);
  console.log(`identity: verified ${byState.verified?.length ?? 0}, incomplete ${byState.incomplete?.length ?? 0}, mismatch ${byState.mismatch?.length ?? 0}`);

  const { points } = await findChangePoints(scope, head.number);
  const results: { record_id: string; symbol: string; verdict: string; revision: number; created: boolean; flags: string[] }[] = [];
  mkdirSync(OUT, { recursive: true });
  const work: { contract: string; cp: (typeof points)[number] | null }[] = points.map((p) => ({ contract: p.contract, cp: p }));
  // pending scheduled updates (effectiveAt in the future), checked in one batched pass
  const pend = await readMany(assets.map((a) => ({ address: a.contract_address, fn: "effectiveAt" as const })), head.number);
  assets.forEach((a, i) => {
    const ea = pend[i] as bigint | null;
    if (ea !== null && ea > head.timestamp) work.push({ contract: a.contract_address, cp: null });
  });
  console.log(`pending scheduled updates: ${work.filter((w) => !w.cp).length}`);
  // the independent review is read and written through the verifier's own login (strategy v2, audit M2); locally the
  // same database file is used (a second PGlite handle on one directory is unsafe)
  const vdb = DB_DIR === "pg" ? await openVerifierDb() : db;
  for (const w of work) {
    const asset = assets.find((a) => a.contract_address === w.contract)!;
    const ev = await gatherEvidence(w.contract, w.cp, head);
    if (!w.cp && !ev.pending) continue;
    if (ev.coinbase) await recordSource(db, { sha256: ev.coinbase.source.sha256, url: ev.coinbase.source.url, kind: "coinbase_corporate_action", status: ev.coinbase.source.status, bytes: ev.coinbase.source.bytes, retrievedAt: ev.coinbase.source.retrievedAt, rights: "unknown" });
    const rec = buildIssuerActionRecord(ev, asset);
    const ins = await insertRecord(db, rec);
    // the verifier re-reads the stored record through its own login, re-derives the evidence and appends its review
    const stored = (await vdb.query<{ payload: IssuerActionRecord }>("SELECT payload FROM records WHERE record_id=$1 AND revision=$2", [rec.record_id, ins.revision])).rows[0].payload;
    const review = await verifyIssuerAction(JSON.parse(JSON.stringify(stored)));
    if (review.payload_sha256 !== ins.hash) throw new Error(`hash disagreement for ${rec.record_id}: research ${ins.hash} vs verifier ${review.payload_sha256}`);
    await insertReview(vdb, review);
    writeFileSync(join(OUT, `${rec.record_id.replace(/[:]/g, "_")}.json`), JSON.stringify({ record: stored, payload_sha256: ins.hash, review }, null, 1) + "\n");
    results.push({ record_id: rec.record_id, symbol: rec.asset.symbol, verdict: review.verdict, revision: ins.revision, created: ins.created, flags: rec.flags });
    console.log(`  ${review.verdict.padEnd(9)} ${rec.asset.symbol.padEnd(8)} ${rec.action.status} ${rec.action.effective?.block ?? "pending"} ratio ${rec.action.ratio} [${rec.flags.join(",")}]`);
  }

  const summary = {
    run_id: runId,
    head_block: head.number.toString(),
    tokens: tokens.length,
    scope: scope.length,
    identity: { verified: byState.verified?.length ?? 0, incomplete: byState.incomplete?.length ?? 0, mismatch: byState.mismatch?.length ?? 0, mismatches: (byState.mismatch ?? []).map((a) => ({ symbol: a.symbol_registry, failed: a.checks.filter((c) => c.result === "fail").map((c) => `${c.name}: ${c.detail ?? ""}`) })) },
    change_points: points.length,
    issuance_events: issuanceEvents,
    records: results,
    verdicts: Object.fromEntries(Object.entries(Object.groupBy(results, (r) => r.verdict)).map(([k, v]) => [k, v!.length])),
    rpc_calls: rpcCalls,
  };
  await db.query("INSERT INTO runs (run_id, kind, started_at, finished_at, head_block, rpc_calls, outcome, summary) VALUES ($1,'discover',$2,now(),$3,$4,$5,$6)", [runId, started, head.number.toString(), rpcCalls, "ok", JSON.stringify(summary)]);
  writeFileSync(join(OUT, "_last_run.json"), JSON.stringify(summary, null, 1) + "\n");
  console.log(`done: ${results.length} record(s); verdicts ${JSON.stringify(summary.verdicts)}; rpc calls ${rpcCalls}`);
  if (vdb !== db) await vdb.close();
  await db.close();
}

async function reconcileAll(only?: string[]) {
  const db = await openDb(DB_DIR);
  const rows = (await db.query<{ payload: IssuerActionRecord; payload_sha256: string }>("SELECT payload, payload_sha256 FROM confirmed_records WHERE payload->'action'->>'status' = 'applied' ORDER BY effective_block")).rows.filter((r) => !only || only.includes(r.payload.asset.symbol));
  if (!rows.length) throw new Error("no confirmed applied actions: run `npm run discover` first");
  const dir = join(OUT, "reconciliations");
  mkdirSync(dir, { recursive: true });
  const tally: Record<string, number> = {};
  // speed fix (2026-11-28): an action whose identical record already has a CONFIRMED reconciliation is not re-fetched
  // from SEC on every run; each one is re-checked on its own day of the week (spread by its hash), and at once if its
  // record changes (a new payload hash has no confirmed reconciliation yet)
  const confirmed = new Set((await db.query<{ h: string }>("SELECT DISTINCT record_payload_sha256 AS h FROM reconciliations WHERE review_verdict = 'CONFIRMED'")).rows.map((r) => r.h));
  const today = Math.floor(Date.now() / 86_400_000);
  const weeklyDay = (h: string) => (today + parseInt(h.slice(0, 8), 16)) % 7 === 0;
  for (const row of rows) {
    if (!only && confirmed.has(row.payload_sha256) && !weeklyDay(row.payload_sha256)) { tally["skipped_confirmed_this_week"] = (tally["skipped_confirmed_this_week"] ?? 0) + 1; continue; }
    const recon = await reconcileAction(row.payload, row.payload_sha256);
    const review = await verifyReconciliation(JSON.parse(JSON.stringify(recon)), JSON.parse(JSON.stringify(row.payload)));
    const h = hashReconciliation(recon);
    await db.query(
      "INSERT INTO reconciliations (reconciliation_id, record_id, record_payload_sha256, status, payload, payload_sha256, review_verdict, review) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (reconciliation_id) DO NOTHING",
      [`${recon.reconciliation_id}:${h.slice(0, 12)}`, row.payload.record_id, row.payload_sha256, recon.status, JSON.stringify(recon), h, review.verdict, JSON.stringify(review)],
    );
    writeFileSync(join(dir, `${row.payload.asset.symbol}-${row.payload.action.effective!.block}.json`), JSON.stringify({ reconciliation: recon, payload_sha256: h, review }, null, 1) + "\n");
    tally[`${recon.status}/${review.verdict}`] = (tally[`${recon.status}/${review.verdict}`] ?? 0) + 1;
    const ev = recon.company_event ? `${recon.company_event.type}=${recon.company_event.value} (${recon.company_event.accession})` : "no SEC fact";
    console.log(`  ${row.payload.asset.symbol.padEnd(7)} ${recon.action_kind.padEnd(13)} ${recon.status.padEnd(20)} review ${review.verdict.padEnd(9)} cik ${recon.company?.cik ?? "-"} ${ev}; candidates ${recon.declaration_candidates.length}${recon.interpretation ? `; implied/declared ${recon.interpretation.ratio_to_declared}` : ""}`);
    if (recon.declaration) console.log("      declaration $" + recon.declaration.per_share + " record " + recon.declaration.record_date + " payable " + recon.declaration.payable_date + " (" + recon.declaration.form + " " + recon.declaration.filed + "); token adjusted " + row.payload.action.effective!.time.slice(0, 10));
    for (const c of recon.checks.filter((x) => x.result === "fail")) console.log(`      FAIL ${c.name}: ${c.detail ?? ""}`);
    for (const c of review.claims.filter((x) => x.verdict !== "CONFIRMED")) console.log(`      review ${c.verdict} ${c.claim}: ${c.evidence}`);
  }
  console.log(`reconcile: ${rows.length} action(s); ${JSON.stringify(tally)}`);
  await db.close();
}

/** Above this many tokens with SEC unreachable, the calendar run fails and the previous snapshot stays in use. */
const CALENDAR_MAX_SEC_UNAVAILABLE = 10;
const CALENDAR_MAX_CARRY_DAYS = 7;

async function calendar(symbols?: string[]) {
  const db = await openDb(DB_DIR);
  // SEC declarations are scanned for every issued token (founder, 2026-12-04, option c), not only tokens that already
  // had an applied action: "no corporate action soon" must not rest on the issuer's onchain announcements alone
  const scope = symbols ?? (await db.query<{ symbol: string }>(
    `SELECT symbol FROM (SELECT DISTINCT payload->'asset'->>'symbol' AS symbol FROM confirmed_records
       UNION SELECT symbol FROM assets WHERE identity_state='verified' AND COALESCE((identity->>'total_supply_raw')::numeric, 0) > 0) s ORDER BY 1`)).rows.map((r) => r.symbol);
  const asOf = new Date();
  const snapshotId = "snap-" + asOf.toISOString().replace(/[:.]/g, "-");
  // Issuer side: announced-but-not-applied actions from the log index (needs a log-capable RPC).
  const assetRows = (await db.query<{ contract_address: string; symbol: string }>("SELECT contract_address, symbol FROM assets")).rows;
  const pending: Parameters<typeof mergeIssuerAnnounced>[1] = [];
  let issuerSideOk = false;
  try {
    const idx = await scanLogs(new Set(assetRows.map((a) => a.contract_address)));
    for (const [uuid, anns] of Object.entries(idx.byUuid)) {
      const ca = (await getCorporateAction(uuid)).data;
      if (ca.status !== "CORPORATE_ACTION_STATUS_ANNOUNCED") continue;
      const sym = assetRows.find((a) => a.contract_address.toLowerCase() === ca.contract_address.toLowerCase())?.symbol ?? ca.symbol;
      pending.push({ contract: ca.contract_address, symbol: sym, uuid, status: ca.status, description: ca.description, announcedAt: ca.announced_at ?? null, anns });
    }
    console.log("calendar: " + pending.length + " issuer-announced action(s) not yet applied");
    issuerSideOk = true;
  } catch (e) {
    console.log("calendar: issuer-announced side skipped (" + String((e as Error).message).slice(0, 100) + ")");
  }
  const secScope = [...new Set([...scope, ...pending.map((p) => p.symbol)])];
  const built = await buildCalendar(db, secScope, asOf);
  // SEC timed out for some tokens (2026-12-09: a 504 on one filing failed the whole calendar). Keep each such token's
  // entries from the previous complete run (at most CALENDAR_MAX_CARRY_DAYS old) for display, re-deriving their state and
  // marking them carried_over. Every such token leaves sec_scope, so Asset Check reports its corporate-action check as
  // unknown (fail closed). Too many unavailable → fail as before.
  const carriedReview = new Map<string, unknown>();
  const carried: string[] = [];
  if (built.unavailable.length > CALENDAR_MAX_SEC_UNAVAILABLE) throw new Error(`SEC unavailable for ${built.unavailable.length} tokens (more than ${CALENDAR_MAX_SEC_UNAVAILABLE}): ${built.unavailable.slice(0, 3).map((u) => u.symbol + ": " + u.reason).join("; ")}`);
  if (built.unavailable.length) {
    const prev = (await db.query<{ snapshot_id: string; summary: any }>("SELECT summary->>'snapshot_id' AS snapshot_id, summary FROM runs WHERE kind='calendar' AND outcome='complete' ORDER BY started_at DESC LIMIT 1")).rows[0];
    const prevSummary = prev ? (typeof prev.summary === "string" ? JSON.parse(prev.summary) : prev.summary) : null;
    // a token carried last run left that run's sec_scope but is listed in sec_carried_over; the 7-day cap ends the carry
    const prevScope: string[] = [...(Array.isArray(prevSummary?.sec_scope) ? prevSummary.sec_scope : []), ...(Array.isArray(prevSummary?.sec_carried_over) ? prevSummary.sec_carried_over : [])];
    const today = asOf.toISOString().slice(0, 10);
    for (const u of built.unavailable) {
      // the token always leaves sec_scope: SEC was not read for it today, so Asset Check must not claim it was
      secScope.splice(secScope.indexOf(u.symbol), 1);
      if (!prev?.snapshot_id || !prevScope.includes(u.symbol)) {
        console.log(`calendar: SEC unavailable for ${u.symbol} and no previous scan to keep (${u.reason})`);
        continue;
      }
      const rows = (await db.query<{ payload: any; review: any }>(
        "SELECT payload, review FROM calendar_entries WHERE snapshot_id=$1 AND lower(contract_address)=lower($2) AND payload->'declaration' IS NOT NULL AND payload->'declaration' <> 'null'::jsonb",
        [prev.snapshot_id, u.contract_address],
      )).rows;
      let kept = 0;
      for (const row of rows) {
        const e = (typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload) as CalendarEntry;
        // keep the date SEC was last actually read; stop carrying after CALENDAR_MAX_CARRY_DAYS
        const scannedAt = e.carried_over?.scanned_at ?? e.as_of;
        if (asOf.getTime() - new Date(scannedAt).getTime() > CALENDAR_MAX_CARRY_DAYS * 86_400_000) continue;
        const d = e.declaration!;
        const st = await deriveState(db, u.contract_address, d.record_date!, d.payable_date!, today);
        e.state = st.state;
        e.applied_record_id = st.applied_record_id;
        e.expected_adjustment_date = st.state === "applied" ? null : d.payable_date!;
        e.issuer_announcement = null;
        e.basis = e.basis.replace(/ The issuer has also announced this action onchain \(status [^)]*\)\./, "");
        e.carried_over = { from_snapshot_id: e.carried_over?.from_snapshot_id ?? prev.snapshot_id, scanned_at: scannedAt, reason: "SEC could not be read in this run: " + u.reason };
        built.entries.push(e);
        // reuse only the declaration part of the previous review (issuer claims are re-checked below), with its own date
        const prevReview = (typeof row.review === "string" ? JSON.parse(row.review) : row.review) as { claims?: { claim: string; verdict: string }[]; checked_at?: string; declaration_checked_at?: string } | null;
        const claims = (prevReview?.claims ?? []).filter((c) => /^declar/i.test(c.claim)); // verifyDeclaration's claims: "declaration …" and "declared amount …"
        const verdict = claims.some((c) => c.verdict === "REJECTED") ? "REJECTED" : !claims.length || claims.some((c) => c.verdict === "UNSURE") ? "UNSURE" : "CONFIRMED";
        carriedReview.set(e.entry_id, { verdict, claims, checked_at: prevReview?.declaration_checked_at ?? prevReview?.checked_at ?? null });
        kept++;
      }
      carried.push(u.symbol);
      console.log(`calendar: SEC unavailable for ${u.symbol}; kept ${kept} entr(ies) from ${prev.snapshot_id} for display, marked carried_over (${u.reason})`);
    }
  }
  const entries = mergeIssuerAnnounced(built.entries, pending, asOf);
  const skipped = built.skipped;
  if (built.notApplicable.length) console.log("calendar: " + built.notApplicable.length + " past declaration(s) not applicable to the token: " + built.notApplicable.map((n) => n.symbol + " (" + n.reason + ")").join("; "));
  const out: unknown[] = [];
  for (const e of entries) {
    const parts = [] as { verdict: string; claims: unknown[] }[];
    // a carried-over declaration keeps the review it passed in the previous run (SEC is not reachable to re-read it now)
    if (e.declaration) parts.push(e.carried_over && carriedReview.has(e.entry_id) ? (carriedReview.get(e.entry_id) as { verdict: string; claims: unknown[] }) : await verifyDeclaration(JSON.parse(JSON.stringify(e.declaration))));
    if (e.issuer_announcement) parts.push(await verifyIssuerAnnouncement(e.token.contract_address, JSON.parse(JSON.stringify(e.issuer_announcement))));
    const verdict = parts.some((p) => p.verdict === "REJECTED") ? "REJECTED" : parts.some((p) => p.verdict === "UNSURE") || !parts.length ? "UNSURE" : "CONFIRMED";
    const carriedAt = e.carried_over ? (carriedReview.get(e.entry_id) as { checked_at?: string | null } | undefined)?.checked_at ?? null : undefined;
    const review = { verdict, claims: parts.flatMap((p) => p.claims), checked_at: new Date().toISOString(), ...(carriedAt !== undefined ? { declaration_checked_at: carriedAt } : {}) };
    await db.query(
      "INSERT INTO calendar_entries (snapshot_id, entry_id, as_of, contract_address, state, payable_date, payload, review_verdict, review) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [snapshotId, e.entry_id, e.as_of, e.token.contract_address, e.state, e.declaration?.payable_date ?? null, JSON.stringify(e), review.verdict, JSON.stringify(review)],
    );
    out.push({ entry: e, review });
    console.log("  " + review.verdict.padEnd(9) + " " + e.token.symbol.padEnd(7) + " " + e.state.padEnd(12) + (e.declaration ? " $" + e.declaration.per_share + " record " + e.declaration.record_date + " payable " + e.declaration.payable_date : " " + (e.issuer_announcement?.description ?? "")) + (e.issuer_announcement ? " [issuer-announced]" : "") + (e.applied_record_id ? " -> applied" : ""));
  }
  // completion marker, written only after every entry: Asset Check trusts a snapshot only with this row, and only when
  // the issuer-announced side ran (2026-12-04 review: a skipped side or a run that stopped halfway read as "no action")
  await db.query("INSERT INTO runs (run_id, kind, started_at, finished_at, outcome, summary) VALUES ($1,'calendar',$2,now(),$3,$4)",
    ["calendar:" + snapshotId, asOf.toISOString(), issuerSideOk ? "complete" : "issuer_side_skipped", JSON.stringify({ snapshot_id: snapshotId, entries: entries.length, issuer_side_ok: issuerSideOk, sec_scope: secScope, skipped, sec_unavailable: built.unavailable, sec_carried_over: carried })]);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "calendar-latest.json"), JSON.stringify({ snapshot_id: snapshotId, as_of: asOf.toISOString(), scope: secScope, skipped, not_applicable: built.notApplicable, entries: out }, null, 1) + "\n");
  console.log("calendar: " + entries.length + " entr(ies) for " + scope.length + " token(s); skipped " + JSON.stringify(skipped));
  await db.close();
}

/** Score pipeline output against independently annotated gold events (research/gold/events.json). */
async function gold() {
  const g = JSON.parse(readFileSync("research/gold/events.json", "utf8"));
  const db = await openDb(DB_DIR);
  const fields = ["multiplier_before_wad", "multiplier_after_wad", "per_share", "record_date", "payable_date"] as const;
  const tally: Record<string, { match: number; mismatch: number }> = {};
  let annotated = 0;
  const mismatches: string[] = [];
  for (const ev of g.events) {
    if (!ev.annotated_by) continue;
    annotated++;
    const rec = ev.effective_block
      ? (await db.query<{ payload: IssuerActionRecord }>("SELECT payload FROM confirmed_records WHERE lower(contract_address)=lower($1) AND effective_block=$2", [ev.token.contract_address, ev.effective_block])).rows[0]?.payload
      : undefined;
    const recon = rec ? (await db.query<{ payload: any }>("SELECT payload FROM reconciliations WHERE record_id=$1 AND review_verdict='CONFIRMED' ORDER BY created_at DESC LIMIT 1", [rec.record_id])).rows[0]?.payload : undefined;
    const got: Record<string, string | null | undefined> = {
      multiplier_before_wad: rec?.action.multiplier_before_wad,
      multiplier_after_wad: rec?.action.multiplier_after_wad,
      per_share: recon?.declaration?.per_share,
      record_date: recon?.declaration?.record_date,
      payable_date: recon?.declaration?.payable_date,
    };
    for (const f of fields) {
      if (!(f in ev.expected) || ev.expected[f] === null) continue;
      const t = (tally[f] ??= { match: 0, mismatch: 0 });
      if (got[f] === ev.expected[f]) t.match++;
      else {
        t.mismatch++;
        mismatches.push(ev.event_key + " " + f + ": expected " + ev.expected[f] + ", pipeline " + (got[f] ?? "none"));
      }
    }
  }
  console.log("gold: " + annotated + " of " + g.events.length + " events annotated");
  for (const [f, t] of Object.entries(tally)) console.log("  " + f.padEnd(22) + " " + t.match + "/" + (t.match + t.mismatch) + " match");
  for (const m of mismatches) console.log("  MISMATCH " + m);
  if (!annotated) console.log("  no annotations yet: see research/gold/README.md (accuracy is not claimed until annotated)");
  await db.close();
  process.exit(mismatches.length ? 1 : 0);
}

async function supabaseCmd(sub: string) {
  const { migrate, sbQuery, syncFromLocal } = await import("./db/supabase.ts");
  if (sub === "migrate") {
    const applied = await migrate("keldrin", true);
    console.log("supabase migrate: applied " + (applied.length ? applied.join(", ") : "nothing (up to date)"));
  } else if (sub === "rollback-test") {
    // Replay all migrations into a throwaway schema twice (must be idempotent), check, then drop it.
    const s = "keldrin_rollback_test";
    await sbQuery("DROP SCHEMA IF EXISTS " + s + " CASCADE");
    const first = await migrate(s, false);
    const second = await migrate(s, false);
    const tables = await sbQuery<{ n: number }>("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = '" + s + "'");
    await sbQuery("DROP SCHEMA " + s + " CASCADE");
    const gone = await sbQuery<{ n: number }>("SELECT count(*)::int AS n FROM pg_namespace WHERE nspname = '" + s + "'");
    console.log("rollback-test: first apply " + first.length + " migration(s), replay applied " + second.length + ", " + tables[0].n + " tables/views; dropped: " + (gone[0].n === 0));
    if (second.length !== 0 || gone[0].n !== 0) process.exit(1);
  } else if (sub === "sync") {
    const db = await openDb(DB_DIR);
    const counts = await syncFromLocal(db);
    await db.close();
    console.log("supabase sync (local rows copied): " + JSON.stringify(counts));
  } else if (sub === "check") {
    const q = async (label: string, sql: string) => {
      try {
        console.log("  " + label.padEnd(48) + " " + JSON.stringify(await sbQuery(sql)));
      } catch (e) {
        console.log("  " + label.padEnd(48) + " ERROR " + String((e as Error).message).replace(/\s+/g, " ").slice(0, 160));
      }
    };
    await q("row counts", "SELECT (SELECT count(*) FROM keldrin.assets) assets, (SELECT count(*) FROM keldrin.records) records, (SELECT count(*) FROM keldrin.reviews) reviews, (SELECT count(*) FROM keldrin.confirmed_records) confirmed, (SELECT count(*) FROM keldrin.reconciliations) reconciliations, (SELECT count(*) FROM keldrin.calendar_entries) calendar");
    await q("RLS enabled on every keldrin table", "SELECT bool_and(c.relrowsecurity) AS all_rls, count(*) AS tables FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='keldrin' AND c.relkind='r'");
    await q("anon can read records? (must be permission denied)", "SET ROLE anon; SELECT count(*) FROM keldrin.records");
    await q("authenticated can read records? (must be denied)", "SET ROLE authenticated; SELECT count(*) FROM keldrin.records");
    await q("reader can read confirmed records", "SET ROLE keldrin_reader; SELECT count(*) AS confirmed FROM keldrin.confirmed_records");
    await q("reader cannot write (must be denied)", "SET ROLE keldrin_reader; INSERT INTO keldrin.runs (run_id, kind, started_at) VALUES ('x','x',now())");
    await q("writer can read confirmed records", "SET ROLE keldrin_writer; SELECT count(*) AS confirmed FROM keldrin.confirmed_records");
    await q("writer cannot delete (must be denied)", "SET ROLE keldrin_writer; DELETE FROM keldrin.runs WHERE false");
    await q("writer cannot update records (must be denied)", "SET ROLE keldrin_writer; UPDATE keldrin.records SET record_type = record_type WHERE false");
    await q("writer cannot read migrations (must be denied)", "SET ROLE keldrin_writer; SELECT count(*) FROM keldrin.schema_migrations");
    await q("writer cannot create tables (must be denied)", "SET ROLE keldrin_writer; CREATE TABLE keldrin.x_probe (a int)");
    await q("only the verifier appends reviews (writer false)", "SELECT t, has_table_privilege('keldrin_writer', 'keldrin.' || t, 'INSERT') AS writer, has_table_privilege('keldrin_verifier', 'keldrin.' || t, 'INSERT') AS verifier FROM unnest(ARRAY['reviews','nav_reviews','dex_reviews','earnings_reviews','platform_pool_reviews','platform_scan_reviews']) t");
    await q("pool totals: written only through the function", "SELECT has_table_privilege('keldrin_writer', 'keldrin.platform_pool_totals', 'INSERT') AS writer_insert, has_function_privilege('keldrin_writer', 'keldrin.refresh_pool_totals(integer, text, text, bigint, timestamptz)', 'EXECUTE') AS writer_refresh, has_function_privilege('keldrin_reader', 'keldrin.refresh_pool_totals(integer, text, text, bigint, timestamptz)', 'EXECUTE') AS reader_refresh");
    await q("records are append-only (must raise)", "UPDATE keldrin.records SET record_type = record_type WHERE false OR true");
    await q("keldrin not exposed via Data API schemas", "SELECT current_setting('pgrst.db_schemas', true) AS pgrst_db_schemas");
  } else {
    console.error("usage: supabase <migrate|rollback-test|sync|check>");
    process.exit(2);
  }
}


/** ROADMAP 1.5: the independent verifier writes reviews through its own login (KELDRIN_VERIFIER_URL, role
 *  keldrin_verifier: read research tables, append reviews only). Until that secret exists it uses the writer login. */
async function openVerifierDb() {
  if (DB_DIR === "pg") {
    // separation finished 2026-11-28: no fallback to the indexer's login; a missing secret fails the step visibly
    if (!process.env.KELDRIN_VERIFIER_URL) throw new Error("KELDRIN_VERIFIER_URL is not set: the independent verifier must use its own login (keldrin_verifier)");
    const { openPgWriter } = await import("./db/pg.ts");
    console.log("verifier: using its own login (keldrin_verifier)");
    return openPgWriter(process.env.KELDRIN_VERIFIER_URL) as unknown as Awaited<ReturnType<typeof openDb>>;
  }
  return openDb(DB_DIR);
}

/** Phase 5: index Chainlink NAV rounds for every feed-backed token (or --symbols), append-only. */
async function navIndexCmd() {
  const db = await openDb(DB_DIR);
  const res = await indexAll(db, flag("symbols")?.split(","));
  for (const f of res.feeds) {
    const miss = f.phases.reduce((n, p) => n + p.missing.length, 0);
    console.log(`  ${f.symbol.padEnd(7)} ${f.feed} +${f.inserted} round(s); phases ${f.phases.map((p) => `${p.phase}:${p.last}`).join(" ")}; missing ${miss}`);
    for (const p of f.phases) console.log(`      phase ${p.phase} ${p.aggregator} decimals ${p.aggregator_decimals} live blocks ${p.live_from_block ?? "start"}..${p.live_to_block ?? "now"}`);
    for (const p of f.phases) if (p.missing.length) console.log(`      phase ${p.phase} missing ids: ${p.missing.slice(0, 10).join(", ")}${p.missing.length > 10 ? " …" : ""}`);
  }
  for (const r of res.rejected) console.log(`  REJECTED feed ${r.feed} for ${r.token}: ${r.reason}`);
  // gitignored location: local runs must never drop files into the committed records/ evidence folder
  mkdirSync("data", { recursive: true });
  writeFileSync(join("data", "_last_nav_index.json"), JSON.stringify(res, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 1) + "\n");
  console.log(`nav-index: head ${res.head}; ${res.feeds.length} feed(s); +${res.feeds.reduce((n, f) => n + f.inserted, 0)} round(s); ${res.rejected.length} rejected`);
  await db.close();
}

/** Phase 5: independent re-verification of stored NAV rounds per feed (random sample + phase ends). */
async function navVerifyCmd() {
  const db = await openVerifierDb();
  const only = flag("symbols")?.split(",");
  const feeds = (await db.query<{ feed_address: string; symbol: string }>("SELECT DISTINCT feed_address, symbol FROM nav_feeds ORDER BY symbol")).rows.filter((f) => !only || only.includes(f.symbol));
  const tally: Record<string, number> = {};
  for (const f of feeds) {
    const input = await loadReviewInput(db, f.feed_address, Number(flag("sample") ?? 50));
    const review = await verifyNavFeed(input);
    const stats = await computeNavStats(db, f.feed_address);
    await insertNavReview(db, f.feed_address, review, input.rounds_indexed, stats);
    tally[review.verdict] = (tally[review.verdict] ?? 0) + 1;
    console.log(`  ${review.verdict.padEnd(9)} ${f.symbol.padEnd(7)} rounds ${input.rounds_indexed} official ${stats.official_rounds} overlap-excluded ${stats.overlap_rounds_excluded} decimals-conflict phases [${stats.decimals_conflict_phases}] sampled ${review.sampled} mismatches ${review.mismatches} max-gap ${stats.max_in_session_gap_s}s`);
    for (const c of review.claims.filter((x) => x.verdict !== "CONFIRMED")) console.log(`      ${c.verdict} ${c.claim}: ${c.evidence}`);
  }
  console.log(`nav-verify: ${feeds.length} feed(s); ${JSON.stringify(tally)}`);
  await db.close();
  if (tally.REJECTED) process.exit(1);
}

/** Phase 8: discover DEX pools (canonical factories + plain Uniswap v4 pools) for every identity-verified token. */
async function dexIndexCmd() {
  const db = await openDb(DB_DIR);
  const res = await indexDexPools(db, flag("symbols")?.split(","));
  for (const t of res.tokens) console.log(`  ${t.symbol.padEnd(7)} pools found ${t.found}, new ${t.added}${t.v4_scan_complete ? "" : " (v4 log scan incomplete: retried next run)"}`);
  console.log(`dex-index: head ${res.head}; ${res.tokens.length} token(s)`);
  await db.close();
}

/** Phase 1.4: count keldrin's x402 payments onchain (incremental, append-only); /v1/stats reads the result. */
async function paymentsIndexCmd() {
  const db = await openDb(DB_DIR);
  const r = await indexPayments(db, (m, p) => chainRpc(m, p), new URL(RPC_URL).host);
  console.log(r.skipped ? `payments-index: nothing new (last scanned block ${r.from - 1n})` : `payments-index: blocks ${r.from}..${r.to}, ${r.found} new payment(s)`);
  await db.close();
}

/** Phase 6.2: earnings releases (SEC 8-K item 2.02) for identity-verified tokens, append-only. */
async function earningsIndexCmd() {
  const db = await openDb(DB_DIR);
  const res = await indexEarnings(db, flag("symbols")?.split(","));
  const covered = res.tokens.filter((t) => t.releases > 0);
  for (const t of covered) console.log(`  ${t.symbol.padEnd(8)} releases ${t.releases}, new ${t.added}`);
  console.log(`earnings-index: ${res.tokens.length} token(s) read (${res.skipped_recent} skipped: read in the last 20 h), ${covered.length} with releases, ${res.tokens.reduce((n, t) => n + t.added, 0)} new; not covered: ${res.tokens.length - covered.length}`);
  await db.close();
}

/** Phase 6.2: independently re-check stored releases against SEC filing headers on www.sec.gov. */
async function earningsVerifyCmd() {
  const db = await openVerifierDb();
  const tally = await verifyEarnings(db, Number(flag("limit") ?? 1500));
  console.log(`earnings-verify: ${JSON.stringify(tally)}`);
  await db.close();
  if (tally.REJECTED) process.exit(1);
}

/** Phase 8: independently re-derive every stored pool (public RPC) and record a review per token. */
async function dexVerifyCmd() {
  const db = await openVerifierDb();
  const only = flag("symbols")?.split(",");
  const toks = (await db.query<{ token_address: string; symbol: string }>("SELECT DISTINCT p.token_address, a.symbol FROM dex_pools p JOIN assets a ON lower(a.contract_address)=lower(p.token_address) WHERE a.identity_state='verified' ORDER BY a.symbol")).rows.filter((x) => !only || only.includes(x.symbol));
  const tally: Record<string, number> = {};
  for (const t of toks) {
    const pools = (await db.query<{ venue: string; pool_ref: string; currency0: string; currency1: string; quote: string; fee: number | null; tick_spacing: number | null; hooks: string | null; stable: boolean | null }>(
      "SELECT venue, pool_ref, currency0, currency1, quote, fee, tick_spacing, hooks, stable FROM dex_pools WHERE lower(token_address)=lower($1)", [t.token_address])).rows;
    // speed fix (2026-11-28): pools are immutable facts once re-derived; skip a token whose latest review is CONFIRMED,
    // covers every pool stored for it and is under 7 days old (a new pool, or the weekly re-check, triggers a review)
    const last = (await db.query<{ verdict: string; detail: { covered?: string[] }; fresh: boolean }>(
      "SELECT verdict, detail, checked_at > now() - interval '7 days' AS fresh FROM dex_reviews WHERE lower(token_address)=lower($1) ORDER BY checked_at DESC LIMIT 1", [t.token_address])).rows[0];
    const covered = new Set((last?.detail?.covered ?? []).map((x) => x.toLowerCase()));
    if (!only && last?.verdict === "CONFIRMED" && last.fresh && pools.every((p) => covered.has(`${p.venue}:${p.pool_ref}`.toLowerCase()))) {
      tally.unchanged_skipped = (tally.unchanged_skipped ?? 0) + 1;
      continue;
    }
    const review = await verifyDexPools(t.token_address, pools);
    await db.query("INSERT INTO dex_reviews (review_id, chain_id, token_address, verdict, pools_checked, detail, checked_at) VALUES ($1,8453,$2,$3,$4,$5,$6)",
      [`dexrev:${t.token_address.toLowerCase()}:${review.checked_at}`, t.token_address, review.verdict, review.pools_checked, JSON.stringify({ claims: review.claims, covered: review.covered, verifier_rpc_host: review.verifier_rpc_host }), review.checked_at]);
    tally[review.verdict] = (tally[review.verdict] ?? 0) + 1;
    console.log(`  ${review.verdict.padEnd(9)} ${t.symbol.padEnd(7)} pools ${review.pools_checked} covered ${review.covered.length}`);
    for (const c of review.claims.filter((x) => x.verdict !== "CONFIRMED").slice(0, 5)) console.log(`      ${c.verdict} ${c.claim}: ${c.evidence}`);
  }
  console.log(`dex-verify: ${toks.length} token(s); ${JSON.stringify(tally)}`);
  await db.close();
  if (tally.REJECTED) process.exit(1);
}

/** Ecosystem integrations (approved 2026-11-28): index each platform adapter's stock-paired launches and activity. */
async function platformsIndexCmd() {
  const db = await openDb(DB_DIR);
  const max = flag("max-blocks");
  for (const [key, a] of Object.entries(ADAPTERS)) {
    const r = await indexPlatform(db, a, (m, p) => chainRpc(m, p), new URL(RPC_URL).host, max ? { maxBlocks: BigInt(max) } : {});
    console.log(r.skipped ? `platforms-index ${key}: nothing new (finalized ${r.to})` : `platforms-index ${key}: blocks ${r.from}..${r.to}: +${r.launches} launch(es), +${r.swaps} swap(s), +${r.trades} tax event(s), ${r.rejected.length} rejected`);
    for (const x of r.rejected.slice(0, 10)) console.log(`      rejected ${x.pool_ref}: ${x.reason}`);
  }
  await db.close();
}

/** Independent review of platform pools (public RPC) and of each indexer scan window (recount + receipt spot checks). */
async function platformsVerifyCmd() {
  const db = await openVerifierDb();
  const pools = await verifyPools(db, undefined, Number(flag("limit") ?? 2000));
  const scans = await verifyScans(db, (m, p) => chainRpc(m, p));
  console.log(`platforms-verify clanker:v5: pools ${JSON.stringify(pools)}; scan windows ${JSON.stringify(scans)}`);
  const bPools = await verifyBankrPools(db);
  const bScans = await verifyBankrScans(db, (m, p) => chainRpc(m, p));
  console.log(`platforms-verify bankr:doppler: pools ${JSON.stringify(bPools)}; scan windows ${JSON.stringify(bScans)}`);
  const fPools = await verifyBankrPools(db, undefined, undefined, DOPPLER_APPS.feelcash);
  const fScans = await verifyBankrScans(db, (m, p) => chainRpc(m, p), undefined, undefined, undefined, DOPPLER_APPS.feelcash);
  console.log(`platforms-verify feelcash:doppler: pools ${JSON.stringify(fPools)}; scan windows ${JSON.stringify(fScans)}`);
  const sPools = await verifyBaseStonkPools(db);
  const sScans = await verifyBaseStonkScans(db, (m, p) => chainRpc(m, p));
  console.log(`platforms-verify basestonk:launchers: pools ${JSON.stringify(sPools)}; scan windows ${JSON.stringify(sScans)}`);
  const nPools = await verifySentoMarkets(db);
  const nScans = await verifySentoScans(db, (m, p) => chainRpc(m, p));
  console.log(`platforms-verify sento:launchpad: markets ${JSON.stringify(nPools)}; scan windows ${JSON.stringify(nScans)}`);
  await db.close();
  if (pools.REJECTED || scans.REJECTED || bPools.REJECTED || bScans.REJECTED || fPools.REJECTED || fScans.REJECTED || nPools.REJECTED || nScans.REJECTED || sPools.REJECTED || sScans.REJECTED) process.exit(1);
}

/** Per-pool trading totals (migration 029), once per robot run after the independent review: each platform's totals
 *  up to its verified-through point, so the adoption pages read them instead of summing every swap per request. A
 *  failure leaves the API on its live sum (it uses totals only for an exact verified-point match), so it never fails the run. */
async function platformsTotalsCmd() {
  const db = await openDb(DB_DIR);
  // fresh planner statistics first: after a large load, stale ones made the pool list ~50x slower (migration 029)
  try {
    const t0 = Date.now();
    await db.query("SELECT analyze_platform_tables()");
    console.log(`platforms-totals: table statistics refreshed (${Date.now() - t0} ms)`);
  } catch (e) {
    console.log(`platforms-totals: statistics not refreshed (${String((e as Error).message).slice(0, 160)})`);
  }
  for (const a of Object.values(ADAPTERS)) {
    const v = await verifiedThrough(db, a.platform, a.version);
    if (!v) { console.log(`platforms-totals ${a.platform}:${a.version}: nothing verified yet`); continue; }
    try {
      const t0 = Date.now();
      const r = await db.query<{ n: number }>("SELECT refresh_pool_totals($1, $2, $3, $4::bigint, $5::timestamptz) AS n", [CHAIN_ID, a.platform, a.version, v.through_block, v.through_time]);
      console.log(`platforms-totals ${a.platform}:${a.version}: ${r.rows[0].n} pool(s) through block ${v.through_block} (${Date.now() - t0} ms)`);
    } catch (e) {
      console.log(`platforms-totals ${a.platform}:${a.version}: not refreshed (${String((e as Error).message).slice(0, 160)}); the API keeps its live sum`);
    }
  }
  await db.close();
}

/** Strategy v2 Phase 5: generate the weekly "State of Tokenized Equities" dataset when the latest edition is older
 *  than 6.5 days (or --force), store it append-only, and print the Markdown. --dry prints without storing. */
async function weeklyReportCmd() {
  const { buildWeekly, renderMarkdown, sha256 } = await import("./pipeline/weekly.ts");
  const db = await openDb(DB_DIR);
  try {
    const last = (await db.query<{ report_id: string; generated_at: string }>("SELECT report_id, generated_at::text FROM weekly_reports ORDER BY generated_at DESC LIMIT 1")).rows[0];
    const ageDays = last ? (Date.now() - Date.parse(last.generated_at)) / 86_400_000 : Infinity;
    if (!flag("force") && !flag("dry") && ageDays < 6.5) {
      console.log(`weekly-report: latest edition ${last!.report_id} is ${ageDays.toFixed(1)} days old; next one after 6.5 days`);
      return;
    }
    const now = new Date();
    const r = await buildWeekly(db as never, now);
    const md = renderMarkdown(r);
    if (flag("dry")) { console.log(md); return; }
    const payload = JSON.stringify(r);
    await db.query("INSERT INTO weekly_reports (report_id, period_start, period_end, generated_at, payload, payload_sha256, markdown) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (report_id) DO NOTHING",
      [r.edition, r.period.start, r.period.end, r.generated_at, payload, sha256(payload), md]);
    // A new edition is a DRAFT until the founder approves it. Its private preview token is stored, never printed:
    // the repository and its run logs are public, so neither the token nor the draft's content goes to the log.
    const { randomBytes } = await import("node:crypto");
    await db.query("INSERT INTO report_previews (report_id, token) VALUES ($1, $2) ON CONFLICT (report_id) DO NOTHING", [r.edition, randomBytes(16).toString("hex")]);
    console.log(`weekly-report: stored edition ${r.edition} as a DRAFT (sha256 ${sha256(payload).slice(0, 12)}). Not public until the founder approves it; the preview link is shared privately.`);
  } finally {
    await db.close();
  }
}

/** Stock ID: daily incremental update of the holder index (writer login), from the last indexed block. */
async function holdersIndexCmd() {
  const { updateHolders } = await import("./pipeline/holders.ts");
  const db = await openDb(DB_DIR);
  try {
    console.log("holders-index:", JSON.stringify(await updateHolders(db as never, chainRpc as never, { maxBlocks: BigInt(flag("max-blocks") ?? "2000000") })));
  } finally {
    await db.close();
  }
}

async function verifyFile() {
  const f = args[1];
  const doc = JSON.parse(readFileSync(f, "utf8"));
  const rec = doc.record ?? doc;
  const rv = await verifyIssuerAction(rec);
  console.log(canonicalJson({ verdict: rv.verdict, payload_sha256: rv.payload_sha256, claims: rv.claims.map((c) => [c.verdict, c.claim]) }));
  process.exit(rv.verdict === "CONFIRMED" ? 0 : 1);
}

/** The 15-minute issuance watch (freshness plan, founder-approved 2026-12-18). Exits 0 when a source was unavailable
 *  (stored as the run's outcome; /health turns degraded after an hour without an ok run), 1 on a database error. */
// keldrin Guard job (G1 approved 2026-12-29; private beta, not scheduled until G2): detect once per watched stock from
// keldrin's own public answers, store events, fan out to each account's inbox and webhooks, then send due deliveries.
// Runs every 5 minutes; skips the off-hours runs that are not on a quarter hour (G1 D4) unless --force.
async function guardTickCmd() {
  const { guardDue, guardPass, apiReader, creditsPass } = await import("./guard/tick.ts");
  const { deliverDue } = await import("./guard/deliver.ts");
  const { signingConfig } = await import("./guard/crypto.ts");
  const cfg = signingConfig(); // the job needs only the webhook-secret key, never the API-key pepper
  if (!cfg) throw new Error("GUARD_SECRET_KEY (32 bytes, base64) must be set for the Guard job");
  const now = new Date();
  if (!args.includes("--force") && !guardDue(now)) { console.log(`guard: not due at ${now.toISOString()} (off hours, every 15 minutes)`); return; }
  const db = await openDb(DB_DIR);
  try {
    // credits per stock watched, per day (050, founder 2027-01-02): charged before detection so a pause applies this run
    // a credits failure must not stop alerts for everyone: log it and carry on with the last saved credit states
    let cr = { charged: 0, changes: 0, queued: 0 };
    try { cr = await creditsPass(db, now); } catch (e) { console.error(`guard credits: ${(e as Error).message}`); }
    const p = await guardPass(db, apiReader(), now);
    // the sending budget counts from the start of the run, so detection plus sending stay inside the job's 5-minute limit
    // and the run row below is always written (G2 review 2026-12-29)
    const d = await deliverDue(db, cfg, undefined, new Date(), 200, Math.max(10_000, 130_000 - (Date.now() - now.getTime())));
    // retention (founder-approved 2026-12-29), or at once with --cleanup
    // from 03:00 UTC, once a day: the first run after 03:00 whose last cleanup is over 20 hours old (a late run still cleans)
    const last = (await db.query<{ observed_at: string | Date }>("SELECT observed_at FROM guard_state WHERE asset = 'all' AND detector = 'cleanup'")).rows[0];
    const lastMs = last ? new Date(last.observed_at).getTime() : 0;
    if (args.includes("--cleanup") || (now.getUTCHours() >= 3 && now.getTime() - lastMs > 20 * 3600_000)) {
      const c = (await db.query<{ r: unknown }>("SELECT guard_cleanup() AS r")).rows[0]?.r;
      await db.query("INSERT INTO guard_state (asset, detector, value, observed_at) VALUES ('all', 'cleanup', $1, $2) ON CONFLICT (asset, detector) DO UPDATE SET value = EXCLUDED.value, observed_at = EXCLUDED.observed_at", [JSON.stringify(c), now.toISOString()]);
      console.log(`guard cleanup: ${typeof c === "string" ? c : JSON.stringify(c)}`);
    }
    // one row per run (no account data), so /health and the status check can see the job is alive (G2 plan 2026-12-29)
    await db.query("INSERT INTO runs (run_id, kind, started_at, finished_at, outcome, summary) VALUES ($1,'guard',$2,now(),'ok',$3)",
      [`guard-${now.getTime()}`, now.toISOString(), JSON.stringify({ stocks: p.stocks })]);
    console.log(`guard: ${p.stocks} stocks, ${p.events} new events, ${p.inbox} inbox rows, ${p.deliveries} queued; sent ${d.sent}, retry ${d.failed}, dead ${d.dead}, endpoints switched off ${d.disabled}; credits: ${cr.charged} charged, ${cr.changes} state changes, ${cr.queued} notices${p.held.length ? `; held ${p.held.length} (${p.held.slice(0, 5).join(", ")})` : ""}`);
  } finally {
    await db.close();
  }
}

async function issuanceWatchCmd() {
  const db = await openDb(DB_DIR);
  // one Coinbase list and one head block per pass, shared by the watch and the comparison (comparison plan 2026-12-18)
  let listP: ReturnType<typeof listTokens> | null = null, headP: Promise<bigint> | null = null;
  const list = () => (listP ??= listTokens());
  const head = () => (headP ??= getBlock("latest").then((b) => b.number));
  try {
    const s = await issuanceWatch(db, {
      listTokens: list, headBlock: head, verifyIdentities, upsertAsset, recordSource,
      readSupplies: async (addrs, block) => (await readMany(addrs.map((address) => ({ address, fn: "totalSupply" as const })), block)) as (bigint | null)[],
    });
    console.log(`issuance watch: ${s.outcome}; coinbase ${s.coinbase_tokens}, watched ${s.watched}, unread ${s.supply_unread}, changed ${s.changed.length ? s.changed.join(",") : "none"}${s.events.length ? "; events " + s.events.map((e) => `${e.symbol}:${e.kind}`).join(",") : ""}${s.error ? "; " + s.error : ""}`);
    // the comparison runs after the watch, so it sees the watch's saves; its outcome is stored on its own runs row.
    // A comparison failure must not fail the watch: it is stored as a failed comparison run, so /health turns stale
    // and alarms after an hour; only if even that cannot be stored does the job fail (independent review 2026-12-18)
    const c = await compareSources(db, {
      listTokens: list, headBlock: head, verifyIdentities,
      readRounds: async (feeds, block) => (await readMany(feeds.map((address) => ({ address, fn: "latestRoundData" as const })), block)).map((r) => {
        const t = r as readonly [bigint, bigint, bigint, bigint, bigint] | null;
        return t ? { answer: t[1], updated_at: Number(t[3]) } : null;
      }),
    }).catch(async (e) => {
      const msg = String((e as Error)?.message ?? e).slice(0, 300);
      console.error(`comparison failed: ${msg}`);
      await db.query("INSERT INTO runs (run_id, kind, started_at, finished_at, outcome, summary) VALUES ($1,'comparison',now(),now(),'failed',$2)", [`compare-failed-${Date.now()}`, JSON.stringify({ error: msg })]);
      return null;
    });
    if (c) console.log(`comparison: ${c.outcome}; tokens ${c.tokens}, compared ${c.compared} (nav ${c.nav_compared}), disagree now ${c.disagreements_now}, opened ${c.opened}, ended ${c.ended}, open ${c.open}${c.error ? "; " + c.error : ""}`);
    // DEX price scan (market label plan 2026-12-19): which tokens a verified pool can price right now. Like the
    // comparison, a failure is stored as a failed dex_scan run and never fails the watch; coverage then says unknown.
    const d = await dexScan(db).catch(async (e) => {
      const msg = String((e as Error)?.message ?? e).slice(0, 300);
      console.error(`dex scan failed: ${msg}`);
      await db.query("INSERT INTO runs (run_id, kind, started_at, finished_at, outcome, summary) VALUES ($1,'dex_scan',now(),now(),'failed',$2)", [`dexscan-failed-${Date.now()}`, JSON.stringify({ error: msg })]);
      return null;
    });
    if (d) console.log(`dex scan: ${d.outcome}; tokens ${d.tokens}, usable ${d.usable}, block ${d.block ?? "-"}${d.error ? "; " + d.error : ""}`);
  } finally { await db.close(); }
}

const commands: Record<string, () => Promise<void>> = {
  discover: run,
  reconcile: () => reconcileAll(flag("symbols")?.split(",")),
  calendar: () => calendar(flag("symbols")?.split(",")),
  gold,
  supabase: () => supabaseCmd(args[1] ?? ""),
  "proof-googl": () => reconcileAll(["GOOGLc"]),
  "verify-file": verifyFile,
  "nav-index": navIndexCmd,
  "nav-verify": navVerifyCmd,
  "dex-index": dexIndexCmd,
  "payments-index": paymentsIndexCmd,
  "earnings-index": earningsIndexCmd,
  "earnings-verify": earningsVerifyCmd,
  "dex-verify": dexVerifyCmd,
  "platforms-index": platformsIndexCmd,
  "platforms-verify": platformsVerifyCmd,
  "platforms-totals": platformsTotalsCmd,
  "weekly-report": weeklyReportCmd,
  "holders-index": holdersIndexCmd,
  "issuance-watch": issuanceWatchCmd,
  "guard-tick": guardTickCmd,
  serve: async () => {
    const db = await openDb(DB_DIR);
    const port = Number(flag("port") ?? 8787);
    await serve(db, port);
    console.log(`Keldrin API (read-only, confirmed records only) on http://127.0.0.1:${port}  — try /llms.txt`);
  },
  proof: async () => {
    await run();
    await reconcileAll();
  },
};

if (!commands[cmd]) {
  console.error(`usage: node src/cli.ts <${Object.keys(commands).join("|")}> [--symbols=GOOGLc,NVDAc] [--db=data/db] [--port=8787]`);
  process.exit(2);
}
commands[cmd]().catch((e) => {
  console.error(`FAILED: ${(e as Error).stack ?? e}`);
  process.exit(1);
});

// Freshness plan (founder-approved 2026-12-18): the 15-minute issuance watch, issuance events, /health data age,
// Asset Check's live re-read and the watchdog alarm. 16 Dec 2026: ten ETF tokens had supply for ~8 h while keldrin
// said "not issued" and /health said ok; every test here guards one part of that.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { openDb, upsertAsset } from "../src/db/db.ts";
import { diffIssuance, issuanceWatch, loadPrior, type WatchDeps } from "../src/pipeline/issuance.ts";
import { freshness, WATCH_MAX_MIN } from "../src/api/freshness.ts";
import { issuanceEvents } from "../src/api/issuanceEvents.ts";
import { assetCheck } from "../src/api/assetCheck.ts";
import { inbox } from "../src/api/inbox.ts";
import { handle } from "../src/api/server.ts";
import type { AssetIdentity } from "../src/pipeline/registry.ts";
import type { RegistryToken } from "../src/adapters/coinbase.ts";
import { judge } from "../scripts/watchdog.mjs";

const A = "0xB2000000000000000000000000000000000000A1"; // held as not issued
const B = "0xB2000000000000000000000000000000000000B2"; // new on Coinbase's list
const C = "0xB2000000000000000000000000000000000000C3"; // already issued
const tok = (contract_address: string, symbol: string): RegistryToken => ({ contract_address, symbol, name: symbol, decimals: 6 });
const ident = (contract_address: string, symbol: string, supply: string | null, block: string, state: AssetIdentity["identity_state"] = "verified"): AssetIdentity => ({
  chain_id: 8453, contract_address, symbol_registry: symbol, symbol_onchain: symbol, name: symbol, decimals_registry: 6, decimals_onchain: 6,
  isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000000000000000000", registry_multiplier_double: 1, first_mint_date: null,
  total_supply_raw: supply, observed_block: block, checks: [], identity_state: state,
});
async function seeded() {
  const db = await openDb();
  await upsertAsset(db, ident(A, "IBITc", "0", "100"));
  await upsertAsset(db, ident(C, "NVDAc", "5000", "100"));
  return db;
}
/** Chain state the stubs answer from: supply per address. */
function deps(chain: Record<string, bigint | null>, tokens: RegistryToken[], over: Partial<WatchDeps> = {}): WatchDeps & { verified: string[][] } {
  const verified: string[][] = [];
  return {
    verified,
    listTokens: async () => ({ tokens, pages: [] }),
    headBlock: async () => 200n,
    readSupplies: async (addrs) => addrs.map((a) => chain[a.toLowerCase()] ?? null),
    verifyIdentities: async (ts, block) => { verified.push(ts.map((t) => t.symbol)); return ts.map((t) => { const s = chain[t.contract_address.toLowerCase()]; return ident(t.contract_address, t.symbol, s == null ? null : s.toString(), block.toString()); }); },
    upsertAsset,
    ...over,
  };
}
const supplyOf = async (db: any, c: string) => (await db.query("SELECT identity->>'total_supply_raw' s, observed_block::text b FROM assets WHERE lower(contract_address)=lower($1)", [c])).rows[0];
const events = async (db: any) => (await db.query("SELECT symbol, kind, source, observed_block::text b FROM issuance_events ORDER BY id")).rows;

test("diffIssuance: new contract, first supply, back to zero; an unknown supply or an older read changes nothing", () => {
  const prior = new Map([[A.toLowerCase(), { supply: "0", block: "100" }], [C.toLowerCase(), { supply: "5000", block: "100" }]]);
  const kinds = (xs: AssetIdentity[]) => diffIssuance(prior, xs).map((e) => `${e.symbol}:${e.kind}`);
  assert.deepEqual(kinds([ident(A, "IBITc", "7", "200")]), ["IBITc:first_supply"]);
  assert.deepEqual(kinds([ident(B, "IVVc", "0", "200")]), ["IVVc:new_contract"]);
  assert.deepEqual(kinds([ident(B, "IVVc", "9", "200")]), ["IVVc:new_contract", "IVVc:first_supply"]);
  assert.deepEqual(kinds([ident(C, "NVDAc", "0", "200")]), ["NVDAc:supply_to_zero"]);
  assert.deepEqual(kinds([ident(A, "IBITc", null, "200"), ident(C, "NVDAc", null, "200")]), [], "a failed read never creates or ends issuance");
  assert.deepEqual(kinds([ident(C, "NVDAc", "0", "50")]), [], "a read older than what keldrin holds says nothing new");
  assert.deepEqual(kinds([ident(A, "IBITc", "0", "200"), ident(C, "NVDAc", "6000", "200")]), [], "no change, no event");
});

test("watch: first supply and a new contract are saved after the full identity check, logged once, and a quiet pass changes nothing", async () => {
  const db = await seeded();
  try {
    const chain = { [A.toLowerCase()]: 7n, [B.toLowerCase()]: 0n, [C.toLowerCase()]: 5000n };
    const d = deps(chain, [tok(A, "IBITc"), tok(B, "IVVc"), tok(C, "NVDAc")]);
    const s = await issuanceWatch(db, d, new Date("2026-12-18T10:00:00Z"));
    assert.equal(s.outcome, "ok");
    assert.equal(s.watched, 2, "only not-issued and new tokens are read");
    assert.deepEqual(d.verified, [["IBITc", "IVVc"]], "changed tokens go through the full identity check, nothing else");
    assert.deepEqual(await supplyOf(db, A), { s: "7", b: "200" });
    assert.deepEqual(await supplyOf(db, B), { s: "0", b: "200" });
    assert.deepEqual((await events(db)).map((e: any) => `${e.symbol}:${e.kind}:${e.source}`), ["IBITc:first_supply:issuance_watch", "IVVc:new_contract:issuance_watch"]);
    const run = (await db.query<any>("SELECT kind, outcome, head_block::text h FROM runs WHERE kind='issuance_watch'")).rows;
    assert.deepEqual(run, [{ kind: "issuance_watch", outcome: "ok", h: "200" }]);
    // next pass, nothing new: IBITc is issued now so it is no longer watched; IVVc stays at zero
    const s2 = await issuanceWatch(db, deps(chain, [tok(A, "IBITc"), tok(B, "IVVc"), tok(C, "NVDAc")]), new Date("2026-12-18T10:15:00Z"));
    assert.deepEqual([s2.watched, s2.changed.length, (await events(db)).length], [1, 0, 2]);
  } finally { await db.close(); }
});

test("watch fails closed: Coinbase or the chain down changes nothing and is stored as the run's outcome; a token whose re-read failed keeps its row", async () => {
  const db = await seeded();
  try {
    const s = await issuanceWatch(db, deps({}, [], { listTokens: async () => { throw new Error("coinbase 503"); } }));
    assert.equal(s.outcome, "source_unavailable");
    assert.match(s.error!, /coinbase 503/);
    const s2 = await issuanceWatch(db, deps({}, [tok(A, "IBITc")], { readSupplies: async () => { throw new Error("rpc down"); } }), new Date(Date.now() + 1000));
    assert.equal(s2.outcome, "source_unavailable");
    const s3 = await issuanceWatch(db, deps({ [A.toLowerCase()]: null }, [tok(A, "IBITc")]), new Date(Date.now() + 2000));
    assert.deepEqual([s3.outcome, s3.supply_unread, s3.changed.length], ["ok", 1, 0]);
    // first read saw supply, the identity check's own read failed: the stored "0" is kept, never replaced by "unknown"
    const flaky = deps({ [A.toLowerCase()]: 7n }, [tok(A, "IBITc")], { verifyIdentities: async (ts, b) => ts.map((t) => ident(t.contract_address, t.symbol, null, b.toString())) });
    await issuanceWatch(db, flaky, new Date(Date.now() + 3000));
    assert.deepEqual(await supplyOf(db, A), { s: "0", b: "100" });
    assert.equal((await events(db)).length, 0);
    assert.deepEqual((await db.query<any>("SELECT outcome FROM runs WHERE kind='issuance_watch' ORDER BY started_at")).rows.map((r: any) => r.outcome), ["source_unavailable", "source_unavailable", "ok", "ok"]);
    // a database error is not swallowed (it must fail the job and email the owner)
    await assert.rejects(issuanceWatch({ query: async () => { const e: any = new Error("relation does not exist"); e.code = "42P01"; e.severity = "ERROR"; throw e; } } as never, deps({}, [tok(A, "IBITc")])));
  } finally { await db.close(); }
});

test("saves never go back in time: the nightly run's older read leaves the watch's newer row as it is", async () => {
  const db = await seeded();
  try {
    await upsertAsset(db, ident(A, "IBITc", "7", "300"));
    await upsertAsset(db, ident(A, "IBITc", "0", "250"));
    assert.deepEqual(await supplyOf(db, A), { s: "7", b: "300" });
    assert.equal((await loadPrior(db)).get(A.toLowerCase())?.block, "300");
  } finally { await db.close(); }
});

test("/health freshness: not_started is ok; a recent ok watch is ok; an hour without one, or a late or failed nightly run, is degraded with reasons", async () => {
  const db = await seeded();
  const now = new Date("2026-12-18T12:00:00Z");
  const run = (id: string, kind: string, at: string, outcome: string) => db.query("INSERT INTO runs (run_id, kind, started_at, finished_at, outcome) VALUES ($1,$2,$3,$3,$4)", [id, kind, at, outcome]);
  try {
    await run("n1", "discover", "2026-12-17T21:30:00Z", "ok");
    let f = await freshness(db, now);
    assert.deepEqual([f.status, f.freshness.issuance.state], ["ok", "not_started"]);
    await run("w1", "issuance_watch", "2026-12-18T11:50:00Z", "ok");
    f = await freshness(db, now);
    assert.deepEqual([f.status, f.freshness.issuance.state, f.freshness.issuance.age_min], ["ok", "ok", 10]);
    await run("w2", "issuance_watch", "2026-12-18T11:55:00Z", "source_unavailable");
    assert.equal((await freshness(db, now)).status, "ok", "one failed pass inside the hour is not an outage");
    f = await freshness(db, new Date(now.getTime() + WATCH_MAX_MIN * 60_000));
    assert.equal(f.status, "degraded");
    assert.match(f.degraded_reasons.join(";"), /issuance not checked for over 60 min.*source_unavailable/);
    f = await freshness(db, new Date("2026-12-19T04:00:00Z"));
    assert.ok(f.degraded_reasons.some((r) => /nightly run older than 30 h/.test(r)));
    await run("n2", "discover", "2026-12-18T11:56:00Z", "failed");
    assert.match((await freshness(db, now)).degraded_reasons.join(";"), /last nightly run ended failed/);
  } finally { await db.close(); }
});

test("GET /health and /v1/issuance/events over HTTP; bad parameters are 400; /health says degraded when stale", async () => {
  const db = await seeded();
  const srv = createServer((q, s) => handle(db, q, s)).listen(0);
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    await db.query("INSERT INTO runs (run_id, kind, started_at, finished_at, outcome) VALUES ('n', 'discover', now(), now(), 'ok'), ('w', 'issuance_watch', now() - interval '3 hours', now() - interval '3 hours', 'ok')");
    const h = (await (await fetch(`${base}/health`)).json()) as any;
    assert.equal(h.data.status, "degraded");
    assert.equal(h.data.freshness.issuance.state, "stale");
    await issuanceWatch(db, deps({ [A.toLowerCase()]: 7n }, [tok(A, "IBITc")]));
    const h2 = (await (await fetch(`${base}/health`)).json()) as any;
    assert.deepEqual([h2.data.status, h2.data.degraded_reasons], ["ok", []]);
    const r = (await (await fetch(`${base}/v1/issuance/events?kind=first_supply`)).json()) as any;
    assert.deepEqual(r.data.map((e: any) => [e.symbol, e.kind, e.observed_block]), [["IBITc", "first_supply", "200"]]);
    assert.match(r.meta.note, /not trading signals/);
    for (const q of ["kind=minted", "since=yesterday", "limit=0", "limit=501"]) assert.equal((await fetch(`${base}/v1/issuance/events?${q}`)).status, 400, q);
    assert.equal(((await (await fetch(`${base}/v1/issuance/events?contract=${B}`)).json()) as any).data.length, 0);
  } finally { srv.close(); await db.close(); }
});

test("issuance events: unreadable table is a 503 with a reason, never an empty list", async () => {
  const out = await issuanceEvents({ query: async () => { throw new Error("relation issuance_events does not exist"); } } as never, { contract: null, kind: null, since: null, limit: null });
  assert.equal(out.status, 503);
});

test("Asset Check re-reads supply live for a token stored as not issued; a failed live read keeps the stored answer and says so", async () => {
  const db = await seeded();
  const noRound = async () => { throw new Error("no feed"); };
  const noDex = async () => ({ status: 200, body: { data: { main: null, unavailable_reason: "no_verified_pools" } } });
  const iss = async (reader: any) => ((await assetCheck(db, A, new Date("2026-12-16T15:00:00Z"), noRound as never, noDex as never, reader)).body as any).data.checks.find((c: any) => c.id === "issuance");
  try {
    let c = await iss(async () => ({ total_supply_raw: "103000000000", block: "71300000" }));
    assert.deepEqual([c.result, c.code, c.evidence.read, c.evidence.observed_block, c.evidence.stored.total_supply_raw], ["pass", "issued", "live", "71300000", "0"]);
    assert.match(c.detail, /read live/);
    c = await iss(async () => ({ total_supply_raw: "0", block: "71300000" }));
    assert.deepEqual([c.result, c.code, c.evidence.read], ["fail", "registered_not_issued", "live"]);
    c = await iss(async () => null);
    assert.deepEqual([c.result, c.code, c.evidence.read, c.evidence.live_read], ["fail", "registered_not_issued", "stored", "unavailable"]);
    let called = false;
    await assetCheck(db, C, new Date(), noRound as never, noDex as never, async () => { called = true; return null; });
    assert.equal(called, false, "an issued token is not re-read");
  } finally { await db.close(); }
});

test("watchdog alarms when the issuance watch is stale, not before it has started", () => {
  const now = Date.parse("2026-12-18T12:00:00Z");
  const history = { data: { state: "all_passed", last_run: { checked_at: "2026-12-18T10:00:00Z" } } };
  const health = (issuance: unknown) => ({ data: { last_run: { finished_at: "2026-12-17T21:30:00Z", outcome: "ok" }, freshness: { issuance } } });
  assert.deepEqual(judge(history, health({ state: "not_started" }), now), []);
  assert.deepEqual(judge(history, health({ state: "ok", age_min: 5 }), now), []);
  assert.match(judge(history, health({ state: "stale", checked_at: "2026-12-18T09:00:00Z", degraded_after_min: 60 }), now).join(";"), /issuance watch stopped/);
});

test("founder inbox lists what changed on Base in the last 48 h", async () => {
  const db = await seeded();
  try {
    await issuanceWatch(db, deps({ [A.toLowerCase()]: 7n }, [tok(A, "IBITc")]));
    const d = ((await inbox(db)).body as any).data;
    assert.deepEqual(d.issuance_48h.map((e: any) => [e.symbol, e.kind]), [["IBITc", "first_supply"]]);
    assert.equal(d.issuance_reason, null);
  } finally { await db.close(); }
});

// independent review 2026-12-18 findings
test("events are logged once: a retry or the nightly run seeing the same change at another block adds nothing; issuance after a drop to zero is logged again", async () => {
  const { insertIssuanceEvents } = await import("../src/pipeline/issuance.ts");
  const db = await seeded();
  const ev = (kind: any, block: string) => ({ chain_id: 8453, contract_address: A, symbol: "IBITc", kind, total_supply_raw: "7", identity_state: "verified" as const, observed_block: block });
  try {
    assert.equal(await insertIssuanceEvents(db, [ev("first_supply", "200")], "issuance_watch", "w"), 1);
    assert.equal(await insertIssuanceEvents(db, [ev("first_supply", "190")], "discover", "n"), 0, "the nightly run's older read of the same change");
    assert.equal(await insertIssuanceEvents(db, [ev("new_contract", "200"), ev("new_contract", "300")], "issuance_watch", "w"), 1);
    assert.equal(await insertIssuanceEvents(db, [ev("supply_to_zero", "400"), ev("supply_to_zero", "401")], "discover", "n"), 1);
    assert.equal(await insertIssuanceEvents(db, [ev("first_supply", "500")], "issuance_watch", "w"), 1, "issued again after going to zero");
  } finally { await db.close(); }
});

test("a failed save after the event is logged is retried next pass without losing or doubling the event", async () => {
  const db = await seeded();
  try {
    const chain = { [A.toLowerCase()]: 7n };
    let fail = true;
    const d = deps(chain, [tok(A, "IBITc")], { upsertAsset: async (x, a) => { if (fail) { fail = false; throw new Error("connection terminated"); } return upsertAsset(x, a); } });
    await assert.rejects(issuanceWatch(db, d), /connection terminated/, "a database-side failure is not stored as a source outage");
    assert.deepEqual(await supplyOf(db, A), { s: "0", b: "100" });
    await issuanceWatch(db, d);
    assert.deepEqual(await supplyOf(db, A), { s: "7", b: "200" });
    assert.deepEqual((await events(db)).map((e: any) => e.kind), ["first_supply"]);
  } finally { await db.close(); }
});

test("a database error without a code (dropped connection) fails the job instead of passing as a source outage", async () => {
  const db = await seeded();
  try {
    const broken = { query: async (sql: string, p?: unknown[]) => { if (/INSERT INTO runs/.test(sql)) return { rows: [] }; if (/FROM assets/.test(sql)) throw new Error("Connection terminated unexpectedly"); return db.query(sql, p); } };
    await assert.rejects(issuanceWatch(broken as never, deps({}, [tok(A, "IBITc")])), /Connection terminated/);
  } finally { await db.close(); }
});

test("the watch never downgrades a verified token to incomplete over a failed sub-read; a mismatch is still saved", async () => {
  const db = await seeded();
  try {
    const chain = { [A.toLowerCase()]: 7n };
    const half = deps(chain, [tok(A, "IBITc")], { verifyIdentities: async (ts, b) => ts.map((t) => ident(t.contract_address, t.symbol, "7", b.toString(), "incomplete")) });
    await issuanceWatch(db, half);
    const row = (await db.query<any>("SELECT identity_state, identity->>'total_supply_raw' s FROM assets WHERE contract_address=$1", [A])).rows[0];
    assert.deepEqual([row.identity_state, row.s], ["verified", "0"]);
    const bad = deps(chain, [tok(A, "IBITc")], { verifyIdentities: async (ts, b) => ts.map((t) => ident(t.contract_address, t.symbol, "7", b.toString(), "mismatch")) });
    await issuanceWatch(db, bad, new Date(Date.now() + 1000));
    assert.equal((await db.query<any>("SELECT identity_state FROM assets WHERE contract_address=$1", [A])).rows[0].identity_state, "mismatch", "fails closed");
  } finally { await db.close(); }
});

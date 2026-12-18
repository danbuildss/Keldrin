// Source comparison log (founder-approved 2026-12-18): Coinbase vs chain vs Chainlink vs keldrin, opened and ended
// once, fail closed when a value could not be read, lasting vs brief, the public endpoint and the inbox section.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { openDb, upsertAsset } from "../src/db/db.ts";
import { coinbaseSupplyRaw, compareSources, findDisagreements, recordDisagreements, type CbToken, type CompareDeps } from "../src/pipeline/compare.ts";
import { comparisons } from "../src/api/comparisons.ts";
import { freshness } from "../src/api/freshness.ts";
import { inbox } from "../src/api/inbox.ts";
import { handle } from "../src/api/server.ts";
import { judge } from "../scripts/watchdog.mjs";
import type { AssetIdentity } from "../src/pipeline/registry.ts";

const A = "0xB2000000000000000000000000000000000000A1";
const FEED = "0x00000000000000000000000000000000000000F1";
const WAD = "1000000000000000000";
const cbTok = (over: Partial<CbToken> = {}): CbToken => ({ contract_address: A, symbol: "NVDAc", name: "NVIDIA", decimals: 8, isin: "US67066G1040", multiplier: 1, total_supply: 1630, ...over });
const chainId = (over: Partial<AssetIdentity> = {}, checks: Record<string, "pass" | "fail" | "unknown"> = {}): AssetIdentity => ({
  chain_id: 8453, contract_address: A, symbol_registry: "NVDAc", symbol_onchain: "NVDAc", name: "NVIDIA", decimals_registry: 8, decimals_onchain: 8,
  isin_registry: "US67066G1040", isin_onchain: "US67066G1040", is_b20: true, multiplier_wad: WAD, registry_multiplier_double: 1, first_mint_date: null,
  total_supply_raw: "163000000000", observed_block: "200", identity_state: "verified",
  checks: Object.entries({ symbol_matches: "pass", decimals_match: "pass", isin_matches_onchain: "pass", multiplier_double_matches_wad: "pass", ...checks }).map(([name, result]) => ({ name, result })) as AssetIdentity["checks"],
  ...over,
});
const keld = (supply: string | null = "163000000000", m: string | null = WAD) => new Map([[A.toLowerCase(), { supply, multiplier_wad: m }]]);
const fields = (r: { found: { field: string }[] }) => r.found.map((d) => d.field).sort();

test("coinbaseSupplyRaw: Coinbase's decimal supply in raw units, with its own rounding as slack", () => {
  assert.deepEqual(coinbaseSupplyRaw(1630, 8), { raw: 163000000000n, slack: 50000000n }, "JSON drops trailing zeros: 1630 may be 1630.00000000, so half a token");
  assert.deepEqual(coinbaseSupplyRaw(13488.74636244, 8), { raw: 1348874636244n, slack: 1n });
  assert.equal(coinbaseSupplyRaw(13488.74636244, 8)!.raw, 1348874636244n);
  assert.equal(coinbaseSupplyRaw(792033.883505, 6)!.raw, 792033883505n);
  for (const bad of [null, "1630", -1, NaN, Infinity]) assert.equal(coinbaseSupplyRaw(bad, 8), null, String(bad));
});

test("findDisagreements: everything agrees on real-shaped data; each field disagrees on its own", () => {
  const none = new Map();
  assert.deepEqual(fields(findDisagreements([cbTok()], [chainId()], keld(), none)), []);
  assert.deepEqual(fields(findDisagreements([cbTok({ total_supply: 1700 })], [chainId()], keld(), none)), ["supply"]);
  assert.deepEqual(fields(findDisagreements([cbTok({ multiplier: 1.0005 })], [chainId({}, { multiplier_double_matches_wad: "fail" })], keld(), none)), ["multiplier"]);
  assert.deepEqual(fields(findDisagreements([cbTok()], [chainId({ symbol_onchain: "NVDAx" }, { symbol_matches: "fail", isin_matches_onchain: "fail" })], keld(), none)), ["isin", "symbol"]);
  // keldrin's own lag: stored as not issued while the chain has supply; stored multiplier behind the chain
  assert.deepEqual(fields(findDisagreements([cbTok()], [chainId()], keld("0", "999"), none)), ["keldrin_issued", "keldrin_multiplier"]);
});

test("findDisagreements fails closed: unread values are not compared, so they can neither open nor end anything", () => {
  const r = findDisagreements([cbTok({ total_supply: null as never })], [chainId({ total_supply_raw: null, multiplier_wad: null }, { symbol_matches: "unknown", multiplier_double_matches_wad: "unknown" })], keld(null, null), new Map());
  assert.deepEqual(r.found, []);
  for (const f of ["supply", "symbol", "multiplier", "keldrin_issued", "keldrin_multiplier"]) assert.ok(![...r.compared].some((k) => k.endsWith("|" + f)), f);
  assert.ok([...r.compared].some((k) => k.endsWith("|decimals")), "what was read is still compared");
});

test("NAV: Coinbase nav_price vs Chainlink only when both updated within 1 hour; 0.5% tolerance", () => {
  const t = (p: number, at: string) => cbTok({ nav_price: p, nav_price_updated_at: at });
  const round = (answer: bigint, at: string) => new Map([[A.toLowerCase(), { answer, updated_at: Date.parse(at) / 1000, decimals: 8 }]]);
  const at = "2026-12-18T05:00:00Z";
  assert.deepEqual(fields(findDisagreements([t(133.64595172, at)], [chainId()], keld(), round(13364595172n, at))), [], "identical, as observed on 18 Dec");
  assert.deepEqual(fields(findDisagreements([t(134.2, at)], [chainId()], keld(), round(13364595172n, at))), [], "0.41% is within tolerance");
  const off = findDisagreements([t(140, at)], [chainId()], keld(), round(13364595172n, at));
  assert.deepEqual(fields(off), ["nav"]);
  assert.equal((off.found[0].values as any).diff_pct, 4.754);
  const skew = findDisagreements([t(140, "2026-12-18T07:00:01Z")], [chainId()], keld(), round(13364595172n, at));
  assert.deepEqual([skew.found.length, [...skew.compared].some((k) => k.endsWith("|nav"))], [0, false], "updated far apart: not comparable, not a disagreement");
  assert.equal([...findDisagreements([t(140, at)], [chainId()], keld(), new Map([[A.toLowerCase(), null]])).compared].some((k) => k.endsWith("|nav")), false, "feed unread");
});

test("recordDisagreements: opens once, stays open while it lasts, ends once when compared again and agreeing; unread does not end it", async () => {
  const db = await openDb();
  try {
    const d = findDisagreements([cbTok({ total_supply: 1700 })], [chainId()], keld(), new Map());
    assert.deepEqual(await recordDisagreements(db, d.found, d.compared, "200", "r1"), { opened: 1, ended: 0, open: 1 });
    assert.deepEqual(await recordDisagreements(db, d.found, d.compared, "201", "r2"), { opened: 0, ended: 0, open: 1 });
    const unread = findDisagreements([cbTok({ total_supply: null as never })], [chainId()], keld(), new Map());
    assert.deepEqual(await recordDisagreements(db, unread.found, unread.compared, "202", "r3"), { opened: 0, ended: 0, open: 1 });
    const ok = findDisagreements([cbTok()], [chainId()], keld(), new Map());
    assert.deepEqual(await recordDisagreements(db, ok.found, ok.compared, "203", "r4"), { opened: 0, ended: 1, open: 0 });
    assert.deepEqual(await recordDisagreements(db, d.found, d.compared, "204", "r5"), { opened: 1, ended: 0, open: 1 }, "a new episode");
    await assert.rejects(db.query("UPDATE source_disagreements SET symbol = 'X'"), /append-only/);
  } finally { await db.close(); }
});

function deps(over: Partial<CompareDeps> = {}): CompareDeps {
  return {
    listTokens: async () => ({ tokens: [cbTok({ total_supply: 1700, nav_price: 140, nav_price_updated_at: "2026-12-18T05:00:00Z" })] }),
    headBlock: async () => 200n,
    verifyIdentities: async () => [chainId()],
    readRounds: async () => [{ answer: 13364595172n, updated_at: Date.parse("2026-12-18T05:00:00Z") / 1000 }],
    ...over,
  };
}
async function seeded() {
  const db = await openDb();
  await upsertAsset(db, chainId());
  await db.query("INSERT INTO nav_feeds (chain_id, token_address, feed_address, symbol, description, decimals, source) VALUES (8453, $1, $2, 'NVDAc', 'Coinbase NVDA', 8, 'test')", [A, FEED]);
  return db;
}
const confirm = (db: any, verdict: string) => db.query("INSERT INTO nav_reviews (review_id, chain_id, feed_address, verdict, sampled, mismatches, rounds_indexed, detail, checked_at) VALUES ($1, 8453, $2, $3, 1, 0, 1, '{}', now())", [`rv-${verdict}-${Math.random()}`, FEED, verdict]);

test("compareSources: verified feeds only, a runs row each pass, a source outage stored as the outcome, a database error thrown", async () => {
  const db = await seeded();
  try {
    let s = await compareSources(db, deps());
    assert.deepEqual([s.outcome, s.nav_compared, s.opened], ["ok", 0, 1], "feed not CONFIRMED: NAV not compared; the supply gap opens");
    await confirm(db, "CONFIRMED");
    s = await compareSources(db, deps(), new Date(Date.now() + 1000));
    assert.deepEqual([s.nav_compared, s.opened, s.open], [1, 1, 2], "NAV now compared and 4.8% apart");
    s = await compareSources(db, deps({ listTokens: async () => { throw new Error("coinbase 503"); } }), new Date(Date.now() + 2000));
    assert.deepEqual([s.outcome, s.open], ["source_unavailable", 0]);
    const open = (await comparisons(db, { contract: null, field: null, state: "open", days: null })).body as any;
    assert.equal(open.meta.open_now, 2, "an outage ends nothing");
    assert.deepEqual((await db.query<any>("SELECT outcome FROM runs WHERE kind='comparison' ORDER BY started_at")).rows.map((r: any) => r.outcome), ["ok", "ok", "source_unavailable"]);
    const broken = { query: async (sql: string, p?: unknown[]) => { if (/FROM assets/.test(sql)) throw new Error("Connection terminated unexpectedly"); return db.query(sql, p); } };
    await assert.rejects(compareSources(broken as never, deps()), /Connection terminated/);
  } finally { await db.close(); }
});

test("GET /v1/comparisons: episodes with values, lasting vs brief, filters, bad parameters; inbox lists them", async () => {
  const db = await seeded();
  const srv = createServer((q, s) => handle(db, q, s)).listen(0);
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    const ins = (event: string, ago: string, field = "supply") => db.query(`INSERT INTO source_disagreements (chain_id, contract_address, symbol, field, sources, event, "values", observed_block, run_id, detected_at) VALUES (8453, $1, 'NVDAc', $2, 'coinbase_vs_chain', $3, '{"coinbase": 1700, "chain_raw": "163000000000"}', 200, 'r', now() - $4::interval)`, [A, field, event, ago]);
    await ins("opened", "3 hours"); await ins("ended", "170 minutes");   // brief: 10 min
    await ins("opened", "2 hours", "multiplier");                        // open, lasting
    const r = (await (await fetch(`${base}/v1/comparisons`)).json()) as any;
    assert.deepEqual(r.data.map((e: any) => [e.field, e.open, e.lasting, e.duration_min]), [["multiplier", true, true, 120], ["supply", false, false, 10]]);
    assert.equal(r.data[1].values_at_open.coinbase, 1700);
    assert.match(r.meta.note, /not a statement that one of them is wrong/);
    assert.equal(r.meta.tolerances.lasting_after_min, 60);
    assert.equal(((await (await fetch(`${base}/v1/comparisons?state=ended`)).json()) as any).data.length, 1);
    assert.equal(((await (await fetch(`${base}/v1/comparisons?field=nav`)).json()) as any).data.length, 0);
    for (const q of ["field=price", "state=closed", "days=0", "days=91"]) assert.equal((await fetch(`${base}/v1/comparisons?${q}`)).status, 400, q);
    const d = ((await inbox(db)).body as any).data;
    assert.deepEqual(d.disagreements_48h.map((e: any) => e.field), ["multiplier", "supply"]);
  } finally { srv.close(); await db.close(); }
});

test("/health and the watchdog: a comparison that stopped is degraded and alarms; not started is quiet", async () => {
  const db = await openDb();
  const now = new Date("2026-12-18T12:00:00Z");
  try {
    await db.query("INSERT INTO runs (run_id, kind, started_at, finished_at, outcome) VALUES ('n', 'discover', '2026-12-17T21:30:00Z', '2026-12-17T21:30:00Z', 'ok')");
    assert.deepEqual([(await freshness(db, now)).status, (await freshness(db, now)).freshness.comparison.state], ["ok", "not_started"]);
    await db.query("INSERT INTO runs (run_id, kind, started_at, finished_at, outcome) VALUES ('c', 'comparison', '2026-12-18T10:00:00Z', '2026-12-18T10:00:00Z', 'ok')");
    const f = await freshness(db, now);
    assert.deepEqual([f.status, f.freshness.comparison.state], ["degraded", "stale"]);
    assert.match(f.degraded_reasons.join(";"), /sources not compared for over 60 min/);
    const history = { data: { state: "all_passed", last_run: { checked_at: "2026-12-18T10:00:00Z" } } };
    assert.match(judge(history, { data: { last_run: { finished_at: "2026-12-17T21:30:00Z", outcome: "ok" }, freshness: { comparison: f.freshness.comparison } } }, now.getTime()).join(";"), /source comparison stopped/);
  } finally { await db.close(); }
});

// independent review 2026-12-18 findings
test("episodes(): the window holds; an old ended episode is not read back; an episode open since before the window still shows", async () => {
  const { episodes } = await import("../src/api/comparisons.ts");
  const db = await openDb();
  try {
    const ins = (field: string, event: string, ago: string) => db.query(`INSERT INTO source_disagreements (chain_id, contract_address, symbol, field, sources, event, "values", observed_block, run_id, detected_at) VALUES (8453, $1, 'NVDAc', $2, 'coinbase_vs_chain', $3, '{}', 200, 'r', now() - $4::interval)`, [A, field, event, ago]);
    await ins("supply", "opened", "40 days"); await ins("supply", "ended", "39 days");         // old, closed: out
    await ins("multiplier", "opened", "40 days");                                              // open since long ago: in
    await ins("isin", "opened", "5 days"); await ins("isin", "ended", "1 day");               // opened before, ended inside: in
    const e = await episodes(db, 2);
    assert.deepEqual(e.map((x: any) => [x.field, x.open]), [["multiplier", true], ["isin", false]]);
    assert.ok((e[0] as any).duration_min > 40 * 24 * 60 - 5);
    assert.equal((e[1] as any).opened_at !== null, true, "paired with its opening row");
  } finally { await db.close(); }
});

test("supply: Coinbase publishing fewer decimals than the token has is not a disagreement; an empty onchain symbol never breaks the insert", async () => {
  assert.deepEqual(coinbaseSupplyRaw(12.5, 18), { raw: 12500000000000000000n, slack: 50000000000000000n });
  const t18 = cbTok({ total_supply: 12.5, decimals: 18 });
  const c18 = chainId({ decimals_onchain: 18, total_supply_raw: "12512345678901234567" });
  assert.deepEqual(fields(findDisagreements([t18], [c18], keld("12512345678901234567"), new Map())), [], "12.5 published to 1 place matches 12.5123…");
  assert.deepEqual(fields(findDisagreements([t18], [chainId({ decimals_onchain: 18, total_supply_raw: "12600000000000000000" })], keld("1"), new Map())), ["supply"]);
  const db = await openDb();
  try {
    const d = findDisagreements([cbTok({ symbol: "", total_supply: 1700 })], [chainId({ symbol_onchain: "" })], keld(), new Map());
    assert.equal(d.found[0].symbol, "?");
    await recordDisagreements(db, d.found, d.compared, "200", "r");
  } finally { await db.close(); }
});

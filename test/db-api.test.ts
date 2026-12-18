import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { insertRecord, insertReview, openDb, upsertAsset } from "../src/db/db.ts";
import { serve } from "../src/api/server.ts";
import type { Review } from "../src/verify/verify.ts";

const fx = JSON.parse(readFileSync(new URL("../fixtures/recorded/googlc-e82812a6.json", import.meta.url), "utf8"));
const GOOGL = "0xb2000000000000000000002D0BA3164cc74f58B7";
const asset = (contract: string, symbol: string) => ({ chain_id: 8453, contract_address: contract, symbol_registry: symbol, symbol_onchain: symbol, name: "x", decimals_registry: 8, decimals_onchain: 8, isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000000000000000000", registry_multiplier_double: 1, first_mint_date: null, observed_block: "1", checks: [], identity_state: "verified" as const });
const review = (rec: any, hash: string, verdict: Review["verdict"], id: string): Review => ({ review_id: id, record_id: rec.record_id, revision: rec.revision, payload_sha256: hash, reviewer: "test", checked_at: new Date(Date.now() + Number(id.replace(/\D/g, "")) * 1000).toISOString(), verdict, claims: [], limitations: [] });

async function setup() {
  const db = await openDb();
  await upsertAsset(db, asset(GOOGL, "GOOGLc"));
  const srv = await serve(db, 0);
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const get = async (p: string) => {
    const r = await fetch(base + p);
    return { status: r.status, body: r.headers.get("content-type")?.includes("json") ? await r.json() : await r.text() };
  };
  return { db, srv, get };
}

test("only independently CONFIRMED records are served; UNSURE and unreviewed are not", async () => {
  const { db, srv, get } = await setup();
  try {
    const ins = await insertRecord(db, structuredClone(fx.record));
    assert.equal(ins.created, true);
    assert.equal(ins.hash, fx.payload_sha256);
    assert.equal((await get(`/v1/actions?contract=${GOOGL}`)).body.data.length, 0, "unreviewed not served");
    await insertReview(db, review({ ...fx.record, revision: 1 }, ins.hash, "UNSURE", "r1"));
    assert.equal((await get(`/v1/actions?contract=${GOOGL}`)).body.data.length, 0, "UNSURE not served");
    await insertReview(db, review({ ...fx.record, revision: 1 }, ins.hash, "CONFIRMED", "r2"));
    const list = await get(`/v1/actions?contract=${GOOGL.toLowerCase()}`);
    assert.equal(list.status, 200);
    assert.equal(list.body.data.length, 1);
    assert.equal(list.body.data[0].action.multiplier_after_wad, "1000377118676784179");
    assert.equal(list.body.data[0].verification.state, "confirmed");
    const one = await get(`/v1/actions/${encodeURIComponent(fx.record.record_id)}`);
    assert.equal(one.body.data.review.verdict, "CONFIRMED");
    assert.equal(one.body.data.revisions.length, 1);
    assert.equal((await get("/v1/actions?symbol=GOOGLc")).body.data.length, 1);
    const h = await get("/health");
    assert.equal(h.body.data.records_confirmed, 1);
  } finally {
    srv.close();
    await db.close();
  }
});

test("a review of a different payload hash does not make a record servable", async () => {
  const { db, srv, get } = await setup();
  try {
    const ins = await insertRecord(db, structuredClone(fx.record));
    await insertReview(db, review({ ...fx.record, revision: 1 }, "f".repeat(64), "CONFIRMED", "r1"));
    assert.equal((await get(`/v1/actions?contract=${GOOGL}`)).body.data.length, 0);
    assert.ok(ins.created);
  } finally {
    srv.close();
    await db.close();
  }
});

test("reruns are idempotent; changed content becomes a new revision (correction), never an update", async () => {
  const db = await openDb();
  try {
    await upsertAsset(db, asset(GOOGL, "GOOGLc"));
    const a = await insertRecord(db, structuredClone(fx.record));
    // A fresh pipeline run: new timestamps AND a different key order (jsonb reorders keys on storage).
    const reverseKeys = (v: any): any => (Array.isArray(v) ? v.map(reverseKeys) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).reverse().map((k) => [k, reverseKeys(v[k])])) : v);
    const rerun = reverseKeys(structuredClone(fx.record));
    rerun.observed_at = new Date().toISOString();
    rerun.sources = rerun.sources.map((s: any) => ({ ...s, retrieved_at: new Date().toISOString() }));
    const b = await insertRecord(db, rerun);
    assert.deepEqual([b.created, b.revision], [false, 1]);
    const corrected = structuredClone(fx.record);
    corrected.flags = [...corrected.flags, "test_correction"];
    const c = await insertRecord(db, corrected);
    assert.deepEqual([c.created, c.revision], [true, 2]);
    const rev2 = (await db.query<{ payload: any }>("SELECT payload FROM records WHERE record_id=$1 AND revision=2", [fx.record.record_id])).rows[0].payload;
    assert.equal(rev2.supersedes, 1);
    assert.notEqual(c.hash, a.hash);
    await assert.rejects(db.query("UPDATE records SET payload_sha256 = $1", ["0".repeat(64)]), /append-only/);
    await assert.rejects(db.query("DELETE FROM records"), /append-only/);
  } finally {
    await db.close();
  }
});

test("latest revision must itself be confirmed: an unreviewed correction withdraws the old one from serving", async () => {
  const { db, srv, get } = await setup();
  try {
    const a = await insertRecord(db, structuredClone(fx.record));
    await insertReview(db, review({ ...fx.record, revision: 1 }, a.hash, "CONFIRMED", "r1"));
    assert.equal((await get(`/v1/actions?contract=${GOOGL}`)).body.data.length, 1);
    const corrected = structuredClone(fx.record);
    corrected.flags = [...corrected.flags, "test_correction"];
    await insertRecord(db, corrected);
    assert.equal((await get(`/v1/actions?contract=${GOOGL}`)).body.data.length, 0, "fail closed until the correction is reviewed");
  } finally {
    srv.close();
    await db.close();
  }
});

test("API input errors are structured and specific", async () => {
  const { db, srv, get } = await setup();
  try {
    await upsertAsset(db, asset("0xb200000000000000000000000000000000000001", "DUPc"));
    await upsertAsset(db, asset("0xb200000000000000000000000000000000000002", "DUPc"));
    assert.equal((await get("/v1/actions?contract=0x123")).body.error.code, "BAD_ADDRESS");
    assert.equal((await get("/v1/actions?symbol=NOPEc")).status, 404);
    const amb = await get("/v1/actions?symbol=DUPc");
    assert.deepEqual([amb.status, amb.body.error.code], [409, "AMBIGUOUS_SYMBOL"]);
    assert.equal((await get("/v1/actions?limit=0")).body.error.code, "BAD_LIMIT");
    assert.equal((await get("/v1/actions?cursor=abc")).body.error.code, "BAD_CURSOR");
    assert.equal((await get("/v1/actions/%E0%A4%A")).body.error.code, "BAD_RECORD_ID");
    assert.equal((await get("/v1/actions/kld:8453:nope")).status, 404);
    assert.equal((await get(`/v1/assets/${GOOGL}`)).status, 200);
    assert.equal((await get("/v1/assets/0xb2000000000000000000000000000000000000ff")).status, 404);
    assert.match((await get("/llms.txt")).body as string, /confirmed/);
    const spec = (await get("/openapi.json")).body;
    assert.equal(spec.openapi, "3.1.0");
    for (const route of ["/v1/assets", "/v1/actions", "/v1/actions/{record_id}", "/health"]) assert.ok(spec.paths[route], route);
    assert.equal((await get("/nope")).status, 404);
    const post = await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/v1/assets`, { method: "POST" });
    assert.equal(post.status, 405);
  } finally {
    srv.close();
    await db.close();
  }
});

test("helpful errors: a ticker gets its contract address, a docs placeholder and a wrong MCP path say what to send", async () => {
  const { db, srv, get } = await setup();
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    await upsertAsset(db, asset("0xb200000000000000000000000000000000000001", "DUPc"));
    await upsertAsset(db, asset("0xb200000000000000000000000000000000000002", "DUPc"));
    const sym = (await db.query<{ symbol: string }>("SELECT symbol FROM assets WHERE lower(contract_address)=lower($1)", [GOOGL])).rows[0].symbol;
    // ticker lookup (founder, 2026-12-09): a ticker that names exactly one verified token works like its address
    const byAddr = await get(`/v1/assets/${GOOGL}`);
    for (const given of [sym, sym.toLowerCase(), sym.replace(/c$/, "")]) {
      const r = await get(`/v1/assets/${given}`);
      assert.equal(r.status, 200, given);
      assert.equal(r.body.data.contract_address.toLowerCase(), GOOGL.toLowerCase(), given);
      assert.deepEqual(r.body.data, byAddr.body.data, given);
    }
    const amb = (await get("/v1/assets/DUPc/risk")).body.error;
    assert.equal(amb.did_you_mean, undefined, "two tokens share the ticker: no guess");
    assert.match(amb.message, /more than one/);
    assert.match((await get("/v1/assets/NOPEc/check")).body.error.message, /no tracked token/);
    assert.match((await get("/v1/assets/%7Bcontract%7D/nav/history")).body.error.message, /placeholder/);
    assert.match((await get("/v1/assets/0x123/check")).body.error.hint, /GET \/v1\/assets/);
    for (const [path, method] of [["/sse", "GET"], ["/api/mcp", "POST"], ["/mcp/v1", "POST"], ["/mcp/sse", "GET"], ["/mcp/v1/message:send", "POST"]] as const) {
      const r = await fetch(base + path, { method, ...(method === "POST" ? { body: "{}", headers: { "content-type": "application/json" } } : {}) });
      assert.equal(r.status, 404, path);
      const b = (await r.json()) as any;
      assert.equal(b.error.code, "WRONG_MCP_PATH", path);
      assert.equal(b.error.endpoint, "https://usekeldrin.co/mcp");
    }
    assert.notEqual(((await (await fetch(base + "/mcp-demo.mjs")).json()) as any).error.code, "WRONG_MCP_PATH");
    assert.notEqual(((await (await fetch(base + "/.well-known/mcp.json")).json()) as any).error.code, "WRONG_MCP_PATH");
    // the real endpoint is untouched
    assert.equal((await fetch(base + "/mcp", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }), headers: { "content-type": "application/json" } })).status, 200);
    assert.equal((await get(`/v1/assets/${GOOGL}`)).status, 200);
  } finally {
    srv.close();
    await db.close();
  }
});

test("pagination never skips records sharing a block, and reaches pending (null-block) records", async () => {
  const { db, srv, get } = await setup();
  try {
    const mk = (i: number, block: string | null) => {
      const r = structuredClone(fx.record);
      r.record_id = `kld:8453:${GOOGL.toLowerCase()}:t${i}`;
      if (block === null) { r.action.status = "scheduled"; r.action.effective = null; } else r.action.effective = { ...r.action.effective, block };
      return r;
    };
    const blocks = ["300", "200", "200", "200", "100", null, null];
    for (let i = 0; i < blocks.length; i++) {
      const r = mk(i, blocks[i]);
      const ins = await insertRecord(db, r);
      await insertReview(db, review({ ...r, revision: 1 }, ins.hash, "CONFIRMED", `r${i}`));
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 10; guard++) {
      const page: any = await get(`/v1/actions?contract=${GOOGL}&limit=2${cursor ? `&cursor=${cursor}` : ""}`);
      seen.push(...page.body.data.map((d: any) => d.record_id));
      cursor = page.body.meta.next_cursor;
      if (!cursor) break;
    }
    assert.equal(seen.length, blocks.length);
    assert.equal(new Set(seen).size, blocks.length);
  } finally {
    srv.close();
    await db.close();
  }
});

test("company_context is served only when its review CONFIRMED and it links the current revision's hash", async () => {
  const { db, srv, get } = await setup();
  try {
    const ins = await insertRecord(db, structuredClone(fx.record));
    await insertReview(db, review({ ...fx.record, revision: 1 }, ins.hash, "CONFIRMED", "r1"));
    const url = `/v1/actions/${encodeURIComponent(fx.record.record_id)}`;
    const add = (key: string, linked: string, verdict: string) =>
      db.query("INSERT INTO reconciliations (reconciliation_id, record_id, record_payload_sha256, status, payload, payload_sha256, review_verdict, review) VALUES ($1,$2,$3,'partially_reconciled',$4,$5,$6,'{}')", [key, fx.record.record_id, linked, JSON.stringify({ k: key }), key.padEnd(64, "0").slice(0, 64), verdict]);
    await add("a", ins.hash, "UNSURE");
    assert.equal((await get(url)).body.data.company_context, null, "UNSURE reconciliation not served");
    await add("b", "f".repeat(64), "CONFIRMED");
    assert.equal((await get(url)).body.data.company_context, null, "reconciliation of another payload not served");
    await add("c", ins.hash, "CONFIRMED");
    assert.equal((await get(url)).body.data.company_context.k, "c");
  } finally {
    srv.close();
    await db.close();
  }
});

test("calendar serves only CONFIRMED entries from the latest snapshot, filterable by state", async () => {
  const { db, srv, get } = await setup();
  try {
    const put = (snap: string, asOf: string, id: string, state: string, verdict: string) =>
      db.query("INSERT INTO calendar_entries (snapshot_id, entry_id, as_of, contract_address, state, payable_date, payload, review_verdict, review) VALUES ($1,$2,$3,$4,$5,'2026-12-14',$6,$7,'{}')", [snap, id, asOf, GOOGL, state, JSON.stringify({ entry_id: id, state }), verdict]);
    await put("old", "2026-11-01T00:00:00Z", "stale", "upcoming", "CONFIRMED");
    await put("new", "2026-11-27T00:00:00Z", "up", "upcoming", "CONFIRMED");
    await put("new", "2026-11-27T00:00:00Z", "bad", "upcoming", "REJECTED");
    await put("new", "2026-11-27T00:00:00Z", "done", "applied", "CONFIRMED");
    const all = await get("/v1/calendar");
    assert.deepEqual(all.body.data.map((e: any) => e.entry_id).sort(), ["done", "up"]);
    const up = await get("/v1/calendar?state=upcoming");
    assert.deepEqual(up.body.data.map((e: any) => e.entry_id), ["up"]);
    assert.equal((await get("/v1/calendar?state=soon")).body.error.code, "BAD_STATE");
    assert.equal((await get("/v1/calendar?contract=0x1")).body.error.code, "BAD_ADDRESS");
    await assert.rejects(db.query("DELETE FROM calendar_entries"), /append-only/);
  } finally {
    srv.close();
    await db.close();
  }
});

test("ticker lookup: NVDAc, nvdac and NVDA work wherever an address does, only for one identity-verified token", async () => {
  const { db, srv } = await setup();
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    const UNV = "0xb200000000000000000000000000000000000009";
    await upsertAsset(db, { ...asset(UNV, "FAKEc"), identity_state: "mismatch" as never });
    const ins = await insertRecord(db, structuredClone(fx.record));
    await insertReview(db, review({ ...fx.record, revision: 1 }, ins.hash, "CONFIRMED", "r9"));
    // path segment: same answer as the address, and the response says which token the ticker resolved to
    for (const t of ["GOOGLc", "googlc", "GOOGL", "googl"]) {
      const r = await fetch(`${base}/v1/assets/${t}/corporate-actions`);
      assert.equal(r.status, 200, t);
      assert.equal(r.headers.get("x-keldrin-resolved-symbol"), "GOOGLc", t);
      assert.equal(r.headers.get("x-keldrin-resolved-contract")?.toLowerCase(), GOOGL.toLowerCase(), t);
      assert.match(r.headers.get("access-control-expose-headers") ?? "", /x-keldrin-resolved-contract/);
    }
    const byAddr = await fetch(`${base}/v1/assets/${GOOGL}/corporate-actions`);
    assert.equal(byAddr.headers.get("x-keldrin-resolved-symbol"), null, "an address needs no resolution");
    // query parameters: symbol= and a ticker in contract= both filter; before, symbol= on /v1/events was ignored
    const all = (await (await fetch(`${base}/v1/actions`)).json()) as any;
    for (const q of ["symbol=GOOGL", "symbol=googlc", "contract=GOOGLc", `contract=${GOOGL}&symbol=GOOGL`]) {
      const r = (await (await fetch(`${base}/v1/actions?${q}`)).json()) as any;
      assert.equal(r.data.length, all.data.length, q);
    }
    for (const route of ["/v1/events", "/v1/changes?since=2020-01-01T00:00:00Z", "/v1/calendar"]) {
      const sep = route.includes("?") ? "&" : "?";
      assert.equal((await fetch(`${base}${route}${sep}symbol=GOOGL`)).status, 200, route);
      assert.equal((await fetch(`${base}${route}${sep}symbol=NOPE`)).status, 404, route);
    }
    // fail closed: unknown, unverified, ambiguous, conflicting
    assert.equal((await fetch(`${base}/v1/assets/NOPE/check`)).status, 400);
    assert.equal((await fetch(`${base}/v1/assets/FAKEc/check`)).status, 400, "an unverified token is never resolved by ticker");
    assert.equal((await fetch(`${base}/v1/events?symbol=FAKEc`)).status, 404);
    await upsertAsset(db, asset("0xb200000000000000000000000000000000000001", "DUPc"));
    await upsertAsset(db, asset("0xb200000000000000000000000000000000000002", "DUPc"));
    assert.equal((await fetch(`${base}/v1/events?symbol=DUP`)).status, 409);
    assert.equal((await fetch(`${base}/v1/assets/DUP/dex`)).status, 400);
    const conflict = await fetch(`${base}/v1/events?contract=0xb200000000000000000000000000000000000001&symbol=GOOGL`);
    assert.equal(conflict.status, 400);
    assert.equal(((await conflict.json()) as any).error.code, "CONFLICTING_TOKEN");
    assert.equal(conflict.headers.get("x-keldrin-resolved-symbol"), null, "no resolution headers on an error");
    // a ticker names the same token over REST and MCP, even when an unverified token uses that exact symbol
    await upsertAsset(db, { ...asset("0xb200000000000000000000000000000000000008", "GOOGL"), identity_state: "mismatch" as never });
    assert.equal((await fetch(`${base}/v1/assets/GOOGL/corporate-actions`)).headers.get("x-keldrin-resolved-contract")?.toLowerCase(), GOOGL.toLowerCase());
    // MCP takes the same tickers
    const mcp = async (token: string) => (await (await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_corporate_actions", arguments: { token } } }) })).json()) as any;
    const viaMcp = await mcp("GOOGL");
    assert.notEqual(viaMcp.result.isError, true);
    assert.equal(viaMcp.result.structuredContent.meta.symbol, "GOOGLc", "MCP resolves GOOGL to the verified token, like REST");
    // an exact registry symbol keeps its earlier MCP behaviour (check_asset then reports the failed identity);
    // the lenient forms never reach an unverified token
    assert.equal((await mcp("FAKE")).result.isError, true);
    assert.equal((await mcp("fakec")).result.isError, true);
    assert.equal((await mcp("DUP")).result.isError, true);
  } finally {
    srv.close();
    await db.close();
  }
});

// speed plan (2026-12-18): Asset Check reports each step's time in Server-Timing, readable by browser apps (CORS);
// error answers carry none
test("asset check route: Server-Timing on a 200 (exposed to browsers), none on 400/404", async () => {
  const { liveSupply } = await import("../src/api/assetCheck.ts");
  const keep = liveSupply.read;
  liveSupply.read = async () => null; // hermetic: no live chain read
  const { db, srv } = await setup();
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    const ok = await fetch(`${base}/v1/assets/${GOOGL}/check`);
    assert.equal(ok.status, 200);
    assert.match(String(ok.headers.get("server-timing")), /(^|, )total;dur=\d+\.\d/);
    assert.match(String(ok.headers.get("access-control-expose-headers")), /server-timing/);
    assert.equal((await fetch(`${base}/v1/assets/0x123/check`)).headers.get("server-timing"), null);
    assert.equal((await fetch(`${base}/v1/assets/0x1111111111111111111111111111111111111111/check`)).headers.get("server-timing"), null);
  } finally { liveSupply.read = keep; srv.close(); await db.close(); }
});

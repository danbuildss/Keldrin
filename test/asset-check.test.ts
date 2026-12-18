// Strategy v2 Phase 4: Asset Check composes verified answers into documented checks; never a "safe" verdict.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, upsertAsset } from "../src/db/db.ts";
import { assetCheck, CODES, THRESHOLDS, liveSupply } from "../src/api/assetCheck.ts";

// hermetic: the live supply re-read (freshness plan 2026-12-18) answers "unavailable" here; test/issuance.test.ts covers it
liveSupply.read = async () => null;
import { handleMcp } from "../src/api/mcp.ts";

const A = "0xb2000000000000000000002d0ba3164cc74f58b7";
const base = { chain_id: 8453, contract_address: A, symbol_registry: "TESTc", symbol_onchain: "TESTc", name: "Test", decimals_registry: 8, decimals_onchain: 8, isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000377118676784179", registry_multiplier_double: 1, first_mint_date: null, observed_block: "100", checks: [], identity_state: "verified" as const };
const noRound = async () => { throw new Error("no feed expected"); };
const noDex = async () => ({ status: 200, body: { data: { main: null, unavailable_reason: "no_verified_pools" } } });
const now = new Date("2026-11-29T15:00:00Z"); // a Sunday: market closed

test("asset check: registered but not issued is verification_failed; every check has a documented code", async () => {
  const db = await openDb();
  try {
    await upsertAsset(db, { ...base, total_supply_raw: "0" } as never);
    const d: any = ((await assetCheck(db, A, now, noRound as never, noDex)).body as any).data;
    assert.equal(d.status, "verification_failed");
    assert.equal(d.checks.find((c: any) => c.id === "issuance").code, "registered_not_issued");
    assert.equal(d.checks.length, 10);
    for (const c of d.checks) { assert.ok(CODES[c.code], c.code); assert.ok(["pass", "review", "fail", "unknown", "info"].includes(c.result)); }
    assert.equal(d.thresholds.nav_dex_gap_review_pct, THRESHOLDS.nav_dex_gap_review_pct);
  } finally { await db.close(); }
});

test("asset check: issued but no official NAV and no verified DEX price is insufficient_information, with the gaps listed", async () => {
  const db = await openDb();
  try {
    await upsertAsset(db, { ...base, total_supply_raw: "5000000000" } as never);
    const out = await assetCheck(db, A, now, noRound as never, noDex);
    const d: any = (out.body as any).data;
    assert.equal(d.status, "insufficient_information");
    const ids = d.missing.map((m: any) => m.id);
    for (const id of ["nav_feed", "nav_freshness", "dex_price", "nav_dex_gap", "liquidity"]) assert.ok(ids.includes(id), id);
    assert.equal(d.checks.find((c: any) => c.id === "market_session").code, "market_closed");
    assert.match((out.body as any).meta.note, /not a statement that any trade is safe/);
    assert.doesNotMatch(JSON.stringify(out.body), /safe_to_trade|"safe"/);
  } finally { await db.close(); }
});

test("asset check: unknown token is 404; supply not read yet is insufficient_information", async () => {
  const db = await openDb();
  try {
    assert.equal((await assetCheck(db, "0x1111111111111111111111111111111111111111", now, noRound as never, noDex)).status, 404);
    await upsertAsset(db, base as never);
    const d: any = ((await assetCheck(db, A, now, noRound as never, noDex)).body as any).data;
    assert.equal(d.checks.find((c: any) => c.id === "issuance").code, "supply_unknown");
    assert.equal(d.status, "insufficient_information");
  } finally { await db.close(); }
});

test("asset check: MCP check_asset answers with a one-line summary and the full checks", async () => {
  const db = await openDb();
  try {
    await upsertAsset(db, { ...base, total_supply_raw: "0" } as never);
    const r: any = await handleMcp(db, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "check_asset", arguments: { token: "TESTc" } } });
    const res = r.body.result;
    assert.equal(res.isError, false);
    assert.match(res.content[0].text, /^TESTc: verification_failed .*issuance: registered_not_issued.*Not advice/);
    assert.equal(res.structuredContent.data.checks.length, 10);
  } finally { await db.close(); }
});

test("asset check status: any unknown blocks a pass (NAV present but no DEX price, gap or depth)", async () => {
  const { checkStatus } = await import("../src/api/assetCheck.ts");
  // TSLAc on 2026-11-30: identity, issuance, NAV, freshness, session, corporate action pass; DEX price, gap, liquidity unknown
  assert.equal(checkStatus(["pass", "pass", "pass", "pass", "pass", "unknown", "unknown", "unknown", "pass", "info"], true, false), "insufficient_information");
  assert.equal(checkStatus(["pass", "pass", "pass", "pass", "pass", "pass", "pass", "info", "pass", "info"], true, true), "all_checks_passed");
  assert.equal(checkStatus(["pass", "pass", "pass", "pass", "pass", "pass", "pass", "review", "pass", "info"], true, true), "review_required");
  assert.equal(checkStatus(["pass", "fail", "unknown"], true, true), "verification_failed");
});

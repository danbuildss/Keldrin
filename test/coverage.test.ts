// Coverage level per token (ROADMAP Phase 1.3): derived from records only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, upsertAsset } from "../src/db/db.ts";
import { coverageMap, coverageOf } from "../src/api/coverage.ts";
import { memoForget } from "../src/api/memo.ts";

test("coverage: levels follow identity, a CONFIRMED NAV review and CONFIRMED pools", () => {
  assert.equal(coverageOf({ id_ok: true, nav_ok: true, dex_ok: true }).coverage_level, "full");
  assert.equal(coverageOf({ id_ok: true, nav_ok: false, dex_ok: true }).coverage_level, "market");
  assert.equal(coverageOf({ id_ok: true, nav_ok: false, dex_ok: false }).coverage_level, "identity");
  const bad = coverageOf({ id_ok: false, nav_ok: true, dex_ok: true });
  assert.equal(bad.coverage_level, "unverified");
  assert.equal(bad.capabilities.nav_history, false, "a failed identity check never unlocks NAV");
  assert.deepEqual(coverageOf({ id_ok: true, nav_ok: false, dex_ok: true, dex_usable: true }).capabilities, { identity: true, corporate_actions: true, nav_history: false, risk: false, market_context: false, dex_price: true, dex_pools_verified: true, dex_price_usable: true, earnings: false, onchain_adoption: false });
});

test("coverage: every missing capability names its reason", () => {
  const m = coverageOf({ id_ok: true, nav_ok: false, dex_ok: false, nav_feed: false, dex_pools: false, sec_company: true, earn_found: false }).missing;
  assert.equal(m.nav_history, "no_nav_feed_published");
  assert.equal(m.dex_price, "no_compatible_pool");
  assert.equal(m.earnings, "no_item_202_8k_since_2025");
  assert.equal(m.onchain_adoption, "no_verified_launches");
  assert.equal(coverageOf({ id_ok: true, nav_ok: false, dex_ok: false, nav_feed: true, dex_pools: true, dex_reviewed: false }).missing.dex_price, "pools_pending_verification");
  assert.equal(coverageOf({ id_ok: true, nav_ok: false, dex_ok: false, nav_feed: true, dex_pools: true, dex_reviewed: true }).missing.nav_history, "nav_feed_pending_verification");
  assert.equal(coverageOf({ id_ok: true, nav_ok: false, dex_ok: false, dex_pools: true, dex_reviewed: true }).missing.dex_price, "no_verified_pool");
  assert.equal(coverageOf({ id_ok: true, nav_ok: false, dex_ok: false }).missing.earnings, "no_sec_company_match");
  const full = coverageOf({ id_ok: true, nav_ok: true, dex_ok: true, dex_usable: true, earn_ok: true, adoption_ok: true });
  assert.deepEqual(full.missing, {}, "nothing missing, no reasons");
  assert.equal(coverageOf({ id_ok: false, nav_ok: true, dex_ok: true }).missing.identity, "identity_not_verified");
});

test("coverage: the SQL runs on the real schema; a token with no reviews is identity-level", async () => {
  const db = await openDb();
  try {
    await upsertAsset(db, { chain_id: 8453, contract_address: "0xb20000000000000000000078ee7ce2fE4908108C", symbol_registry: "NVDAc", symbol_onchain: "NVDAc", name: "NVIDIA", decimals_registry: 18, decimals_onchain: 18, isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000000000000000000", registry_multiplier_double: 1, first_mint_date: null, observed_block: "1", checks: [], identity_state: "verified" });
    const m = await coverageMap(db);
    assert.equal(m.get("0xb20000000000000000000078ee7ce2fe4908108c")?.coverage_level, "identity");
    await db.query("INSERT INTO dex_reviews (review_id, chain_id, token_address, verdict, pools_checked, detail, checked_at) VALUES ('r1',8453,'0xb20000000000000000000078ee7ce2fE4908108C','CONFIRMED',1,$1,now())", [JSON.stringify({ covered: ["uniswap_v3:0xp"] })]);
    // the stored-record part is reused for 5 minutes (infrastructure audit step 1); once dropped, the new review shows
    assert.equal((await coverageMap(db)).get("0xb20000000000000000000078ee7ce2fe4908108c")?.coverage_level, "identity", "reused within 5 minutes");
    memoForget(db);
    assert.equal((await coverageMap(db)).get("0xb20000000000000000000078ee7ce2fe4908108c")?.coverage_level, "market");
    // identity fails closed at once, even while the rest is reused (independent review, 29 Dec)
    await db.query("UPDATE assets SET identity_state = 'mismatch'");
    const failed = (await coverageMap(db)).get("0xb20000000000000000000078ee7ce2fe4908108c");
    assert.equal(failed?.coverage_level, "unverified", "no delay on a failed identity");
    assert.equal(failed?.capabilities.identity, false);
  } finally {
    await db.close();
  }
});

test("coverage: a failing coverage query returns null so /v1/assets can still answer (as unknown)", async () => {
  const broken = { query: async () => { throw new Error("permission denied for table nav_reviews"); } };
  assert.equal(await coverageMap(broken as never), null);
});

// speed plan (2026-12-18): Asset Check reads one token's coverage; it must equal that token's coverageMap entry
test("coverage: coverageFor one token equals its coverageMap entry (adoption aside)", async () => {
  const { coverageFor } = await import("../src/api/coverage.ts");
  const db = await openDb();
  const T = "0xb20000000000000000000078ee7ce2fE4908108C", O = "0xb200000000000000000000000000000000000001";
  const same = async (c: string) => {
    const one = await coverageFor(db, c), all = (await coverageMap(db))!.get(c.toLowerCase())!;
    const strip = (x: any) => ({ coverage_level: x.coverage_level, capabilities: { ...x.capabilities, onchain_adoption: undefined }, missing: { ...x.missing, onchain_adoption: undefined } });
    assert.deepEqual(strip(one), strip(all), c);
  };
  try {
    const row = (addr: string, sym: string, state: string) => ({ chain_id: 8453, contract_address: addr, symbol_registry: sym, symbol_onchain: sym, name: sym, decimals_registry: 18, decimals_onchain: 18, isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000000000000000000", registry_multiplier_double: 1, first_mint_date: null, observed_block: "1", checks: [], identity_state: state });
    await upsertAsset(db, row(T, "NVDAc", "verified") as never);
    await upsertAsset(db, row(O, "OTHRc", "mismatch") as never);
    await same(T); await same(O);
    await db.query("INSERT INTO dex_reviews (review_id, chain_id, token_address, verdict, pools_checked, detail, checked_at) VALUES ('r1',8453,$1,'CONFIRMED',1,$2,now())", [T, JSON.stringify({ covered: ["uniswap_v3:0xp"] })]);
    await db.query("INSERT INTO nav_feeds (chain_id, token_address, feed_address, symbol, description, decimals, source) VALUES (8453,$1,'0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2','NVDAc','x',8,'test')", [T]);
    memoForget(db); // coverageMap reuses its read for 5 minutes; coverageFor reads fresh
    await same(T); await same(O);
    assert.equal((await coverageFor(db, T))?.coverage_level, "market");
    assert.equal((await coverageFor(db, T))?.missing.nav_history, "nav_feed_pending_verification");
    assert.equal(await coverageFor(db, "0x1111111111111111111111111111111111111111"), null, "unknown token");
  } finally { await db.close(); }
  const broken = { query: async () => { throw new Error("permission denied"); } };
  assert.equal(await coverageFor(broken as never, T), null);
});

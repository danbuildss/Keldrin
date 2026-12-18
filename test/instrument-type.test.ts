// ETF plan (2026-12-18): Coinbase's underlying_instrument_type is stored and served as instrument_type, with ?type= on /v1/assets
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { openDb, upsertAsset } from "../src/db/db.ts";
import { serve } from "../src/api/server.ts";
import { instrumentType } from "../src/pipeline/registry.ts";

test("instrumentType keeps Coinbase's short lowercase label and turns anything else into null", () => {
  assert.equal(instrumentType({ underlying_instrument_type: "etf" }), "etf");
  assert.equal(instrumentType({ underlying_instrument_type: "common_stock" }), "common_stock");
  assert.equal(instrumentType({ underlying_instrument_type: "adr" }), "adr");
  assert.equal(instrumentType({}), null);
  assert.equal(instrumentType({ underlying_instrument_type: "" }), null);
  assert.equal(instrumentType({ underlying_instrument_type: "ETF" }), null);
  assert.equal(instrumentType({ underlying_instrument_type: "<script>" }), null);
  assert.equal(instrumentType({ underlying_instrument_type: "x".repeat(33) }), null);
  assert.equal(instrumentType({ underlying_instrument_type: 5 as never }), null);
});

const row = (addr: string, sym: string, type?: string) => ({ chain_id: 8453, contract_address: addr, symbol_registry: sym, symbol_onchain: sym, name: sym, decimals_registry: 18, decimals_onchain: 18, isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000000000000000000", registry_multiplier_double: 1, first_mint_date: null, ...(type === undefined ? {} : { instrument_type: type }), observed_block: "1", checks: [], identity_state: "verified" as const });

test("/v1/assets serves instrument_type, counts every type, filters with ?type= and rejects a bad value", async () => {
  const db = await openDb();
  await upsertAsset(db, row("0xb200000000000000000000000000000000000001", "IVVc", "etf"));
  await upsertAsset(db, row("0xb200000000000000000000000000000000000002", "NVDAc", "common_stock"));
  await upsertAsset(db, row("0xb200000000000000000000000000000000000003", "TSMc", "adr"));
  await upsertAsset(db, row("0xb200000000000000000000000000000000000004", "OLDc")); // stored before the label existed
  const srv = await serve(db, 0);
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const get = async (p: string) => { const r = await fetch(base + p); return { status: r.status, body: await r.json() as any }; };
  try {
    const all = await get("/v1/assets");
    assert.equal(all.status, 200);
    assert.equal(all.body.data.length, 4);
    assert.deepEqual(Object.fromEntries(all.body.data.map((d: any) => [d.symbol, d.instrument_type])), { IVVc: "etf", NVDAc: "common_stock", TSMc: "adr", OLDc: "unknown" });
    assert.deepEqual(all.body.meta.instrument_types, { adr: 1, common_stock: 1, etf: 1, unknown: 1 });
    assert.equal(all.body.meta.type, undefined);
    assert.match(all.body.meta.instrument_type_note, /etf/);
    const etf = await get("/v1/assets?type=etf");
    assert.deepEqual(etf.body.data.map((d: any) => d.symbol), ["IVVc"]);
    assert.equal(etf.body.meta.count, 1);
    assert.equal(etf.body.meta.type, "etf");
    assert.deepEqual(etf.body.meta.instrument_types, all.body.meta.instrument_types, "counts are before the filter");
    assert.deepEqual((await get("/v1/assets?type=unknown")).body.data.map((d: any) => d.symbol), ["OLDc"]);
    assert.equal((await get("/v1/assets?type=bond")).body.data.length, 0, "a well-formed type with no tokens is an empty list, not an error");
    for (const bad of ["ETF", "etf;drop", "", "x".repeat(33)]) {
      const r = await get("/v1/assets?type=" + encodeURIComponent(bad));
      assert.equal(r.status, 400, bad);
      assert.equal(r.body.error.code, "BAD_PARAM");
    }
  } finally {
    srv.close();
    await db.close();
  }
});

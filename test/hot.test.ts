// Speed fix (founder report 2026-12-28): shared summary reads are kept ready per server instance.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { openDb } from "../src/db/db.ts";
import { handle, HOT_KEYS, hotReset, setHotEnabled } from "../src/api/server.ts";

async function serve() {
  setHotEnabled(true);
  const db = await openDb();
  const srv = createServer((q, s) => void handle(db, q, s));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  return { db, srv, base };
}

test("a visitor gets the stored answer; keldrin's own request reads fresh and refreshes it", async () => {
  hotReset();
  const { db, srv, base } = await serve();
  try {
    const a = await fetch(base + "/v1/stats");
    assert.equal(a.status, 200);
    assert.equal(a.headers.get("x-keldrin-served-age"), null, "first read comes from the database");
    const before = await a.json();
    const b = await fetch(base + "/v1/stats");
    assert.equal(b.status, 200);
    assert.ok(b.headers.get("x-keldrin-served-age") !== null, "second read is the stored answer");
    assert.equal(b.headers.get("cache-control"), a.headers.get("cache-control"), "same cache rules as the original");
    assert.deepEqual(await b.json(), before, "stored answer is byte-for-byte what the database gave");
    // the database changes: a visitor still sees the stored answer until keldrin's own read refreshes it
    await db.query("INSERT INTO assets (chain_id, contract_address, symbol, name, identity_state) VALUES (8453, '0x00000000000000000000000000000000000000a1', 'TSTc', 'Test', 'unverified')").catch(() => {});
    const own = await fetch(base + "/v1/stats", { headers: { "x-keldrin-internal": "1" } });
    assert.equal(own.headers.get("x-keldrin-served-age"), null, "keldrin's own read is never answered from the store");
    const fresh = await own.json();
    const c = await fetch(base + "/v1/stats");
    assert.ok(c.headers.get("x-keldrin-served-age") !== null);
    assert.deepEqual(await c.json(), fresh, "visitors now get the refreshed answer");
  } finally { srv.close(); }
});

test("only 200 answers are stored, and only the listed GET reads", async () => {
  hotReset();
  const { srv, base } = await serve();
  try {
    const x = await fetch(base + "/v1/comparisons?state=nope&days=7");
    const y = await fetch(base + "/v1/comparisons?state=nope&days=7");
    assert.equal(y.headers.get("x-keldrin-served-age"), null, "unlisted query is never stored");
    void x;
    const s1 = await fetch(base + "/v1/assets?summary=1");
    assert.equal(s1.status, 200);
    const j = await s1.json();
    assert.deepEqual(j.data, [], "summary has an empty list");
    assert.equal(typeof j.meta.count, "number");
    assert.equal(typeof j.meta.coverage_levels, "object");
    const p = await fetch(base + "/v1/stats", { method: "POST" });
    assert.equal(p.headers.get("x-keldrin-served-age"), null);
  } finally { srv.close(); }
});

test("the warm-up job reads exactly the stored list", () => {
  const src = readFileSync(new URL("../scripts/warm.mjs", import.meta.url), "utf8");
  const list = [...src.matchAll(/"(\/[^"]+)"/g)].map((m) => m[1]).filter((p) => p.startsWith("/v1") || p === "/health");
  assert.deepEqual(new Set(list), HOT_KEYS);
});

test("the warm-up's ?_warm= reaches the stored key for keldrin's own reads only", async () => {
  hotReset();
  const { srv, base } = await serve();
  try {
    const own = await fetch(base + "/v1/stats?_warm=123", { headers: { "x-keldrin-internal": "1" } });
    assert.equal(own.status, 200);
    const v = await fetch(base + "/v1/stats");
    assert.ok(v.headers.get("x-keldrin-served-age") !== null, "the warm read filled the plain /v1/stats key");
    const anon = await fetch(base + "/v1/stats?_warm=9");
    assert.equal(anon.headers.get("x-keldrin-served-age"), null, "for anyone else _warm is just an unknown parameter");
  } finally { srv.close(); }
});

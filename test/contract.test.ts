// Versioning (founder-approved 2026-12-19): within /v1 keldrin only adds. This test fails when a route, parameter,
// reason code, Asset Check field, coverage capability or MCP tool disappears without a deprecation entry whose sunset
// is at least 90 days after notice and has passed, or when something new appears without being recorded
// (run `node scripts/contract-snapshot.ts`, raise API_VERSION and add a changelog entry).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { surface } from "./contract/surface.ts";
import { API_VERSION, DEPRECATIONS, NOTICE_DAYS, deprecationHeaders, reasonCodes } from "../src/api/versioning.ts";
import { openDb } from "../src/db/db.ts";
import { handle } from "../src/api/server.ts";

const snap = JSON.parse(readFileSync(new URL("./contract/v1.json", import.meta.url), "utf8"));
const log = JSON.parse(readFileSync(new URL("../public/changelog.json", import.meta.url), "utf8"));
const day = (s: string) => Date.parse(s + "T00:00:00Z");

test("contract: nothing promised disappears without notice; nothing new appears unrecorded", async () => {
  const now = await surface();
  const gone = snap.items.filter((i: string) => !now.includes(i));
  const allowed = (i: string) => log.deprecations.some((d: any) => d.items?.includes(i) && day(d.sunset) <= Date.now() && day(d.sunset) - day(d.deprecated_on) >= NOTICE_DAYS * 86_400_000);
  assert.deepEqual(gone.filter((i: string) => !allowed(i)), [], "removed or renamed without a deprecation that has run its 90 days: put it back, or deprecate it in public/changelog.json and src/api/versioning.ts first");
  const added = now.filter((i) => !snap.items.includes(i));
  assert.deepEqual(added, [], "new contract items: run `node scripts/contract-snapshot.ts` after raising API_VERSION and adding a changelog entry");
});

test("contract: one version everywhere; changelog well formed; deprecations give 90 days and match the server's list", () => {
  assert.equal(snap.api_version, API_VERSION);
  assert.equal(log.api_version, API_VERSION);
  assert.equal(log.entries[0].version, API_VERSION, "the newest changelog entry is the current version");
  for (const e of log.entries) {
    assert.match(e.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(["added", "changed", "deprecated", "removed", "fixed"].includes(e.type), e.type);
    assert.ok(e.title && e.details && Array.isArray(e.endpoints));
  }
  const dates = log.entries.map((e: any) => e.date);
  assert.deepEqual(dates, [...dates].sort().reverse(), "newest first");
  assert.deepEqual(log.deprecations.map((d: any) => d.id).sort(), DEPRECATIONS.map((d) => d.id).sort());
  for (const d of log.deprecations) assert.ok(day(d.sunset) - day(d.deprecated_on) >= NOTICE_DAYS * 86_400_000, `${d.id}: less than ${NOTICE_DAYS} days' notice`);
  assert.match(log.promise, /90 days/);
});

test("contract: Deprecation and Sunset headers name what is going away", () => {
  assert.deepEqual(deprecationHeaders("/v1/assets"), {}, "nothing deprecated today");
  const h = deprecationHeaders("/v1/assets/0xabc/dex", [{ id: "dex.old_field", route: /^\/v1\/assets\/[^/]+\/dex$/, what: "x", deprecated_on: "2027-01-01", sunset: "2027-04-01", replacement: null }]);
  assert.equal(h.deprecation, "@" + day("2027-01-01") / 1000);
  assert.equal(h.sunset, "Thu, 01 Apr 2027 00:00:00 GMT");
  assert.equal(h["x-keldrin-deprecated"], "dex.old_field");
  assert.match(h.link, /changelog/);
});

test("contract: every answer says its API version; /v1/reason-codes lists the codes", async () => {
  const db = await openDb();
  const srv = createServer((q, s) => void handle(db, q, s));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    const r = await fetch(`${base}/v1/reason-codes`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("x-keldrin-api-version"), API_VERSION);
    assert.match(r.headers.get("access-control-expose-headers") ?? "", /x-keldrin-api-version/);
    const b: any = await r.json();
    assert.equal(b.meta.api_version, API_VERSION);
    assert.ok(b.data.groups.flatMap((g: any) => g.codes.map((c: any) => c.code)).includes("no_usable_price_now"));
    assert.deepEqual(b, JSON.parse(JSON.stringify({ ...reasonCodes(), meta: { ...reasonCodes().meta, api_version: API_VERSION } })));
    const e = await fetch(`${base}/v1/assets/0x1111111111111111111111111111111111111111`);
    assert.equal(e.headers.get("x-keldrin-api-version"), API_VERSION, "errors carry the header too");
  } finally { srv.close(); await db.close(); }
});

test("contract: every reason code written in the API source is listed in /v1/reason-codes", () => {
  const listed = new Set(reasonCodes().data.groups.flatMap((g: any) => g.codes.map((c: any) => c.code)));
  const dir = new URL("../src/api/", import.meta.url);
  const found = new Set<string>();
  const re = /(?:unavailable_reason|nav_unavailable_reason)\s*:[^,;\n]{0,120}/g;
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".ts") && f !== "versioning.ts")) {
    const src = readFileSync(new URL(f, dir), "utf8");
    for (const m of src.match(re) ?? []) for (const q of m.match(/"([a-z][a-z_]+)"/g) ?? []) found.add(q.slice(1, -1));
  }
  found.add("uncorroborated_uncapped_pools_only"); found.add("no_pool_with_usable_depth"); // dex.ts selectMain reason, copied into unavailable_reason
  const missing = [...found].filter((c) => !listed.has(c));
  assert.deepEqual(missing, [], "add these codes and their meaning to src/api/versioning.ts");
  assert.ok(found.size >= 8, "the scan found too few codes: has the field naming changed?");
});

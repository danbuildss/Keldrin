// Phase 3 (founder-approved 2026-12-04): status-check results are stored for public uptime, and the issued-token
// count is compared with the last stored run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/db/db.ts";
import { confirmedDrop, issuedJump, recordRun, ISSUED_MAX_RISE } from "../src/ops/statusRecord.ts";

test("issued-count jump: first value, steady, normal rise, fall, large rise, missing", () => {
  assert.equal(issuedJump(null, 236).ok, true);
  assert.equal(issuedJump(236, 236).ok, true);
  assert.equal(issuedJump(236, 236 + ISSUED_MAX_RISE).ok, true);
  assert.match(issuedJump(236, 235).detail, /fell from 236 to 235/);
  assert.equal(issuedJump(236, 235).ok, false);
  assert.equal(issuedJump(236, 236 + ISSUED_MAX_RISE + 1).ok, false);
  assert.equal(issuedJump(236, undefined).ok, false);
});

const run = (issued: number, ok = true) => ({
  checked_at: "2026-12-04T10:00:00Z",
  metrics: { assets_issued: issued, external_5xx_share: 0.0012 },
  results: [{ name: "website", ok: true, detail: "200" }, { name: "coverage adds up", ok, detail: `${issued} + 242 = ${issued + 242}` }, { name: "external 5xx under 0.5%", ok: true, detail: "13 of 10908" }],
});

test("recordRun stores each result once with its number, and compares with the previous run", async () => {
  const db = await openDb();
  try {
    const a = await recordRun(db, "gh-1-1", "status", run(236));
    assert.equal(a.at(-2)!.name, "issued count steady");
    assert.equal(a.at(-2)!.ok, true);
    assert.equal(a.at(-1)!.name, "confirmed records not dropped");
    await recordRun(db, "gh-1-1", "status", run(236)); // a re-run of the same step stores nothing twice
    const b = await recordRun(db, "gh-2-1", "status", run(230));
    assert.equal(b.at(-2)!.ok, false, "a fall from 236 to 230 needs a person");
    const rows = (await db.query<{ run_id: string; name: string; value: string | null }>("SELECT run_id, name, value::text FROM status_checks ORDER BY id")).rows;
    assert.equal(rows.filter((r) => r.run_id === "gh-1-1").length, 6, "3 checks + 2 history checks + run stored");
    assert.equal(rows.filter((r) => r.run_id === "gh-1-1").at(-1)!.name, "run stored");
    assert.equal(rows.find((r) => r.run_id === "gh-2-1" && r.name === "coverage adds up")!.value, "230");
    assert.equal(rows.find((r) => r.name === "website")!.value, null);
    assert.equal(Number(rows.find((r) => r.name === "external 5xx under 0.5%")!.value), 0.0012);
    // bad run ids and kinds are refused by the table itself
    await assert.rejects(db.query("SELECT status_check_record('x', 'status', 'website', true, '', null)"));
    await assert.rejects(db.query("SELECT status_check_record('gh-3-1', 'other', 'website', true, '', null)"));
    // details are cut to 300 characters
    await db.query("SELECT status_check_record('gh-3-1', 'weekly', 'long', false, $1, null)", ["x".repeat(500)]);
    assert.equal((await db.query<{ n: number }>("SELECT length(detail) AS n FROM status_checks WHERE name = 'long'")).rows[0].n, 300);
  } finally { await db.close(); }
});

test("status_check_record caps rows per hour", async () => {
  const db = await openDb();
  try {
    for (let i = 0; i < 120; i++) await db.query("SELECT status_check_record($1, 'status', 'website', true, '', null)", [`gh-${i}-1`]);
    await assert.rejects(db.query("SELECT status_check_record('gh-99-1', 'status', 'website', true, '', null)"), /hourly limit/);
  } finally { await db.close(); }
});

test("confirmed records not dropped: a record leaving the served set alerts at once", () => {
  assert.equal(confirmedDrop(null, 13).ok, true);
  assert.equal(confirmedDrop(13, 13).ok, true);
  assert.equal(confirmedDrop(13, 14).ok, true);
  assert.equal(confirmedDrop(13, 12).ok, false);
  assert.match(confirmedDrop(13, 12).detail, /fell from 13 to 12/);
  assert.equal(confirmedDrop(13, undefined).ok, false);
});

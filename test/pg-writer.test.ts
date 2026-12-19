// Integration test for the Phase 4 writer path against a REAL Postgres (not PGlite).
// Runs only when KELDRIN_TEST_PG_ADMIN is set to an admin URL of a throwaway server, e.g.
//   KELDRIN_TEST_PG_ADMIN=postgres://postgres@127.0.0.1:55432/postgres node --test test/pg-writer.test.ts
// It creates the `keldrin` schema with every migration (incl. Supabase hardening) and logs in as keldrin_writer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import pg from "pg";
import { insertRecord, insertReview, recordSource, upsertAsset } from "../src/db/db.ts";
import { openPg, openPgWriter } from "../src/db/pg.ts";
import type { PGlite } from "@electric-sql/pglite";

const ADMIN = process.env.KELDRIN_TEST_PG_ADMIN;
const fx = JSON.parse(readFileSync(new URL("../fixtures/recorded/googlc-e82812a6.json", import.meta.url), "utf8"));
const GOOGL = "0xb2000000000000000000002D0BA3164cc74f58B7";
const asset = { chain_id: 8453, contract_address: GOOGL, symbol_registry: "GOOGLc", symbol_onchain: "GOOGLc", name: "x", decimals_registry: 8, decimals_onchain: 8, isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000000000000000000", registry_multiplier_double: 1, first_mint_date: null, observed_block: "1", checks: [], identity_state: "verified" as const };
const mig = (d: string) => readdirSync(new URL(d, import.meta.url)).filter((f) => f.endsWith(".sql")).sort().map((f) => readFileSync(new URL(d + f, import.meta.url), "utf8"));

async function setup() {
  const admin = new pg.Client({ connectionString: ADMIN });
  await admin.connect();
  await admin.query("DROP SCHEMA IF EXISTS keldrin CASCADE; DROP ROLE IF EXISTS keldrin_writer; DROP ROLE IF EXISTS keldrin_reader;");
  await admin.query("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF; IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF; END $$;");
  await admin.query("CREATE SCHEMA keldrin; SET search_path TO keldrin, public;");
  for (const sql of [...mig("../src/db/migrations/"), ...mig("../src/db/migrations/supabase/")]) await admin.query("SET search_path TO keldrin, public; " + sql);
  await admin.query("ALTER ROLE keldrin_writer WITH LOGIN PASSWORD 'test-only'; ALTER ROLE keldrin_reader WITH LOGIN PASSWORD 'test-only';");
  const u = new URL(ADMIN!);
  const as = (role: string) => { const x = new URL(u); x.username = role; x.password = "test-only"; return x.toString(); };
  return { admin, writerUrl: as("keldrin_writer"), readerUrl: as("keldrin_reader") };
}

test("writer role: pipeline writes work, are idempotent, and nothing beyond append/upsert is allowed", { skip: !ADMIN && "set KELDRIN_TEST_PG_ADMIN to run" }, async () => {
  const { admin, writerUrl, readerUrl } = await setup();
  const w = openPgWriter(writerUrl + "?sslmode=disable") as unknown as PGlite;
  try {
    await upsertAsset(w, asset);
    await upsertAsset(w, { ...asset, multiplier_wad: "1000377118676784179" }); // upsert path (UPDATE on assets)
    await recordSource(w, { sha256: "a".repeat(64), url: "https://example.test", kind: "t", status: 200, bytes: 1, retrievedAt: new Date().toISOString(), rights: "unknown" });
    await recordSource(w, { sha256: "a".repeat(64), url: "https://example.test", kind: "t", status: 200, bytes: 1, retrievedAt: new Date().toISOString(), rights: "unknown" });
    const first = await insertRecord(w, structuredClone(fx.record));
    assert.equal(first.created, true);
    assert.equal(first.hash, fx.payload_sha256, "same canonical hash as PGlite");
    const again = await insertRecord(w, structuredClone(fx.record));
    assert.deepEqual([again.created, again.revision], [false, 1], "rerun is a no-op (jsonb round trip through real Postgres)");
    const review = { review_id: "r1", record_id: fx.record.record_id, revision: 1, payload_sha256: first.hash, reviewer: "test", checked_at: new Date().toISOString(), verdict: "CONFIRMED" as const, claims: [], limitations: [] };
    // 035: only the independent verifier's login appends corporate-action reviews (the verifier test covers that path)
    await assert.rejects(insertReview(w, review), /permission denied/i, "the robot's login cannot add reviews");
    await insertReview(admin as never, review);
    // 029/034: per-pool totals are written only through refresh_pool_totals, which refuses an unconfirmed point
    await assert.rejects(w.query("SELECT refresh_pool_totals(8453, 'clanker', 'v5', 1, now())"), /no CONFIRMED scan window/, "the robot may call it; it refuses an unconfirmed point");
    await assert.rejects(w.query("INSERT INTO platform_totals_runs (chain_id, platform, version, through_block, through_time, pools) VALUES (1,'x','y',1,now(),0)"), /permission denied/i);
    await w.query("INSERT INTO runs (run_id, kind, started_at, head_block, rpc_calls, outcome, summary) VALUES ($1,'discover',now(),$2,$3,'ok',$4)", ["run-test", 123n, 5, JSON.stringify({ ok: true })]);
    // Phase 5 NAV tables: writer appends, cannot rewrite
    await w.query("INSERT INTO nav_feeds (chain_id, token_address, feed_address, symbol, description, decimals, source) VALUES (8453,$1,$2,'GOOGLc','Coinbase GOOGL',8,'test')", [GOOGL, "0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2"]);
    await w.query("INSERT INTO nav_rounds (chain_id, feed_address, round_id, phase_id, aggregator_round_id, aggregator_address, answer, decimals, started_at, updated_at, answered_in_round, retrieved_at, retrieved_block) VALUES (8453,$1,'36893488147419103233',2,1,$2,'1',8,now(),now(),'36893488147419103233',now(),1)", ["0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2", "0xF72B1eB5932800F3d2a5EeC5f99e6cD586479675"]);
    const denied = async (sql: string) => assert.rejects(w.query(sql), /permission denied|append-only|must be owner/i, sql);
    await denied("DELETE FROM runs");
    await denied("DELETE FROM records");
    await denied("UPDATE records SET record_type = record_type");
    await denied("UPDATE runs SET outcome = 'x'");
    await denied("TRUNCATE records");
    await denied("SELECT * FROM schema_migrations");
    await denied("CREATE TABLE x_probe (a int)");
    await denied("DROP TABLE records");
    await denied("UPDATE nav_rounds SET answer = 2");
    await denied("DELETE FROM nav_rounds");
    // the read-only API role sees what the writer wrote
    const r = openPg(readerUrl + "?sslmode=disable");
    assert.equal((await r.query<{ n: number }>("SELECT count(*)::int AS n FROM confirmed_records")).rows[0].n, 1);
    await r.close();
  } finally {
    await w.close();
    await admin.end();
  }
});

test("reader role: the free-try counter works through the real read-only connection (and nothing else is writable)", { skip: !ADMIN && "set KELDRIN_TEST_PG_ADMIN to run" }, async () => {
  const { admin, readerUrl } = await setup();
  // the role-level defaults Supabase relies on (supabase/005_reader_defaults.sql) are part of the migrations above
  const r = openPg(readerUrl + "?sslmode=disable");
  const { triesLeft, useTry } = await import("../src/api/trial.ts");
  try {
    const now = new Date("2026-11-27T12:00:00Z");
    assert.equal(await triesLeft(r as never, "203.0.113.7", now), 3);
    assert.equal(await useTry(r as never, "203.0.113.7", now), 2);
    assert.equal(await useTry(r as never, "203.0.113.7", now), 1);
    // the count is in the database, not in memory: a second connection sees it
    const r2 = openPg(readerUrl + "?sslmode=disable");
    assert.equal(await triesLeft(r2 as never, "203.0.113.7", now), 1);
    await r2.close();
    const rows = (await admin.query("SELECT n FROM keldrin.trial_usage")).rows;
    assert.deepEqual(rows.map((x) => x.n), [2]);
    // the reader still cannot write anything else, nor call writeOne with another statement
    await assert.rejects(r.query("UPDATE assets SET name = name"));
    await assert.rejects(r.query("SELECT trial_consume('00000000000000000000000000000000', '2026-11-27'::date)"), "outside writeOne the session is read-only");
    await assert.rejects(r.writeOne!("DELETE FROM trial_usage"), /only runs the free-try counter/);
  } finally {
    await r.close();
    await admin.end();
  }
});

test("reader role: feedback is insert-only through feedback_submit; nobody but the owner can read it", { skip: !ADMIN && "set KELDRIN_TEST_PG_ADMIN to run" }, async () => {
  const { admin, readerUrl, writerUrl } = await setup();
  const r = openPg(readerUrl + "?sslmode=disable");
  const { submitFeedback } = await import("../src/api/feedback.ts");
  try {
    const out = await submitFeedback(r as never, { email: "dev@example.com", x: "builder" }, "203.0.113.9");
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM keldrin.feedback")).rows[0].n, 1);
    await assert.rejects(r.query("SELECT * FROM feedback"), "the reader cannot read feedback");
    const w = new pg.Client({ connectionString: writerUrl + "?sslmode=disable" });
    await w.connect();
    await assert.rejects(w.query("SELECT * FROM keldrin.feedback"), "the writer cannot read feedback");
    await assert.rejects(w.query("SELECT keldrin.feedback_submit('a@b.co', '', '', '00000000000000000000000000000000')"), "the writer cannot submit");
    await w.end();
  } finally {
    await r.close();
    await admin.end();
  }
});

// Strategy v2 Phase 1: reserve-first free tries with refund, the verifier login for corporate-action reviews, contact privacy
test("reader role: a free try is reserved before the answer and refunded if incomplete; never more than 3 a day", { skip: !ADMIN && "set KELDRIN_TEST_PG_ADMIN to run" }, async () => {
  const { admin, readerUrl } = await setup();
  const r = openPg(readerUrl + "?sslmode=disable");
  const { reserveTry, refundTry, triesLeft } = await import("../src/api/trial.ts");
  try {
    const now = new Date("2026-11-29T12:00:00Z");
    // 10 parallel reservations with 3 tries: exactly 3 succeed
    const got = await Promise.all(Array.from({ length: 10 }, () => reserveTry(r as never, "198.51.100.9", now)));
    assert.equal(got.filter((x) => typeof x === "number").length, 3);
    assert.equal(got.filter((x) => x === "used").length, 7);
    // an incomplete answer gives its try back
    await refundTry(r as never, "198.51.100.9", now);
    assert.equal(await triesLeft(r as never, "198.51.100.9", now), 1);
    assert.equal(await reserveTry(r as never, "198.51.100.9", now), 0);
    assert.equal(await reserveTry(r as never, "198.51.100.9", now), "used");
    await assert.rejects(r.query("SELECT trial_refund('00000000000000000000000000000000', '2026-11-29'::date)"), "outside writeOne the session is read-only");
  } finally {
    await r.close();
    await admin.end();
  }
});

test("verifier role: reads records and appends corporate-action reviews; cannot write records; contact stays private", { skip: !ADMIN && "set KELDRIN_TEST_PG_ADMIN to run" }, async () => {
  const { admin, writerUrl, readerUrl } = await setup();
  await admin.query("ALTER ROLE keldrin_verifier WITH LOGIN PASSWORD 'test-only'");
  const v = new URL(writerUrl); v.username = "keldrin_verifier";
  const w = openPgWriter(writerUrl + "?sslmode=disable") as unknown as PGlite;
  const vd = openPgWriter(v.toString() + "?sslmode=disable") as unknown as PGlite;
  const r = openPg(readerUrl + "?sslmode=disable");
  try {
    await upsertAsset(w, asset);
    const ins = await insertRecord(w, structuredClone(fx.record));
    const stored = (await vd.query<{ payload: any }>("SELECT payload FROM records WHERE record_id=$1", [fx.record.record_id])).rows[0];
    assert.ok(stored, "the verifier can read the record it reviews");
    await insertReview(vd, { review_id: "v1", record_id: fx.record.record_id, revision: ins.revision, payload_sha256: ins.hash, verdict: "CONFIRMED", reviewer: "verifier", claims: [], limitations: [], checked_at: new Date().toISOString() } as never);
    await assert.rejects(insertRecord(vd, { ...structuredClone(fx.record), record_id: "kld:x" }), "the verifier cannot write research records");
    // contact requests: nobody but the owner can read them
    for (const db of [r, w, vd]) await assert.rejects(db.query("SELECT * FROM contact_requests"));
  } finally {
    await r.close();
    await (w as any).close();
    await (vd as any).close();
    await admin.end();
  }
});

test("reader role: usage records are append-only through request_log; totals readable, rows private", { skip: !ADMIN && "set KELDRIN_TEST_PG_ADMIN to run" }, async () => {
  const { admin, readerUrl, writerUrl } = await setup();
  const r = openPg(readerUrl + "?sslmode=disable");
  const w = openPgWriter(writerUrl + "?sslmode=disable") as unknown as PGlite;
  const { logRequest, usageSummary } = await import("../src/api/usage.ts");
  try {
    await logRequest(r as never, { route: "/v1/assets", method: "GET", status: 200, ms: 12, kind: "script", name: "my-app", tool: null, client: "198.51.100.20", internal: false }, 5000);
    await logRequest(r as never, { route: "/health", method: "GET", status: 200, ms: 3, kind: "script", name: null, tool: null, client: "198.51.100.21", internal: true }, 5000);
    assert.equal((await admin.query("SELECT count(*)::int n FROM keldrin.api_requests")).rows[0].n, 2);
    const u = await usageSummary(r as never, 7, false);
    assert.equal(u!.requests_external, 1);
    assert.equal(u!.requests_internal, 1);
    for (const db of [r, w]) await assert.rejects(db.query("SELECT * FROM api_requests"), "no app login can read individual usage records");
    await assert.rejects(r.query("SELECT request_log('/x','GET',200,1,'script','','','00000000000000000000000000000000',false)"), "outside writeOne the session is read-only");
  } finally {
    await r.close();
    await (w as any).close();
    await admin.end();
  }
});

test("status checks (phase 3): the robot stores results only through status_check_record; readers read them", { skip: !ADMIN && "set KELDRIN_TEST_PG_ADMIN to run" }, async () => {
  const { admin, readerUrl, writerUrl } = await setup();
  const r = openPg(readerUrl + "?sslmode=disable");
  const w = openPgWriter(writerUrl + "?sslmode=disable");
  const { recordRun } = await import("../src/ops/statusRecord.ts");
  try {
    const run = { checked_at: "", metrics: { assets_issued: 236 }, results: [{ name: "coverage adds up", ok: true, detail: "236 + 242 = 478" }] };
    await recordRun(w, "gh-10-1", "status", run);
    const second = await recordRun(w, "gh-11-1", "status", { ...run, metrics: { assets_issued: 237 } });
    assert.equal(second.at(-2)!.detail, "236 -> 237", "the writer reads the previous value through status_check_last_value");
    assert.equal((await r.query<{ n: number }>("SELECT count(*)::int AS n FROM status_checks")).rows[0].n, 8, "2 runs x (check + 2 history checks + run stored)");
    await assert.rejects(w.query("INSERT INTO status_checks (run_id, kind, name, ok) VALUES ('gh-12-1','status','x',true)"), "no direct insert");
    await assert.rejects(w.query("UPDATE status_checks SET ok = true"), "no update");
    await assert.rejects(w.query("DELETE FROM status_checks"), "no delete");
    await assert.rejects(w.query("SELECT * FROM status_checks"), "the writer has no direct read either");
    await assert.rejects(r.query("SELECT status_check_record('gh-13-1','status','x',true,'',null)"), "the reader cannot store results");
  } finally {
    await r.close();
    await w.close();
    await admin.end();
  }
});

test("database TLS: verification can be switched off only outside production", async () => {
  const { tls } = await import("../src/db/pg.ts");
  assert.deepEqual(tls({}), { rejectUnauthorized: true });
  assert.deepEqual(tls({ PGSSL_NO_VERIFY: "1" }), { rejectUnauthorized: false });
  assert.deepEqual(tls({ PGSSL_NO_VERIFY: "1", VERCEL_ENV: "production" }), { rejectUnauthorized: true });
  assert.deepEqual(tls({ PGSSL_NO_VERIFY: "1", NODE_ENV: "production", DATABASE_CA_CERT: "PEM" }), { rejectUnauthorized: true, ca: "PEM" });
});

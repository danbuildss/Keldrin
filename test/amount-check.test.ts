// Phase 3 (founder-approved 2026-12-04, after the verification audit): an applied cash dividend says whether the
// multiplier change fits the declared amount at the official NAV. "verified_matched" stays a timing match.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openDb, insertRecord, insertReview } from "../src/db/db.ts";
import { amountCheck, listEvents, statusDescription } from "../src/api/events.ts";

const fx = JSON.parse(readFileSync(new URL("../fixtures/recorded/googlc-e82812a6.json", import.meta.url), "utf8"));
const WAD = "1000000000000000000";

test("amount check: fits, does not fit, unknown", () => {
  // NAV 150 per token at multiplier 1: a $0.25 dividend implies +0.1667%
  const nav = { answer: "15000000000", decimals: 8 };
  assert.equal(amountCheck("0.25", "1.0016", WAD, nav).result, "fits");
  const low = amountCheck("0.25", "1.0003", WAD, nav);
  assert.equal(low.result, "does_not_fit");
  assert.ok(low.observed_vs_expected! < 0.25);
  // calibration (review 2026-12-04): the measurable events sit at 0.50 to 0.66 of the implied change; they fit
  assert.equal(amountCheck("0.25", "1.000826", WAD, nav).result, "fits", "NVDAc-like ratio ~0.495");
  // the audit's PMc shape: a 55.9% jump for a $1.60 dividend never fits
  assert.equal(amountCheck("1.60", "1.558821201905386994", WAD, { answer: "15000000000", decimals: 8 }).result, "does_not_fit");
  // the share price is NAV per token / multiplier: at multiplier 2, NAV 300 is a $150 share
  assert.equal(amountCheck("0.25", "1.0016", "2000000000000000000", { answer: "30000000000", decimals: 8 }).result, "fits");
  assert.equal(amountCheck("0.25", "1.0016", WAD, null).result, "unknown");
  assert.equal(amountCheck(null, "1.0016", WAD, nav).result, "unknown");
  assert.match(statusDescription({ status: "verified_matched", adjusted_at: "2026-09-14T18:29:45Z" }), /timing match/);
});

async function withNav(navUsd: string, opt: { review?: "CONFIRMED" | "REJECTED" | null; roundAt?: string } = {}) {
  const db = await openDb();
  const ins = await insertRecord(db, structuredClone(fx.record));
  await insertReview(db, { review_id: "r1", record_id: fx.record.record_id, revision: 1, payload_sha256: ins.hash, reviewer: "t", checked_at: "2026-11-27T10:00:00Z", verdict: "CONFIRMED", claims: [], limitations: [] });
  const decl = { per_share: "0.22", payable_date: "2026-09-14", record_date: "2026-09-07", quote: "q", document_url: "https://www.sec.gov/googl" };
  await db.query("INSERT INTO reconciliations (reconciliation_id, record_id, record_payload_sha256, status, payload, payload_sha256, review_verdict, review, created_at) VALUES ('rc1',$1,$2,'partially_reconciled',$3,$4,'CONFIRMED','{}','2026-11-27T10:05:00Z')", [fx.record.record_id, ins.hash, JSON.stringify({ declaration: decl }), "a".repeat(64)]);
  const FEED = "0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2";
  await db.query("INSERT INTO nav_feeds (chain_id, token_address, feed_address, symbol, description, decimals, source) VALUES (8453,$1,$2,'GOOGLc','Coinbase GOOGL',8,'test')", [fx.record.asset.contract_address, FEED]);
  const round = (id: number, at: string, answer: string) => db.query(
    "INSERT INTO nav_rounds (chain_id, feed_address, round_id, phase_id, aggregator_round_id, aggregator_address, answer, decimals, started_at, updated_at, answered_in_round, retrieved_at, retrieved_block) VALUES (8453,$1,$2,2,$3,'0xF72B1eB5932800F3d2a5EeC5f99e6cD586479675',$4,8,$5,$5,$2,$5,1)",
    [FEED, ((2n << 64n) | BigInt(id)).toString(), id, answer, at]);
  if (opt.review !== null) await db.query("INSERT INTO nav_reviews (review_id, chain_id, feed_address, verdict, sampled, mismatches, rounds_indexed, detail, checked_at) VALUES ('nr1',8453,$1,$2,10,0,2,'{}','2026-11-27T09:00:00Z')", [FEED, opt.review ?? "CONFIRMED"]);
  await db.query("INSERT INTO nav_phases (chain_id, feed_address, phase_id, aggregator_address, aggregator_decimals, proxy_decimals, observed_block) VALUES (8453,$1,2,'0xF72B1eB5932800F3d2a5EeC5f99e6cD586479675',8,8,1)", [FEED]);
  await round(1, opt.roundAt ?? "2026-09-14T15:00:00Z", (BigInt(Math.round(Number(navUsd) * 1e8))).toString());
  await round(2, "2026-09-15T15:00:00Z", "1"); // after the adjustment: never used
  return db;
}

test("amount check on /v1/events: the NAV round at or before the adjustment, with a warning when it does not fit", async () => {
  // GOOGLc: +0.0377% for a $0.22 dividend fits a ~$583 share, not a $100 one (a sixth of the implied change)
  for (const [navUsd, result] of [["583", "fits"], ["100", "does_not_fit"]] as const) {
    const db = await withNav(navUsd);
    try {
      const e = (await listEvents(db, { contract: fx.record.asset.contract_address })).find((x) => x.adjusted_at)!;
      assert.equal(e.status, "verified_matched", "the timing status is unchanged");
      assert.equal(e.amount_check?.result, result, navUsd);
      assert.equal(e.amount_check?.reference?.round_id, ((2n << 64n) | 1n).toString(), "the round before the adjustment");
      assert.equal(e.warnings.includes("multiplier_change_does_not_fit_dividend_at_nav"), result === "does_not_fit");
      if (result === "does_not_fit") assert.notEqual(e.confidence, "high");
    } finally { await db.close(); }
  }
});

test("amount check uses only a CONFIRMED feed and an official round at most 4 days before the adjustment", async () => {
  for (const [opt, why] of [[{ review: null }, "feed never reviewed"], [{ review: "REJECTED" }, "latest review REJECTED"], [{ roundAt: "2026-09-08T15:00:00Z" }, "round 6 days old"]] as const) {
    const db = await withNav("100", opt as never);
    try {
      const e = (await listEvents(db, { contract: fx.record.asset.contract_address })).find((x) => x.adjusted_at)!;
      assert.equal(e.amount_check?.result, "unknown", why);
      assert.equal(e.amount_check?.reference, null, why);
      assert.ok(!e.warnings.includes("multiplier_change_does_not_fit_dividend_at_nav"), why);
    } finally { await db.close(); }
  }
});

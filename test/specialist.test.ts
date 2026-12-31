// keldrin asset check, the specialist agent (founder approved phase 1, 2026-12-31): fixed answer shape, amount vs depth,
// receipt hash, fail-closed mapping, input checks, routes and the agent card.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { openDb } from "../src/db/db.ts";
import { serve } from "../src/api/server.ts";
import { AGENT_CARD, amountCheck, canonical, overall, parseAmount, receiptHash, specialistAssetCheck, SPECIALIST_PATH } from "../src/api/specialist.ts";

const T = "0x0000000000000000000000000000000000000001";
const liq = (depth: number | null) => ({ id: "liquidity", result: depth === null ? "unknown" : "info", code: depth === null ? "liquidity_unknown" : "liquidity_measured", detail: "d", observed_at: "2026-12-31T10:00:00Z", evidence: depth === null ? null : { depth_2pct_usd: depth } });
const fakeCheck = (status: string, depth: number | null = 1000) => async () => ({
  status: 200,
  body: { data: { token: T, symbol: "TESTc", status, checked_at: "2026-12-31T10:00:00Z", coverage_level: "full", checks: [{ id: "identity", result: status === "verification_failed" ? "fail" : "pass", code: "c", detail: "d", observed_at: "2026-12-31T10:00:00Z", evidence: { block: "1" } }, liq(depth)] }, meta: { reason_codes: {} } },
});

test("specialist: status words map one to one; an amount above depth never leaves all_passed", () => {
  assert.equal(overall("all_checks_passed", null), "all_passed");
  assert.equal(overall("review_required", null), "review");
  assert.equal(overall("verification_failed", null), "failed");
  assert.equal(overall("insufficient_information", null), "unknown");
  assert.equal(overall("something_new", null), "unknown", "an unexpected status fails closed to unknown");
  const above = amountCheck(5000, liq(1000) as never, "t"), within = amountCheck(1000, liq(1000) as never, "t"), none = amountCheck(10, liq(null) as never, "t");
  assert.equal(above.result, "review"); assert.equal(above.code, "amount_above_2pct_depth");
  assert.equal(within.result, "pass"); assert.equal(within.code, "amount_within_2pct_depth");
  assert.equal(none.result, "unknown");
  assert.equal(overall("all_checks_passed", above), "review");
  assert.equal(overall("all_checks_passed", none), "unknown");
  assert.equal(overall("all_checks_passed", within), "all_passed");
  assert.equal(overall("verification_failed", within), "failed", "a passing amount never lifts a failure");
});

test("specialist: amount input is a plain positive number only", () => {
  assert.deepEqual(parseAmount(undefined), { ok: true, value: null });
  assert.deepEqual(parseAmount(""), { ok: true, value: null });
  assert.deepEqual(parseAmount("250"), { ok: true, value: 250 });
  assert.deepEqual(parseAmount(250.5), { ok: true, value: 250.5 });
  for (const bad of ["0", "-1", "1e3", "abc", "1.1234567", "250&x=1", " ", {}, [1], "2000000000"]) assert.equal(parseAmount(bad).ok, false, String(bad));
});

test("specialist: receipt hash is stable for the same answer and changes with any value", async () => {
  assert.equal(canonical({ b: 1, a: { d: [2, { y: 1, x: 0 }], c: null } }), '{"a":{"c":null,"d":[2,{"x":0,"y":1}]},"b":1}');
  const db = await openDb();
  try {
    const a = await specialistAssetCheck(db as never, T, 250, fakeCheck("all_checks_passed") as never);
    const b = await specialistAssetCheck(db as never, T, 250, fakeCheck("all_checks_passed") as never);
    const c = await specialistAssetCheck(db as never, T, 251, fakeCheck("all_checks_passed") as never);
    const da = (a.body as any).data, db2 = (b.body as any).data, dc = (c.body as any).data;
    assert.match(da.receipt.sha256, /^[0-9a-f]{64}$/);
    assert.equal(da.receipt.sha256, db2.receipt.sha256);
    assert.notEqual(da.receipt.sha256, dc.receipt.sha256);
    const { receipt, ...rest } = da;
    assert.equal(receipt.sha256, receiptHash(rest), "the receipt covers every field of data except itself");
    assert.equal(da.agent, "keldrin asset check");
    assert.equal(da.result, "all_passed");
    assert.equal(da.checks.at(-1).id, "amount_vs_depth");
    assert.match(da.not_advice, /not a trade signal/);
    assert.doesNotMatch(JSON.stringify(da), /safe to (buy|trade)/i);
  } finally { await db.close(); }
});

test("specialist: fail-closed cases never come back all_passed", async () => {
  const db = await openDb();
  try {
    for (const [status, want] of [["verification_failed", "failed"], ["insufficient_information", "unknown"], ["review_required", "review"]] as const) {
      const out = await specialistAssetCheck(db as never, T, null, fakeCheck(status) as never);
      assert.equal((out.body as any).data.result, want, status);
    }
    const noDepth = await specialistAssetCheck(db as never, T, 100, fakeCheck("all_checks_passed", null) as never);
    assert.equal((noDepth.body as any).data.result, "unknown", "an amount that cannot be compared is unknown, not a pass");
    const missing = await specialistAssetCheck(db as never, T, null, (async () => ({ status: 404, body: { error: { code: "UNKNOWN_ASSET", message: "no" } } })) as never);
    assert.equal(missing.status, 404, "errors pass through unchanged");
  } finally { await db.close(); }
});

test("specialist routes: input errors, POST shape, agent card", async () => {
  const db = await openDb();
  const srv = await serve(db, 0);
  const base = "http://127.0.0.1:" + (srv.address() as AddressInfo).port;
  try {
    assert.equal((await fetch(base + SPECIALIST_PATH)).status, 400, "token required");
    assert.equal((await fetch(base + SPECIALIST_PATH + "?token=NVDAc&amount_usd=-5")).status, 400, "bad amount");
    const post = (body: string) => fetch(base + SPECIALIST_PATH, { method: "POST", headers: { "content-type": "application/json" }, body });
    assert.equal((await post("not json")).status, 400);
    assert.equal((await post("[1]")).status, 400);
    assert.equal((await post('{"amount_usd":5}')).status, 400, "POST without token");
    assert.equal((await post('{"token":"NVDAc","amount_usd":"lots"}')).status, 400);
    assert.notEqual((await post('{"token":"NVDAc"}')).status, 405, "POST is allowed on the specialist route");
    assert.equal((await fetch(base + "/v1/assets", { method: "POST" })).status, 405, "other routes stay read-only");
    const card = await fetch(base + "/.well-known/agent.json");
    assert.equal(card.status, 200);
    const j = (await card.json()) as any;
    const c = j.data ?? j;
    assert.equal(c.name, "keldrin asset check");
    assert.equal(c.url, "https://usekeldrin.co" + SPECIALIST_PATH);
    assert.ok(c.interfaces.some((i: any) => i.kind === "x402" && /\$0\.001/.test(i.price)));
    assert.deepEqual(c, JSON.parse(JSON.stringify(AGENT_CARD)));
  } finally { srv.close(); await db.close(); }
});

test("specialist review fixes: unknown outranks review, $0 depth is review, receipt recomputes from the sent JSON", async () => {
  const unk = amountCheck(10, liq(null) as never, "t");
  assert.equal(overall("review_required", unk), "unknown", "fail > unknown > review > pass, as in the Asset Check");
  assert.equal(overall("verification_failed", unk), "failed");
  const zero = amountCheck(10, liq(0) as never, "t");
  assert.equal(zero.result, "review"); assert.equal(zero.code, "amount_above_2pct_depth");
  assert.equal(receiptHash({ a: 1, b: undefined } as never), receiptHash({ a: 1 }));
  const db = await openDb();
  try {
    const out = await specialistAssetCheck(db as never, T, 250, fakeCheck("all_checks_passed") as never);
    const sent = JSON.parse(JSON.stringify(out.body)) as any;
    const { receipt, ...rest } = sent.data;
    assert.equal(receipt.sha256, receiptHash(rest), "a client can recompute the receipt from the JSON it received");
  } finally { await db.close(); }
});

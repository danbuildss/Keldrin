// o1 Exchange adapter and independent verifier (approved 2026-12-01), on real recorded launch receipts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { o1, decodeO1Launch, completeO1Launch, O1_SUITES, O1_TOPICS } from "../src/pipeline/platforms/o1.ts";
import { judgeO1Pool, OV } from "../src/verify/o1Verify.ts";
import { ADAPTERS } from "../src/pipeline/platforms/registry.ts";

const minimal = JSON.parse(readFileSync(new URL("../fixtures/recorded/o1-launch-minimal.json", import.meta.url), "utf8"));
const tax = JSON.parse(readFileSync(new URL("../fixtures/recorded/o1-launch-tax-v2.json", import.meta.url), "utf8"));
const AAPLc = "0xb200000000000000000000c2e324d24d7eecd1fb";
const launchedLog = (rc: any) => rc.logs.find((l: any) => l.topics[0] === O1_TOPICS.launched);
const initLog = (rc: any) => rc.logs.find((l: any) => l.topics[0] === O1_TOPICS.initialize);
const hw = (v: bigint) => v.toString(16).padStart(64, "0");

test("o1: Launched decodes from a pinned suite factory (current Standard and Tax v2); anything else is not o1", () => {
  const a = decodeO1Launch(launchedLog(minimal))!;
  assert.equal(a.suite, "base-mainnet-launchpad-v4-minimal");
  assert.equal(a.quote, AAPLc);
  assert.equal(a.supply, 10n ** 27n, "1 billion tokens with 18 decimals");
  assert.equal(a.tickSpacing, 200);
  const b = decodeO1Launch(launchedLog(tax))!;
  assert.equal(b.suite, "base-mainnet-tax-token-v2");
  assert.equal(decodeO1Launch({ ...launchedLog(minimal), address: "0x000000000000000000000000000000000000beef" }), null);
  assert.ok(ADAPTERS["o1:launchpad"] === o1);
});

test("o1: the pool's Initialize gives the key and must carry the suite's own hook", () => {
  const c = decodeO1Launch(launchedLog(minimal))!;
  const d = completeO1Launch(c, initLog(minimal));
  assert.equal(d.hooks, O1_SUITES[0].hook);
  assert.deepEqual([d.currency0, d.currency1], [c.token, c.quote].sort());
  // the same pool claimed by another suite (a different hook) is rejected, as is a missing Initialize
  assert.throws(() => completeO1Launch({ ...c, hook: O1_SUITES[1].hook, suite: O1_SUITES[1].suite }, initLog(minimal)), /is not base-mainnet-tax-token-v2's hook/);
  assert.throws(() => completeO1Launch(c, undefined), /no Uniswap v4 Initialize/);
});

test("o1 discover: only quotes in keldrin's verified registry count; a 0xB2… address alone is never a stock", async () => {
  const ctx = (stocks: string[]) => ({
    from: 1n, to: 99_999_999n, stocks: new Set(stocks),
    getLogs: async (f: any, t1: string[] | null) => minimal.logs.filter((l: any) => l.address.toLowerCase() === f.address && l.topics[0] === f.topic0 && (!t1 || t1.includes(l.topics[1].toLowerCase()))).map((l: any) => ({ ...l, blockTimestamp: minimal.blockTimestamp })),
    rpc: async () => ({ timestamp: minimal.blockTimestamp }),
  });
  const yes = await o1.discover!(ctx([AAPLc]) as never);
  assert.equal(yes.launches.length, 1);
  assert.equal(yes.launches[0].quote, AAPLc);
  assert.equal(yes.rejected?.length, 0);
  const no = await o1.discover!(ctx([]) as never);
  assert.equal(no.launches.length, 0);
  assert.equal(no.skipped, 1);
});

test("o1 verifier: its own pins agree with the indexer; a real launch is CONFIRMED; tampering is REJECTED; unreadable is UNSURE", () => {
  for (const s of O1_SUITES) assert.equal(OV.hooks[s.hook], s.factory, `verifier pin for ${s.suite}`);
  const c = decodeO1Launch(launchedLog(minimal))!;
  const d = completeO1Launch(c, initLog(minimal));
  const p = { pool_ref: c.pool, community_token: c.token, stock_token: c.quote, currency0: d.currency0, currency1: d.currency1, fee: d.fee, tick_spacing: d.tick_spacing, hooks: d.hooks, launch_tx: c.tx, stock_ok: true };
  const slot0 = "0x" + hw(123n) + hw(0n);
  const ok = judgeO1Pool(p, slot0, minimal);
  assert.ok(ok.every((x) => x.verdict === "CONFIRMED"), JSON.stringify(ok.filter((x) => x.verdict !== "CONFIRMED")));
  assert.ok(judgeO1Pool({ ...p, stock_ok: false }, slot0, minimal).some((x) => x.verdict === "REJECTED" && /identity-verified/.test(x.claim)));
  assert.ok(judgeO1Pool({ ...p, tick_spacing: 60 }, slot0, minimal).some((x) => x.verdict === "REJECTED" && /pool id/.test(x.claim)));
  assert.ok(judgeO1Pool({ ...p, stock_token: "0x" + "c".repeat(40) }, slot0, minimal).some((x) => x.verdict === "REJECTED"));
  // a receipt from a different launch does not prove this pool
  assert.ok(judgeO1Pool(p, slot0, tax).some((x) => x.verdict === "REJECTED" && /Launched/.test(x.claim)));
  assert.ok(judgeO1Pool(p, null, null).some((x) => x.verdict === "UNSURE"));
  assert.ok(!judgeO1Pool(p, null, null).some((x) => x.verdict === "CONFIRMED" && /receipt/.test(x.claim)));
});

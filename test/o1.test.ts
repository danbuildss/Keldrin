// o1 Exchange adapter and independent verifier (approved 2026-12-01), on real recorded launch receipts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { o1, decodeO1Launch, completeO1Launch, O1, O1_SUITES, O1_TOPICS } from "../src/pipeline/platforms/o1.ts";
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
  assert.equal(ADAPTERS["o1:launchpad"], undefined, "o1 is built but not indexed (founder, 2026-12-04)");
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

test("o1 fees: the hook's Trade gives the fee in the stock; buys are logged after it, sells before it (real receipts)", async () => {
  const { pairFees } = await import("../src/pipeline/platforms/core.ts");
  const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const pm = O1.poolManager.slice(2);
  for (const [file, stock, side] of [["o1-buy.json", "0xb20000000000000000000016e38fd364d271ba28", "buy"], ["o1-sell.json", "0xb2000000000000000000007b9fcbd005511acbd5", "sell"]] as const) {
    const rc = JSON.parse(readFileSync(new URL(`../fixtures/recorded/${file}`, import.meta.url), "utf8"));
    const swapLog = rc.logs.find((l: any) => l.address.toLowerCase() === O1.poolManager && l.topics[0] === O1_TOPICS.swap);
    const feeLogs = rc.logs.filter((l: any) => l.topics[0] === O1_TOPICS.trade);
    assert.equal(feeLogs.length, 1);
    assert.ok([o1.feeFilter!, ...(o1.extraFeeFilters ?? [])].some((f) => f.address === feeLogs[0].address.toLowerCase() && f.topic0 === O1_TOPICS.trade), "the fee log comes from a pinned o1 hook");
    const s = o1.decodeSwap(swapLog), f = o1.decodeFee(feeLogs[0]);
    assert.equal(f.pool_ref, s.pool_ref);
    assert.equal(f.quote_currency, stock);
    const pool = s.pool_ref, tx = rc.transactionHash.toLowerCase();
    const sw = { tx, pool, index: Number(BigInt(swapLog.logIndex)) };
    const paired = pairFees([sw], [{ tx, pool, index: Number(BigInt(feeLogs[0].logIndex)), fee: f.fee_raw }]);
    assert.equal(paired.get(sw), f.fee_raw, "the fee pairs with its swap");
    const legs = [s.amount0, s.amount1]; // one leg is the stock: checked against the stock transfers
    const transfers = rc.logs.filter((l: any) => l.address.toLowerCase() === stock && l.topics[0] === TRANSFER);
    if (side === "buy") {
      // the buyer's stock went into the PoolManager; the swap logs it after the fee: paid = |swap| + fee
      const paid = BigInt(transfers.find((l: any) => l.topics[2].toLowerCase().endsWith(pm)).data);
      assert.ok(legs.some((v) => v < 0n && -v + f.fee_raw === paid), `paid ${paid}, legs ${legs}, fee ${f.fee_raw}`);
    } else {
      // the PoolManager released the stock; the swap logs it before the fee: received = swap − fee
      const got = BigInt(transfers.find((l: any) => l.topics[1].toLowerCase().endsWith(pm)).data);
      assert.ok(legs.some((v) => v > 0n && v - f.fee_raw === got), `received ${got}, legs ${legs}, fee ${f.fee_raw}`);
    }
  }
  assert.throws(() => o1.decodeFee({ address: "0x000000000000000000000000000000000000beef", topics: [O1_TOPICS.trade, "0x" + "0".repeat(64)], data: "0x", blockNumber: "0x1", transactionHash: "0x1", logIndex: "0x0" } as never), /not an o1 hook/);
});

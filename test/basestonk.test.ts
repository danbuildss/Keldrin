// BaseStonk adapter and independent verifier (approved 2026-11-30), on real recorded launch receipts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { basestonk, decodeBsLaunch, completeBsLaunch, BASESTONK_LAUNCHERS, BASESTONK_TOPICS } from "../src/pipeline/platforms/basestonk.ts";
import { judgeBaseStonkPool, BS } from "../src/verify/basestonkVerify.ts";
import { ADAPTERS } from "../src/pipeline/platforms/registry.ts";

const split = JSON.parse(readFileSync(new URL("../fixtures/recorded/basestonk-launch-split.json", import.meta.url), "utf8"));
const single = JSON.parse(readFileSync(new URL("../fixtures/recorded/basestonk-launch-single.json", import.meta.url), "utf8"));
const NVDAc = "0xb20000000000000000000078ee7ce2fe4908108c", AAPLc = "0xb200000000000000000000c2e324d24d7eecd1fb";
const launchLog = (rc: any) => rc.logs.find((l: any) => l.topics[0] === BASESTONK_TOPICS.launchedSplit || l.topics[0] === BASESTONK_TOPICS.launchedSingle);

test("basestonk: decodes both launch event shapes from the pinned launchers", () => {
  const a = decodeBsLaunch(launchLog(split))!;
  assert.equal(a.generation, "V7"); assert.equal(a.shape, "split"); assert.equal(a.pair, NVDAc);
  assert.equal(a.token, "0x6444529840a6779298d8f0d1e069262f3ae49222"); assert.deepEqual([a.buyTaxBps, a.sellTaxBps], [100, 100]);
  const b = decodeBsLaunch(launchLog(single))!;
  assert.equal(b.generation, "V2"); assert.equal(b.shape, "single"); assert.equal(b.pair, AAPLc); assert.deepEqual([b.buyTaxBps, b.sellTaxBps], [100, 100]);
  // the same event from an address that is not a pinned launcher is not a BaseStonk launch
  assert.equal(decodeBsLaunch({ ...launchLog(split), address: "0x000000000000000000000000000000000000beef" }), null);
});

test("basestonk: the receipt gives the pool key, the launcher's hook and the minted supply; a wrong hook is rejected", () => {
  const c = decodeBsLaunch(launchLog(split))!;
  const d = completeBsLaunch(c, split.logs);
  assert.equal(d.hooks, BASESTONK_LAUNCHERS.find((l) => l.name === "V7")!.hook);
  assert.deepEqual([d.currency0, d.currency1], [c.token, c.pair].sort());
  assert.ok(d.supply_raw > 0n);
  assert.throws(() => completeBsLaunch({ ...c, launcher: BASESTONK_LAUNCHERS.find((l) => l.name === "V6")!.launcher }, split.logs), /is not V6's hook/);
});

test("basestonk: only pairs in keldrin's verified registry count; a 0xB2… address alone is never a stock", async () => {
  const lookalike = "0xb200000000000000000000c85a31389d71f3ecfb"; // named "Coinbase Global Inc." on chain, zero supply, not in Coinbase's registry
  const fakeLog = { ...launchLog(split), data: "0x" + lookalike.slice(2).padStart(64, "0") + launchLog(split).data.slice(66) };
  const ctx = (logs: any[], stocks: string[]) => ({
    from: 1n, to: 2n, stocks: new Set(stocks),
    getLogs: async (f: any) => logs.filter((l) => l.address.toLowerCase() === f.address && l.topics[0] === f.topic0),
    rpc: async (m: string) => (m === "eth_getTransactionReceipt" ? split : { timestamp: "0x6747a000" }),
  });
  const none = await basestonk.discover!(ctx([fakeLog], [NVDAc]) as never);
  assert.equal(none.launches.length, 0); assert.equal(none.skipped, 1);
  const ok = await basestonk.discover!(ctx([launchLog(split)], [NVDAc]) as never);
  assert.equal(ok.launches.length, 1);
  assert.equal(ok.launches[0].creator, "0x688d53aad6d111c222c3804f41e9983b801a2095");
  assert.equal(ok.launches[0].config.after_retirement, false);
  assert.ok(ADAPTERS["basestonk:launchers"], "registered");
});

test("basestonk verifier: CONFIRMED on the real receipt; an unpinned hook or a different tax is REJECTED", () => {
  const c = decodeBsLaunch(launchLog(split))!;
  const d = completeBsLaunch(c, split.logs);
  const stored = { pool_ref: c.pool, community_token: c.token, stock_token: c.pair, currency0: d.currency0, currency1: d.currency1, fee: d.fee, tick_spacing: d.tick_spacing, hooks: d.hooks, launch_tx: c.tx, config: { buy_tax_bps: 100, sell_tax_bps: 100 }, stock_ok: true };
  const hookAnswer = "0x" + d.hooks.slice(2).padStart(64, "0"), slot0 = "0x" + "1".padStart(64, "0");
  const claims = judgeBaseStonkPool(stored, hookAnswer, slot0, split);
  assert.ok(claims.every((x) => x.verdict === "CONFIRMED"), JSON.stringify(claims.filter((x) => x.verdict !== "CONFIRMED")));
  assert.ok(judgeBaseStonkPool({ ...stored, config: { buy_tax_bps: 500, sell_tax_bps: 500 } }, hookAnswer, slot0, split).some((x) => x.verdict === "REJECTED"));
  assert.ok(judgeBaseStonkPool({ ...stored, hooks: "0x000000000000000000000000000000000000dead" }, hookAnswer, slot0, split).some((x) => x.claim === "hook is a pinned BaseStonk hook" && x.verdict === "REJECTED"));
  assert.ok(judgeBaseStonkPool(stored, hookAnswer, slot0, null).some((x) => x.verdict === "UNSURE"), "unreadable receipt is UNSURE, never CONFIRMED");
  // the verifier pins its own copy of every launcher/hook pair, identical to the indexer's
  assert.deepEqual(Object.entries(BS.hooks).sort(), BASESTONK_LAUNCHERS.map((l) => [l.hook, l.launcher]).sort());
});

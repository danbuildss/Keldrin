// Sento adapter and independent verifier (approved 2026-12-01), on a real recorded launch receipt (launch + first buy).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sento, decodeSentoLaunch, sentoMintedSupply, decodeSentoTrade, SENTO, SENTO_TOPICS } from "../src/pipeline/platforms/sento.ts";
import { judgeSentoMarket, sentoTradeStock, launchArrays, SV } from "../src/verify/sentoVerify.ts";
import { ADAPTERS } from "../src/pipeline/platforms/registry.ts";

const rc = JSON.parse(readFileSync(new URL("../fixtures/recorded/sento-launch-buy.json", import.meta.url), "utf8"));
const STOCK = "0xb200000000000000000000f1a0f91e34892e4718";
const TOKEN = "0x89a60636f23f884ff5ff0b6d98c38dc9b4112222";
const launchLog = rc.logs.find((l: any) => l.topics[0] === SENTO_TOPICS.launched);
const buyLog = rc.logs.find((l: any) => l.topics[0] === SENTO_TOPICS.buy);
const hw = (v: bigint) => v.toString(16).padStart(64, "0");
// a sell built with the numbers of a real stock-paired sell (tx 0x15535763e8…, 2026-12-01): seller received 7,596,352,
// the fee distributor 155,027, both straight from the Launchpad
const sellLog = { ...buyLog, topics: [SENTO_TOPICS.sell, buyLog.topics[1], buyLog.topics[2]], data: "0x" + hw(3815668917018092875041996n) + hw(7596352n) + hw(155027n) + hw(0n) + hw(0n) };

test("sento: TokenLaunched decodes the token, creator and its single 100% stock quote; other contracts are ignored", () => {
  const c = decodeSentoLaunch(launchLog)!;
  assert.equal(c.token, TOKEN);
  assert.equal(c.quote, STOCK);
  assert.equal(c.creator, rc.from.toLowerCase());
  assert.match(c.metadataUri, /^ipfs:\/\//);
  assert.equal(sentoMintedSupply(c, rc.logs), 10n ** 27n);
  assert.equal(decodeSentoLaunch({ ...launchLog, address: "0x000000000000000000000000000000000000beef" }), null);
  assert.ok(ADAPTERS["sento:launchpad"] === sento);
});

test("sento: a launch with two quotes, or a weight other than 10000 bps, is refused rather than guessed", () => {
  const ws = launchLog.data.slice(2).match(/.{64}/g) as string[];
  const two = [...ws]; two[10] = hw(2n);
  assert.throws(() => decodeSentoLaunch({ ...launchLog, data: "0x" + two.join("") }), /only a single quote/);
  const half = [...ws]; half[13] = hw(5000n);
  assert.throws(() => decodeSentoLaunch({ ...launchLog, data: "0x" + half.join("") }), /not 10000/);
});

test("sento trades: buys and sells give the stock leg, token leg and fee exactly as the transfers show", () => {
  // buy: the buyer paid 467,613 = 458,261 into the curve + 9,352 fee (Transfer logs in the same receipt)
  const paid = rc.logs.find((l: any) => l.address.toLowerCase() === STOCK && l.topics[0] === SENTO_TOPICS.transfer && l.topics[2].toLowerCase().endsWith(SENTO.launchpad.slice(2)));
  const b = decodeSentoTrade(buyLog);
  assert.equal(b.pool_ref, "0x" + TOKEN.slice(2).padStart(64, "0"));
  assert.equal(-b.stock_delta + b.tax_raw, BigInt(paid.data), "gross buy = what the buyer paid");
  assert.ok(b.token_delta > 0n);
  // sell: the curve released 7,751,379 = 7,596,352 to the seller + 155,027 fee
  const s = decodeSentoTrade(sellLog);
  assert.equal(s.stock_delta, 7596352n + 155027n);
  assert.equal(s.stock_delta - s.tax_raw, 7596352n, "net sell = what the seller received");
  assert.ok(s.token_delta < 0n);
  // the verifier decodes trades on its own and agrees
  assert.deepEqual(sentoTradeStock(buyLog), { stock: b.stock_delta, fee: b.tax_raw });
  assert.deepEqual(sentoTradeStock(sellLog), { stock: s.stock_delta, fee: s.tax_raw });
  assert.ok(sento.taxInSwap, "net volume and fee are served for Sento");
});

test("sento discover: only quotes in keldrin's verified registry count", async () => {
  const ctx = (stocks: string[]) => ({
    from: 1n, to: 99_999_999n, stocks: new Set(stocks),
    getLogs: async (f: any) => rc.logs.filter((l: any) => l.address.toLowerCase() === f.address && l.topics[0] === f.topic0),
    rpc: async (m: string) => (m === "eth_getTransactionReceipt" ? rc : { timestamp: rc.blockTimestamp }),
  });
  const yes = await sento.discover!(ctx([STOCK]) as never);
  assert.equal(yes.launches.length, 1);
  assert.equal(yes.launches[0].pool_ref, "0x" + TOKEN.slice(2).padStart(64, "0"));
  assert.equal(yes.launches[0].supply_raw, 10n ** 27n);
  const no = await sento.discover!(ctx([]) as never);
  assert.equal(no.launches.length, 0);
  assert.equal(no.skipped, 1);
});

test("sento verifier: a real launch is CONFIRMED; another stock, supply or receipt is REJECTED; unreadable is UNSURE", () => {
  assert.equal(SV.launchpad, SENTO.launchpad);
  const [c0, c1] = [TOKEN, STOCK].sort();
  const p = { pool_ref: "0x" + TOKEN.slice(2).padStart(64, "0"), community_token: TOKEN, stock_token: STOCK, currency0: c0, currency1: c1, launch_supply_raw: (10n ** 27n).toString(), launch_tx: rc.transactionHash, stock_ok: true };
  const ok = judgeSentoMarket(p, rc, "0x6080");
  assert.ok(ok.every((x) => x.verdict === "CONFIRMED"), JSON.stringify(ok.filter((x) => x.verdict !== "CONFIRMED")));
  const other = "0xb20000000000000000000078ee7ce2fe4908108c";
  const [o0, o1] = [TOKEN, other].sort();
  assert.ok(judgeSentoMarket({ ...p, stock_token: other, currency0: o0, currency1: o1 }, rc, "0x6080").some((x) => x.verdict === "REJECTED" && /TokenLaunched/.test(x.claim)));
  assert.ok(judgeSentoMarket({ ...p, launch_supply_raw: "1" }, rc, "0x6080").some((x) => x.verdict === "REJECTED" && /mint/.test(x.claim)));
  assert.ok(judgeSentoMarket({ ...p, stock_ok: false }, rc, "0x6080").some((x) => x.verdict === "REJECTED"));
  assert.ok(judgeSentoMarket(p, { logs: [] }, "0x6080").some((x) => x.verdict === "REJECTED"));
  assert.ok(judgeSentoMarket(p, null, null).some((x) => x.verdict === "UNSURE"));
});

test("sento verifier: the launch's own arrays are read without the indexer's word positions; two quotes or a partial weight is REJECTED", () => {
  const arr = launchArrays(launchLog.data);
  assert.deepEqual(arr.quotes, [[STOCK]]);
  assert.deepEqual(arr.weights, [[10_000n]]);
  const [c0, c1] = [TOKEN, STOCK].sort();
  const p = { pool_ref: "0x" + TOKEN.slice(2).padStart(64, "0"), community_token: TOKEN, stock_token: STOCK, currency0: c0, currency1: c1, launch_supply_raw: (10n ** 27n).toString(), launch_tx: rc.transactionHash, stock_ok: true };
  const ws = launchLog.data.slice(2).match(/.{64}/g) as string[];
  const withData = (d: string[]) => ({ ...rc, logs: rc.logs.map((l: any) => (l === launchLog ? { ...l, data: "0x" + d.join("") } : l)) });
  const half = [...ws]; half[13] = hw(5000n);
  assert.ok(judgeSentoMarket(p, withData(half), "0x6080").some((x) => x.verdict === "REJECTED" && /only quote/.test(x.claim)));
  // a second quote that is also a stock (not just any 0xb2… word) is refused
  const two = [...ws]; two[10] = hw(2n); two[5] = hw(0x1a0n); two.splice(12, 0, "0".repeat(24) + "b20000000000000000000078ee7ce2fe4908108c");
  assert.deepEqual(launchArrays("0x" + two.join("")).quotes, [[STOCK, "0xb20000000000000000000078ee7ce2fe4908108c"]]);
  assert.ok(judgeSentoMarket(p, withData(two), "0x6080").some((x) => x.verdict === "REJECTED" && /only quote/.test(x.claim)));
});

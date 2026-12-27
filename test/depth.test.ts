// 2% buy depth for concentrated-liquidity pools (tick walk, 27 Dec 2026).
// The old estimate held the current tick's liquidity constant over the move and was wrong in both directions
// (KOc ~$490 shown vs ~$38.8k real; NVDAc ~$2.1M shown vs ~$268k real). These tests pin the exact walk against real
// pool state captured from Base (test/fixtures/depth-pools.json) and against a second, independent float implementation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Q96, bitmapWords, compress, isqrt, sqrtAtTick, ticksInWord, ticksToCross, walk2pct } from "../src/api/tickWalk.ts";

const fx = JSON.parse(readFileSync(new URL("./fixtures/depth-pools.json", import.meta.url), "utf8"));
const load = (sym: string) => {
  const p = fx.pools[sym];
  return { sqrtP: BigInt(p.sqrtP), tick: p.tick as number, liquidity: BigInt(p.liquidity), stockIsToken0: p.stockIsToken0 as boolean, initialized: p.initialized as number[], liquidityNet: new Map(Object.entries(p.liquidityNet).map(([t, v]) => [Number(t), BigInt(v as string)])) };
};

/** Second implementation (floats, price space, written separately): USDC needed to raise the stock price by 2%. */
function floatWalk(o: ReturnType<typeof load>): number {
  const s0 = Number(o.sqrtP) / 2 ** 96;
  const target = o.stockIsToken0 ? s0 * Math.sqrt(1.02) : s0 / Math.sqrt(1.02);
  let L = Number(o.liquidity), s = s0, cost = 0;
  const order = [...o.liquidityNet.keys()].sort((a, b) => (o.stockIsToken0 ? a - b : b - a));
  for (const t of order) {
    const st = Math.pow(1.0001, t / 2);
    if (o.stockIsToken0 ? st >= target : st <= target) break;
    cost += o.stockIsToken0 ? L * (st - s) : L * (1 / st - 1 / s);
    s = st;
    L += (o.stockIsToken0 ? 1 : -1) * Number(o.liquidityNet.get(t));
  }
  cost += o.stockIsToken0 ? L * (target - s) : L * (1 / target - 1 / s);
  return cost;
}

test("TickMath: exact sqrt prices at known ticks", () => {
  assert.equal(sqrtAtTick(0), Q96);
  assert.equal(sqrtAtTick(-887272), 4295128739n);
  assert.equal(sqrtAtTick(887272), 1461446703485210103287273052203988822378723970342n);
  assert.ok(Math.abs(Number(sqrtAtTick(560)) / 2 ** 96 - Math.pow(1.0001, 280)) < 1e-12);
  assert.throws(() => sqrtAtTick(887273));
});

test("isqrt is floor(sqrt(n)) for small and 320-bit values", () => {
  for (const n of [0n, 1n, 2n, 3n, 4n, 15n, 16n, 17n, 10n ** 40n, (2n ** 160n) ** 2n * 102n / 100n]) {
    const r = isqrt(n);
    assert.ok(r * r <= n && (r + 1n) * (r + 1n) > n, String(n));
  }
});

test("tick bitmap helpers: compression floors negative ticks; words cover the buy side; decoding", () => {
  assert.equal(compress(-5, 10), -1);
  assert.equal(compress(5, 10), 0);
  assert.deepEqual(bitmapWords(560, 10, false), [0]);
  assert.deepEqual(bitmapWords(-3507, 10, false), [-2]);
  assert.deepEqual(bitmapWords(2500, 10, true), [0, 1], "a range that crosses a word boundary reads both words");
  assert.deepEqual(ticksInWord(-1, (1n << 255n) | 1n, 10), [-2560, -10]);
  assert.deepEqual(ticksToCross(560, [450, 460, 550, 560, 570, 300], false), [560, 550, 460, 450], "selling quote in: ticks at or below, nearest first, within 200");
  assert.deepEqual(ticksToCross(560, [450, 560, 570, 760, 770], true), [570, 760]);
});

test("with no initialized tick in range the walk equals the constant-liquidity closed form", () => {
  const L = 10n ** 18n, sqrtP = Q96;
  const r0 = walk2pct({ sqrtP, tick: 0, liquidity: L, stockIsToken0: true, initialized: [], liquidityNet: new Map() })!;
  assert.ok(Math.abs(Number(r0.quoteIn) / 1e18 - (Math.sqrt(1.02) - 1)) < 1e-9);
  const r1 = walk2pct({ sqrtP, tick: 0, liquidity: L, stockIsToken0: false, initialized: [], liquidityNet: new Map() })!;
  assert.ok(Math.abs(Number(r1.quoteIn) / 1e18 - (Math.sqrt(1.02) - 1)) < 1e-9);
});

test("KOc main pool (real state): ~$38.8k for +2%, not $490; matches the independent implementation", () => {
  const o = load("KOc");
  const r = walk2pct(o)!;
  const usd = Number(r.quoteIn) / 1e6; // quote is USDC (token0, 6 decimals)
  assert.ok(usd > 30_000 && usd < 50_000, String(usd));
  assert.ok(Math.abs(usd / (floatWalk(o) / 1e6) - 1) < 1e-6, `${usd} vs ${floatWalk(o) / 1e6}`);
  assert.ok(r.crossed >= 1, "the walk crossed real ticks");
  // the old constant-liquidity estimate at the same state was ~80x lower
  const old = (Number(o.liquidity) * (Math.sqrt(1.02) - 1)) / (Number(o.sqrtP) / 2 ** 96) / 1e6;
  assert.ok(old < 1_000 && usd / old > 30, String(old));
});

test("NVDAc main pool (real state): far below the old ~$2.1M; matches the independent implementation", () => {
  const o = load("NVDAc");
  const usd = Number(walk2pct(o)!.quoteIn) / 1e6;
  assert.ok(usd > 100_000 && usd < 600_000, String(usd));
  assert.ok(Math.abs(usd / (floatWalk(o) / 1e6) - 1) < 1e-6);
  const old = (Number(o.liquidity) * (Math.sqrt(1.02) - 1)) / (Number(o.sqrtP) / 2 ** 96) / 1e6;
  assert.ok(old / usd > 3, `old ${old} vs walked ${usd}: the old figure overstated depth`);
});

test("fails closed: a missing liquidityNet or negative liquidity gives no depth, never a guess", () => {
  const o = load("KOc");
  const missing = new Map(o.liquidityNet);
  missing.delete(550);
  assert.equal(walk2pct({ ...o, liquidityNet: missing }), null);
  assert.equal(walk2pct({ ...o, liquidityNet: new Map([...o.liquidityNet].map(([t]) => [t, 10n ** 30n])) }), null, "liquidity would go negative");
  assert.equal(walk2pct({ ...o, sqrtP: 0n }), null);
});

test("Asset Check liquidity evidence: labelled main-pool depth, and only the reasons that are true", async () => {
  const { liquidityEvidence } = await import("../src/api/assetCheck.ts");
  const deep = liquidityEvidence({ depth_2pct_usd: 38833.4, pool: "0xp", depth_method: "tick_walk", thin_market: false, single_pool: false, corroborated: true, depth_capped_by_balance: false });
  assert.equal(deep.depth_2pct_usd, 38833);
  assert.equal(deep.depth_scope, "main_pool");
  assert.deepEqual(deep.context, [], "no reasons are invented for a deep, corroborated pool");
  assert.match(deep.excluded_by_design, /hooked launch pools/);
  const thin = liquidityEvidence({ depth_2pct_usd: 400, pool: "0xp", depth_method: "tick_walk", thin_market: true, single_pool: true, corroborated: false, depth_capped_by_balance: true });
  assert.deepEqual(thin.context.length, 4);
  assert.ok(thin.context.some((x: string) => /capped by the stock/.test(x)));
});

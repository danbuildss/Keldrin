// Exact 2% buy-side depth for concentrated-liquidity pools (Uniswap v3, Aerodrome Slipstream, plain Uniswap v4).
//
// Why (27 Dec 2026): the old estimate assumed the liquidity of the CURRENT tick stays constant over a 2% move. In these
// pools liquidity changes at every initialized tick, so the estimate was off in both directions (KOc ~80x too low,
// NVDAc ~8x too high, re-checked onchain). This module walks the real initialized ticks between the current price and
// the +2% price, with the same integer maths as the pools themselves (TickMath, SqrtPriceMath), and returns the quote
// needed to push the stock's price up 2% inside ONE pool, plus the stock that leaves the pool. Swap fees are not
// included (the number is what moves the price, not what a trader pays on top). Pure functions, no RPC.

export const Q96 = 2n ** 96n;
const MIN_TICK = -887272;
const MAX_TICK = 887272;
/** Ticks covered by a 2% move: ln(1.02)/ln(1.0001) = 198.03, rounded up with a margin. */
export const TICKS_2PCT = 200;

/** Uniswap v3 TickMath.getSqrtRatioAtTick (exact, Q64.96). */
export function sqrtAtTick(tick: number): bigint {
  if (!Number.isInteger(tick) || tick < MIN_TICK || tick > MAX_TICK) throw new Error("tick out of range");
  const a = BigInt(Math.abs(tick));
  let r = (a & 0x1n) !== 0n ? 0xfffcb933bd6fad37aa2d162d1a594001n : 0x100000000000000000000000000000000n;
  const M: [bigint, bigint][] = [
    [0x2n, 0xfff97272373d413259a46990580e213an], [0x4n, 0xfff2e50f5f656932ef12357cf3c7fdccn], [0x8n, 0xffe5caca7e10e4e61c3624eaa0941cd0n],
    [0x10n, 0xffcb9843d60f6159c9db58835c926644n], [0x20n, 0xff973b41fa98c081472e6896dfb254c0n], [0x40n, 0xff2ea16466c96a3843ec78b326b52861n],
    [0x80n, 0xfe5dee046a99a2a811c461f1969c3053n], [0x100n, 0xfcbe86c7900a88aedcffc83b479aa3a4n], [0x200n, 0xf987a7253ac413176f2b074cf7815e54n],
    [0x400n, 0xf3392b0822b70005940c7a398e4b70f3n], [0x800n, 0xe7159475a2c29b7443b29c7fa6e889d9n], [0x1000n, 0xd097f3bdfd2022b8845ad8f792aa5825n],
    [0x2000n, 0xa9f746462d870fdf8a65dc1f90e061e5n], [0x4000n, 0x70d869a156d2a1b890bb3df62baf32f7n], [0x8000n, 0x31be135f97d08fd981231505542fcfa6n],
    [0x10000n, 0x9aa508b5b7a84e1c677de54f3e99bc9n], [0x20000n, 0x5d6af8dedb81196699c329225ee604n], [0x40000n, 0x2216e584f5fa1ea926041bedfe98n],
    [0x80000n, 0x48a170391f7dc42444e8fa2n],
  ];
  for (const [bit, mul] of M) if ((a & bit) !== 0n) r = (r * mul) >> 128n;
  if (tick > 0) r = ((1n << 256n) - 1n) / r;
  return (r >> 32n) + (r % (1n << 32n) === 0n ? 0n : 1n);
}

export function isqrt(n: bigint): bigint {
  if (n < 0n) throw new Error("negative");
  if (n < 2n) return n;
  // Newton's method from a power of two above the root: decreases monotonically to floor(sqrt(n))
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2) + 1);
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}

/** floor(tick / spacing), as the pools compress ticks. */
export const compress = (tick: number, spacing: number) => Math.floor(tick / spacing);
/** tickBitmap word positions to read so that every initialized tick on the buy side within 2% is seen. */
export function bitmapWords(tick: number, spacing: number, stockIsToken0: boolean): number[] {
  const [lo, hi] = stockIsToken0 ? [tick, tick + TICKS_2PCT] : [tick - TICKS_2PCT, tick];
  const w0 = compress(lo, spacing) >> 8;
  const w1 = compress(hi, spacing) >> 8;
  const out: number[] = [];
  for (let w = w0; w <= w1; w++) out.push(w);
  return out;
}
/** Initialized ticks encoded in one tickBitmap word. */
export function ticksInWord(word: number, bits: bigint, spacing: number): number[] {
  const out: number[] = [];
  for (let b = 0; b < 256; b++) if ((bits >> BigInt(b)) & 1n) out.push((word * 256 + b) * spacing);
  return out;
}
/** The initialized ticks the walk will cross (buy side, within 2%), in crossing order. */
export function ticksToCross(tick: number, initialized: number[], stockIsToken0: boolean): number[] {
  return stockIsToken0
    ? initialized.filter((t) => t > tick && t <= tick + TICKS_2PCT).sort((a, b) => a - b)
    : initialized.filter((t) => t <= tick && t >= tick - TICKS_2PCT).sort((a, b) => b - a);
}

const divUp = (a: bigint, b: bigint) => (a + b - 1n) / b;

/**
 * Walk the buy side of a pool from its current price to +2% in the stock's price.
 * - stock is token0: the quote (token1) goes in, sqrtP rises; crossing tick t upward adds liquidityNet(t).
 * - stock is token1: the quote (token0) goes in, sqrtP falls; crossing tick t downward subtracts liquidityNet(t).
 * `liquidityNet` must hold every initialized tick returned by ticksToCross (a missing one means the walk cannot be
 * trusted: the caller fails closed). Returns raw quote in and raw stock out.
 */
export function walk2pct(o: { sqrtP: bigint; tick: number; liquidity: bigint; stockIsToken0: boolean; initialized: number[]; liquidityNet: Map<number, bigint> }): { quoteIn: bigint; stockOut: bigint; crossed: number } | null {
  const { sqrtP, stockIsToken0 } = o;
  if (sqrtP === 0n) return null;
  const target = stockIsToken0 ? isqrt((sqrtP * sqrtP * 102n) / 100n) : isqrt((sqrtP * sqrtP * 100n) / 102n);
  let L = o.liquidity, sq = sqrtP, quoteIn = 0n, stockOut = 0n, crossed = 0;
  const step = (to: bigint) => {
    if (L > 0n) {
      if (stockIsToken0) {
        quoteIn += divUp(L * (to - sq), Q96);
        stockOut += (L * Q96 * (to - sq)) / (sq * to);
      } else {
        quoteIn += divUp(L * Q96 * (sq - to), sq * to);
        stockOut += (L * (sq - to)) / Q96;
      }
    }
    sq = to;
  };
  for (const t of ticksToCross(o.tick, o.initialized, stockIsToken0)) {
    const at = sqrtAtTick(t);
    if (stockIsToken0 ? at >= target : at <= target) break;
    const net = o.liquidityNet.get(t);
    if (net === undefined) return null;
    step(at);
    L = stockIsToken0 ? L + net : L - net;
    if (L < 0n) return null; // inconsistent tick data: never guess
    crossed++;
  }
  step(target);
  return { quoteIn, stockOut, crossed };
}

import type { DiscoveredLaunch, PlatformAdapter, RawLog } from "./types.ts";

// BaseStonk launches on Base (founder-approved 2026-11-30; docs/research/BASESTONK.md). BaseStonk's public docs
// (docs.basestonk.io/integration/contracts.md, /integration/onchain.md) list every launcher that has launched on Base;
// each launcher's hook() was read on chain on 2026-11-30 and matched the documented hook (11 of 11).
//   - A launch = one transaction: the launcher emits AdvancedLaunched(token indexed, creator indexed, poolId indexed, …)
//     with the pair token in the first data word, and the canonical Uniswap v4 PoolManager emits Initialize for the
//     pool (currencies = token and pair, hooks = the launcher's hook).
//   - Two event shapes: split tax (V6, V7, B20 V6B) and single tax (V2–V5C, B20 V1). Match on the launcher address as
//     well as the topic (other projects emit launch events with similar names).
//   - `creator` is a launch parameter chosen by the caller; Stock ID credits a launch only to the wallet that sent it
//     (platform_launch_starters).
//   - Launches are read from the chain only. BaseStonk's API (api.basestonk.io) was used to reconcile counts (2026-11-30:
//     933 of 934 in common, 0 field differences), never as a source of record.
//   - Retired launchers still work on chain and BaseStonk does not list launches made through them after retirement;
//     keldrin records them (they are launches through BaseStonk's contracts) and marks them `after_retirement`.
//   - B20-mode launches get 0xB2000000… addresses like Coinbase stocks. The prefix is never evidence of a stock: the
//     pair must be in keldrin's verified registry (ctx.stocks).

export const BASESTONK = {
  poolManager: "0x498581ff718922c3f8e6a244956af099b2652b2b",
  stateView: "0xa3c0c9b65bad0b08107aa264b0f3db444b867a71",
  firstLaunchBlock: 50_069_724n, // first listed BaseStonk launch on Base (contract reference, 2026-11-30)
} as const;

/** Every BaseStonk launcher on Base with its hook (bound both ways; hook() read on chain 2026-11-30). */
export const BASESTONK_LAUNCHERS: { name: string; launcher: string; hook: string; retiredAt: bigint | null }[] = [
  { name: "V7", launcher: "0x4bc0e8c2caab145612956652a5668864ffcc7af7", hook: "0x5c999109609f9f857f4d58240ccb12bf219ee044", retiredAt: null },
  { name: "B20 V6B", launcher: "0xeb743e4d89fbe31f5145ebc189a19e1b71de4e3b", hook: "0x3e6b46810b1fd5085086fd1417e8adb02f34a044", retiredAt: null },
  { name: "V6", launcher: "0x80459e17ec8269f058152169e58022a70ed9f1fa", hook: "0x7c672f3850afadcb8f83478e0a2a90d109fa6044", retiredAt: 52_134_295n },
  { name: "V5C", launcher: "0xae31b51460da9c7cbf906cbaf39ba55e47c3de42", hook: "0x201c4916c085032fb49f0b778efa98df23672044", retiredAt: 50_637_277n },
  { name: "V5B", launcher: "0x1b6cec29f67f17e484363bb9343d3f38c6a1003e", hook: "0x1d118173e0d717d70746adfe730bd4b89d2de044", retiredAt: 50_506_618n },
  { name: "V5", launcher: "0xf505085d8db742fc0053897ac7b9b1fa6b64d3eb", hook: "0xba83ee6969d09ceb8a4827c3ed77413c75392044", retiredAt: 50_494_846n },
  { name: "V4", launcher: "0x5263e7264c817909893aa9a00dc2f4b433040fc1", hook: "0xbeff407b7062e2fe15928960a58aec93b0c76044", retiredAt: 50_422_545n },
  { name: "V3", launcher: "0xde15bf7592970e2458239a308cdf727e8780c62a", hook: "0xe6b2b3e59d5df7827eb0a7915675db66ab12a044", retiredAt: 50_274_001n },
  { name: "V2", launcher: "0x74655f443d25c5d401a582c68dea02acd170e12f", hook: "0x03d2434d5a9ab7fb46bd3c7956a7c62e0cd46044", retiredAt: 50_166_000n },
  { name: "B20 V6", launcher: "0x445f7d3533f956fe25eaf55ebadf3d2ade153151", hook: "0xaa4025e5667719db2ceaa0c1ed8801ce7bdfa044", retiredAt: 51_697_076n },
  { name: "B20 V1", launcher: "0x7dea3db7988f0c70e6d51920bae8cafbe943e6d5", hook: "0x805975d27518e3e23c4838802d9dda7302dca044", retiredAt: 50_640_490n },
];

export const BASESTONK_TOPICS = {
  launchedSplit: "0x370377cb17f063e0544347d821ef4fb78fb513351700977cb06c7e63715d1ef0", // V6, V7, B20 V6B: buyTaxBps, sellTaxBps
  launchedSingle: "0x508e31622f2b7886bd54a544c43d38ad441276dd8b24f0fb37e7c793869f6997", // V2–V5C, B20 V1: taxBps
  initialize: "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438",
  swap: "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f",
  transfer: "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
} as const;

const word = (data: string, i: number) => BigInt("0x" + (data.slice(2 + i * 64, 2 + (i + 1) * 64) || "0"));
const addrWord = (data: string, i: number) => "0x" + data.slice(2 + i * 64 + 24, 2 + (i + 1) * 64).toLowerCase();
const addrOf = (t: string) => "0x" + t.slice(-40).toLowerCase();
const int256 = (u: bigint) => (u >= 1n << 255n ? u - (1n << 256n) : u);
const ZERO_TOPIC = "0x" + "0".repeat(64);
const byLauncher = new Map(BASESTONK_LAUNCHERS.map((l) => [l.launcher, l]));

export type BsLaunch = { launcher: string; generation: string; token: string; creator: string; pool: string; pair: string; sqrtPriceX96: bigint; buyTaxBps: number; sellTaxBps: number; burnBps: number; liquidityBps: number; shape: "split" | "single"; block: bigint; tx: string; index: number };

/** Pure: a BaseStonk launch log (from a pinned launcher, either shape) → its fields; null for anything else. */
export function decodeBsLaunch(l: RawLog): BsLaunch | null {
  const L = byLauncher.get(l.address.toLowerCase());
  const t0 = l.topics[0];
  if (!L || l.topics.length < 4 || (t0 !== BASESTONK_TOPICS.launchedSplit && t0 !== BASESTONK_TOPICS.launchedSingle)) return null;
  const split = t0 === BASESTONK_TOPICS.launchedSplit;
  if (l.data.length < 2 + 64 * (split ? 6 : 5)) return null;
  const tax = Number(word(l.data, 2));
  return {
    launcher: L.launcher, generation: L.name, token: addrOf(l.topics[1]), creator: addrOf(l.topics[2]), pool: l.topics[3].toLowerCase(), pair: addrWord(l.data, 0),
    sqrtPriceX96: word(l.data, 1), buyTaxBps: tax, sellTaxBps: split ? Number(word(l.data, 3)) : tax,
    burnBps: Number(word(l.data, split ? 4 : 3)), liquidityBps: Number(word(l.data, split ? 5 : 4)), shape: split ? "split" : "single",
    block: BigInt(l.blockNumber), tx: l.transactionHash.toLowerCase(), index: Number(BigInt(l.logIndex)),
  };
}

/** Pure: complete a launch from its receipt logs; throws a reason when the receipt does not show the documented pool. */
export function completeBsLaunch(c: BsLaunch, logs: RawLog[]): { currency0: string; currency1: string; fee: number; tick_spacing: number; hooks: string; supply_raw: bigint } {
  const L = byLauncher.get(c.launcher)!;
  const init = logs.find((l) => l.address.toLowerCase() === BASESTONK.poolManager && l.topics[0] === BASESTONK_TOPICS.initialize && l.topics[1]?.toLowerCase() === c.pool);
  if (!init) throw new Error(`no Uniswap v4 Initialize for pool ${c.pool} in the launch transaction`);
  const currency0 = addrOf(init.topics[2]), currency1 = addrOf(init.topics[3]);
  const pair = [c.token, c.pair].sort();
  if (currency0 !== pair[0] || currency1 !== pair[1]) throw new Error(`pool currencies ${currency0}/${currency1} are not the token and its pair`);
  const hooks = addrWord(init.data, 2);
  if (hooks !== L.hook) throw new Error(`pool hook ${hooks} is not ${L.name}'s hook ${L.hook}`);
  // minted supply: Transfer(from = 0) of the token inside the launch transaction
  const supply_raw = logs.filter((l) => l.address.toLowerCase() === c.token && l.topics[0] === BASESTONK_TOPICS.transfer && l.topics[1] === ZERO_TOPIC).reduce((s, l) => s + word(l.data, 0), 0n);
  if (supply_raw === 0n) throw new Error(`no mint of ${c.token} in the launch transaction`);
  return { currency0, currency1, fee: Number(word(init.data, 0)), tick_spacing: Number(int256(word(init.data, 1))), hooks, supply_raw };
}

export const basestonk: PlatformAdapter = {
  platform: "basestonk",
  version: "launchers",
  label: "BaseStonk",
  chainId: 8453,
  startBlock: BASESTONK.firstLaunchBlock,
  liquidityModel: "basestonk_v4_hook",
  contracts: { pool_manager: BASESTONK.poolManager, state_view: BASESTONK.stateView, ...Object.fromEntries(BASESTONK_LAUNCHERS.flatMap((l) => [[`launcher_${l.name}`, l.launcher], [`hook_${l.name}`, l.hook]])) },
  launchFilter: { address: BASESTONK_LAUNCHERS[0].launcher, topic0: BASESTONK_TOPICS.launchedSplit },
  decodeLaunch: () => null,
  completeLaunch: () => {
    throw new Error("basestonk: launches are found by discover()");
  },

  async discover(ctx) {
    // 1. every launch event from every pinned launcher, both shapes; keep those whose pair is a verified stock
    const cands: BsLaunch[] = [];
    let skipped = 0;
    for (const L of BASESTONK_LAUNCHERS) {
      for (const topic0 of [BASESTONK_TOPICS.launchedSplit, BASESTONK_TOPICS.launchedSingle]) {
        for (const l of await ctx.getLogs({ address: L.launcher, topic0 }, null, ctx.from, ctx.to, null)) {
          const c = decodeBsLaunch(l);
          if (!c) continue;
          if (ctx.stocks.has(c.pair)) cands.push(c); else skipped++;
        }
      }
    }
    // 2. each launch's receipt: the pool's Initialize (currencies and hook) and the token's mint
    const launches: DiscoveredLaunch[] = [];
    const rejected: { pool_ref: string; reason: string }[] = [];
    const times = new Map<bigint, number>();
    for (const c of cands) {
      const rc = (await ctx.rpc("eth_getTransactionReceipt", [c.tx])) as { status?: string; logs: RawLog[] } | null;
      if (!rc) throw new Error(`receipt unavailable for ${c.tx}`); // fail the run rather than drop a launch
      if (rc.status !== undefined && rc.status !== "0x1") { rejected.push({ pool_ref: c.pool, reason: "launch transaction failed" }); continue; }
      let d;
      try { d = completeBsLaunch(c, rc.logs); } catch (e) { rejected.push({ pool_ref: c.pool, reason: String((e as Error).message).slice(0, 200) }); continue; }
      if (!times.has(c.block)) {
        const blk = (await ctx.rpc("eth_getBlockByNumber", ["0x" + c.block.toString(16), false])) as { timestamp: string } | null;
        if (!blk) throw new Error(`block ${c.block} unavailable`);
        times.set(c.block, Number(BigInt(blk.timestamp)));
      }
      const L = byLauncher.get(c.launcher)!;
      launches.push({
        community_token: c.token, quote: c.pair, pool_ref: c.pool, creator: c.creator, supply_raw: d.supply_raw,
        currency0: d.currency0, currency1: d.currency1, fee: d.fee, tick_spacing: d.tick_spacing, hooks: d.hooks,
        launch_block: c.block, launch_tx: c.tx, launch_time: times.get(c.block)!,
        config: { launcher: c.launcher, generation: c.generation, event_shape: c.shape, buy_tax_bps: c.buyTaxBps, sell_tax_bps: c.sellTaxBps, burn_bps: c.burnBps, liquidity_bps: c.liquidityBps, sqrt_price_x96: c.sqrtPriceX96.toString(), after_retirement: L.retiredAt !== null && c.block >= L.retiredAt },
        source: `${c.launcher} AdvancedLaunched log ${c.tx}#${c.index}; Initialize and mint in the same receipt`,
      });
    }
    return { launches, skipped, rejected };
  },

  swapFilter: { address: BASESTONK.poolManager, topic0: BASESTONK_TOPICS.swap },
  decodeSwap(log) {
    return { pool_ref: log.topics[1].toLowerCase(), sender: addrOf(log.topics[2]), amount0: int256(word(log.data, 0)), amount1: int256(word(log.data, 1)) };
  },
  // the hooks' FeeTaken events are not indexed yet: volume is served gross (the tax is inside the swap), like Bankr
  feeFilter: null,
  decodeFee: () => {
    throw new Error("basestonk: no fee events are indexed");
  },
};

import type { DiscoveredLaunch, PlatformAdapter, RawLog } from "./types.ts";

// o1 Exchange Launchpad on Base (founder-approved 2026-12-01; docs/research/LAUNCHPADS.md). o1's own docs
// (docs.o1.exchange/launchpad/reference/production-contracts and the machine-readable launch-contract-suites.json, last
// updated 2026-11-10) list every Base launch suite, current and historical, each a factory with its Uniswap v4 hook.
// "Historical factories are not selected for new creation, but tokens and pools created through them remain valid o1
// Launchpad markets. Indexers must retain the original identities."
//   - A launch = one transaction: the suite's factory emits Launched(token indexed, poolId indexed, creator indexed,
//     quote, supply, tickSpacing) and the canonical PoolManager emits Initialize for that pool (currencies = token and
//     quote, hooks = the suite's hook). The same Launched topic was read on chain from all six suites below (2026-12-01).
//   - Suites left out: the $O suite (wsto-burn-v1) pairs only with wstO, never a stock; the two oldest Standard suites
//     (block-v1, timestamp-v2) have no stock-paired pool on chain (PoolManager Initialize scan, 2026-12-01).
//   - `creator` is a launch parameter; Stock ID credits a launch only to the wallet that sent it (platform_launch_starters).
//   - Swaps run through the shared PoolManager. Each suite's hook emits Trade(poolId indexed, executor indexed,
//     referrer indexed, quoteCurrency, quoteFeeAmount, comment) right after the swap (topic 0x94828ef2…, the same event
//     as Clanker's hook). As with Clanker, the Swap logs a buy after the hook's fee and a sell before it: on 8 sampled
//     trades, swap + fee = what the buyer paid and swap − fee = what the seller received (2026-12-04), and on 36 sampled
//     trades over all six suites the Trade followed its swap with the fee in the stock. So net, fee and gross are served.

export const O1 = {
  poolManager: "0x498581ff718922c3f8e6a244956af099b2652b2b",
  stateView: "0xa3c0c9b65bad0b08107aa264b0f3db444b867a71",
  firstBlock: 49_121_014n, // first block of the earliest suite with stock pairs (rwa-timestamp-v3), from o1's suite registry
} as const;

/** o1's Base launch suites that can pair with a stock: factory and hook as o1's suite registry lists them. */
export const O1_SUITES: { suite: string; factory: string; hook: string; firstBlock: bigint; status: "current" | "historical" }[] = [
  { suite: "base-mainnet-launchpad-v4-minimal", factory: "0x1176122eb77ad6a2339322cda7c4d7ea9bfa63dc", hook: "0x1f91c998e7c2f4b690d75bdbf6502bdcd6e02acc", firstBlock: 50_579_785n, status: "current" },
  { suite: "base-mainnet-tax-token-v2", factory: "0x53c59d8d335681d58f564cf62073fa3c57cf81ee", hook: "0x9c7155d7216454d9d894f792c8b5c564f2c66acc", firstBlock: 51_776_790n, status: "current" },
  { suite: "base-mainnet-pads-20261006", factory: "0xff6ff1dfa6938707db8dd78d7e74999e8177126f", hook: "0xfe97d6f3f59ec48f2953c702e55e0ca199392acc", firstBlock: 52_233_994n, status: "current" },
  { suite: "base-mainnet-rwa-timestamp-v4", factory: "0xff70918ef17a2d74d683a8297813b177bafad1f4", hook: "0x3b2b979df21036cee51b8debb13100e2cb8deacc", firstBlock: 50_137_081n, status: "historical" },
  { suite: "base-mainnet-rwa-timestamp-v3", factory: "0x1de58a6769526a03a504d9d59b8757cd8097dc57", hook: "0xbca7774615c74b7991a111f1c7b2d0efea61aacc", firstBlock: 49_121_014n, status: "historical" },
  { suite: "base-mainnet-tax-token-v1", factory: "0x29cad997f3cf1aa9ca51e12be29c09e3e00f119a", hook: "0x0f519cb7c904063914c9440cba55deebeb0e6acc", firstBlock: 51_657_963n, status: "historical" },
];

export const O1_TOPICS = {
  launched: "0x207384e895174175cc774fe7f7457b37c382f27ebf53d37d5257b862f80eaf9c", // Launched(token, poolId, creator, quote, supply, tickSpacing)
  initialize: "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438",
  swap: "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f",
  trade: "0x94828ef2a4522ef87a2b6e4888550121212246d1a5b67ae9e967ce88210742ea", // hook Trade(poolId, executor, referrer, quoteCurrency, quoteFeeAmount, comment)
} as const;

const word = (data: string, i: number) => BigInt("0x" + (data.slice(2 + i * 64, 2 + (i + 1) * 64) || "0"));
const addrWord = (data: string, i: number) => "0x" + data.slice(2 + i * 64 + 24, 2 + (i + 1) * 64).toLowerCase();
const addrOf = (t: string) => "0x" + t.slice(-40).toLowerCase();
const int256 = (u: bigint) => (u >= 1n << 255n ? u - (1n << 256n) : u);
const bySuiteFactory = new Map(O1_SUITES.map((s) => [s.factory, s]));

export type O1Launch = { suite: string; factory: string; hook: string; token: string; pool: string; creator: string; quote: string; supply: bigint; tickSpacing: number; block: bigint; tx: string; index: number; time: number | null };

/** Pure: an o1 Launched log from a pinned suite factory → its fields; null for anything else. */
export function decodeO1Launch(l: RawLog): O1Launch | null {
  const S = bySuiteFactory.get(l.address.toLowerCase());
  if (!S || l.topics[0] !== O1_TOPICS.launched || l.topics.length < 4 || l.data.length < 2 + 64 * 3) return null;
  return {
    suite: S.suite, factory: S.factory, hook: S.hook, token: addrOf(l.topics[1]), pool: l.topics[2].toLowerCase(), creator: addrOf(l.topics[3]),
    quote: addrWord(l.data, 0), supply: word(l.data, 1), tickSpacing: Number(int256(word(l.data, 2))),
    block: BigInt(l.blockNumber), tx: l.transactionHash.toLowerCase(), index: Number(BigInt(l.logIndex)), time: l.blockTimestamp ? Number(BigInt(l.blockTimestamp)) : null,
  };
}

/** Pure: check a launch against its pool's Initialize; returns the pool key or throws the reason it does not match. */
export function completeO1Launch(c: O1Launch, init: RawLog | undefined): { currency0: string; currency1: string; fee: number; tick_spacing: number; hooks: string } {
  if (!init) throw new Error(`no Uniswap v4 Initialize for pool ${c.pool}`);
  if (init.transactionHash.toLowerCase() !== c.tx) throw new Error(`pool ${c.pool} was initialized in another transaction`);
  const currency0 = addrOf(init.topics[2]), currency1 = addrOf(init.topics[3]);
  const pair = [c.token, c.quote].sort();
  if (currency0 !== pair[0] || currency1 !== pair[1]) throw new Error(`pool currencies ${currency0}/${currency1} are not the token and its quote`);
  const hooks = addrWord(init.data, 2);
  if (hooks !== c.hook) throw new Error(`pool hook ${hooks} is not ${c.suite}'s hook ${c.hook}`);
  const tick_spacing = Number(int256(word(init.data, 1)));
  if (tick_spacing !== c.tickSpacing) throw new Error(`pool tick spacing ${tick_spacing} differs from the launch's ${c.tickSpacing}`);
  return { currency0, currency1, fee: Number(word(init.data, 0)), tick_spacing, hooks };
}

export const o1: PlatformAdapter = {
  platform: "o1",
  version: "launchpad",
  label: "o1 Exchange",
  chainId: 8453,
  startBlock: O1.firstBlock,
  liquidityModel: "o1_v4_permanent",
  contracts: { pool_manager: O1.poolManager, state_view: O1.stateView, ...Object.fromEntries(O1_SUITES.flatMap((s) => [[`factory_${s.suite}`, s.factory], [`hook_${s.suite}`, s.hook]])) },
  launchFilter: { address: O1_SUITES[0].factory, topic0: O1_TOPICS.launched },
  decodeLaunch: () => null,
  completeLaunch: () => {
    throw new Error("o1: launches are found by discover()");
  },

  async discover(ctx) {
    // 1. Launched from every pinned suite factory; keep those whose quote is a verified stock
    const cands: O1Launch[] = [];
    let skipped = 0;
    for (const S of O1_SUITES) {
      const from = ctx.from > S.firstBlock ? ctx.from : S.firstBlock;
      if (from > ctx.to) continue;
      for (const l of await ctx.getLogs({ address: S.factory, topic0: O1_TOPICS.launched }, null, from, ctx.to, null)) {
        const c = decodeO1Launch(l);
        if (!c) continue;
        if (ctx.stocks.has(c.quote)) cands.push(c); else skipped++;
      }
    }
    // 2. each pool's Initialize, by pool id (groups of 100 over the group's block range)
    const inits = new Map<string, RawLog>();
    for (let i = 0; i < cands.length; i += 100) {
      const g = cands.slice(i, i + 100);
      const lo = g.reduce((m, x) => (x.block < m ? x.block : m), g[0].block), hi = g.reduce((m, x) => (x.block > m ? x.block : m), g[0].block);
      for (const l of await ctx.getLogs({ address: O1.poolManager, topic0: O1_TOPICS.initialize }, g.map((x) => x.pool), lo, hi, null)) inits.set(l.topics[1].toLowerCase(), l);
    }
    const times = new Map<bigint, number>();
    for (const c of cands) if (c.time !== null) times.set(c.block, c.time);
    for (const b of new Set(cands.filter((c) => !times.has(c.block)).map((c) => c.block))) {
      const blk = (await ctx.rpc("eth_getBlockByNumber", ["0x" + b.toString(16), false])) as { timestamp: string } | null;
      if (!blk) throw new Error(`block ${b} unavailable`); // fail the run rather than drop launches
      times.set(b, Number(BigInt(blk.timestamp)));
    }
    const launches: DiscoveredLaunch[] = [];
    const rejected: { pool_ref: string; reason: string }[] = [];
    for (const c of cands) {
      let d;
      try { d = completeO1Launch(c, inits.get(c.pool)); } catch (e) { rejected.push({ pool_ref: c.pool, reason: String((e as Error).message).slice(0, 200) }); continue; }
      launches.push({
        community_token: c.token, quote: c.quote, pool_ref: c.pool, creator: c.creator, supply_raw: c.supply,
        currency0: d.currency0, currency1: d.currency1, fee: d.fee, tick_spacing: d.tick_spacing, hooks: d.hooks,
        launch_block: c.block, launch_tx: c.tx, launch_time: times.get(c.block)!,
        config: { suite: c.suite, factory: c.factory, suite_status: bySuiteFactory.get(c.factory)!.status, dynamic_fee: (d.fee & 0x800000) !== 0 },
        source: `${c.factory} Launched log ${c.tx}#${c.index}; PoolManager Initialize in the same transaction`,
      });
    }
    return { launches, skipped, rejected };
  },

  swapFilter: { address: O1.poolManager, topic0: O1_TOPICS.swap },
  decodeSwap(log) {
    return { pool_ref: log.topics[1].toLowerCase(), sender: addrOf(log.topics[2]), amount0: int256(word(log.data, 0)), amount1: int256(word(log.data, 1)) };
  },
  // each suite's hook logs its fee; core pairs a fee with the nearest earlier swap of the same pool and transaction and
  // keeps it only when it is paid in the pool's stock
  feeFilter: { address: O1_SUITES[0].hook, topic0: O1_TOPICS.trade },
  extraFeeFilters: O1_SUITES.slice(1).map((s) => ({ address: s.hook, topic0: O1_TOPICS.trade })),
  decodeFee(log) {
    if (!O1_SUITES.some((s) => s.hook === log.address.toLowerCase()) || log.topics[0] !== O1_TOPICS.trade) throw new Error(`not an o1 hook Trade log: ${log.address}`);
    return { pool_ref: log.topics[1].toLowerCase(), quote_currency: addrWord(log.data, 0), fee_raw: word(log.data, 1) };
  },
};

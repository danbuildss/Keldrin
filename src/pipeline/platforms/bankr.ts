import { decodeFunctionResult, encodeFunctionData, parseAbi } from "viem";
import type { DiscoverCtx, DiscoveredLaunch, PlatformAdapter, RawLog } from "./types.ts";

// Bankr token launches on Base (Bankr's public docs, BankrBot/skills bankr/references/token-deployment.md: Base launches
// use Doppler, a Uniswap v4 launch protocol with a hook, and may pair with "Coinbase B20 stocks"). Checked on chain
// 2026-11-28 (docs/research/BANKR.md):
//   - Doppler's launch contract ("Airlock") emits Create(asset, numeraire indexed, initializer, poolOrHook) and stores
//     per asset getAssetData(asset) = (numeraire, timelock, governance, liquidityMigrator, poolInitializer, pool,
//     migrationPool, numTokensToSell, totalSupply, integrator).
//   - Launches whose integrator is BANKR_INTEGRATOR are Bankr's: Bankr's own public API
//     (GET api.bankr.bot/token-launches/{token}/vesting) answered for 6 of 6 such launches and returned 404 for 17 of 17
//     launches of other integrators on the same rails.
//   - The stock is the numeraire (pair). The pool prices the community token in the stock, never the stock itself.
//   - Volume semantics: on buys the trader pays exactly the logged stock amount (Bankr's hook takes its fee in the
//     token); on sells the pool releases the logged amount and the hook keeps a fee in stock before the trader receives
//     the rest. That fee is not emitted as a plain number, so for Bankr keldrin serves gross stock volume only.

export const BANKR = {
  airlock: "0x660eaaedebc968f8f3694354fa8ec0b4c5ba8d12",
  integrator: "0xf60633d02690e2a15a54ab919925f3d038df163e",
  poolManager: "0x498581ff718922c3f8e6a244956af099b2652b2b",
  stateView: "0xa3c0c9b65bad0b08107aa264b0f3db444b867a71",
  multicall3: "0xca11bde05977b3631167028862be2a173976ca11",
  firstStockLaunchBlock: 49_466_539n, // first Doppler Create with a Coinbase stock as numeraire
} as const;

export const BANKR_TOPICS = {
  create: "0x68ff1cfcdcf76864161555fc0de1878d8f83ec6949bf351df74d8a4a1a2679ab", // Create(address,address,address,address)
  initialize: "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438",
  swap: "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f",
} as const;
export const GET_ASSET_DATA = "0x1652e7b7"; // getAssetData(address)

const MULTICALL = parseAbi(["function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[])"]);
const word = (data: string, i: number) => BigInt("0x" + (data.slice(2 + i * 64, 2 + (i + 1) * 64) || "0"));
const addrWord = (data: string, i: number) => "0x" + data.slice(2 + i * 64 + 24, 2 + (i + 1) * 64).toLowerCase();
const addrOf = (t: string) => "0x" + t.slice(-40).toLowerCase();
const int256 = (u: bigint) => (u >= 1n << 255n ? u - (1n << 256n) : u);
const pad32 = (a: string) => "0x" + a.toLowerCase().replace(/^0x/, "").padStart(64, "0");

export type AssetData = { numeraire: string; liquidityMigrator: string; poolInitializer: string; pool: string; migrationPool: string; numTokensToSell: bigint; totalSupply: bigint; integrator: string };
export function decodeAssetData(ret: string): AssetData | null {
  if (!ret || ret.length < 2 + 64 * 10) return null;
  return { numeraire: addrWord(ret, 0), liquidityMigrator: addrWord(ret, 3), poolInitializer: addrWord(ret, 4), pool: addrWord(ret, 5), migrationPool: addrWord(ret, 6), numTokensToSell: word(ret, 7), totalSupply: word(ret, 8), integrator: addrWord(ret, 9) };
}

/** getAssetData for many assets through Multicall3, at one block. */
async function assetDataMany(rpc: DiscoverCtx["rpc"], assets: string[], block: bigint): Promise<(AssetData | null)[]> {
  const out: (AssetData | null)[] = [];
  for (let i = 0; i < assets.length; i += 200) {
    const chunk = assets.slice(i, i + 200);
    const data = encodeFunctionData({ abi: MULTICALL, functionName: "aggregate3", args: [chunk.map((a) => ({ target: BANKR.airlock as `0x${string}`, allowFailure: true, callData: (GET_ASSET_DATA + a.slice(2).toLowerCase().padStart(64, "0")) as `0x${string}` }))] });
    const raw = await rpc("eth_call", [{ to: BANKR.multicall3, data }, "0x" + block.toString(16)]);
    const res = decodeFunctionResult({ abi: MULTICALL, functionName: "aggregate3", data: raw }) as readonly { success: boolean; returnData: string }[];
    for (const r of res) out.push(r.success ? decodeAssetData(r.returnData) : null);
  }
  return out;
}

/** Pure: Doppler Create log → candidate launch. */
export function decodeCreate(l: RawLog): { asset: string; numeraire: string; initializer: string; block: bigint; tx: string; time: number | null; index: number } | null {
  if (l.address.toLowerCase() !== BANKR.airlock || l.topics[0] !== BANKR_TOPICS.create || l.topics.length < 2) return null;
  return { asset: addrWord(l.data, 0), numeraire: addrOf(l.topics[1]), initializer: addrWord(l.data, 1), block: BigInt(l.blockNumber), tx: l.transactionHash.toLowerCase(), time: l.blockTimestamp ? Number(BigInt(l.blockTimestamp)) : null, index: Number(BigInt(l.logIndex)) };
}

/** One app that launches on Doppler's shared rails, identified by the integrator its launches record. */
export type DopplerIntegrator = { platform: string; label: string; integrator: string; attribution: string };

export const BANKR_DOPPLER: DopplerIntegrator = { platform: "bankr", label: "Bankr", integrator: BANKR.integrator, attribution: "Doppler integrator = Bankr (confirmed 2026-11-28 against Bankr's public launch API)" };
// Feel.cash (docs.feel.cash/developers-and-integrators/contracts, read 2026-12-01): "Feel.cash launches through Doppler's
// Airlock contracts"; production integrator 0x3879…6699 on Base. Its docs warn that test or pre-rebrand records can carry
// the same combination; on 2026-12-01 an 80-launch spread sample of the stock-paired ones all returned
// officialFeelLaunch: true with the same integrator and creation transaction in Feel.cash's public API (docs/research/LAUNCHPADS.md).
export const FEELCASH_DOPPLER: DopplerIntegrator = { platform: "feelcash", label: "Feel.cash", integrator: "0x3879b1ee8389ffefb7afd51b1bafb9faf23d6699", attribution: "Doppler integrator = Feel.cash (Feel.cash's contracts docs; 80 of 80 sampled launches official in its public API, 2026-12-01)" };

/** A Doppler adapter for one integrator: the same rails, a different launch record owner. */
export function dopplerAdapter(app: DopplerIntegrator): PlatformAdapter { return {
  platform: app.platform,
  version: "doppler",
  label: app.label,
  chainId: 8453,
  startBlock: BANKR.firstStockLaunchBlock,
  liquidityModel: "doppler_v4_hook",
  contracts: { airlock: BANKR.airlock, [`${app.platform}_integrator`]: app.integrator, pool_manager: BANKR.poolManager, state_view: BANKR.stateView },
  launchFilter: { address: BANKR.airlock, topic0: BANKR_TOPICS.create },
  decodeLaunch: () => null,
  completeLaunch: () => {
    throw new Error(`${app.platform}: launches are found by discover()`);
  },

  async discover(ctx) {
    // 1. Doppler launches whose numeraire (pair) is a verified stock
    const stockTopics = [...ctx.stocks].map(pad32);
    const creates: NonNullable<ReturnType<typeof decodeCreate>>[] = [];
    for (let i = 0; i < stockTopics.length; i += 100) {
      for (const l of await ctx.getLogs({ address: BANKR.airlock, topic0: BANKR_TOPICS.create }, stockTopics.slice(i, i + 100), ctx.from, ctx.to, null)) {
        const c = decodeCreate(l);
        if (c && ctx.stocks.has(c.numeraire)) creates.push(c);
      }
    }
    if (!creates.length) return { launches: [], skipped: 0 };
    // 2. keep this app's: the launch contract's own record names its integrator, the same numeraire and initializer
    const data = await assetDataMany(ctx.rpc, creates.map((c) => c.asset), ctx.to);
    const mine = creates.map((c, i) => ({ c, d: data[i] })).filter((x) => x.d && x.d.integrator === app.integrator && x.d.numeraire === x.c.numeraire && x.d.poolInitializer === x.c.initializer);
    const skipped = creates.length - mine.length;
    // 3. each launch's pool: the Uniswap v4 Initialize in the same transaction, with the asset and the stock as currencies
    const pools = new Map<string, RawLog>();
    for (let i = 0; i < mine.length; i += 100) {
      const g = mine.slice(i, i + 100);
      const topics = g.map((x) => pad32(x.c.asset));
      const lo = g.reduce((m, x) => (x.c.block < m ? x.c.block : m), g[0].c.block), hi = g.reduce((m, x) => (x.c.block > m ? x.c.block : m), g[0].c.block);
      for (const order of [[BANKR_TOPICS.initialize, null, topics, null], [BANKR_TOPICS.initialize, null, null, topics]] as (string | string[] | null)[][]) {
        for (const l of await ctx.getLogs({ address: BANKR.poolManager, topic0: BANKR_TOPICS.initialize }, null, lo, hi, order)) pools.set(l.transactionHash.toLowerCase() + "|" + addrOf(l.topics[2]) + "|" + addrOf(l.topics[3]), l);
      }
    }
    // block times: from the log when the provider includes them, otherwise from the block itself
    const times = new Map<bigint, number>();
    for (const x of mine) if (x.c.time !== null) times.set(x.c.block, x.c.time);
    for (const b of new Set(mine.filter((x) => !times.has(x.c.block)).map((x) => x.c.block))) {
      const blk = (await ctx.rpc("eth_getBlockByNumber", ["0x" + b.toString(16), false])) as { timestamp: string } | null;
      if (!blk) throw new Error(`block ${b} unavailable`); // fail the run rather than drop launches
      times.set(b, Number(BigInt(blk.timestamp)));
    }
    const launches: DiscoveredLaunch[] = [];
    const rejected: { pool_ref: string; reason: string }[] = [];
    for (const { c, d } of mine) {
      const [c0, c1] = [c.asset, c.numeraire].sort();
      const init = pools.get(c.tx + "|" + c0 + "|" + c1);
      if (!init || addrWord(init.data, 2) !== c.initializer) {
        // recorded, never silently dropped: the verifier's recount must account for every one
        rejected.push({ pool_ref: "asset:" + c.asset, reason: !init ? "no Uniswap v4 Initialize for the asset and stock in the launch transaction" : `pool hook ${addrWord(init.data, 2)} is not the launch's initializer ${c.initializer}` });
        continue;
      }
      c.time = times.get(c.block)!;
      launches.push({
        community_token: c.asset, quote: c.numeraire, pool_ref: init.topics[1].toLowerCase(), creator: "", supply_raw: d!.totalSupply,
        currency0: c0, currency1: c1, fee: Number(word(init.data, 0)), tick_spacing: Number(int256(word(init.data, 1))), hooks: c.initializer,
        launch_block: c.block, launch_tx: c.tx, launch_time: c.time,
        config: { integrator: d!.integrator, pool_initializer: d!.poolInitializer, liquidity_migrator: d!.liquidityMigrator, migration_pool: d!.migrationPool, num_tokens_to_sell_raw: d!.numTokensToSell.toString(), dynamic_fee: (Number(word(init.data, 0)) & 0x800000) !== 0, attribution: app.attribution },
        source: `${BANKR.airlock} Create log ${c.tx}#${c.index}; getAssetData at block ${ctx.to}`,
      });
    }
    return { launches, skipped, rejected };
  },

  swapFilter: { address: BANKR.poolManager, topic0: BANKR_TOPICS.swap },
  decodeSwap(log) {
    return { pool_ref: log.topics[1].toLowerCase(), sender: addrOf(log.topics[2]), amount0: int256(word(log.data, 0)), amount1: int256(word(log.data, 1)) };
  },
  feeFilter: null,
  decodeFee: () => {
    throw new Error(`${app.platform}: no fee events are indexed`);
  },
}; }

export const bankrDoppler = dopplerAdapter(BANKR_DOPPLER);
export const feelcashDoppler = dopplerAdapter(FEELCASH_DOPPLER);

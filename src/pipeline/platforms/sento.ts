import type { DiscoveredLaunch, PlatformAdapter, RawLog } from "./types.ts";

// Sento launches on Base (founder-approved 2026-12-01; docs/research/LAUNCHPADS.md, SENTO.md). Contract addresses were stated by the
// Sento team (Launchpad, Hook, Migrator, FeeDistributor, Router; from block 55,114,700); sento.fun's docs were not
// reachable, so every rule below was read from the chain on 2026-12-01 and checked against token transfers:
//   - A launch = one Launchpad transaction: the token mints its whole supply to the Launchpad and the Launchpad emits
//     TokenLaunched(token indexed, creator indexed, …, address[] quotes, uint256[] weightsBps) (topic 0xc8c4dedf…).
//     All 6,095 launches so far name exactly one quote at 10,000 bps; anything else is rejected, never guessed.
//   - Trading happens on the Launchpad's own bonding curve, not in a Uniswap pool, until a token graduates to a
//     Uniswap v4 pool with Sento's hook. Curve trades are logged by the Launchpad with topic1 = the token, so the
//     market reference (pool_ref) is the token address as a 32-byte word.
//       Buy (0xa32a723e…, token, buyer): quoteIn, tokensOut, fee. The buyer pays quoteIn + fee (Transfer checked).
//       Sell (0xa652120e…, token, seller): tokensIn, quoteOut, fee. The seller receives quoteOut; the curve releases
//       quoteOut + fee (Transfer checked). So net volume and the fee in stock are both exact.
//   - Graduated markets (2 stock-paired v4 pools on Sento's hook as of 2026-11-29) trade in Uniswap v4 afterwards;
//     those post-graduation swaps are NOT indexed yet (stated in the API notes).
//   - `creator` is a launch parameter; Stock ID credits a launch only to the wallet that sent it (platform_launch_starters).

export const SENTO = {
  launchpad: "0x0b23b93e451311c8e827d8f0e62df4a19112d6e0",
  hook: "0xe778b16562835045bf1752b4359c9bb405cfe8cc",
  migrator: "0x42d695e8e98ac164e26fefad9624c1815fd5f9cd",
  feeDistributor: "0x588cbbd7d69821d05aeaf18237c44eea3c7261d5",
  router: "0xaad8a275eaa647eab64727d2c7a435207b58f15d",
  firstBlock: 55_114_700n, // team-stated deployment block
} as const;

export const SENTO_TOPICS = {
  launched: "0xc8c4dedf89bcd492a49e06a9fbb1102fafadfc872d0360428000e9f7e399be84",
  buy: "0xa32a723e0e0ccd1f6b2cda064be2605e2dd5b9ca55dfa9b3568023d9c6363190",
  sell: "0xa652120ec8e6368ca90a17fb3f3ecb0564f2b3aae4d3bf9948ce56ee830e4417",
  transfer: "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
} as const;

const word = (data: string, i: number) => BigInt("0x" + (data.slice(2 + i * 64, 2 + (i + 1) * 64) || "0"));
const addrWord = (data: string, i: number) => "0x" + data.slice(2 + i * 64 + 24, 2 + (i + 1) * 64).toLowerCase();
const addrOf = (t: string) => "0x" + t.slice(-40).toLowerCase();
const pad32 = (a: string) => "0x" + a.toLowerCase().replace(/^0x/, "").padStart(64, "0");
const ZERO_TOPIC = "0x" + "0".repeat(64);
const nwords = (data: string) => Math.floor((data.length - 2) / 64);

export type SentoLaunch = { token: string; creator: string; quote: string; metadataUri: string; block: bigint; tx: string; index: number };

/** Pure: a Sento TokenLaunched log → its fields; null if it is not one; throws if its quote list is not a single 100% quote. */
export function decodeSentoLaunch(l: RawLog): SentoLaunch | null {
  if (l.address.toLowerCase() !== SENTO.launchpad || l.topics[0] !== SENTO_TOPICS.launched || l.topics.length < 3) return null;
  const n = nwords(l.data);
  const at = (i: number) => (i < n ? word(l.data, i) : -1n);
  // head: word 1 = metadata string offset, word 4 = quotes offset, word 5 = weights offset (bytes)
  const sOff = Number(at(1)) / 32, qOff = Number(at(4)) / 32, wOff = Number(at(5)) / 32;
  if (![sOff, qOff, wOff].every((x) => Number.isInteger(x) && x > 0 && x < n)) throw new Error("TokenLaunched layout not recognized");
  const qLen = at(qOff), wLen = at(wOff);
  if (qLen !== 1n || wLen !== 1n) throw new Error(`launch names ${qLen} quote(s) and ${wLen} weight(s); only a single quote is supported`);
  if (at(wOff + 1) !== 10_000n) throw new Error(`quote weight ${at(wOff + 1)} bps, not 10000`);
  const sLen = Number(at(sOff));
  const uri = Buffer.from(l.data.slice(2 + (sOff + 1) * 64, 2 + (sOff + 1) * 64 + sLen * 2), "hex").toString("utf8");
  return { token: addrOf(l.topics[1]), creator: addrOf(l.topics[2]), quote: addrWord(l.data, qOff + 1), metadataUri: uri, block: BigInt(l.blockNumber), tx: l.transactionHash.toLowerCase(), index: Number(BigInt(l.logIndex)) };
}

/** Pure: the token's supply minted to the Launchpad in the launch transaction; throws if there is none. */
export function sentoMintedSupply(c: SentoLaunch, logs: RawLog[]): bigint {
  const s = logs.filter((l) => l.address.toLowerCase() === c.token && l.topics[0] === SENTO_TOPICS.transfer && l.topics[1] === ZERO_TOPIC && addrOf(l.topics[2] ?? ZERO_TOPIC) === SENTO.launchpad).reduce((a, l) => a + word(l.data, 0), 0n);
  if (s === 0n) throw new Error(`no mint of ${c.token} to the Launchpad in the launch transaction`);
  return s;
}

/** Pure: a curve Buy or Sell log → the stock leg (trader's view), token leg and fee in stock. */
export function decodeSentoTrade(l: RawLog): { pool_ref: string; sender: string; stock_delta: bigint; token_delta: bigint; tax_raw: bigint } {
  const pool_ref = l.topics[1].toLowerCase(), sender = addrOf(l.topics[2]);
  if (l.topics[0] === SENTO_TOPICS.buy) {
    // stock into the curve after the fee (the fee is tax_raw; gross = what the buyer paid = net + fee)
    return { pool_ref, sender, stock_delta: -word(l.data, 0), token_delta: word(l.data, 1), tax_raw: word(l.data, 2) };
  }
  if (l.topics[0] === SENTO_TOPICS.sell) {
    // stock released by the curve before the fee (the seller receives quoteOut = gross − fee)
    return { pool_ref, sender, stock_delta: word(l.data, 1) + word(l.data, 2), token_delta: -word(l.data, 0), tax_raw: word(l.data, 2) };
  }
  throw new Error(`not a Sento trade log: ${l.topics[0]}`);
}

export const sento: PlatformAdapter = {
  platform: "sento",
  version: "launchpad",
  label: "Sento",
  chainId: 8453,
  startBlock: SENTO.firstBlock,
  liquidityModel: "sento_bonding_curve",
  protocol: "bonding_curve",
  contracts: { launchpad: SENTO.launchpad, hook: SENTO.hook, migrator: SENTO.migrator, fee_distributor: SENTO.feeDistributor, router: SENTO.router },
  launchFilter: { address: SENTO.launchpad, topic0: SENTO_TOPICS.launched },
  decodeLaunch: () => null,
  completeLaunch: () => {
    throw new Error("sento: launches are found by discover()");
  },

  async discover(ctx) {
    const cands: SentoLaunch[] = [];
    const rejected: { pool_ref: string; reason: string }[] = [];
    let skipped = 0;
    for (const l of await ctx.getLogs({ address: SENTO.launchpad, topic0: SENTO_TOPICS.launched }, null, ctx.from, ctx.to, null)) {
      let c: SentoLaunch | null;
      try { c = decodeSentoLaunch(l); } catch (e) {
        // an unreadable launch is only reported when it could be stock-paired (a stock address anywhere in its data)
        const words = (l.data.slice(2).match(/.{64}/g) ?? []).map((w) => "0x" + w.slice(24));
        if (words.some((w) => ctx.stocks.has(w))) rejected.push({ pool_ref: pad32(l.topics[1] ?? ZERO_TOPIC), reason: String((e as Error).message).slice(0, 200) }); else skipped++;
        continue;
      }
      if (!c) continue;
      if (ctx.stocks.has(c.quote)) cands.push(c); else skipped++;
    }
    const launches: DiscoveredLaunch[] = [];
    const times = new Map<bigint, number>();
    for (const c of cands) {
      const rc = (await ctx.rpc("eth_getTransactionReceipt", [c.tx])) as { status?: string; logs: RawLog[] } | null;
      if (!rc) throw new Error(`receipt unavailable for ${c.tx}`); // fail the run rather than drop a launch
      if (rc.status !== undefined && rc.status !== "0x1") { rejected.push({ pool_ref: pad32(c.token), reason: "launch transaction failed" }); continue; }
      let supply: bigint;
      try { supply = sentoMintedSupply(c, rc.logs); } catch (e) { rejected.push({ pool_ref: pad32(c.token), reason: String((e as Error).message).slice(0, 200) }); continue; }
      if (!times.has(c.block)) {
        const blk = (await ctx.rpc("eth_getBlockByNumber", ["0x" + c.block.toString(16), false])) as { timestamp: string } | null;
        if (!blk) throw new Error(`block ${c.block} unavailable`);
        times.set(c.block, Number(BigInt(blk.timestamp)));
      }
      const [currency0, currency1] = [c.token, c.quote].sort();
      launches.push({
        community_token: c.token, quote: c.quote, pool_ref: pad32(c.token), creator: c.creator, supply_raw: supply,
        // a bonding-curve market, not a Uniswap pool: no pool fee or tick spacing; `hooks` holds the market contract
        currency0, currency1, fee: 0, tick_spacing: 0, hooks: SENTO.launchpad,
        launch_block: c.block, launch_tx: c.tx, launch_time: times.get(c.block)!,
        config: { market: "bonding_curve", market_contract: SENTO.launchpad, metadata_uri: c.metadataUri.slice(0, 200), graduation_hook: SENTO.hook, post_graduation_swaps_indexed: false },
        source: `${SENTO.launchpad} TokenLaunched log ${c.tx}#${c.index}; mint to the Launchpad in the same receipt`,
      });
    }
    return { launches, skipped, rejected };
  },

  swapFilter: { address: SENTO.launchpad, topic0: SENTO_TOPICS.buy },
  extraSwapFilters: [{ address: SENTO.launchpad, topic0: SENTO_TOPICS.sell }],
  taxInSwap: true,
  decodeSwap(log) {
    const t = decodeSentoTrade(log);
    return { pool_ref: t.pool_ref, sender: t.sender, amount0: 0n, amount1: 0n, stock_delta: t.stock_delta, token_delta: t.token_delta, tax_raw: t.tax_raw };
  },
  feeFilter: null,
  decodeFee: () => {
    throw new Error("sento: the fee is read from each trade log");
  },
};

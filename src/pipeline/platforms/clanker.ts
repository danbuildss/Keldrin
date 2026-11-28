import type { PlatformAdapter, RawLog } from "./types.ts";

// Clanker v5 on Base (public docs: github.com/clanker-devco/DOCS references/core-contracts/v5.md; every address and
// event below was checked against chain data on 2026-11-28, docs/research/CLANKER_V5.md). Pools are Uniswap v4 pools
// created by the factory with the v5 hook; the hook takes a buy/sell tax in the quote (pair) token and locks the
// liquidity. In a stock-paired pool the stock is the QUOTE: the pool prices the community token in the stock and
// never gives a price for the stock itself.

export const CLANKER_V5 = {
  factory: "0x572e88d3cd7f23e4241eb6cedd96667271bf09a0",
  hook: "0x5e320ea6278107968c119942e57d876c5f922acc",
  poolManager: "0x498581ff718922c3f8e6a244956af099b2652b2b",
  stateView: "0xa3c0c9b65bad0b08107aa264b0f3db444b867a71",
  deployBlock: 53_331_374n,
} as const;

export const TOPICS = {
  // Launched(address indexed token, bytes32 indexed poolId, address indexed originalCreator, address quoteToken, uint256 launchSupply, int24 tickSpacing)
  launched: "0x207384e895174175cc774fe7f7457b37c382f27ebf53d37d5257b862f80eaf9c",
  // LaunchTaxConfigured(bytes32 indexed poolId, address indexed token, uint256 indexed configVersion, admittedPolicy, taxConfiguration, integratorFeeRecipient, antiSnipeEnabled)
  launchTaxConfigured: "0xca38976cd82d14818c38913aecbfb2384a94f680214aba7ed4d051ecff7c7750",
  // Uniswap v4 PoolManager Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)
  initialize: "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438",
  // Uniswap v4 PoolManager Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)
  swap: "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f",
  // hook Trade(bytes32 indexed poolId, address indexed executor, address indexed referrer, address quoteCurrency, uint256 quoteFeeAmount, bytes32 comment)
  trade: "0x94828ef2a4522ef87a2b6e4888550121212246d1a5b67ae9e967ce88210742ea",
} as const;

const SCALE = 1e8; // Clanker rates and shares: 1e8 = 100%
const word = (data: string, i: number) => BigInt("0x" + data.slice(2 + i * 64, 2 + (i + 1) * 64));
const addrOf = (hex32: string) => "0x" + hex32.slice(-40).toLowerCase();
const addrWord = (data: string, i: number) => "0x" + data.slice(2 + i * 64 + 24, 2 + (i + 1) * 64).toLowerCase();
const int256 = (u: bigint) => (u >= 1n << 255n ? u - (1n << 256n) : u);
const pct = (v: bigint) => Number(v) / (SCALE / 100);

export const clankerV5: PlatformAdapter = {
  platform: "clanker",
  version: "v5",
  chainId: 8453,
  startBlock: CLANKER_V5.deployBlock,
  liquidityModel: "locked_single_sided",
  contracts: { factory: CLANKER_V5.factory, hook: CLANKER_V5.hook, pool_manager: CLANKER_V5.poolManager, state_view: CLANKER_V5.stateView },
  launchFilter: { address: CLANKER_V5.factory, topic0: TOPICS.launched },

  decodeLaunch(log: RawLog) {
    if (log.address.toLowerCase() !== CLANKER_V5.factory || log.topics[0] !== TOPICS.launched || log.topics.length < 4) return null;
    return { community_token: addrOf(log.topics[1]), pool_ref: log.topics[2].toLowerCase(), creator: addrOf(log.topics[3]), quote: addrWord(log.data, 0), supply_raw: word(log.data, 1) };
  },

  completeLaunch(base, txLogs) {
    const init = txLogs.find((l) => l.address.toLowerCase() === CLANKER_V5.poolManager && l.topics[0] === TOPICS.initialize && l.topics[1]?.toLowerCase() === base.pool_ref);
    if (!init) throw new Error(`clanker v5: no Initialize for pool ${base.pool_ref} in its launch tx`);
    const currency0 = addrOf(init.topics[2]);
    const currency1 = addrOf(init.topics[3]);
    const fee = Number(word(init.data, 0));
    const tick_spacing = Number(int256(word(init.data, 1)));
    const hooks = addrWord(init.data, 2);
    if (hooks !== CLANKER_V5.hook) throw new Error(`clanker v5: pool ${base.pool_ref} hook ${hooks} is not the v5 hook`);
    const pair = [base.community_token, base.quote].sort();
    if (currency0 !== pair[0] || currency1 !== pair[1]) throw new Error(`clanker v5: pool ${base.pool_ref} currencies ${currency0}/${currency1} do not match the launch`);
    const tax = txLogs.find((l) => l.address.toLowerCase() === CLANKER_V5.factory && l.topics[0] === TOPICS.launchTaxConfigured && l.topics[1]?.toLowerCase() === base.pool_ref);
    if (!tax) throw new Error(`clanker v5: no LaunchTaxConfigured for pool ${base.pool_ref}`);
    // taxConfiguration fields in the docs' order (v5.md "taxConfiguration"): words 11..17; then integratorFeeRecipient, antiSnipeEnabled
    const w = (i: number) => word(tax.data, i);
    const config = {
      config_version: Number(BigInt(tax.topics[3] ?? "0x0")),
      buy_tax_pct: pct(w(11)),
      sell_tax_pct: pct(w(12)),
      creator_share_pct: pct(w(13)),
      burn_share_pct: pct(w(14)),
      dividend_share_pct: pct(w(15)),
      integrator_share_pct: pct(w(16)),
      minimum_dividend_holding_raw: w(17).toString(),
      integrator_fee_recipient: addrWord(tax.data, 18),
      anti_snipe_enabled: w(19) === 1n,
      decoded_from: `LaunchTaxConfigured log ${tax.transactionHash}#${BigInt(tax.logIndex)} (field order per Clanker v5 docs; 1e8 = 100%)`,
    };
    return { currency0, currency1, fee, tick_spacing, hooks, config };
  },

  swapFilter: { address: CLANKER_V5.poolManager, topic0: TOPICS.swap },
  decodeSwap(log) {
    return { pool_ref: log.topics[1].toLowerCase(), sender: addrOf(log.topics[2]), amount0: int256(word(log.data, 0)), amount1: int256(word(log.data, 1)) };
  },

  feeFilter: { address: CLANKER_V5.hook, topic0: TOPICS.trade },
  decodeFee(log) {
    return { pool_ref: log.topics[1].toLowerCase(), quote_currency: addrWord(log.data, 0), fee_raw: word(log.data, 1) };
  },
};

export const ADAPTERS: Record<string, PlatformAdapter> = { "clanker:v5": clankerV5 };

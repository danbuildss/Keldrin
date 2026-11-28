// Platform adapter boundary (docs/ECOSYSTEM_INTEGRATIONS.md). An adapter knows ONE platform version's pinned
// contracts and how to decode its events into platform-neutral rows. Everything else (cursor, storage, identity
// matching, verification, valuation, API) lives in the shared core and never imports platform code directly.

export type RawLog = {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string;
  transactionHash: string;
  logIndex: string;
  blockTimestamp?: string;
};

export type LogFilter = { address: string; topic0: string };

export type LaunchBase = { community_token: string; pool_ref: string; creator: string; quote: string; supply_raw: bigint };
export type LaunchDetail = { currency0: string; currency1: string; fee: number; tick_spacing: number; hooks: string; config: Record<string, unknown> };
export type SwapRow = { pool_ref: string; amount0: bigint; amount1: bigint; sender: string };
export type FeeRow = { pool_ref: string; quote_currency: string; fee_raw: bigint };

/** A launch found by an adapter's own discovery (platforms whose launch log does not name the pool). */
export type DiscoveredLaunch = LaunchBase & LaunchDetail & { launch_block: bigint; launch_tx: string; launch_time: number; source: string };
export type DiscoverCtx = {
  rpc: (method: string, params: unknown[]) => Promise<any>;
  from: bigint;
  to: bigint;
  stocks: Set<string>;
  getLogs: (f: LogFilter, topics1: string[] | null, from: bigint, to: bigint, topics: (string | string[] | null)[] | null) => Promise<RawLog[]>;
};

export interface PlatformAdapter {
  /** Short public name for labels, e.g. "Clanker", "Bankr". */
  label: string;
  /** Optional: find launches itself (used instead of launchFilter/decodeLaunch/completeLaunch). Returns only this
   *  platform's launches paired with a stock in ctx.stocks; `skipped` counts launches of other apps on the same rails. */
  discover?(ctx: DiscoverCtx): Promise<{ launches: DiscoveredLaunch[]; skipped: number; rejected?: { pool_ref: string; reason: string }[] }>;
  platform: string; // 'clanker'
  version: string; // 'v5'
  chainId: number;
  startBlock: bigint; // first block the platform version can have events (factory deployment)
  liquidityModel: string; // e.g. 'locked_single_sided'
  contracts: Record<string, string>; // pinned, lowercase
  launchFilter: LogFilter;
  /** Decode one launch log; null if it is not a launch. */
  decodeLaunch(log: RawLog): LaunchBase | null;
  /** Complete a launch from its transaction's logs (pool key, platform config). Throws if inconsistent. */
  completeLaunch(base: LaunchBase, txLogs: RawLog[]): LaunchDetail;
  swapFilter: LogFilter;
  decodeSwap(log: RawLog): SwapRow;
  feeFilter: LogFilter | null;
  decodeFee(log: RawLog): FeeRow;
}

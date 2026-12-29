import type { PGlite } from "@electric-sql/pglite";
import { memo, memoOn, MEMO_TTL } from "./memo.ts";
import { CHAIN_ID } from "../config.ts";
import { ADAPTERS } from "../pipeline/platforms/registry.ts";
import { loadScans, walkScans } from "../pipeline/platforms/core.ts";
import { formatNav, navHistory } from "./nav.ts";

// Onchain adoption of stock tokens on launch platforms (approved 2026-11-28; docs/ECOSYSTEM_INTEGRATIONS.md).
// Platform-neutral: a platform is a filter, not a route. Served only from independently verified records:
//   - pools whose latest pool review is CONFIRMED;
//   - activity up to `verified_through`: the end of the contiguous run of CONFIRMED scan windows that starts at the
//     platform's first block. Nothing after a gap or an unconfirmed window is counted.
// These pools price the community token IN the stock: they are never a price for the stock (that is /dex).

type Out = { status: number; body: unknown };
type Json = Record<string, unknown>;
export const ADOPTION_METHOD = "adoption-1";
const NOT_AFFILIATED = "Read from public chain data. keldrin is not affiliated with or endorsed by the platforms listed.";

export type Verified = { platform: string; version: string; through_block: string; through_time: string } | null;

/** End of the contiguous CONFIRMED scans from the platform's first block (pure part exported for tests). The same
 *  chain as the indexer's (newest scan per start block wins); a window still under review or failed stops it. */
export function contiguousThrough(start: bigint, scans: { from_block: string; to_block: string; to_time: string; verdict: string | null; scanned_at?: string; unsure?: number; stocks?: string[]; scan_id?: string }[]): { block: string; time: string } | null {
  const { chain } = walkScans(start, scans.map((x, i) => ({ scan_id: x.scan_id ?? String(i), scanned_at: x.scanned_at ?? "", unsure: x.unsure ?? 0, stocks: x.stocks ?? [], ...x })));
  let last: { block: string; time: string } | null = null;
  for (const s of chain) {
    if (s.verdict !== "CONFIRMED") break;
    last = { block: s.to_block, time: s.to_time };
  }
  return last;
}

export async function verifiedThrough(db: PGlite, platform: string, version: string): Promise<Verified> {
  const a = ADAPTERS[`${platform}:${version}`];
  if (!a) return null;
  const t = contiguousThrough(a.startBlock, await loadScans(db, CHAIN_ID, platform, version));
  return t ? { platform, version, through_block: t.block, through_time: t.time } : null;
}

/** Verified-through block per "platform:version" (for coverage). */
export async function verifiedThroughMap(db: PGlite): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const v of await allVerified(db)) if (v) out[`${v.platform}:${v.version}`] = v.through_block;
  return out;
}

/** Runs fn over items at most `limit` at a time, results in input order. One request must not take every connection of
 *  the reader pool (max 3): a request waiting longer than the 8 s connection timeout would fail instead of being slow. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]); } }));
  return out;
}

async function allVerified(db: PGlite, platform?: string | null): Promise<Verified[]> {
  return mapLimit(Object.values(ADAPTERS).filter((a) => !platform || platform === a.platform), 2, (a) => verifiedThrough(db, a.platform, a.version));
}

type Agg = { stock_token: string; symbol: string; decimals: number; coverage_nav: boolean; launches: number; pools_pending: number; pools_rejected: number; pools_traded: number; swaps_all: number; swaps_7d: number; swaps_24h: number; vol_all: string; vol_7d: string; vol_24h: string; tax_all: string; tax_7d: string; tax_24h: string; first_launch: string | null; last_trade_block: string | null; last_trade_time: string | null; launches_7d: number };

/** True when the robot's per-pool totals (migration 029) were computed for exactly this verified-through point. Any
 *  other case (an older run, a newer verified point, the table not there yet) uses the live sum over the swaps. */
export async function totalsReady(db: PGlite, v: NonNullable<Verified>): Promise<boolean> {
  if (process.env.KELDRIN_POOL_TOTALS === "off") return false;
  try {
    return (await db.query("SELECT 1 FROM platform_totals_runs WHERE chain_id=$1 AND platform=$2 AND version=$3 AND through_block=$4::bigint AND through_time=$5::timestamptz", [CHAIN_ID, v.platform, v.version, v.through_block, v.through_time])).rows.length > 0;
  } catch {
    return false;
  }
}

// Per-platform totals are a pure function of the stored launches, reviews and swaps up to the verified-through point, so
// they are reused for 5 minutes per verified point and stock (infrastructure audit 2026-12-29, step 1: these lookups were
// about 19% of database time). A new verified point is a new key; a newer review shows within 5 minutes.
async function aggregate(db: PGlite, v: NonNullable<Verified>, stock?: string): Promise<Agg[]> {
  if (!memoOn()) return aggregateRead(db, v, stock);
  return memo(db, `adoption:${v.platform}:${v.version}:${v.through_block}:${v.through_time}:${stock ? stock.toLowerCase() : "*"}`, MEMO_TTL.adoption, () => aggregateRead(db, v, stock));
}
async function aggregateRead(db: PGlite, v: NonNullable<Verified>, stock?: string, live = false): Promise<Agg[]> {
  const cached = !live && (await totalsReady(db, v));
  const swapsPart = cached
    ? `     -- the robot's per-pool totals for this exact verified point (refresh_pool_totals: the same per-swap rules);
     -- the run is matched in this same statement (one snapshot), and a mismatch is retried on the live sum below
     run AS MATERIALIZED (SELECT 1 FROM platform_totals_runs WHERE chain_id=$1 AND platform=$2 AND version=$3 AND through_block=$4::bigint AND through_time=$5::timestamptz),
     ss AS MATERIALIZED (SELECT lower(o.stock_token) AS k, count(*)::int AS pools_traded, sum(t.swaps)::int AS swaps_all,
                   sum(t.swaps_7d)::int AS swaps_7d, sum(t.swaps_24h)::int AS swaps_24h,
                   sum(t.vol) AS vol_all, sum(t.vol_7d) AS vol_7d, sum(t.vol_24h) AS vol_24h,
                   sum(t.tax) AS tax_all, sum(t.tax_7d) AS tax_7d, sum(t.tax_24h) AS tax_24h,
                   max(t.last_trade_block) AS last_trade_block, max(t.last_trade_time) AS last_trade_time
              FROM ok o JOIN platform_pool_totals t ON t.chain_id=$1 AND t.platform=$2 AND t.version=$3 AND t.pool_ref=o.pool_ref
              JOIN run ON true
             GROUP BY 1)
`
    : `     -- per swap (Clanker v5, checked on mainnet): buys (stock paid in, delta < 0) log the stock AFTER tax, sells
     -- (delta > 0) log it BEFORE tax. gross = trade size including tax, net = excluding it, tax = the swap's own tax.
     sw AS (
       SELECT lower(o.stock_token) AS k, s.pool_ref, s.block_number, s.block_time,
              CASE WHEN s.stock_delta_raw < 0 THEN -s.stock_delta_raw ELSE s.stock_delta_raw - COALESCE(s.tax_raw, 0) END AS v,
              COALESCE(s.tax_raw, 0) AS f, s.block_time AS bt
         FROM platform_swaps s JOIN ok o ON o.pool_ref = s.pool_ref WHERE s.block_number <= $4),
     ss AS MATERIALIZED (SELECT k, count(DISTINCT pool_ref)::int AS pools_traded, count(*)::int AS swaps_all,
                   count(*) FILTER (WHERE block_time > $5::timestamptz - interval '7 days')::int AS swaps_7d,
                   count(*) FILTER (WHERE block_time > $5::timestamptz - interval '24 hours')::int AS swaps_24h,
                   sum(v) AS vol_all,
                   sum(v) FILTER (WHERE block_time > $5::timestamptz - interval '7 days') AS vol_7d,
                   sum(v) FILTER (WHERE block_time > $5::timestamptz - interval '24 hours') AS vol_24h,
                   sum(f) AS tax_all,
                   sum(f) FILTER (WHERE bt > $5::timestamptz - interval '7 days') AS tax_7d,
                   sum(f) FILTER (WHERE bt > $5::timestamptz - interval '24 hours') AS tax_24h,
                   max(block_number) AS last_trade_block, max(block_time) AS last_trade_time
              FROM sw GROUP BY 1)
`;
  const rows = (await db.query<Agg & { totals_ok?: boolean }>(
    `WITH lr AS (
       -- each pool's latest review, once (the newest checked_at wins, as before)
       -- (only this platform's pools: the same answer, without reading every other platform's reviews)
       SELECT DISTINCT ON (pool_ref) pool_ref, verdict FROM platform_pool_reviews
        WHERE pool_ref IN (SELECT pool_ref FROM platform_launches WHERE chain_id=$1 AND platform=$2 AND version=$3)
        ORDER BY pool_ref, checked_at DESC),
     rev AS (
       SELECT l.*, lower(l.stock_token) AS k, COALESCE(lr.verdict, 'none') AS verdict
         FROM platform_launches l LEFT JOIN lr ON lr.pool_ref = l.pool_ref
        WHERE l.chain_id=$1 AND l.platform=$2 AND l.version=$3 AND l.launch_block <= $4 ${stock ? "AND lower(l.stock_token)=lower($6)" : ""}),
     ok AS (SELECT * FROM rev WHERE verdict = 'CONFIRMED'),
     -- one pass per table (grouped), then joined: per-stock correlated subqueries over 100k+ swaps exceeded the
     -- reader's 8 s statement timeout once Bankr was live
     ls AS MATERIALIZED (SELECT lower(stock_token) AS k, count(*)::int AS launches, min(launch_time) AS first_launch,
                   count(*) FILTER (WHERE launch_time > $5::timestamptz - interval '7 days')::int AS launches_7d
              FROM ok GROUP BY 1),
     rs AS MATERIALIZED (SELECT k, count(*) FILTER (WHERE verdict IN ('none','UNSURE'))::int AS pools_pending,
                   count(*) FILTER (WHERE verdict = 'REJECTED')::int AS pools_rejected FROM rev GROUP BY 1),
${swapsPart}     SELECT a.contract_address AS stock_token, a.symbol, COALESCE((a.identity->>'decimals_onchain')::int, 8) AS decimals,
            EXISTS (SELECT 1 FROM nav_feeds f WHERE lower(f.token_address)=lower(a.contract_address)) AS coverage_nav,
            COALESCE(ls.launches, 0) AS launches,
            COALESCE(rs.pools_pending, 0) AS pools_pending,
            COALESCE(rs.pools_rejected, 0) AS pools_rejected,
            COALESCE(ss.pools_traded, 0) AS pools_traded,
            COALESCE(ss.swaps_all, 0) AS swaps_all,
            COALESCE(ss.swaps_7d, 0) AS swaps_7d,
            COALESCE(ss.swaps_24h, 0) AS swaps_24h,
            COALESCE(ss.vol_all, 0)::text AS vol_all,
            COALESCE(ss.vol_7d, 0)::text AS vol_7d,
            COALESCE(ss.vol_24h, 0)::text AS vol_24h,
            COALESCE(ss.tax_all, 0)::text AS tax_all,
            COALESCE(ss.tax_7d, 0)::text AS tax_7d,
            COALESCE(ss.tax_24h, 0)::text AS tax_24h,
            to_char(ls.first_launch AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS first_launch,
            ss.last_trade_block::text AS last_trade_block,
            to_char(ss.last_trade_time AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_trade_time,
            COALESCE(ls.launches_7d, 0) AS launches_7d,
            ${cached ? "EXISTS (SELECT 1 FROM run)" : "true"} AS totals_ok
       FROM assets a
       LEFT JOIN ls ON ls.k = lower(a.contract_address)
       LEFT JOIN rs ON rs.k = lower(a.contract_address)
       LEFT JOIN ss ON ss.k = lower(a.contract_address)
      WHERE a.chain_id=$1 AND a.identity_state='verified' ${stock ? "AND lower(a.contract_address)=lower($6)" : ""}
        AND (ls.k IS NOT NULL ${stock ? "OR true" : ""})
      ORDER BY 9 DESC, 5 DESC, 2`,
    stock ? [CHAIN_ID, v.platform, v.version, v.through_block, v.through_time, stock] : [CHAIN_ID, v.platform, v.version, v.through_block, v.through_time],
  )).rows;
  // the robot refreshed between the check and the query: answer from the live sum instead
  if (cached && rows.some((r) => r.totals_ok === false)) return aggregateRead(db, v, stock, true);
  return rows.map(({ totals_ok: _t, ...r }) => r);
}

const amount = (raw: string, decimals: number) => formatNav(raw, decimals);

/** Latest official NAV close (verified feeds only, and only while NAV is publicly enabled). */
async function navClose(db: PGlite, contract: string): Promise<{ nav: number; round_id: string; session_day: string } | null> {
  if (process.env.NAV_HISTORY_PUBLIC !== "true") return null;
  const now = new Date();
  const h = await navHistory(db, contract, new URLSearchParams({ interval: "daily", from: new Date(now.getTime() - 14 * 86_400_000).toISOString().slice(0, 10), to: now.toISOString().slice(0, 10) }), now);
  if (h.status !== 200) return null;
  const d = ((h.body as { data: { session_day: string; provisional: boolean; nav: string | null; round_id: string }[] }).data ?? []).filter((x) => !x.provisional && x.nav !== null);
  const last = d[d.length - 1];
  return last ? { nav: Number(last.nav), round_id: last.round_id, session_day: last.session_day } : null;
}

function shape(r: Agg, v: NonNullable<Verified>, nav: { nav: number; round_id: string; session_day: string } | null): Json {
  const vol = { all: amount(r.vol_all, r.decimals), "7d": amount(r.vol_7d, r.decimals), "24h": amount(r.vol_24h, r.decimals) };
  const tax = { all: amount(r.tax_all, r.decimals), "7d": amount(r.tax_7d, r.decimals), "24h": amount(r.tax_24h, r.decimals) };
  const gross = { all: amount((BigInt(r.vol_all) + BigInt(r.tax_all)).toString(), r.decimals), "7d": amount((BigInt(r.vol_7d) + BigInt(r.tax_7d)).toString(), r.decimals), "24h": amount((BigInt(r.vol_24h) + BigInt(r.tax_24h)).toString(), r.decimals) };
  const usd = (x: string) => Math.round(Number(x) * nav!.nav * 100) / 100;
  const a = ADAPTERS[`${v.platform}:${v.version}`];
  const taxKnown = !!a?.feeFilter || !!a?.taxInSwap; // Bankr: the hook's fee is not emitted as a stock amount, so only gross is served
  return {
    platform: v.platform, version: v.version, label: a?.label ?? v.platform,
    launches: r.launches, launches_7d: r.launches_7d, pools_pending_verification: r.pools_pending, pools_rejected: r.pools_rejected, pools_traded: r.pools_traded,
    swaps: { all: r.swaps_all, "7d": r.swaps_7d, "24h": r.swaps_24h },
    stock_volume_net: taxKnown ? vol : null, platform_tax_in_stock: taxKnown ? tax : null, stock_volume_gross: gross,
    ...(taxKnown ? {} : { volume_note: "Gross stock volume only: the platform's fee is not emitted as a plain stock amount, so net and fee are not measured." }),
    first_launch_at: r.first_launch, last_trade: r.last_trade_block ? { block: r.last_trade_block, at: r.last_trade_time } : null,
    value_at_nav: nav ? { stock_volume_gross_usd: { all: usd(gross.all), "7d": usd(gross["7d"]), "24h": usd(gross["24h"]) }, nav_per_token: nav.nav, nav_round_id: nav.round_id, nav_close_day: nav.session_day, note: "Estimate: volume valued at the latest official NAV close, not at each trade's time and not a market price." } : null,
    ...(nav ? {} : { value_at_nav_unavailable_reason: r.coverage_nav ? "nav_not_available_now" : "no_verified_nav_feed" }),
  };
}

const semantics = "Launches = tokens launched on the platform with this stock as the pair (quote) token. These pools price the community token in the stock; they are NOT a price for the stock (see /v1/assets/{contract}/dex). Per swap, in stock tokens: stock_volume_gross = the trade size including the platform tax (buys: what the trader paid; sells: what the pool released before tax); stock_volume_net = excluding the tax (buys: what reached the pool; sells: what the trader received); platform_tax_in_stock = the tax (Clanker v5: the hook's own Trade event, paired with its swap, counted only when paid in the stock). gross = net + tax. Sento: net and fee are exact, from each bonding-curve Buy/Sell log (buys: stock into the curve + fee = what the buyer paid; sells: what the seller received + fee = what the curve released); Sento markets that graduated to Uniswap v4 trade there afterwards and those swaps are not indexed yet. For Bankr and Feel.cash (Doppler) and BaseStonk pools only gross is served (the platform's fee sits inside the swap and is not indexed as a stock amount). For Doppler: buys log what the trader paid, sells what the pool released before the fee; net and fee are null. Windows (24h, 7d) end at verified_through. No wash-trade filtering; unique traders are not measured.";

function metaFor(vs: Verified[], extra: Json = {}): Json {
  return {
    method: ADOPTION_METHOD, semantics, disclaimer: NOT_AFFILIATED,
    platforms: Object.values(ADAPTERS).map((a) => {
      const v = vs.find((x) => x && x.platform === a.platform && x.version === a.version) ?? null;
      return { platform: a.platform, version: a.version, label: a.label, protocol: a.protocol ?? "uniswap_v4", contracts: a.contracts, liquidity_model: a.liquidityModel, verified_through_block: v?.through_block ?? null, verified_through_time: v?.through_time ?? null };
    }),
    verification: "Each pool independently re-derived on Base's public RPC (Clanker: pool id, pinned hook, factory launch, the hook's own pool config and frozen tax, launch receipt; Bankr: pool id, and Doppler's own launch record naming the stock, the pool's hook and Bankr's integrator; BaseStonk: pool id, pinned hook bound to its launcher, the launcher's own launch event naming the pool, token, stock and tax, and the pool's Initialize in the same receipt; Feel.cash: as Bankr, with Feel.cash's documented integrator and one of its documented token address endings (\"fee1\", or \"a1a1\" for launches through its partner Agent Launchpad); Sento: the Launchpad's TokenLaunched naming the token with the stock as its only quote, and the token's mint to the Launchpad equal to the stored supply). Sento windows by scanning launch logs for stock addresses and recounting Buy/Sell logs with their fees. Each indexer window recounted with independent decoding (logs read through the indexer's provider) and a sample of swaps re-read from their receipts on the public RPC. Unverified pools and windows are not counted.",
    ...extra,
  };
}

/** GET /v1/assets/{contract}/adoption */
export async function assetAdoption(db: PGlite, contract: string): Promise<Out> {
  const a = (await db.query<{ contract_address: string; symbol: string; identity_state: string }>("SELECT contract_address, symbol, identity_state FROM assets WHERE chain_id=$1 AND lower(contract_address)=lower($2)", [CHAIN_ID, contract])).rows[0];
  if (!a) return { status: 404, body: { error: { code: "UNKNOWN_ASSET", message: `no tracked asset ${contract}`, hint: "GET /v1/assets lists tracked tokens" } } };
  if (a.identity_state !== "verified") return { status: 200, body: { data: { token: a.contract_address, symbol: a.symbol, launches: 0, pools_traded: 0, by_platform: [], unavailable_reason: "identity_not_verified" }, meta: metaFor([]) } };
  const vs = await allVerified(db);
  const nav = await navClose(db, a.contract_address);
  const platforms: Json[] = [];
  for (const v of vs) {
    if (!v) continue;
    const r = (await aggregate(db, v, a.contract_address))[0];
    if (r) platforms.push(shape(r, v, nav));
  }
  const total = (k: "launches" | "pools_traded") => platforms.reduce((n, p) => n + (p[k] as number), 0);
  return { status: 200, body: { data: { token: a.contract_address, symbol: a.symbol, launches: total("launches"), pools_traded: total("pools_traded"), by_platform: platforms, ...(vs.some(Boolean) ? {} : { unavailable_reason: "no verified platform data yet" }) }, meta: metaFor(vs) } };
}

/** GET /v1/pairs/overview?platform= : totals per stock (stocks with at least one verified launch). */
export async function pairsOverview(db: PGlite, q: URLSearchParams): Promise<Out> {
  const platform = q.get("platform");
  if (platform && !Object.values(ADAPTERS).some((a) => a.platform === platform)) return { status: 400, body: { error: { code: "UNKNOWN_PLATFORM", message: `unknown platform ${platform}`, hint: `platforms: ${[...new Set(Object.values(ADAPTERS).map((a) => a.platform))].join(", ")}` } } };
  const vs = await allVerified(db, platform);
  const rows: Json[] = [];
  // two platforms at a time (the reader pool has 3 connections), rows kept in adapter order
  const per = await mapLimit(vs, 2, (v) => (v ? aggregate(db, v) : Promise.resolve([] as Agg[])));
  // the totals may be reused for 5 minutes; identity is read fresh, so a stock whose identity just failed drops out at once
  const verifiedNow = new Set((await db.query<{ k: string }>("SELECT lower(contract_address) AS k FROM assets WHERE chain_id = $1 AND identity_state = 'verified'", [CHAIN_ID])).rows.map((r) => r.k));
  vs.forEach((v, i) => { if (v) for (const r of per[i]) if (verifiedNow.has(r.stock_token.toLowerCase())) rows.push({ token: r.stock_token, symbol: r.symbol, has_verified_nav: r.coverage_nav, ...shape(r, v, null) }); });
  // one row per stock and platform; sort=7d ranks by the last 7 days' builder activity (swaps, then launches)
  const by7d = q.get("sort") === "7d";
  const sw = (r: Json, k: string) => (r.swaps as Json)[k] as number;
  rows.sort((x, y) => by7d
    ? sw(y, "7d") - sw(x, "7d") || (y.launches_7d as number) - (x.launches_7d as number) || sw(y, "all") - sw(x, "all")
    : sw(y, "all") - sw(x, "all") || (y.launches as number) - (x.launches as number));
  const sum = (k: string) => rows.reduce((n, r) => n + (r[k] as number), 0);
  const byPlatform: Record<string, { launches: number; swaps_all: number; stocks: number }> = {};
  for (const r of rows) {
    const b = (byPlatform[r.platform as string] ??= { launches: 0, swaps_all: 0, stocks: 0 });
    b.launches += r.launches as number; b.swaps_all += (r.swaps as Json).all as number; b.stocks += 1;
  }
  return { status: 200, body: { data: rows, meta: metaFor(vs, { totals: { stocks: new Set(rows.map((r) => r.token)).size, launches: sum("launches"), pools_traded: sum("pools_traded"), swaps_all: rows.reduce((n, r) => n + ((r.swaps as Json).all as number), 0), by_platform: byPlatform }, sort: by7d ? "7d" : "all", note: "One row per stock and platform. Sorted by swaps, then launches (sort=7d: by the last 7 days). A factual table of onchain activity, not a recommendation. Dollar values: per stock, GET /v1/assets/{contract}/adoption (NAV stocks only)." }) } };
}

/** GET /v1/pairs?platform=&stock=&sort=launch|swaps&limit=&offset= : verified pools. */
export async function pairs(db: PGlite, q: URLSearchParams): Promise<Out> {
  const platform = q.get("platform");
  const stock = q.get("stock");
  if (stock && !/^0x[0-9a-fA-F]{40}$/.test(stock)) return { status: 400, body: { error: { code: "BAD_ADDRESS", message: "stock must be a 0x-prefixed 20-byte address" } } };
  if (platform && !Object.values(ADAPTERS).some((a) => a.platform === platform)) return { status: 400, body: { error: { code: "UNKNOWN_PLATFORM", message: `unknown platform ${platform}`, hint: `platforms: ${[...new Set(Object.values(ADAPTERS).map((a) => a.platform))].join(", ")}` } } };
  const int = (v: string | null, d: number, lo: number, hi: number) => { const n = v === null ? d : Number(v); return Number.isSafeInteger(n) && n >= lo && n <= hi ? n : null; };
  const limit = int(q.get("limit"), 50, 1, 200), offset = int(q.get("offset"), 0, 0, 1_000_000);
  if (limit === null || offset === null) return { status: 400, body: { error: { code: "BAD_PAGE", message: "limit must be an integer 1..200 and offset an integer 0..1000000" } } };
  const sort = q.get("sort") === "swaps" ? "swaps DESC, l.launch_block DESC, l.pool_ref" : "l.launch_block DESC, l.pool_ref";
  const vs = (await allVerified(db, platform)).filter(Boolean) as NonNullable<Verified>[];
  // two platforms at a time (the reader pool has 3 connections); results joined in adapter order
  const perPlatform = await mapLimit(vs, 2, async (v) => {
    const out: Json[] = [];
    const args: unknown[] = [CHAIN_ID, v.platform, v.version, v.through_block];
    if (stock) args.push(stock);
    // each pool's latest review and swap totals computed once and joined (per-row subqueries were too slow for Bankr)
    const base = `WITH lr AS MATERIALIZED (SELECT DISTINCT ON (pool_ref) pool_ref, verdict FROM platform_pool_reviews
        WHERE pool_ref IN (SELECT pool_ref FROM platform_launches WHERE chain_id=$1 AND platform=$2 AND version=$3) ORDER BY pool_ref, checked_at DESC),
      ok AS MATERIALIZED (
        SELECT l.* FROM platform_launches l JOIN lr ON lr.pool_ref = l.pool_ref AND lr.verdict = 'CONFIRMED'
         WHERE l.chain_id=$1 AND l.platform=$2 AND l.version=$3 AND l.launch_block <= $4 ${stock ? "AND lower(l.stock_token)=lower($5)" : ""}
           AND EXISTS (SELECT 1 FROM assets av WHERE av.chain_id=l.chain_id AND lower(av.contract_address)=lower(l.stock_token) AND av.identity_state='verified'))`;
    const n = (await db.query<{ n: number }>(`${base} SELECT count(*)::int AS n FROM ok`, args)).rows[0].n;
    let cached = await totalsReady(db, v);
    const tArg = args.length + 1;
    const query = async () => (await db.query<Json & { decimals: number; vol: string; tax: string; totals_ok: boolean }>(
      `${base},
      run AS MATERIALIZED (${cached ? `SELECT 1 FROM platform_totals_runs WHERE chain_id=$1 AND platform=$2 AND version=$3 AND through_block=$4::bigint AND through_time=$${tArg}::timestamptz` : "SELECT 1"}),
      ps AS MATERIALIZED (${cached
        // the robot's per-pool totals for this exact verified point, matched in this same statement; otherwise the live sum
        ? `SELECT t.pool_ref, t.swaps, t.vol, t.tax, t.last_trade_block FROM platform_pool_totals t JOIN ok ON ok.pool_ref = t.pool_ref JOIN run ON true
            WHERE t.chain_id=$1 AND t.platform=$2 AND t.version=$3`
        : `SELECT s.pool_ref, count(*)::int AS swaps,
               sum(CASE WHEN s.stock_delta_raw < 0 THEN -s.stock_delta_raw ELSE s.stock_delta_raw - COALESCE(s.tax_raw,0) END) AS vol,
               sum(COALESCE(s.tax_raw,0)) AS tax, max(s.block_number) AS last_trade_block
          FROM platform_swaps s JOIN ok ON ok.pool_ref = s.pool_ref WHERE s.block_number <= $4 GROUP BY 1`})
      SELECT l.pool_ref, l.community_token, l.stock_token, a.symbol AS stock_symbol, COALESCE((a.identity->>'decimals_onchain')::int, 8) AS decimals, l.creator, (SELECT s.launched_by FROM platform_launch_starters s WHERE s.chain_id = l.chain_id AND s.platform = l.platform AND s.pool_ref = l.pool_ref) AS launched_by, (SELECT s.creator_started FROM platform_launch_starters s WHERE s.chain_id = l.chain_id AND s.platform = l.platform AND s.pool_ref = l.pool_ref) AS creator_started, l.launch_block::text AS launch_block, l.launch_tx,
              to_char(l.launch_time AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS launch_time, l.fee, l.tick_spacing, l.hooks, l.liquidity_model,
              l.config->'buy_tax_pct' AS buy_tax_pct, l.config->'sell_tax_pct' AS sell_tax_pct, l.config->'anti_snipe_enabled' AS anti_snipe_enabled,
              COALESCE(ps.swaps, 0) AS swaps, COALESCE(ps.vol, 0)::text AS vol, COALESCE(ps.tax, 0)::text AS tax, ps.last_trade_block::text AS last_trade_block, EXISTS (SELECT 1 FROM run) AS totals_ok
         FROM ok l JOIN assets a ON lower(a.contract_address)=lower(l.stock_token) LEFT JOIN ps ON ps.pool_ref = l.pool_ref
        ORDER BY ${sort} LIMIT ${vs.length > 1 ? limit + offset : limit} OFFSET ${vs.length > 1 ? 0 : offset}`, cached ? [...args, v.through_time] : args)).rows;
    let rows = await query();
    // the robot refreshed between the check and the query: answer from the live sum instead
    if (cached && rows.some((r) => !r.totals_ok)) { cached = false; rows = await query(); }
    for (const r of rows) {
      const { decimals, vol, tax, totals_ok: _t, ...rest } = r;
      const ad = ADAPTERS[`${v.platform}:${v.version}`];
      const taxKnown = !!ad?.feeFilter || !!ad?.taxInSwap;
      const protocol = ad?.protocol ?? "uniswap_v4";
      // a bonding-curve market has no pool fee or tick spacing: null, not 0
      const pool = protocol === "uniswap_v4" ? {} : { fee: null, tick_spacing: null };
      out.push({ platform: v.platform, version: v.version, label: ad?.label ?? v.platform, protocol, ...rest, ...pool, creator: rest.creator || null, stock_volume_net: taxKnown ? amount(vol, decimals) : null, platform_tax_in_stock: taxKnown ? amount(tax, decimals) : null, stock_volume_gross: amount((BigInt(vol) + BigInt(tax)).toString(), decimals), verification: "CONFIRMED" });
    }
    return { n, out };
  });
  const total = perPlatform.reduce((t, x) => t + x.n, 0);
  const out = perPlatform.flatMap((x) => x.out);
  // several platforms: each query returned its first offset+limit rows; merge them in the same order, then page once
  const page = vs.length > 1
    ? out.sort((a, b) => (q.get("sort") === "swaps" ? (b.swaps as number) - (a.swaps as number) : 0) || Number(BigInt(b.launch_block as string) - BigInt(a.launch_block as string)) || String(a.pool_ref).localeCompare(String(b.pool_ref))).slice(offset, offset + limit)
    : out;
  return { status: 200, body: { data: page, meta: metaFor(vs, { total, limit, offset, note: "Community tokens are listed as facts about the stock's use, not as recommendations. keldrin does not rank, review or endorse community tokens." }) } };
}

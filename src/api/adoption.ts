import type { PGlite } from "@electric-sql/pglite";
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

async function verifiedThrough(db: PGlite, platform: string, version: string): Promise<Verified> {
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

async function allVerified(db: PGlite, platform?: string | null): Promise<Verified[]> {
  const out: Verified[] = [];
  for (const a of Object.values(ADAPTERS)) if (!platform || platform === a.platform) out.push(await verifiedThrough(db, a.platform, a.version));
  return out;
}

type Agg = { stock_token: string; symbol: string; decimals: number; coverage_nav: boolean; launches: number; pools_pending: number; pools_rejected: number; pools_traded: number; swaps_all: number; swaps_7d: number; swaps_24h: number; vol_all: string; vol_7d: string; vol_24h: string; tax_all: string; tax_7d: string; tax_24h: string; first_launch: string | null; last_trade_block: string | null; last_trade_time: string | null };

async function aggregate(db: PGlite, v: NonNullable<Verified>, stock?: string): Promise<Agg[]> {
  return (await db.query<Agg>(
    `WITH ok AS (
       SELECT l.* FROM platform_launches l
        WHERE l.chain_id=$1 AND l.platform=$2 AND l.version=$3 AND l.launch_block <= $4 ${stock ? "AND lower(l.stock_token)=lower($6)" : ""}
          AND (SELECT r.verdict FROM platform_pool_reviews r WHERE r.pool_ref=l.pool_ref ORDER BY r.checked_at DESC LIMIT 1) = 'CONFIRMED'),
     rev AS (
       SELECT lower(l.stock_token) AS k, COALESCE((SELECT r.verdict FROM platform_pool_reviews r WHERE r.pool_ref=l.pool_ref ORDER BY r.checked_at DESC LIMIT 1), 'none') AS verdict
         FROM platform_launches l WHERE l.chain_id=$1 AND l.platform=$2 AND l.version=$3 AND l.launch_block <= $4),
     -- per swap (Clanker v5, checked on mainnet): buys (stock paid in, delta < 0) log the stock AFTER tax, sells
     -- (delta > 0) log it BEFORE tax. gross = trade size including tax, net = excluding it, tax = the swap's own tax.
     sw AS (
       SELECT lower(o.stock_token) AS k, s.pool_ref, s.block_number, s.block_time,
              CASE WHEN s.stock_delta_raw < 0 THEN -s.stock_delta_raw ELSE s.stock_delta_raw - COALESCE(s.tax_raw, 0) END AS v,
              COALESCE(s.tax_raw, 0) AS f, s.block_time AS bt
         FROM platform_swaps s JOIN ok o ON o.pool_ref = s.pool_ref WHERE s.block_number <= $4),
     tx AS (SELECT k, f, bt FROM sw)
     SELECT a.contract_address AS stock_token, a.symbol, COALESCE((a.identity->>'decimals_onchain')::int, 8) AS decimals,
            EXISTS (SELECT 1 FROM nav_feeds f WHERE lower(f.token_address)=lower(a.contract_address)) AS coverage_nav,
            (SELECT count(*)::int FROM ok WHERE lower(ok.stock_token)=lower(a.contract_address)) AS launches,
            (SELECT count(*)::int FROM rev WHERE rev.k=lower(a.contract_address) AND rev.verdict IN ('none','UNSURE')) AS pools_pending,
            (SELECT count(*)::int FROM rev WHERE rev.k=lower(a.contract_address) AND rev.verdict = 'REJECTED') AS pools_rejected,
            (SELECT count(DISTINCT pool_ref)::int FROM sw WHERE sw.k=lower(a.contract_address)) AS pools_traded,
            (SELECT count(*)::int FROM sw WHERE sw.k=lower(a.contract_address)) AS swaps_all,
            (SELECT count(*)::int FROM sw WHERE sw.k=lower(a.contract_address) AND sw.block_time > $5::timestamptz - interval '7 days') AS swaps_7d,
            (SELECT count(*)::int FROM sw WHERE sw.k=lower(a.contract_address) AND sw.block_time > $5::timestamptz - interval '24 hours') AS swaps_24h,
            (SELECT COALESCE(sum(v),0)::text FROM sw WHERE sw.k=lower(a.contract_address)) AS vol_all,
            (SELECT COALESCE(sum(v),0)::text FROM sw WHERE sw.k=lower(a.contract_address) AND sw.block_time > $5::timestamptz - interval '7 days') AS vol_7d,
            (SELECT COALESCE(sum(v),0)::text FROM sw WHERE sw.k=lower(a.contract_address) AND sw.block_time > $5::timestamptz - interval '24 hours') AS vol_24h,
            (SELECT COALESCE(sum(f),0)::text FROM tx WHERE tx.k=lower(a.contract_address)) AS tax_all,
            (SELECT COALESCE(sum(f),0)::text FROM tx WHERE tx.k=lower(a.contract_address) AND tx.bt > $5::timestamptz - interval '7 days') AS tax_7d,
            (SELECT COALESCE(sum(f),0)::text FROM tx WHERE tx.k=lower(a.contract_address) AND tx.bt > $5::timestamptz - interval '24 hours') AS tax_24h,
            (SELECT to_char(min(launch_time) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM ok WHERE lower(ok.stock_token)=lower(a.contract_address)) AS first_launch,
            (SELECT max(block_number)::text FROM sw WHERE sw.k=lower(a.contract_address)) AS last_trade_block,
            (SELECT to_char(max(block_time) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM sw WHERE sw.k=lower(a.contract_address)) AS last_trade_time
       FROM assets a
      WHERE a.chain_id=$1 AND a.identity_state='verified' ${stock ? "AND lower(a.contract_address)=lower($6)" : ""}
        AND (EXISTS (SELECT 1 FROM ok WHERE lower(ok.stock_token)=lower(a.contract_address)) ${stock ? "OR true" : ""})
      ORDER BY 9 DESC, 5 DESC, 2`,
    stock ? [CHAIN_ID, v.platform, v.version, v.through_block, v.through_time, stock] : [CHAIN_ID, v.platform, v.version, v.through_block, v.through_time],
  )).rows;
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
  const taxKnown = !!a?.feeFilter; // Bankr: the hook's fee is not emitted as a stock amount, so only gross is served
  return {
    platform: v.platform, version: v.version, label: a?.label ?? v.platform,
    launches: r.launches, pools_pending_verification: r.pools_pending, pools_rejected: r.pools_rejected, pools_traded: r.pools_traded,
    swaps: { all: r.swaps_all, "7d": r.swaps_7d, "24h": r.swaps_24h },
    stock_volume_net: taxKnown ? vol : null, platform_tax_in_stock: taxKnown ? tax : null, stock_volume_gross: gross,
    ...(taxKnown ? {} : { volume_note: "Gross stock volume only: the platform's fee is not emitted as a plain stock amount, so net and fee are not measured." }),
    first_launch_at: r.first_launch, last_trade: r.last_trade_block ? { block: r.last_trade_block, at: r.last_trade_time } : null,
    value_at_nav: nav ? { stock_volume_gross_usd: { all: usd(gross.all), "7d": usd(gross["7d"]), "24h": usd(gross["24h"]) }, nav_per_token: nav.nav, nav_round_id: nav.round_id, nav_close_day: nav.session_day, note: "Estimate: volume valued at the latest official NAV close, not at each trade's time and not a market price." } : null,
    ...(nav ? {} : { value_at_nav_unavailable_reason: r.coverage_nav ? "nav_not_available_now" : "no_verified_nav_feed" }),
  };
}

const semantics = "Launches = tokens launched on the platform with this stock as the pair (quote) token. These pools price the community token in the stock; they are NOT a price for the stock (see /v1/assets/{contract}/dex). Per swap, in stock tokens: stock_volume_gross = the trade size including the platform tax (buys: what the trader paid; sells: what the pool released before tax); stock_volume_net = excluding the tax (buys: what reached the pool; sells: what the trader received); platform_tax_in_stock = the tax (Clanker v5 hook Trade event, paired with its swap). gross = net + tax. For Bankr (Doppler) pools only gross is served: buys log what the trader paid, sells what the pool released before Bankr's fee; net and fee are null. Windows (24h, 7d) end at verified_through. No wash-trade filtering; unique traders are not measured.";

function metaFor(vs: Verified[], extra: Json = {}): Json {
  return {
    method: ADOPTION_METHOD, semantics, disclaimer: NOT_AFFILIATED,
    platforms: Object.values(ADAPTERS).map((a) => {
      const v = vs.find((x) => x && x.platform === a.platform && x.version === a.version) ?? null;
      return { platform: a.platform, version: a.version, label: a.label, protocol: "uniswap_v4", contracts: a.contracts, liquidity_model: a.liquidityModel, verified_through_block: v?.through_block ?? null, verified_through_time: v?.through_time ?? null };
    }),
    verification: "Each pool independently re-derived on Base's public RPC (Clanker: pool id, pinned hook, factory launch, the hook's own pool config and frozen tax, launch receipt; Bankr: pool id, and Doppler's own launch record naming the stock, the pool's hook and Bankr's integrator). Each indexer window recounted with independent decoding (logs read through the indexer's provider) and a sample of swaps re-read from their receipts on the public RPC. Unverified pools and windows are not counted.",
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
  for (const v of vs) {
    if (!v) continue;
    for (const r of await aggregate(db, v)) rows.push({ token: r.stock_token, symbol: r.symbol, has_verified_nav: r.coverage_nav, ...shape(r, v, null) });
  }
  // one row per stock and platform, across platforms, sorted by swaps then launches
  rows.sort((x, y) => ((y.swaps as Json).all as number) - ((x.swaps as Json).all as number) || (y.launches as number) - (x.launches as number));
  const sum = (k: string) => rows.reduce((n, r) => n + (r[k] as number), 0);
  const byPlatform: Record<string, { launches: number; swaps_all: number; stocks: number }> = {};
  for (const r of rows) {
    const b = (byPlatform[r.platform as string] ??= { launches: 0, swaps_all: 0, stocks: 0 });
    b.launches += r.launches as number; b.swaps_all += (r.swaps as Json).all as number; b.stocks += 1;
  }
  return { status: 200, body: { data: rows, meta: metaFor(vs, { totals: { stocks: new Set(rows.map((r) => r.token)).size, launches: sum("launches"), pools_traded: sum("pools_traded"), swaps_all: rows.reduce((n, r) => n + ((r.swaps as Json).all as number), 0), by_platform: byPlatform }, note: "One row per stock and platform. Sorted by swaps, then launches. A factual table, not a ranking or a recommendation. Dollar values: per stock, GET /v1/assets/{contract}/adoption (NAV stocks only)." }) } };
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
  const sort = q.get("sort") === "swaps" ? "swaps DESC, l.launch_block DESC" : "l.launch_block DESC";
  const vs = (await allVerified(db, platform)).filter(Boolean) as NonNullable<Verified>[];
  const out: Json[] = [];
  let total = 0;
  for (const v of vs) {
    const args: unknown[] = [CHAIN_ID, v.platform, v.version, v.through_block];
    if (stock) args.push(stock);
    const where = `l.chain_id=$1 AND l.platform=$2 AND l.version=$3 AND l.launch_block <= $4 ${stock ? "AND lower(l.stock_token)=lower($5)" : ""}
        AND (SELECT r.verdict FROM platform_pool_reviews r WHERE r.pool_ref=l.pool_ref ORDER BY r.checked_at DESC LIMIT 1) = 'CONFIRMED'
        AND EXISTS (SELECT 1 FROM assets av WHERE av.chain_id=l.chain_id AND lower(av.contract_address)=lower(l.stock_token) AND av.identity_state='verified')`;
    total += (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM platform_launches l WHERE ${where}`, args)).rows[0].n;
    const rows = (await db.query<Json & { decimals: number; vol: string; tax: string }>(
      `SELECT l.pool_ref, l.community_token, l.stock_token, a.symbol AS stock_symbol, COALESCE((a.identity->>'decimals_onchain')::int, 8) AS decimals, l.creator, l.launch_block::text AS launch_block, l.launch_tx,
              to_char(l.launch_time AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS launch_time, l.fee, l.tick_spacing, l.hooks, l.liquidity_model,
              l.config->'buy_tax_pct' AS buy_tax_pct, l.config->'sell_tax_pct' AS sell_tax_pct, l.config->'anti_snipe_enabled' AS anti_snipe_enabled,
              (SELECT count(*)::int FROM platform_swaps s WHERE s.pool_ref=l.pool_ref AND s.block_number <= $4) AS swaps,
              (SELECT COALESCE(sum(CASE WHEN s.stock_delta_raw < 0 THEN -s.stock_delta_raw ELSE s.stock_delta_raw - COALESCE(s.tax_raw,0) END),0)::text FROM platform_swaps s WHERE s.pool_ref=l.pool_ref AND s.block_number <= $4) AS vol,
              (SELECT COALESCE(sum(COALESCE(s.tax_raw,0)),0)::text FROM platform_swaps s WHERE s.pool_ref=l.pool_ref AND s.block_number <= $4) AS tax,
              (SELECT max(s.block_number)::text FROM platform_swaps s WHERE s.pool_ref=l.pool_ref AND s.block_number <= $4) AS last_trade_block
         FROM platform_launches l JOIN assets a ON lower(a.contract_address)=lower(l.stock_token)
        WHERE ${where} ORDER BY ${sort} LIMIT ${limit} OFFSET ${offset}`, args)).rows;
    for (const r of rows) {
      const { decimals, vol, tax, ...rest } = r;
      const taxKnown = !!ADAPTERS[`${v.platform}:${v.version}`]?.feeFilter;
      out.push({ platform: v.platform, version: v.version, label: ADAPTERS[`${v.platform}:${v.version}`]?.label ?? v.platform, ...rest, creator: rest.creator || null, stock_volume_net: taxKnown ? amount(vol, decimals) : null, platform_tax_in_stock: taxKnown ? amount(tax, decimals) : null, stock_volume_gross: amount((BigInt(vol) + BigInt(tax)).toString(), decimals), verification: "CONFIRMED" });
    }
  }
  return { status: 200, body: { data: out, meta: metaFor(vs, { total, limit, offset, note: "Community tokens are listed as facts about the stock's use, not as recommendations. keldrin does not rank, review or endorse community tokens." }) } };
}

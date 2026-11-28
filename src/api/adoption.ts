import type { PGlite } from "@electric-sql/pglite";
import { CHAIN_ID } from "../config.ts";
import { ADAPTERS } from "../pipeline/platforms/clanker.ts";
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

/** End of the contiguous CONFIRMED scan prefix for one platform version (pure part exported for tests). */
export function contiguousThrough(start: bigint, scans: { from_block: string; to_block: string; to_time: string; verdict: string | null }[]): { block: string; time: string } | null {
  let next = start;
  let last: { block: string; time: string } | null = null;
  for (const s of [...scans].sort((a, b) => (BigInt(a.from_block) < BigInt(b.from_block) ? -1 : 1))) {
    if (BigInt(s.from_block) !== next || s.verdict !== "CONFIRMED") break;
    last = { block: s.to_block, time: s.to_time };
    next = BigInt(s.to_block) + 1n;
  }
  return last;
}

async function verifiedThrough(db: PGlite, platform: string, version: string): Promise<Verified> {
  const a = ADAPTERS[`${platform}:${version}`];
  if (!a) return null;
  const scans = (await db.query<{ from_block: string; to_block: string; to_time: string; verdict: string | null }>(
    `SELECT s.from_block::text AS from_block, s.to_block::text AS to_block, to_char(s.to_block_time AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS to_time,
            (SELECT r.verdict FROM platform_scan_reviews r WHERE r.scan_id = s.scan_id ORDER BY r.checked_at DESC LIMIT 1) AS verdict
       FROM platform_scans s WHERE s.chain_id=$1 AND s.platform=$2 AND s.version=$3`, [CHAIN_ID, platform, version])).rows;
  const t = contiguousThrough(a.startBlock, scans);
  return t ? { platform, version, through_block: t.block, through_time: t.time } : null;
}

async function allVerified(db: PGlite, platform?: string | null): Promise<Verified[]> {
  const out: Verified[] = [];
  for (const a of Object.values(ADAPTERS)) if (!platform || platform === a.platform) out.push(await verifiedThrough(db, a.platform, a.version));
  return out;
}

type Agg = { stock_token: string; symbol: string; decimals: number; coverage_nav: boolean; launches: number; pools_pending: number; pools_traded: number; swaps_all: number; swaps_7d: number; swaps_24h: number; vol_all: string; vol_7d: string; vol_24h: string; tax_all: string; tax_7d: string; tax_24h: string; first_launch: string | null; last_trade_block: string | null; last_trade_time: string | null };

async function aggregate(db: PGlite, v: NonNullable<Verified>, stock?: string): Promise<Agg[]> {
  return (await db.query<Agg>(
    `WITH ok AS (
       SELECT l.* FROM platform_launches l
        WHERE l.chain_id=$1 AND l.platform=$2 AND l.version=$3 AND l.launch_block <= $4 ${stock ? "AND lower(l.stock_token)=lower($6)" : ""}
          AND (SELECT r.verdict FROM platform_pool_reviews r WHERE r.pool_ref=l.pool_ref ORDER BY r.checked_at DESC LIMIT 1) = 'CONFIRMED'),
     pend AS (
       SELECT lower(l.stock_token) AS k, count(*)::int AS n FROM platform_launches l
        WHERE l.chain_id=$1 AND l.platform=$2 AND l.version=$3 AND l.launch_block <= $4
          AND COALESCE((SELECT r.verdict FROM platform_pool_reviews r WHERE r.pool_ref=l.pool_ref ORDER BY r.checked_at DESC LIMIT 1), 'none') <> 'CONFIRMED' GROUP BY 1),
     sw AS (
       SELECT lower(o.stock_token) AS k, s.pool_ref, s.block_number, s.block_time, abs(s.stock_delta_raw) AS v FROM platform_swaps s JOIN ok o ON o.pool_ref = s.pool_ref WHERE s.block_number <= $4),
     tx AS (
       SELECT lower(o.stock_token) AS k, t.block_number, t.quote_fee_raw AS f, t.block_time AS bt
         FROM platform_trades t JOIN ok o ON o.pool_ref = t.pool_ref WHERE t.block_number <= $4 AND lower(t.quote_currency) = lower(o.stock_token))
     SELECT a.contract_address AS stock_token, a.symbol, COALESCE((a.identity->>'decimals_onchain')::int, 8) AS decimals,
            EXISTS (SELECT 1 FROM nav_feeds f WHERE lower(f.token_address)=lower(a.contract_address)) AS coverage_nav,
            (SELECT count(*)::int FROM ok WHERE lower(ok.stock_token)=lower(a.contract_address)) AS launches,
            COALESCE((SELECT n FROM pend WHERE pend.k=lower(a.contract_address)), 0) AS pools_pending,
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
      ORDER BY 8 DESC, 5 DESC, 2`,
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
  return {
    platform: v.platform, version: v.version,
    launches: r.launches, pools_pending_verification: r.pools_pending, pools_traded: r.pools_traded,
    swaps: { all: r.swaps_all, "7d": r.swaps_7d, "24h": r.swaps_24h },
    stock_volume_net: vol, platform_tax_in_stock: tax, stock_volume_gross: gross,
    first_launch_at: r.first_launch, last_trade: r.last_trade_block ? { block: r.last_trade_block, at: r.last_trade_time } : null,
    value_at_nav: nav ? { stock_volume_gross_usd: { all: usd(gross.all), "7d": usd(gross["7d"]), "24h": usd(gross["24h"]) }, nav_per_token: nav.nav, nav_round_id: nav.round_id, nav_close_day: nav.session_day, note: "Estimate: volume valued at the latest official NAV close, not at each trade's time and not a market price." } : null,
    ...(nav ? {} : { value_at_nav_unavailable_reason: r.coverage_nav ? "nav_not_available_now" : "no_verified_nav_feed" }),
  };
}

const semantics = "Launches = tokens launched on the platform with this stock as the pair (quote) token. These pools price the community token in the stock; they are NOT a price for the stock (see /v1/assets/{contract}/dex). stock_volume_net = sum of the stock leg of every swap after the platform tax (Uniswap v4 Swap event); platform_tax_in_stock = the platform's tax on those swaps (Clanker v5 hook Trade event, quoteFeeAmount); gross = net + tax = what traders paid or received in total. Windows (24h, 7d) end at verified_through. No wash-trade filtering; unique traders are not measured.";

function metaFor(vs: Verified[], extra: Json = {}): Json {
  return {
    method: ADOPTION_METHOD, semantics, disclaimer: NOT_AFFILIATED,
    platforms: Object.values(ADAPTERS).map((a) => {
      const v = vs.find((x) => x && x.platform === a.platform && x.version === a.version) ?? null;
      return { platform: a.platform, version: a.version, protocol: "uniswap_v4", contracts: a.contracts, liquidity_model: a.liquidityModel, verified_through_block: v?.through_block ?? null, verified_through_time: v?.through_time ?? null };
    }),
    verification: "Each pool independently re-derived on Base's public RPC (pool id, pinned hook, factory launch, hook pool config, launch receipt and tax); each indexer window independently recounted, with swaps spot-checked against their receipts. Unverified pools and windows are not counted.",
    ...extra,
  };
}

/** GET /v1/assets/{contract}/adoption */
export async function assetAdoption(db: PGlite, contract: string): Promise<Out> {
  const a = (await db.query<{ contract_address: string; symbol: string }>("SELECT contract_address, symbol FROM assets WHERE lower(contract_address)=lower($1)", [contract])).rows[0];
  if (!a) return { status: 404, body: { error: { code: "UNKNOWN_ASSET", message: `no tracked asset ${contract}`, hint: "GET /v1/assets lists tracked tokens" } } };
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
  const sum = (k: string) => rows.reduce((n, r) => n + (r[k] as number), 0);
  return { status: 200, body: { data: rows, meta: metaFor(vs, { totals: { stocks: rows.length, launches: sum("launches"), pools_traded: sum("pools_traded"), swaps_all: rows.reduce((n, r) => n + ((r.swaps as Json).all as number), 0) }, note: "Sorted by swaps, then launches. A factual table, not a ranking or a recommendation. Dollar values: per stock, GET /v1/assets/{contract}/adoption (NAV stocks only)." }) } };
}

/** GET /v1/pairs?platform=&stock=&sort=launch|swaps&limit=&offset= : verified pools. */
export async function pairs(db: PGlite, q: URLSearchParams): Promise<Out> {
  const platform = q.get("platform");
  const stock = q.get("stock");
  if (stock && !/^0x[0-9a-fA-F]{40}$/.test(stock)) return { status: 400, body: { error: { code: "BAD_ADDRESS", message: "stock must be a 0x-prefixed 20-byte address" } } };
  const limit = Math.min(200, Math.max(1, Number(q.get("limit") ?? 50) || 50));
  const offset = Math.max(0, Number(q.get("offset") ?? 0) || 0);
  const sort = q.get("sort") === "swaps" ? "swaps DESC, l.launch_block DESC" : "l.launch_block DESC";
  const vs = (await allVerified(db, platform)).filter(Boolean) as NonNullable<Verified>[];
  const out: Json[] = [];
  let total = 0;
  for (const v of vs) {
    const args: unknown[] = [CHAIN_ID, v.platform, v.version, v.through_block];
    if (stock) args.push(stock);
    const where = `l.chain_id=$1 AND l.platform=$2 AND l.version=$3 AND l.launch_block <= $4 ${stock ? "AND lower(l.stock_token)=lower($5)" : ""}
        AND (SELECT r.verdict FROM platform_pool_reviews r WHERE r.pool_ref=l.pool_ref ORDER BY r.checked_at DESC LIMIT 1) = 'CONFIRMED'`;
    total += (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM platform_launches l WHERE ${where}`, args)).rows[0].n;
    const rows = (await db.query<Json & { decimals: number; vol: string; tax: string }>(
      `SELECT l.pool_ref, l.community_token, l.stock_token, a.symbol AS stock_symbol, COALESCE((a.identity->>'decimals_onchain')::int, 8) AS decimals, l.creator, l.launch_block::text AS launch_block, l.launch_tx,
              to_char(l.launch_time AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS launch_time, l.fee, l.tick_spacing, l.hooks, l.liquidity_model,
              l.config->'buy_tax_pct' AS buy_tax_pct, l.config->'sell_tax_pct' AS sell_tax_pct, l.config->'anti_snipe_enabled' AS anti_snipe_enabled,
              (SELECT count(*)::int FROM platform_swaps s WHERE s.pool_ref=l.pool_ref AND s.block_number <= $4) AS swaps,
              (SELECT COALESCE(sum(abs(s.stock_delta_raw)),0)::text FROM platform_swaps s WHERE s.pool_ref=l.pool_ref AND s.block_number <= $4) AS vol,
              (SELECT COALESCE(sum(t.quote_fee_raw),0)::text FROM platform_trades t WHERE t.pool_ref=l.pool_ref AND t.block_number <= $4 AND lower(t.quote_currency)=lower(l.stock_token)) AS tax,
              (SELECT max(s.block_number)::text FROM platform_swaps s WHERE s.pool_ref=l.pool_ref AND s.block_number <= $4) AS last_trade_block
         FROM platform_launches l JOIN assets a ON lower(a.contract_address)=lower(l.stock_token)
        WHERE ${where} ORDER BY ${sort} LIMIT ${limit} OFFSET ${offset}`, args)).rows;
    for (const r of rows) {
      const { decimals, vol, tax, ...rest } = r;
      out.push({ platform: v.platform, version: v.version, ...rest, stock_volume_net: amount(vol, decimals), platform_tax_in_stock: amount(tax, decimals), verification: "CONFIRMED" });
    }
  }
  return { status: 200, body: { data: out, meta: metaFor(vs, { total, limit, offset, note: "Community tokens are listed as facts about the stock's use, not as recommendations. keldrin does not rank, review or endorse community tokens." }) } };
}

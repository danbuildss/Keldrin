import type { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { multicall, publicRpc, type Rpc } from "./dex.ts";
import { walletKind } from "../pipeline/walletKind.ts";

// Stock ID: Genesis Edition (founder-approved campaign, 2026-11-29). A shareable card for any Base address, built only
// from public chain data and keldrin's records:
//   - stocks held now: balanceOf for every issued Coinbase tokenized stock, read live in one multicall;
//   - first held, day joined, holder rank, diversity percentile: from holder_index (every Transfer since the first mint,
//     contracts excluded from ranks), as of its indexed block;
//   - stocks launched: verified Clanker v5, BaseStonk and Sento launches this address started itself (sent the launch, or its own smart
//     wallet did). both let a launcher name any wallet as creator, so being named alone never counts.
// No amounts are shown or stored; the address itself is not stored (only the usual hashed usage record).

export const GENESIS = { launch_block: 49_874_556, launch_time: "2026-08-12T12:40:59Z", pioneer_days: 7, edition: "Genesis Edition" } as const;
const DAY = 86_400_000;
type J = Record<string, any>;
export type Step = { id: string; text: string; result: string; ms: number };

/** Card colour per identity, so a card's colour tells you its identity at a glance (never its rank). */
export const COLOURS: Record<string, string> = {
  pioneer: "#1400FF", builder: "#0B1E6E", diversified: "#5A2BE6", holder: "#2F45D8", specialist: "#123A9C",
  former: "#3B3550", explorer: "#24242B", contract: "#33333B", burn: "#2A2A30",
};
export const LABELS: Record<string, { title: string; rule: string; line: string }> = {
  burn: { title: "BURN ADDRESS", rule: "A well-known address that tokens are sent to in order to destroy them. Nobody controls it.", line: "Tokens sent here are gone for good. Nobody holds this address." },
  contract: { title: "CONTRACT", rule: "The address is an app contract (exchange, router, vault or pool), not a wallet. Smart wallets (EIP-7702, ERC-4337 accounts such as Coinbase Smart Wallet, and Safe multisigs) count as wallets.", line: "This address is an app contract, not a personal wallet." },
  builder: { title: "STOCK BUILDER", rule: "Started at least one stock-paired token launch on Clanker v5 or BaseStonk (verified pools), from this wallet or its own smart wallet. Being named as creator on a launch another wallet started does not count.", line: "Launched tokens paired with tokenized stocks on Base." },
  pioneer: { title: "EQUITY PIONEER", rule: `First received a tokenized stock within ${GENESIS.pioneer_days} days of the first mint on Base (12 Aug 2026).`, line: "Among the first addresses to hold tokenized stocks on Base." },
  diversified: { title: "DIVERSIFIED HOLDER", rule: "Holds 5 or more tokenized stocks now.", line: "Holds a portfolio of tokenized stocks on Base." },
  holder: { title: "EQUITY HOLDER", rule: "Holds 2 to 4 tokenized stocks now.", line: "Part of the programmable equity economy on Base." },
  specialist: { title: "EQUITY SPECIALIST", rule: "Holds exactly 1 tokenized stock now.", line: "Conviction in one stock, onchain." },
  former: { title: "FORMER HOLDER", rule: "Received tokenized stocks before but holds none now.", line: "Was here early. The economy is still being built." },
  explorer: { title: "EARLY EXPLORER", rule: "Has never received a tokenized stock in this address.", line: "No tokenized stocks here yet. The economy is just getting started." },
};

const ADDR = /^0x[0-9a-fA-F]{40}$/;
const BURN = new Set(["0x0000000000000000000000000000000000000000", "0x000000000000000000000000000000000000dead", "0xdead000000000000000042069420694206942069"]);
const short = (a: string) => a.slice(0, 6) + "…" + a.slice(-4);
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtDate = (iso: string) => { const t = new Date(iso); return `${t.getUTCDate()} ${MON[t.getUTCMonth()]} ${t.getUTCFullYear()}`; }; // fixed format, independent of locale data

export async function stockId(db: PGlite, address: string, rpc: Rpc = publicRpc): Promise<{ status: number; body: J }> {
  if (!ADDR.test(address)) return { status: 400, body: { error: { code: "BAD_ADDRESS", message: "paste a Base wallet address (0x followed by 40 hex characters)" } } };
  const a = address.toLowerCase();
  const steps: Step[] = [];
  const step = async <T>(id: string, text: string, fn: () => Promise<T>, result: (v: T) => string) => { const t = Date.now(); const v = await fn(); steps.push({ id, text, result: result(v), ms: Date.now() - t }); return v; };

  const registered = (await db.query<{ n: number }>("SELECT count(*)::int n FROM assets")).rows[0].n;
  // tokens and the official NAV per token (only to pick the top holding; never shown)
  const toks = (await db.query<{ c: string; symbol: string; m: string; dec: number; nav: string | null; ndec: number | null }>(
    `SELECT a.contract_address c, a.symbol, a.multiplier_wad::text m, COALESCE((a.identity->>'decimals_onchain')::int, 8) dec,
            (SELECT r.answer::text FROM nav_feeds f JOIN nav_rounds r ON r.feed_address = f.feed_address WHERE lower(f.token_address) = lower(a.contract_address) ORDER BY r.updated_at DESC LIMIT 1) nav,
            (SELECT f.decimals FROM nav_feeds f WHERE lower(f.token_address) = lower(a.contract_address) LIMIT 1) ndec
       FROM assets a WHERE COALESCE((a.identity->>'total_supply_raw')::numeric, 0) > 0 OR a.identity->>'total_supply_raw' IS NULL ORDER BY a.symbol`)).rows;

  const block = BigInt(await rpc("eth_blockNumber", []));
  const kind = await step("wallet", "Checking the address on Base", async () => walletKind(rpc, a, "0x" + block.toString(16)), (k) => (k === "contract" ? "a contract (app, vault or router)" : "a wallet"));
  const isContract = kind === "contract";
  const bals = await step("holdings", `Reading ${toks.length} tokenized stocks on Base`, async () => multicall(rpc, toks.map((t) => ({ target: t.c, fn: "balanceOf", args: [a] })), block), (r) => { const n = r.filter((x) => x && BigInt(x) > 0n).length; return n ? `found ${n}` : "none held"; });
  const held = toks.map((t, i) => ({ ...t, bal: bals[i] ? BigInt(bals[i]!) : 0n })).filter((t) => t.bal > 0n);
  // top holding: largest value at the official NAV among NAV-backed holdings; otherwise the largest token balance
  const value = (t: (typeof held)[number]) => (t.nav && t.ndec !== null ? (Number(t.bal) / 10 ** t.dec) * (Number(BigInt(t.m) / 10n ** 12n) / 1e6) * (Number(t.nav) / 10 ** t.ndec) : null);
  const priced = held.filter((t) => value(t) !== null).sort((x, y) => value(y)! - value(x)!);
  const top = priced[0] ?? [...held].sort((x, y) => (y.bal > x.bal ? 1 : -1))[0] ?? null;

  const idx = await step("history", "Checking history since 12 Aug 2026", async () => (await db.query<{ first_block: string; first_time: string; first_token: string; is_contract: boolean }>("SELECT first_block::text, to_char(first_time AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') first_time, first_token, is_contract FROM holder_index WHERE address = $1", [a])).rows[0] ?? null,
    (r) => (r ? `first stock received ${fmtDate(r.first_time)}` : "no stock received before the index block"));
  const meta = (await db.query<{ to_block: string; to_time: string; wallets_ever: number; wallets_now: number }>("SELECT to_block::text, to_char(to_time AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') to_time, wallets_ever, wallets_now FROM holder_index_runs ORDER BY to_block DESC LIMIT 1")).rows[0] ?? null;
  const rank = await step("rank", `Ranking among ${meta ? meta.wallets_ever.toLocaleString("en-US") : "all"} wallets`, async () => {
    if (!idx || idx.is_contract || BURN.has(a) || !meta) return null;
    const r = (await db.query<{ n: number }>("SELECT count(*)::int n FROM holder_index WHERE NOT is_contract AND first_block < $1", [idx.first_block])).rows[0];
    let pct: number | null = null;
    if (held.length) {
      const d = (await db.query<{ below: number; total: number }>("SELECT count(*) FILTER (WHERE stocks_now < $1)::int below, count(*)::int total FROM holder_index WHERE NOT is_contract AND stocks_now > 0", [held.length])).rows[0];
      pct = d.total ? Math.floor((d.below / d.total) * 100) : null;
    }
    return { holder_rank: r.n + 1, of: meta.wallets_ever, more_stocks_than_pct: pct };
  }, (r) => (r ? `Holder #${r.holder_rank.toLocaleString("en-US")}` : isContract ? "contracts are not ranked" : "not ranked (no stock received before the index block)"));
  // only launches this address started count; Clanker lets a launcher name any wallet as creator (no starter record yet = not counted)
  const lc = await step("builder", "Checking Clanker, BaseStonk and Sento launches", async () => (await db.query<{ started: number; named: number }>(
    "SELECT count(*) FILTER (WHERE EXISTS (SELECT 1 FROM platform_launch_starters s WHERE s.chain_id = l.chain_id AND s.platform = l.platform AND s.pool_ref = l.pool_ref AND s.creator_started))::int started, count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM platform_launch_starters s WHERE s.chain_id = l.chain_id AND s.platform = l.platform AND s.pool_ref = l.pool_ref AND s.creator_started))::int named FROM platform_launches l WHERE l.platform IN ('clanker', 'basestonk', 'sento') AND lower(l.creator) = $1 AND (SELECT r.verdict FROM platform_pool_reviews r WHERE r.pool_ref = l.pool_ref ORDER BY r.checked_at DESC LIMIT 1) = 'CONFIRMED'", [a])).rows[0],
    (r) => (r.started ? `${r.started} stock-paired launch${r.started === 1 ? "" : "es"}` : r.named ? `named as creator on ${r.named} launch${r.named === 1 ? "" : "es"} another wallet started` : "none"));
  const launches = lc.started;

  // label: first rule that matches (documented in LABELS)
  const firstMs = idx ? Date.parse(idx.first_time) : null;
  // calendar days (UTC): the launch date (12 Aug 2026) is day 1
  const dayJoined = firstMs ? Math.round((Date.parse(new Date(firstMs).toISOString().slice(0, 10)) - Date.parse(GENESIS.launch_time.slice(0, 10))) / DAY) + 1 : null;
  // the index's wallet/contract verdict wins when the address is indexed, so the card and the rank always agree
  const contractFinal = idx ? idx.is_contract : isContract;
  const label = BURN.has(a) ? "burn" : contractFinal ? "contract" : launches > 0 ? "builder" : dayJoined !== null && dayJoined <= GENESIS.pioneer_days ? "pioneer" : held.length >= 5 ? "diversified" : held.length >= 2 ? "holder" : held.length === 1 ? "specialist" : idx ? "former" : "explorer";
  steps.push({ id: "card", text: "Drawing your Stock ID", result: LABELS[label].title, ms: 0 });

  return {
    status: 200,
    body: {
      data: {
        address: a, address_short: short(a), label, title: LABELS[label].title, line: LABELS[label].line, rule: LABELS[label].rule,
        stocks_held: held.length, held: held.map((t) => t.symbol), top_holding: top?.symbol ?? null,
        first_held: idx?.first_time ?? null, first_token_symbol: idx ? toks.find((t) => t.c.toLowerCase() === idx.first_token)?.symbol ?? null : null,
        day_joined: dayJoined, holder_rank: rank?.holder_rank ?? null, ranked_wallets: rank?.of ?? null, more_stocks_than_pct: rank?.more_stocks_than_pct ?? null,
        clanker_launches: launches, clanker_named_by_others: lc.named, is_contract: contractFinal,
        registry: { registered: registered, issued_on_base: toks.length },
        as_of: { holdings_block: block.toString(), index_block: meta?.to_block ?? null, index_time: meta?.to_time ?? null },
        steps,
      },
      meta: {
        edition: GENESIS.edition,
        method: {
          stocks_held: "balanceOf for every issued Coinbase tokenized stock on Base, one multicall at holdings_block (live).",
          top_holding: "Largest value at the latest official Chainlink NAV among holdings that have one; otherwise the largest token balance. Amounts are never shown or stored.",
          first_held: "Earliest block this address received any tokenized stock (value > 0), from every Transfer since the first mint (block 49,874,556).",
          day_joined: "Calendar day (UTC) of first_held counted from the first tokenized-stock mint on Base: 12 Aug 2026 is day 1.",
          holder_rank: "1 + the number of wallets that first received a tokenized stock in an earlier block. Wallets: no code, EIP-7702 accounts, ERC-4337 smart accounts (answer entryPoint()) or Safe multisigs (answer getThreshold()); app contracts are excluded. Ties share a rank.",
          more_stocks_than_pct: "Share of wallets holding at least one tokenized stock at index_block that hold fewer stocks than this address holds now.",
          clanker_launches: "Verified Clanker v5, BaseStonk and Sento launches (CONFIRMED pools) this address started: it sent the launch transaction, or its own ERC-4337 smart wallet did. Bankr does not record creators.",
          clanker_named_by_others: "Verified Clanker v5, BaseStonk and Sento launches that name this address as creator but were started by another wallet. Clanker lets a launcher name any wallet, so these are not counted as launches by this address.",
          labels: Object.fromEntries(Object.entries(LABELS).map(([k, v]) => [k, v.rule])),
        },
        context: "Base reported 100,000+ addresses holding tokenized stocks (Base, 28 Nov 2026). An address is not a person.",
        privacy: "Public chain data only. No amounts shown or stored; the looked-up address is not stored.",
        not_advice: "Facts from public chain data, not investment advice.",
      },
    },
  };
}

// ── card image (1200 × 1200) ─────────────────────────────────────────────
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
function orbit(seed: string, dot: number, empty: boolean): string {
  let h = 0; for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const rnd = () => ((h = (h * 1664525 + 1013904223) >>> 0) / 4294967296);
  const n = 10 + Math.floor(rnd() * 8), base = rnd() * 180, rx = 300 + rnd() * 80, ry = 70 + rnd() * 40;
  let g = "";
  for (let i = 0; i < n; i++) g += `<ellipse cx="0" cy="0" rx="${(rx - i * (rx - 120) / n).toFixed(1)}" ry="${(ry + i * 6).toFixed(1)}" fill="none" stroke="#fff" stroke-opacity="${(0.35 + 0.6 * i / n).toFixed(2)}" stroke-width="2" transform="rotate(${(base + i * (160 / n)).toFixed(1)})"/>`;
  g += empty ? `<circle r="38" fill="none" stroke="#fff" stroke-width="3" stroke-dasharray="6 8"/>` : `<circle r="${46 + Math.min(dot, 10) * 2}" fill="#fff"/>`;
  return g;
}
export function cardSvg(d: J): string {
  const n = (v: number | null | undefined) => (typeof v === "number" ? v.toLocaleString("en-US") : "—");
  const stats: [string, string][] = d.label === "explorer" ? [[n(d.registry?.registered), "Stocks registered"], [n(d.registry?.issued_on_base), "Issued on Base"], ["0", "Held here"]]
    : d.label === "contract" || d.label === "burn" ? [[n(d.stocks_held), "Stocks held"], ["—", "Not ranked"], ["—", d.label === "burn" ? "Burn address" : "Contract"]]
    : d.label === "builder" ? [[n(d.clanker_launches), d.clanker_launches === 1 ? "Stock launched" : "Stocks launched"], [d.holder_rank ? "#" + n(d.holder_rank) : "—", "Holder rank"], [n(d.stocks_held), "Stocks held"]]
    : [[d.holder_rank ? "#" + n(d.holder_rank) : "—", d.holder_rank ? "Holder rank" : "Rank pending"], [d.day_joined ? "Day " + n(d.day_joined) : "—", "Joined"], [n(d.stocks_held), "Stocks held"]];
  const extra = [d.top_holding ? `Top holding ${d.top_holding}` : null, typeof d.more_stocks_than_pct === "number" && d.stocks_held > 0 && d.more_stocks_than_pct >= 50 ? `More stocks than ${d.more_stocks_than_pct}% of holders` : null, d.first_held ? `First held ${fmtDate(d.first_held)}` : null].filter(Boolean).join("  ·  ");
  const line = String(d.line);
  const words = line.split(" "); const lines: string[] = []; let cur = "";
  for (const w of words) { if ((cur + " " + w).trim().length > 46) { lines.push(cur.trim()); cur = w; } else cur += " " + w; }
  if (cur.trim()) lines.push(cur.trim());
  const asOf = d.as_of?.index_time ? fmtDate(d.as_of.index_time) : fmtDate(new Date().toISOString());
  // 1200×630 (1.91:1): the shape X shows for link previews and wide images, so nothing is cropped
  const titleSize = d.title.length > 17 ? 58 : d.title.length > 14 ? 64 : 72;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<rect width="1200" height="630" fill="#000"/>
<rect x="20" y="20" width="1160" height="590" rx="32" fill="${COLOURS[d.label] ?? "#1400FF"}"/>
<defs><clipPath id="o"><rect x="700" y="20" width="480" height="590" rx="32"/></clipPath></defs>
<g clip-path="url(#o)"><g transform="translate(948,300) scale(0.82)">${orbit(d.address, d.stocks_held, d.label === "explorer")}</g></g>
<text x="72" y="92" font-family="JetBrains Mono" font-size="18" letter-spacing="2" fill="#fff" fill-opacity="0.85">STOCK ID · GENESIS EDITION</text>
<text x="72" y="134" font-family="JetBrains Mono" font-size="20" fill="#fff" fill-opacity="0.7">${esc(d.address_short)}</text>
<text x="70" y="${134 + titleSize + 18}" font-family="Inter" font-weight="700" font-size="${titleSize}" letter-spacing="-2" fill="#fff">${esc(d.title)}</text>
${lines.slice(0, 3).map((l, i) => `<text x="72" y="${134 + titleSize + 62 + i * 32}" font-family="Inter" font-size="24" fill="#fff" fill-opacity="0.9">${esc(l)}</text>`).join("")}
${stats.map(([v, l], i) => { const x = 72 + i * 202; return `<rect x="${x}" y="356" width="190" height="104" rx="14" fill="#fff" fill-opacity="0.1" stroke="#fff" stroke-opacity="0.22"/><text x="${x + 20}" y="388" font-family="JetBrains Mono" font-size="13" letter-spacing="1.5" fill="#fff" fill-opacity="0.75">${esc(l.toUpperCase())}</text><text x="${x + 20}" y="436" font-family="Inter" font-weight="600" font-size="${v.length > 6 ? 30 : 34}" letter-spacing="-0.5" fill="#fff">${esc(v)}</text>`; }).join("")}
${extra ? `<text x="72" y="500" font-family="Inter" font-size="16" fill="#fff" fill-opacity="0.8">${esc(extra)}</text>` : ""}
<text x="72" y="566" font-family="Inter" font-weight="600" font-size="26" letter-spacing="-0.8" fill="#fff">keldrin</text>
<text x="180" y="566" font-family="JetBrains Mono" font-size="14" fill="#fff" fill-opacity="0.6">Base · as of ${esc(asOf)} · usekeldrin.co/stockid</text>
</svg>`;
}

// resvg (WebAssembly) with bundled fonts; assets ship in assets/stockid (vercel.json includeFiles)
let ready: Promise<{ Resvg: any; fonts: Uint8Array[] }> | null = null;
function assets() {
  ready ??= (async () => {
    const dir = join(process.cwd(), "assets", "stockid");
    const mod = await import("@resvg/resvg-wasm");
    await mod.initWasm(readFileSync(join(dir, "resvg.wasm")));
    const fonts = ["Inter_400Regular.ttf", "Inter_600SemiBold.ttf", "Inter_700Bold.ttf", "JetBrainsMono_400Regular.ttf"].map((f) => new Uint8Array(readFileSync(join(dir, f))));
    return { Resvg: mod.Resvg, fonts };
  })();
  return ready;
}
/** Render any 1200-wide SVG with the bundled fonts (used by Stock ID and the stock share cards). */
export async function svgToPng(svg: string): Promise<Uint8Array> {
  const { Resvg, fonts } = await assets();
  return new Resvg(svg, { fitTo: { mode: "width", value: 1200 }, font: { fontBuffers: fonts, loadSystemFonts: false, defaultFontFamily: "Inter" } }).render().asPng();
}
export async function cardPng(d: J): Promise<Uint8Array> {
  const { Resvg, fonts } = await assets();
  const r = new Resvg(cardSvg(d), { fitTo: { mode: "width", value: 1200 }, font: { fontBuffers: fonts, loadSystemFonts: false, defaultFontFamily: "Inter" } });
  return r.render().asPng();
}

/** Campaign preview image for shared /stockid links (1200 × 630, X summary_large_image). */
export function campaignSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<rect width="1200" height="630" fill="#1400FF"/>
<g transform="translate(985,315) scale(0.86)">${orbit("stock-id-genesis-edition", 4, false)}</g>
<text x="72" y="92" font-family="Inter" font-weight="700" font-size="30" letter-spacing="2" fill="#fff">STOCK ID</text>
<text x="72" y="126" font-family="JetBrains Mono" font-size="18" fill="#fff" fill-opacity="0.8">GENESIS EDITION · BASE · 2026</text>
<text x="72" y="300" font-family="Inter" font-weight="700" font-size="84" letter-spacing="-2" fill="#fff">100,000+</text>
<text x="72" y="356" font-family="Inter" font-size="34" fill="#fff">addresses hold tokenized stocks on Base.</text>
<text x="72" y="440" font-family="Inter" font-weight="700" font-size="54" letter-spacing="-1" fill="#fff">Are you one of them?</text>
<text x="72" y="560" font-family="Inter" font-weight="700" font-size="30" fill="#fff">keldrin</text>
<text x="210" y="560" font-family="Inter" font-size="22" fill="#fff" fill-opacity="0.85">usekeldrin.co/stockid</text>
<text x="72" y="596" font-family="JetBrains Mono" font-size="14" fill="#fff" fill-opacity="0.6">"100,000+" as reported by Base (28 Nov 2026). Public chain data. Not investment advice.</text>
</svg>`;
}
export async function campaignPng(): Promise<Uint8Array> {
  const { Resvg, fonts } = await assets();
  return new Resvg(campaignSvg(), { fitTo: { mode: "width", value: 1200 }, font: { fontBuffers: fonts, loadSystemFonts: false, defaultFontFamily: "Inter" } }).render().asPng();
}

/** Partner campaign links shown on /stockid while a campaign is live (founder-approved Christmas banner, 2026-12-24).
 *  Keyed by stockid_campaigns.code. A live campaign with no link here shows no banner. Only https links on giftedstock. */
export const CAMPAIGN_LINKS: Record<string, string> = {
  khot3: "https://www.giftedstock.com/campaign/keldrin/khot3", // founder, 2026-12-24
};
/** Live partner campaigns for the /stockid banner (Part 2, 2026-12-25): only those with a known link, first-timer
 *  campaigns (rules v1 and v3) before the "anyone who reveals" one (v2). */
export type LiveCampaign = { title: string; ends_at: string; url: string; partner: "GiftedStock"; audience: "first_time" | "anyone" };
export function liveCampaignList(rows: { code: string; title: string; ends_at: string; rule_version: string }[], link: (code: string) => string | null = campaignLink): LiveCampaign[] {
  const out: LiveCampaign[] = rows.flatMap((r) => { const url = link(r.code); return url ? [{ title: r.title, ends_at: r.ends_at, url, partner: "GiftedStock" as const, audience: r.rule_version === "first_stock_v2" ? "anyone" as const : "first_time" as const }] : []; });
  return out.sort((x, y) => (x.audience === y.audience ? 0 : x.audience === "first_time" ? -1 : 1));
}
export function campaignLink(code: string): string | null {
  const u = CAMPAIGN_LINKS[code];
  if (!u) return null;
  try { const x = new URL(u); return x.protocol === "https:" && /(^|\.)giftedstock\.[a-z]+$/.test(x.hostname) ? x.href : null; } catch { return null; }
}

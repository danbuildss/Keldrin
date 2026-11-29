// Shareable stock cards (main-site plan step 2): built only from verified answers; dated; never advice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { openDb, upsertAsset } from "../src/db/db.ts";
import { handle } from "../src/api/server.ts";
import { stockCardData, stockCardSvg, resolveAsset, COVERAGE_COLOURS } from "../src/api/stockCard.ts";

const T = "0x00000000000000000000000000000000000000a1";
async function seeded() {
  const db = await openDb();
  await upsertAsset(db, { chain_id: 8453, contract_address: T, symbol_registry: "NVDAc", symbol_onchain: "NVDAc", name: "NVIDIA", decimals_registry: 8, decimals_onchain: 8, isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000000000000000000", registry_multiplier_double: 1, first_mint_date: null, observed_block: "1", checks: [], identity_state: "verified", total_supply_raw: "100" } as never);
  return db;
}
// a fake Asset Check with the evidence shapes the real one returns
const fakeCheck = async () => ({ status: 200, body: { data: { coverage_level: "full", checks: [
  { id: "nav_freshness", evidence: { nav: "149.61143864", updated_at: "2026-11-27T18:35:16.000Z" } },
  { id: "nav_dex_gap", evidence: { gap_pct: 1.623, threshold_pct: 2, gap_reflects_market_closure: true } },
] } } });

test("stock card: symbol or address resolves; values come from the check; dated; says not advice", async () => {
  const db = await seeded();
  try {
    assert.equal((await resolveAsset(db, "NVDAc"))?.contract_address, T);
    assert.equal((await resolveAsset(db, T.toUpperCase().replace("0X", "0x")))?.symbol, "NVDAc");
    assert.equal(await resolveAsset(db, "NOPEc"), null);
    const c = await stockCardData(db, "NVDAc", new Date("2026-11-29T20:00:00Z"), fakeCheck as never);
    assert.ok(c);
    assert.equal(c.coverage, "full");
    assert.equal(c.nav?.value, "149.61143864");
    assert.equal(c.gap?.pct, 1.623);
    assert.equal(c.next, null, "no scheduled corporate action in this DB: shown as none, never invented");
    const svg = stockCardSvg(c);
    assert.match(svg, /width="1200" height="630"/);
    assert.match(svg, />\$149\.61</);
    assert.match(svg, /Chainlink · 27 Nov 2026/);
    assert.match(svg, />\+1\.6%</);
    assert.match(svg, />none</);
    assert.match(svg, /as of 29 Nov 2026/);
    assert.match(svg, /Facts with evidence\. Not advice\./);
    assert.match(svg, new RegExp(`fill="${COVERAGE_COLOURS.full}"`));
    assert.doesNotMatch(svg, /\b(buy|sell|safe)\b/i, "no trading language");
  } finally { await db.close(); }
});

test("stock card: missing NAV and gap are shown as unknown, not filled in", async () => {
  const db = await seeded();
  try {
    const none = async () => ({ status: 200, body: { data: { coverage_level: "identity", checks: [{ id: "nav_feed", result: "unknown", code: "no_nav_feed", evidence: null }] } } });
    const c = await stockCardData(db, "NVDAc", new Date("2026-11-29T20:00:00Z"), none as never);
    const svg = stockCardSvg(c!);
    assert.match(svg, /no verified NAV feed yet/);
    assert.doesNotMatch(svg, /\$\d/, "no price appears when none is verified");
    assert.match(svg, /no verified price right now/);
    assert.equal((svg.match(/>OFFICIAL NAV</g) ?? []).length, 1, "each tile says something different");
    assert.match(svg, /IDENTITY COVERAGE/);
  } finally { await db.close(); }
});

test("stock card: without a NAV feed the verified DEX price is shown and labelled; a gap above threshold says so", async () => {
  const db = await seeded();
  try {
    const mk = async () => ({ status: 200, body: { data: { coverage_level: "market", checks: [{ id: "dex_price", evidence: { price_usd: "12.3456", venue: "uniswap_v3" } }] } } });
    const svg = stockCardSvg((await stockCardData(db, "NVDAc", new Date("2026-11-29T20:00:00Z"), mk as never))!);
    assert.match(svg, />DEX PRICE</);
    assert.match(svg, />\$12\.35</);
    assert.match(svg, /verified Uniswap pool/);
    const wide = async () => ({ status: 200, body: { data: { coverage_level: "full", checks: [{ id: "nav_freshness", evidence: { nav: "680.4", updated_at: "2026-11-27T18:35:16.000Z" } }, { id: "nav_dex_gap", evidence: { gap_pct: 5.1, threshold_pct: 2, gap_reflects_market_closure: true } }] } } });
    assert.match(stockCardSvg((await stockCardData(db, "NVDAc", new Date(), wide as never))!), /above the 2% threshold · market closed/);
  } finally { await db.close(); }
});

test("stock card routes: unknown stock is 404; the share page carries the card as its link preview", async () => {
  const db = await seeded();
  const srv = createServer((req, res) => void handle(db, req, res));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    assert.equal((await fetch(base + "/stocks/NOPEc")).status, 404);
    assert.equal((await fetch(base + "/stocks/NOPEc.png")).status, 404);
    // the card image itself (regression: "NVDAc.png" was read as the symbol and returned 404 in production)
    const img = await fetch(base + "/stocks/NVDAc.png");
    assert.equal(img.status, 200);
    assert.equal(img.headers.get("content-type"), "image/png");
    const bytes = new Uint8Array(await img.arrayBuffer());
    assert.deepEqual([...bytes.slice(1, 4)].map((b) => String.fromCharCode(b)).join(""), "PNG");
    assert.equal((await fetch(base + "/stocks/" + T + ".png")).status, 200, "by address too");
    const r = await fetch(base + "/stocks/NVDAc");
    assert.equal(r.status, 200);
    const html = await r.text();
    assert.match(html, /property="og:image" content="https:\/\/usekeldrin.co\/stocks\/NVDAc.png"/);
    assert.match(html, /url=\/explorer\?token=NVDAc/);
    assert.match(html, /not advice/);
  } finally { srv.close(); await db.close(); }
});

test("coverage colours: one palette across the product pages, the home page and the share cards; white text stays readable", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../public/site.css", import.meta.url), "utf8");
  const home = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const lum = (hex: string) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  for (const k of ["full", "market", "identity", "unverified"]) {
    const v = COVERAGE_COLOURS[k];
    assert.match(css, new RegExp(`--cov-${k}:${v}`, "i"), `site.css ${k}`);
    if (k !== "unverified") assert.match(home, new RegExp(`--cov-${k}:${v}`, "i"), `home ${k}`);
    assert.ok(1.05 / (lum(v) + 0.05) >= 4.5, `${k} ${v}: white text contrast below 4.5:1`);
  }
  assert.match(readFileSync(new URL("../public/explorer.html", import.meta.url), "utf8"), /covPill\(a\.coverage_level\)/, "the stock page uses the shared pill");
});


test("review fixes: overdue actions, stale NAV and failed reads are said plainly, never shown as 'none' or as fine", async () => {
  const db = await seeded();
  try {
    const base = { symbol: "NVDAc", name: "NVIDIA", contract: T, coverage: "full", gap: null, dex: null, as_of: "2026-11-29T20:00:00Z", nav_feed_missing: false };
    // an action whose expected date has passed but is not applied onchain yet
    const overdue = stockCardSvg({ ...base, nav: { value: "149.61", updated_at: "2026-11-27T18:35:16Z" }, nav_stale: false, degraded: false, next: { type: "dividend", per_share: "0.25", expected: "2026-11-20", overdue: true } });
    assert.match(overdue, /dividend · overdue since 20 Nov/);
    // a stale official NAV is marked stale
    const stale = stockCardSvg({ ...base, nav: { value: "149.61", updated_at: "2026-11-20T18:35:16Z" }, nav_stale: true, degraded: false, next: null });
    assert.match(stale, /Chainlink · 20 Nov 2026 · stale/);
    // a failed Asset Check: the card says unavailable, not "no NAV feed" and not "none"
    const down = async () => ({ status: 503, body: { error: { code: "UNAVAILABLE" } } });
    const c = (await stockCardData(db, "NVDAc", new Date("2026-11-29T20:00:00Z"), down as never))!;
    assert.equal(c.degraded, true);
    const svg = stockCardSvg(c);
    assert.match(svg, /NAV unavailable right now/);
    assert.doesNotMatch(svg, /no verified NAV feed yet/);
    // a symbol typed in another case still finds the one stock
    assert.equal((await stockCardData(db, "nvdac", new Date(), fakeCheck as never))?.symbol, "NVDAc");
  } finally { await db.close(); }
});

test("review fixes: people get an HTML 404 page; the card image of an unknown stock stays a JSON 404", async () => {
  const db = await seeded();
  const srv = createServer((req, res) => void handle(db, req, res));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    const page = await fetch(base + "/stocks/NOPEc");
    assert.equal(page.status, 404);
    assert.match(page.headers.get("content-type") ?? "", /text\/html/);
    assert.match(await page.text(), /Search the Explorer/);
    const xss = await fetch(base + "/stocks/a.b-c");
    assert.doesNotMatch(await xss.text(), /<script/);
    const ok = await (await fetch(base + "/stocks/NVDAc")).text();
    assert.match(ok, /rel="canonical" href="https:\/\/usekeldrin.co\/stocks\/NVDAc"/);
  } finally { srv.close(); await db.close(); }
});

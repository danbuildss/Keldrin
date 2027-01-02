// Public share cards (/cards) and the live gap table (/gaps): live data only, locked footer and flags, no free text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore plain browser module, no types
import * as C from "../public/cards.js";

const stock = (over: Record<string, any> = {}) => ({
  symbol: "NVDAc",
  nav: { nav: "180.25", updated_at: "2026-12-11T20:00:00Z" },
  nav_unavailable_reason: null,
  staleness: { state: "expected_closed" },
  dex: { price_usd: "182.50", nav_premium_pct: 1.248, depth_2pct_usd: 6844.79, thin_market: false, gap_reflects_market_closure: false, block: "123" },
  ...over,
});
const read = (f: string) => readFileSync(new URL(`../public/${f}`, import.meta.url), "utf8");

test("gapRow: a normal row shows NAV, DEX price, signed gap and depth with no flags", () => {
  const r = C.gapRow(stock());
  assert.equal(r.nav, "$180.25");
  assert.equal(r.dex, "$182.50");
  assert.equal(r.gap, "+1.25%");
  assert.equal(r.depth, "$6,845");
  assert.deepEqual(r.flags, []);
});

test("gapRow: a stale NAV withholds the gap even when the API sent a value", () => {
  const r = C.gapRow(stock({ staleness: { state: "unexpectedly_stale" } }));
  assert.equal(r.gap, "withheld");
  assert.equal(r.nav, "—");
  assert.ok(r.flags.includes("NAV stale"));
  const missing = C.gapRow(stock({ nav: null, nav_unavailable_reason: "phase_not_reviewed", staleness: { state: "unknown" } }));
  assert.equal(missing.gap, "withheld");
  assert.deepEqual(missing.flags, ["NAV unavailable"]);
  for (const state of ["unknown", "calendar_not_covered", undefined]) {
    const r2 = C.gapRow(stock({ staleness: { state } }));
    assert.equal(r2.gap, "withheld", `fails closed for ${state}`);
    assert.equal(r2.nav, "—");
    assert.ok(r2.flags.includes("NAV freshness unknown"));
  }
  assert.equal(C.gapRow(stock({ staleness: { state: "fresh" } })).gap, "+1.25%");
});

test("gapRow: no DEX price, thin market and market closure are always flagged", () => {
  const none = C.gapRow(stock({ dex: { price_usd: null, nav_premium_pct: 3, unavailable_reason: "no_pool_with_usable_depth" } }));
  assert.equal(none.dex, "—");
  assert.equal(none.gap, "—", "no number is invented without a DEX price");
  assert.ok(none.flags.includes("no DEX price"));
  const thin = C.gapRow(stock({ dex: { ...stock().dex, thin_market: true, gap_reflects_market_closure: true } }));
  assert.ok(thin.flags.includes("thin market"));
  assert.ok(thin.flags.includes("outside regular hours"));
});

test("footer and source line are locked: source endpoint, time, 'facts, not advice'", () => {
  const f = C.footerLine("gap", "2026-12-13T18:32:30.465Z");
  assert.equal(f, "source: usekeldrin.co/v1/overview · as of 13 Dec 2026, 18:32 UTC · facts, not advice");
  for (const k of Object.keys(C.TEMPLATES)) {
    assert.match(C.footerLine(k, "2026-12-13T00:00:00Z"), /^source: usekeldrin\.co\/v1\/.+ · as of .+ · facts, not advice$/);
    const reply = C.sourceReply(k, "2026-12-13T00:00:00Z", "NVDAc");
    assert.match(reply, /usekeldrin\.co/);
    assert.doesNotMatch(reply, /\b(buy|sell|safe to trade|signal|opportunit)/i, "never a trade call");
  }
});

test("parseQuery: only known cards and known symbols are accepted; anything else is ignored", () => {
  const syms = ["AAPLc", "NVDAc"];
  assert.deepEqual(C.parseQuery("?card=stock&stock=NVDAc", syms), { card: "stock", stock: "NVDAc" });
  assert.deepEqual(C.parseQuery("?card=<script>&stock=EVIL&note=hello", syms), { card: "gap", stock: "AAPLc" });
  assert.deepEqual(C.parseQuery("?card=__proto__", syms), { card: "gap", stock: "AAPLc" });
  assert.deepEqual(C.parseQuery("", []), { card: "gap", stock: null });
});

test("weekRow: only sec.gov filing links are kept; rows sort by date", () => {
  const ok = C.weekRow({ ticker: "WDCc", event_type: "dividend", per_share: "0.125", expected_adjustment_date: "2026-12-17", sec_filing_url: "https://www.sec.gov/Archives/x.htm" });
  assert.equal(ok.filingUrl, "https://www.sec.gov/Archives/x.htm");
  assert.equal(ok.filing, "SEC filing");
  assert.equal(ok.perShare, "$0.125 per share");
  const bad = C.weekRow({ ticker: "ZMc", event_type: "dividend", sec_filing_url: "https://evil.example/sec.gov" });
  assert.equal(bad.filingUrl, null);
  assert.equal(bad.filing, "no filing linked");
  const rows = C.weekRows({ data: [{ ticker: "B", expected_adjustment_date: "2026-12-18" }, { ticker: "A", expected_adjustment_date: "2026-12-15" }] });
  assert.deepEqual(rows.map((r: any) => r.symbol), ["A", "B"]);
});

test("/cards has no free-text input; /gaps and /cards draw only from the live API", () => {
  const cards = read("cards.html");
  assert.doesNotMatch(cards, /<textarea|<input(?![^>]*type="(?:checkbox|radio)")/i, "no box to type text into a card");
  assert.match(cards, /getJson\("\/v1\/overview"\)/);
  assert.match(cards, /getJson\("\/v1\/events\?within_days=7"\)/);
  const gaps = read("gaps.html");
  assert.match(gaps, /getJson\("\/v1\/overview"\)/);
  assert.match(gaps, /esc\(/, "values are escaped");
  for (const page of [cards, gaps]) assert.match(page, /\/verification#gaps/, "links the method");
});

test("/methodology points to the method section, and the new pages are in the footer and sitemap", () => {
  const v = JSON.parse(read("../vercel.json"));
  assert.deepEqual(v.redirects, [{ source: "/", has: [{ type: "host", value: "app.usekeldrin.co" }], destination: "/overview", permanent: false }, { source: "/methodology", destination: "/verification#gaps", permanent: false }, { source: "/transparency", destination: "/analytics", permanent: true }]);
  assert.match(read("verification.html"), /<section[^>]*id="gaps"/);
  const site = read("site.js");
  assert.match(site, /href="\/gaps"/);
  assert.match(site, /href="\/cards"/);
  const map = read("sitemap.xml");
  assert.match(map, /usekeldrin\.co\/gaps</);
  assert.match(map, /usekeldrin\.co\/cards</);
});

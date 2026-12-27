// Phase 12 tests: website page and the feedback route.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { openDb } from "../src/db/db.ts";
import { handle } from "../src/api/server.ts";

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");

test("site: lowercase wordmark, Somehow Internet footer, honest live numbers, no metered call, reduced-motion support", () => {
  assert.match(html, /A product of <a href="https:\/\/somehowinternet.app\/"[^>]*>Somehow Internet<\/a>\./);
  assert.match(html, /href="https:\/\/x.com\/usekeldrin"/, "official X account linked");
  assert.doesNotMatch(html, /confirmed records/, "no ambiguous metric labels");
  assert.doesNotMatch(html, />Keldrin</, "the wordmark is lowercase");
  assert.match(html, /prefers-reduced-motion/);
  assert.match(html, /fetch\("\/health"|getJson\("\/health"\)/);
  assert.doesNotMatch(html, /getJson\("\/v1\/snapshot|fetch\("\/v1\/snapshot/, "the page must not spend visitors' free tries");
  const srcs = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ["/_vercel/insights/script.js"], "no third-party scripts: only Vercel Analytics from our own origin");
  assert.match(html, /Not affiliated with Base, Coinbase or Chainlink/);
  assert.match(html, /Never sold or shared/);
});

async function server() {
  const db = await openDb();
  const srv = createServer((req, res) => void handle(db, req, res));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const post = (body: unknown, ip = "5.5.5.5") => fetch(base + "/v1/feedback", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: typeof body === "string" ? body : JSON.stringify(body) });
  return { db, srv, base, post };
}

test("feedback: validated, stored with a hashed client (no IP), honeypot ignored, 5 per client per day", async () => {
  const { db, srv, base, post } = await server();
  try {
    assert.equal((await post({ email: "nope" })).status, 400);
    assert.equal((await post({ email: "a@b.co", x: "has space" })).status, 400);
    assert.equal((await post({ email: "a@b.co", message: "x".repeat(1001) })).status, 400);
    assert.equal((await post("{not json")).status, 400);
    assert.equal((await post({ email: "bot@b.co", website: "spam" })).status, 200);
    const ok = await post({ email: "dev@example.com", x: "@builder_1", message: "more feeds please" });
    assert.equal(ok.status, 200);
    const rows = (await db.query<Record<string, unknown>>("SELECT email, x_handle, message, client_hash FROM feedback")).rows;
    assert.equal(rows.length, 1, "the honeypot submission is not stored");
    assert.equal(rows[0].x_handle, "builder_1");
    assert.ok(!JSON.stringify(rows).includes("5.5.5.5"));
    for (let i = 0; i < 4; i++) assert.equal((await post({ email: `d${i}@example.com` })).status, 200);
    assert.equal((await post({ email: "six@example.com" })).status, 429);
    assert.equal((await post({ email: "other@example.com" }, "6.6.6.6")).status, 200, "another client is not limited");
    assert.ok([404, 405].includes((await fetch(base + "/v1/feedback")).status), "GET is not a feedback route");
    assert.equal((await fetch(base + "/v1/events", { method: "POST" })).status, 405, "other routes stay read-only");
    assert.equal((await fetch(base + "/v1")).status, 200, "API index at /v1");
  } finally {
    srv.close();
    await db.close();
  }
});

test("product pages: no hard-coded financial figures; every number comes from the API at load time", () => {
  for (const f of ["explorer", "playground", "analytics", "adoption", "docs", "contact", "cards", "gaps", "status", "mismatches"]) {
    const page = readFileSync(new URL(`../public/${f}.html`, import.meta.url), "utf8");
    const body = page.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "").replace(/\$0\.05 USDC/g, "PRICE")
      // a worked example frozen at a stated date and block (docs#depth) is a dated snapshot, not a live figure
      .replace(/<div class="dated-example">[\s\S]*?<\/div>/g, "");
    assert.doesNotMatch(body, /\$\s?\d/, `${f}: a dollar figure is hard-coded`);
    assert.doesNotMatch(body, /\b\d{2,3},\d{3}\b/, `${f}: a count is hard-coded`);
    assert.match(page, /A product of|nav\(/, `${f}: shared nav/footer`);
  }
});

test("privacy and terms: one page, linked from every footer, naming everything keldrin stores", () => {
  const legal = readFileSync(new URL("../public/legal.html", import.meta.url), "utf8");
  for (const must of [/Feedback form/, /salted one-way hash/, /About 3 days/, /paying wallet address/, /Vercel Web Analytics/, /no cookies/, /is investment, legal or tax advice/, /not affiliated/, /300 requests per minute/])
    assert.match(legal, must);
  assert.match(html, /href="\/legal"/, "home footer links the page");
  assert.match(readFileSync(new URL("../public/site.js", import.meta.url), "utf8"), /href="\/legal"/, "shared footer links the page");
});

test("community: official X and Telegram links with their brand marks on home, product footer, Stock ID, docs and contact", () => {
  const read = (f: string) => readFileSync(new URL(`../public/${f}`, import.meta.url), "utf8");
  const X_MARK = "M18.244 2.25h3.308l-7.227 8.26", TG_MARK = "M11.944 0A12 12 0 0 0 0 12";
  for (const f of ["index.html", "site.js", "stockid.html", "stockid/stats.html", "contact.html"]) {
    const page = read(f);
    assert.match(page, /href="https:\/\/t\.me\/usekeldrin"/, `${f}: Telegram link`);
    assert.match(page, /href="https:\/\/x\.com\/usekeldrin"/, `${f}: X link`);
    assert.ok(page.includes(X_MARK) && page.includes(TG_MARK), `${f}: official marks, not generic icons`);
  }
  assert.match(read("docs.html"), /href="https:\/\/t\.me\/usekeldrin"/);
  // the community line after a Stock ID reveal is optional, never a requirement
  assert.match(read("stockid.html"), /Optional\. Your Stock ID never depends on it\./);
  assert.doesNotMatch(read("stockid.html"), /join to (reveal|unlock|get)/i);
});

test("token: footers point to the one official address page, none says there is no token", () => {
  const read = (f: string) => readFileSync(new URL(`../public/${f}`, import.meta.url), "utf8");
  for (const f of ["index.html", "stockid.html", "stockid/stats.html", "site.js"]) {
    assert.doesNotMatch(read(f), /no official token/, f);
    assert.match(read(f), /The only official \$KELD address is at <a href="\/token">usekeldrin\.co\/token<\/a>/, f);
  }
  assert.match(read("stockid.html"), /Stock ID is not associated with any airdrop, token or financial reward and is not connected to \$KELD/);
  assert.match(read("sitemap.xml"), /usekeldrin\.co\/token</);
});

test("token page: addresses only in the constants block, empty or malformed shows Coming at launch, copy rules hold", () => {
  const html = readFileSync(new URL("../public/token.html", import.meta.url), "utf8");
  const block = html.match(/<script type="application\/json" id="keld">([\s\S]*?)<\/script>/);
  assert.ok(block, "constants block");
  const K = JSON.parse(block![1]);
  for (const k of ["CONTRACT_ADDRESS", "PROJECT_WALLET", "LAUNCH_DATE", "POOL_URL", "VENUES"]) assert.ok(k in K, k);
  assert.ok(Array.isArray(K.VENUES));
  for (const k of ["CONTRACT_ADDRESS", "PROJECT_WALLET"]) assert.ok(K[k] === "" || /^0x[0-9a-fA-F]{40}$/.test(K[k]), k);
  const rest = html.replace(block![0], "");
  assert.doesNotMatch(rest, /0x[0-9a-fA-F]{6,}/, "no address outside the constants block");
  assert.match(rest, /\^0x\[0-9a-fA-F\]\{40\}\$/, "format check before display");
  assert.match(rest, /Coming at launch/);
  assert.match(rest, /v\.url\.toLowerCase\(\)\.includes\(ca\.toLowerCase\(\)\)/, "a venue link must contain the official address");
  const visible = rest.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ");
  for (const bad of [/fair launch/i, /TSLAc/, /partnership/i, /yield/i, /dividend/i, /cccc/i, /\bprice\b/i, /market cap/i, /perk/i, /no official token/i]) assert.doesNotMatch(visible, bad, String(bad));
  assert.match(visible, /The data stays free\. The token is optional\./);
  assert.match(visible, /after a short opening sniper-protection period/);
  // 2026-12-09: grants and bounties pay for work, never for holding; suggestions are open to anyone, so holding unlocks nothing
  assert.match(visible, /A grant is for the work, not for holding \$KELD\./);
  assert.match(visible, /A bounty is for the finding, not for holding \$KELD\./);
  assert.match(visible, /Anyone, holder or not, can suggest/);
  assert.match(visible, /it is not a vote/);
  assert.doesNotMatch(visible, /only holders/i);
});

test("menu (2026-12-26 restructure): Products, Developers, Ecosystem, Research, Roadmap, with Stock ID and Start building on the right; every page link still reachable", () => {
  const js = readFileSync(new URL("../public/site.js", import.meta.url), "utf8");
  for (const href of ["/stockid", "/explorer", "/adoption", "/status", "/contact", "/docs", "/playground", "/agents", "/research", "/built-with", "/build", "/roadmap", "/ecosystem", "/core", "/guard", "/terminal", "/requests", "/investigations", "/docs#start60"]) assert.ok(js.includes(`"${href}"`) || js.includes(`href="${href}"`), href);
  assert.match(js, /aria-expanded/);
  assert.match(js, /key === "Escape"/);
  assert.match(readFileSync(new URL("../public/index.html", import.meta.url), "utf8"), /<nav id="nav"><\/nav>/, "home uses the shared menu");
  // 2026-12-09: three links per dropdown; the rest live in a four-column footer on every page
  const menu = js.slice(js.indexOf("const MENU"), js.indexOf("const NAV_CSS"));
  // 2026-12-15 site cleanup: Status joins Verification under Products
  // 2026-12-24: Ecosystem dropdown (Built with keldrin, Research, Builder campaign)
  // 2026-12-26 restructure (founder-approved): Products 6 + 2 live tools, Developers 5, Ecosystem 3, Research 3
  // 2026-12-26 regroup: Live tools also lists Gaps, Mismatch board and Stock cards
  // 2026-12-26 starter kits: Developers adds Starter kits
  assert.equal((menu.match(/\["\//g) || []).length, 23, "twenty-three dropdown links");
  const foot = js.slice(js.indexOf("const FOOT"), js.indexOf("const MENU"));
  for (const h of ["Products", "Live tools", "Developers", "Transparency", "Company"]) assert.match(foot, new RegExp(`<h5>${h}</h5>`), h);
  for (const href of ["/verification", "/status", "/mismatches", "/analytics", "/roadmap", "/contact", "/token", "/legal", "/built-with", "/research"]) assert.ok(foot.includes(`href="${href}"`), `footer ${href}`);
  // footer: Products 6, Live tools 5, Developers 6 (with Starter kits), Transparency 4, Company 6
  const cols = [...foot.matchAll(/<h5>[^<]+<\/h5>((?:<a [^>]*>[^<]*<\/a>)+)/g)].map((m) => (m[1].match(/<a /g) || []).length);
  assert.deepEqual(cols, [6, 5, 6, 4, 6]);
});

test("Built with keldrin: one card per confirmed integration, logos only from the recorded sources, case study numbers dated", async () => {
  const html = readFileSync(new URL("../public/built-with.html", import.meta.url), "utf8");
  const { CONFIRMED_INTEGRATIONS } = await import("../src/api/stats.ts");
  const names = [...html.slice(html.indexOf("const TEAMS")).matchAll(/^  \["([^"]+)", "/gm)].map((m) => m[1]);
  assert.deepEqual(names, CONFIRMED_INTEGRATIONS.map((i) => i.name), "same teams, same order as /v1/stats");
  const sources = readFileSync(new URL("../public/logos/SOURCES.md", import.meta.url), "utf8");
  for (const [, file] of html.matchAll(/: "([a-z0-9]+)"(?=[,\s}])/g)) if (existsSync(new URL(`../public/logos/${file}.png`, import.meta.url))) assert.match(sources, new RegExp(`\\| ${file}\\.png \\|`), `${file}.png has a recorded source`);
  for (const u of html.matchAll(/"(https:\/\/[^"]+)"/g)) assert.ok(!/\.(png|svg|jpg|webp)/.test(u[1]), "logos are served from keldrin, never hotlinked");
  const cs = readFileSync(new URL("../public/built-with/chipworks.html", import.meta.url), "utf8");
  assert.match(cs, /Checked by keldrin on 24 Dec 2026/);
  assert.match(cs, /not investment advice/i);
});

test("products page: five families, ticker examples, every listed endpoint and MCP tool exists", async () => {
  const html = readFileSync(new URL("../public/products.html", import.meta.url), "utf8");
  for (const h of ["Tokenized Stocks", "Asset Verification", "Market Events", "Adoption Intelligence", "Reports"]) assert.match(html, new RegExp(`<h2>${h}</h2>`), h);
  const spec = JSON.parse(readFileSync(new URL("../openapi/keldrin.v1.json", import.meta.url), "utf8"));
  const routes = [...html.matchAll(/<code>GET (\/[^<\s?]+)/g)].map((m) => m[1].replace(/\/NVDA(?=\/|$)/, "/{contract}"));
  assert.ok(routes.length >= 15, "lists the live endpoints");
  for (const r of routes) assert.ok(spec.paths[r], `products page lists ${r}, which is in openapi.json`);
  const { TOOLS } = await import("../src/api/mcp.ts");
  const names = new Set((TOOLS as { name: string }[]).map((t) => t.name));
  const listed = [...html.matchAll(/<code>([a-z]+_[a-z_]+)<\/code>/g)].map((m) => m[1]);
  for (const t of listed) assert.ok(names.has(t), `MCP tool ${t} exists`);
  assert.equal(new Set(listed).size, names.size, "every MCP tool appears on the page");
  // no hard-coded counts: the stats are filled from /health and tools/list
  assert.match(html, /getJson\("\/health"\)/);
  assert.doesNotMatch(html, /never gated|100% free/i);
  assert.match(readFileSync(new URL("../public/sitemap.xml", import.meta.url), "utf8"), /usekeldrin\.co\/core</);
});

test("product catalog: menu, footer and product pages agree with products.json; stages honest; no 'free'", () => {
  const cat = JSON.parse(readFileSync(new URL("../public/products.json", import.meta.url), "utf8"));
  const js = readFileSync(new URL("../public/site.js", import.meta.url), "utf8");
  const menu = js.slice(js.indexOf("const MENU"), js.indexOf("const NAV_CSS"));
  const foot = js.slice(js.indexOf("const FOOT"), js.indexOf("const MENU"));
  assert.deepEqual(cat.products.map((p) => p.id), ["core", "terminal", "guard", "investigations", "requests", "stockid"], "the six approved products, in order");
  for (const p of cat.products) {
    assert.ok(["live", "planned"].includes(p.stage), `${p.id} stage`);
    assert.ok(menu.includes(`["${p.url}", "${p.short}", "${p.line.replace(/ for the assets your app depends on| for tokenized equities/, "")}`) || menu.includes(`["${p.url}", "${p.short}",`), `${p.id} in the menu`);
    const m = menu.match(new RegExp(`\\["${p.url}", "${p.short}", "[^"]*", "(live|planned)"\\]`));
    assert.ok(m, `${p.id} menu entry has a stage`); assert.equal(m[1], p.stage, `${p.id}: menu stage matches the catalog`);
    assert.ok(foot.includes(`href="${p.url}"`), `${p.id} in the footer`);
    for (const i of p.inside) assert.ok(["live", "planned", "data-live"].includes(i.s), `${p.id}: ${i.t}`);
    if (p.stage === "planned") assert.ok(!p.inside.some((i) => i.s === "live" && /webhook|monitoring|watchlist/i.test(i.t)), `${p.id}: nothing planned is marked live`);
  }
  for (const id of ["guard", "terminal", "requests"]) {
    const html = readFileSync(new URL(`../public/${id}.html`, import.meta.url), "utf8");
    assert.match(html, new RegExp(`data-id="${id}"`)); assert.match(html, /<nav id="nav"><\/nav>/); assert.match(html, /\(planned\)/i, `${id} title says planned`);
  }
  const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.deepEqual(vercel.rewrites[0], { source: "/core", destination: "/products" }, "/core serves the Core page; /products keeps working");
  for (const f of ["products.json", "product.js", "guard.html", "terminal.html", "requests.html", "ecosystem.html"]) {
    const t = readFileSync(new URL(`../public/${f}`, import.meta.url), "utf8").replace(/<[^>]+>/g, " ");
    assert.doesNotMatch(t, /\bfree\b/i, `${f} must not say "free"`);
    assert.doesNotMatch(t, /\$KELD|guarantee(?!s? against losses)/i, `${f}: no token or guarantee language`);
    assert.doesNotMatch(t.replace(/never a trading signal or a \\?"safe to trade\\?" verdict/g, ""), /safe to trade/i, `${f}: "safe to trade" only in the disclaimer`);
  }
  assert.doesNotMatch(foot, /Free API/, "footer tagline no longer says free");
  const sm = readFileSync(new URL("../public/sitemap.xml", import.meta.url), "utf8");
  for (const u of ["core", "guard", "terminal", "requests", "ecosystem"]) assert.match(sm, new RegExp(`usekeldrin\\.co/${u}<`));
});

test("starter kits: pages, honest card states, no 'free', 'safe' only as a disclaimer, linked and in the sitemap", async () => {
  const rd = (f: string) => readFileSync(new URL(`../public/${f}`, import.meta.url), "utf8");
  for (const f of ["kits.html", "kits/launch.html", "kits/agent.html"]) {
    const html = rd(f), text = html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ");
    assert.match(html, /<nav id="nav"><\/nav>/, `${f} uses the shared menu`);
    assert.doesNotMatch(text, /\bfree\b/i, `${f}: no "free"`);
    assert.doesNotMatch(text, /\$KELD/, `${f}: no token talk`);
    for (const m of text.matchAll(/.{0,40}\bsafe\b.{0,40}/gi)) assert.match(m[0], /never|not a|still not|or a "safe/i, `${f}: "safe" only in a negation: ${m[0]}`);
    assert.doesNotMatch(text, /verified by keldrin/i, `${f}: the badge says "checked by keldrin"`);
  }
  assert.match(rd("kits/launch.html"), /href="\/kits\/keldrin-card\.js" download/);
  assert.match(rd("kits/agent.html"), /claude mcp add --transport http keldrin https:\/\/usekeldrin\.co\/mcp/);
  assert.match(rd("docs.html"), /\/v1\/assets\/[^"<\s]*\/check/, "kits call a documented endpoint (Asset Check)");
  for (const f of ["docs.html", "ecosystem.html", "build.html"]) assert.match(rd(f), /href="\/kits"/, `${f} links the kits`);
  const sm = rd("sitemap.xml");
  for (const u of ["kits", "kits/launch", "kits/agent"]) assert.match(sm, new RegExp(`usekeldrin\\.co/${u}<`));

  // the card, against simulated answers: never a pass when keldrin can't answer; untracked tokens say so
  const check = (status: string) => ({ data: { token: "0xb2", symbol: "NVDAc", status, counts: { pass: 7, review: 1, fail: 0, unknown: 0 }, checked_at: new Date().toISOString(),
    checks: [{ id: "identity", result: "pass", detail: "ok" }, { id: "market_session", result: "review", detail: "market closed" }] } });
  const answers: Record<string, () => Response> = {
    pass: () => new Response(JSON.stringify(check("all_checks_passed")), { status: 200 }),
    review: () => new Response(JSON.stringify(check("review_required")), { status: 200 }),
    fail: () => new Response(JSON.stringify(check("verification_failed")), { status: 200 }),
    unknown: () => new Response(JSON.stringify(check("insufficient_information")), { status: 200 }),
    untracked: () => new Response(JSON.stringify({ error: { code: "UNKNOWN_ASSET" } }), { status: 404 }),
    down: () => new Response("oops", { status: 503 }),
    badticker: () => new Response(JSON.stringify({ error: { code: "BAD_ADDRESS" } }), { status: 400 }),
    hostile: () => new Response(JSON.stringify({ data: { ...check("verification_failed").data, symbol: "<img src=x onerror=alert(1)>",
      checks: [{ id: "nav_dex_gap", result: "fail", detail: '"><script>x</script>' }] } }), { status: 200 }),
  };
  const realFetch = globalThis.fetch;
  const { renderKeldrinCard } = await import("../public/kits/keldrin-card.js");
  try {
    const out: Record<string, string> = {};
    for (const k of Object.keys(answers)) {
      globalThis.fetch = (async () => answers[k]()) as typeof fetch;
      const el = { innerHTML: "" } as { innerHTML: string };
      await renderKeldrinCard(el as unknown as HTMLElement, "NVDAc");
      out[k] = el.innerHTML;
    }
    assert.match(out.pass, /All checks passed/); assert.match(out.pass, /checked by keldrin/);
    assert.match(out.review, /Needs review/); assert.match(out.fail, /Check failed/); assert.match(out.unknown, /Not enough information/);
    assert.match(out.untracked, /not a tokenized stock keldrin tracks/);
    assert.match(out.badticker, /not a tokenized stock keldrin tracks/);
    assert.doesNotMatch(out.hostile, /<img|<script/, "API strings are escaped");
    assert.match(out.hostile, /DEX vs official price/, "a failing check outside the default rows is still shown");
    assert.match(out.down, /unavailable/); assert.doesNotMatch(out.down, /passed/i, "never a pass when keldrin is down");
    for (const v of Object.values(out)) assert.doesNotMatch(v, /\bsafe\b/i);
  } finally { globalThis.fetch = realFetch; }
});

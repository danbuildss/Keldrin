// Content Desk (founder-approved 2026-12-18): live post drafts in /admin. Fixed templates fill every number from
// keldrin's own data; Approve re-reads; Skip needs a reason; nothing posts; admin key only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { openDb } from "../src/db/db.ts";
import { handle } from "../src/api/server.ts";
import { deskWeek, weekendDrafts, weekAheadDrafts, howItWorksDrafts, chartDrafts, todayDrafts, newListingsDraft, coveredListings, verifiedDrafts, buildingDrafts, contentDesk, markItem, buildDesk, upcoming, sha16 } from "../src/api/contentDesk.ts";
import { TEMPLATES, DESK_TEMPLATES, rankRows, issuanceRows, compareTiles, parseQuery, footerLine } from "../public/cards.js";

const KEY = "k".repeat(32);
const A = "0xb20000000000000000000078ee7ce2fE4908108C";
const NOW = new Date("2026-12-18T18:05:00Z"); // a Friday
const ev = (o: Record<string, unknown>) => ({ event_id: "cal:" + String(o.ticker), chain_id: 8453, ticker: "NVDAc", contract_address: A, event_type: "dividend", status: "predicted", confidence: "high", expected_adjustment_date: "2026-12-23", adjusted_at: null, per_share: "0.25", sec_filing_url: "https://www.sec.gov/x.htm", quoted_text: "declared a cash dividend of $0.25", updated_at: "2026-12-01T00:00:00Z", ...o }) as any;
const stock = (symbol: string, depth: number) => ({ symbol, dex: { price_usd: "100.5", depth_2pct_usd: depth } });
const OV = (depthTop = 617079) => ({ status: 200, body: { data: { market: { next_open: "2026-12-21T14:30:00.000Z" }, stocks: [stock("NVDAc", depthTop), stock("AMZNc", 541045), stock("METAc", 305980), stock("GOOGLc", 239445), stock("ANTc", 228778), stock("TSLAc", 1000), { symbol: "XNAVc", dex: null }] }, meta: {} }, at: Date.parse("2026-12-18T18:04:00Z") });

test("desk week: Mon to Fri of this week; on Saturday and Sunday, next week", () => {
  assert.equal(deskWeek(NOW).start, "2026-12-14");
  assert.deepEqual(deskWeek(new Date("2026-12-19T09:00:00Z")).days, ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"]);
  assert.equal(deskWeek(new Date("2026-12-20T23:59:00Z")).start, "2026-12-21");
  assert.equal(deskWeek(new Date("2026-12-21T00:00:00Z")).start, "2026-12-21");
});

test("templates: every number in a draft comes from the data; empty data gives no draft", () => {
  const evs = [ev({ ticker: "NEMc", expected_adjustment_date: "2026-12-21", per_share: "0.26" }), ev({ ticker: "NVDAc" })];
  const w = weekAheadDrafts(evs, "2026-12-21", NOW.toISOString());
  assert.match(w[0].text, /2 corporate actions/);
  assert.match(w[0].text, /NEMc dividend \$0\.26\/share \(21 Dec\)/);
  assert.match(w[0].text, /not yet applied onchain/);
  assert.match(w[1].text, /sec\.gov/, "the filing variant quotes the filing and links it");
  assert.deepEqual(weekAheadDrafts([], "2026-12-21", NOW.toISOString()), []);
  const c = chartDrafts(OV().body.data.stocks, "2026-12-23", NOW.toISOString());
  assert.match(c[0].text, /1\. NVDAc \$617,079\n2\. AMZNc \$541,045/);
  assert.ok(!c[0].text.includes("XNAVc") && !c[0].text.includes("TSLAc"), "top five only, stocks without a DEX price left out");
  assert.deepEqual(chartDrafts(OV().body.data.stocks.slice(0, 3), "2026-12-23", NOW.toISOString()), [], "under five priced stocks: no chart");
  const counts = verifiedDrafts([], { tracked: 529, issued: 247, not_issued: 282 }, "2026-12-24", NOW.toISOString());
  assert.match(counts[0].text, /^keldrin tracks 529 tokenized stocks.*247 have supply onchain and 282 are registered, not yet issued/s);
  assert.deepEqual(verifiedDrafts([], { tracked: 529, issued: 247, not_issued: 280 }, "2026-12-24", NOW.toISOString()), [], "two tokens unread: no count post (fail closed, as /v1/stats)");
  assert.deepEqual(buildingDrafts(null, "2026-12-25", NOW.toISOString()), []);
  const b = buildingDrafts({ requests_external: 46887, external_clients_approx: 1907, returning_external_clients_approx: 438, since: "2026-11-29T13:40:41Z", window_days: 90 }, "2026-12-25", NOW.toISOString());
  assert.match(b[0].text, /46,887 external API requests since 29 Nov/);
  assert.match(b[0].text, /an address isn't a person/);
  assert.equal(b[0].account, "@danbuildss");
  assert.equal(b[0].optional, true);
});

test("how it works: a real ended NAV example with its own numbers; all agree when there is nothing", () => {
  const eps = [
    { symbol: "NVDAc", contract_address: A, field: "nav", open: false, lasting: false, duration_min: 15, opened_at: "2026-12-18T15:00:43Z", opened_block: "72078299", values_at_open: { coinbase: 135.31275094, chainlink: 136.02813556, diff_pct: 0.526 } },
    { symbol: "MRNAc", contract_address: A, field: "supply", open: true, lasting: true, duration_min: 75, opened_at: "2026-12-18T16:50:00Z", opened_block: "1", values_at_open: {} },
  ];
  const d = howItWorksDrafts(eps, { tokens: 529, values_compared: 3434 }, "2026-12-22", NOW.toISOString());
  assert.match(d[0].text, /2 disagreements, 1 lasting over an hour, 1 open now/);
  assert.match(d[0].text, /529 tokens \(3,434 values\)/);
  assert.match(d[1].text, /\$135\.31.*\$136\.03 \(0\.53% apart\).*15 minutes later/s);
  assert.match(howItWorksDrafts([], null, "2026-12-22", NOW.toISOString())[0].text, /no disagreements/);
});

test("today: ONE new-listings post, lasting open disagreement and actions due today; brief ones are left out", () => {
  const iss = [{ id: "12", symbol: "TLTc", contract_address: A, kind: "first_supply", identity_state: "verified", observed_block: "72015285", detected_at: "2026-12-18T11:30:37Z" },
    { id: "11", symbol: "NEWc", contract_address: A, kind: "new_contract", identity_state: "verified", observed_block: "72015000", detected_at: "2026-12-18T11:00:00Z" }];
  const eps = [{ symbol: "MRNAc", contract_address: A, field: "supply", open: true, lasting: true, duration_min: 75, opened_at: "2026-12-18T16:50:00Z", opened_block: "9" },
    { symbol: "INTCc", contract_address: A, field: "supply", open: true, lasting: false, duration_min: 15, opened_at: "2026-12-18T17:50:00Z", opened_block: "10" }];
  const t = todayDrafts(iss, eps, [ev({ ticker: "NEMc", expected_adjustment_date: "2026-12-18" }), ev({})], "2026-12-18", NOW.toISOString());
  assert.equal(t.length, 3, "two listings make one post, not two");
  assert.equal(t[0].id, "new:batch:11", "the post is named after its oldest listing");
  // tickers only: times and checks are on the image (founder, 19 Dec)
  assert.equal(t[0].text, "New tokenized stocks on Base in the last 24 hours:\n\nNow onchain: TLTc\nOn Coinbase's list, not issued yet: NEWc\n\nEach verified against Coinbase's list and the Base chain. Details: usekeldrin.co/explorer");
  assert.equal(t[0].card!.data.rows[0].detected_at, "2026-12-18T11:00:00Z", "the image keeps the details");
  assert.equal(t[0].card!.data.rows.length, 2);
  assert.equal(t[0].card!.data.hours, 24);
  assert.match(t[1].text, /Sources disagree on MRNAc.*open since 18 Dec, 16:50 UTC \(over an hour\)/s);
  assert.ok(!/\d+ minutes/.test(t[1].text), "no running minute count: the text (and its hash) stays still while the episode is open");
  assert.ok(!t.some((x) => x.text.includes("INTCc")), "a brief disagreement is not news");
  assert.match(t[2].text, /Expected today on Base: NEMc/);
  assert.ok(t.every((x) => /^[A-Za-z0-9:_.-]{1,120}$/.test(x.id)), "ids fit the stored format");
});

test("new listings: 24 h, or 48 h while an older one is unposted; posted or skipped listings drop out; an identity that is not verified is said", () => {
  const at = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const e = (id: number, symbol: string, h: number, kind = "first_supply", identity_state = "verified") => ({ id: String(id), symbol, contract_address: A, kind, identity_state, observed_block: "1", detected_at: at(h) });
  assert.deepEqual(newListingsDraft([e(1, "OLDc", 60)], new Set(), NOW.toISOString()), [], "older than 48 h is not news");
  const two = newListingsDraft([e(2, "AAc", 30), e(3, "BBc", 2)], new Set(), NOW.toISOString())[0];
  assert.match(two.text, /in the last 48 hours:\n\nNow onchain: AAc, BBc\n/);
  assert.equal(two.card!.data.hours, 48);
  // AAc was posted (its line is in the posted text): the post is only BBc now, over 24 h, under a new name
  const covered = coveredListings([two.text.replace(", BBc", "")]);
  const next = newListingsDraft([e(2, "AAc", 30), e(3, "BBc", 2)], covered, NOW.toISOString())[0];
  assert.equal(next.id, "new:batch:3");
  assert.match(next.text, /in the last 24 hours:\n\nNow onchain: BBc\n/);
  assert.ok(!next.text.includes("AAc"));
  // posts written before the rolling post count as posted too
  assert.deepEqual([...coveredListings(["New on Base: AAc now has supply onchain. keldrin saw it at …", "New on Coinbase's list for Base: BBc, seen by keldrin at …"])],
    ["AAc|now has supply onchain", "BBc|added to Coinbase's list, not issued yet"]);
  // listed and issued in the same window: one stock, one row (review 19 Dec)
  const both = newListingsDraft([e(4, "CCc", 5, "new_contract"), e(5, "CCc", 1)], new Set(), NOW.toISOString())[0];
  assert.equal(both.card!.data.rows.length, 1);
  assert.match(both.text, /Now onchain: CCc\n\n/);
  assert.ok(!both.text.includes("not issued yet"), "never both 'not issued' and 'has supply' for one stock");
  assert.match(both.text, /Each verified against Coinbase's list and the Base chain\./);
  // a symbol with a space is still read back as posted
  const sp = newListingsDraft([e(7, "BRK B", 2)], new Set(), NOW.toISOString())[0];
  assert.deepEqual(newListingsDraft([e(7, "BRK B", 2)], coveredListings([sp.text]), NOW.toISOString()), []);
  // what was posted can't be read: no new-listings post at all, rather than repeating posted ones
  assert.equal(todayDrafts([e(8, "EEc", 1)], [], [], "2026-12-18", NOW.toISOString(), null).length, 0);
  // identity not verified: said on the line, never hidden
  const flagged = newListingsDraft([e(6, "DDc", 1, "first_supply", "symbol_mismatch")], new Set(), NOW.toISOString())[0].text;
  assert.match(flagged, /identity flag on DDc\./);
  assert.ok(!/Each verified/.test(flagged));
  // more than 8: the oldest 8 are shown, the rest wait for the next post
  const many = newListingsDraft(Array.from({ length: 10 }, (_, i) => e(10 + i, `S${i}c`, 10 - i / 2)), new Set(), NOW.toISOString())[0];
  assert.equal(many.id, "new:batch:10");
  assert.match(many.text, /\n\+ 2 more\n/);
  assert.ok(many.text.includes("S0c") && !many.text.includes("S9c"));
});

test("new listings on the Desk: a listing that arrives before \"posted\" joins the same post; after \"posted\" the next one starts a new post", async () => {
  const db = await openDb();
  try {
    const deps = { overview: async () => OV(617079) };
    const add = (sym: string, hoursAgo: number) => db.query(`INSERT INTO issuance_events (chain_id, contract_address, symbol, kind, total_supply_raw, identity_state, observed_block, source, run_id, detected_at)
      VALUES (8453, $1, $2, 'first_supply', 1, 'verified', $3, 'issuance_watch', 'w', $4)`, [A.slice(0, -4) + String(1000 + hoursAgo * 7).slice(-4), sym, 72000000 + hoursAgo, new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString()]);
    const all = async () => (((await contentDesk(db, deps, NOW)).body as any).data.items as any[]).filter((i) => i.id.startsWith("new:"));
    const news = async () => (await all()).filter((i) => i.status !== "posted" && i.status !== "skipped");
    await add("AAc", 5);
    const [p1] = await news();
    assert.equal((await markItem(db, deps, { item_id: p1.id, action: "approved", text_sha: p1.text_sha }, NOW)).status, 200);
    await add("BBc", 3);
    const n2 = await news();
    assert.equal(n2.length, 1, "still one post");
    assert.equal(n2[0].id, p1.id, "the same post");
    assert.equal(n2[0].status, "approved_changed", "approve again: a listing was added");
    assert.match(n2[0].text, /AAc.*BBc/s);
    assert.equal((await markItem(db, deps, { item_id: p1.id, action: "approved", text_sha: n2[0].text_sha }, NOW)).status, 200);
    assert.equal((await markItem(db, deps, { item_id: p1.id, action: "posted" }, NOW)).status, 200);
    assert.deepEqual(await news(), [], "posted: nothing new left");
    const kept = (await all()).find((i) => i.id === p1.id);
    assert.equal(kept.status, "posted", "the posted post stays on the Desk for a day, so Undo is still there");
    assert.match(kept.approved_text, /AAc.*BBc/s);
    await add("CCc", 1);
    const n3 = await news();
    assert.equal(n3.length, 1);
    assert.notEqual(n3[0].id, p1.id, "a new post");
    assert.equal(n3[0].status, "draft");
    assert.ok(n3[0].text.includes("CCc") && !/AAc|BBc/.test(n3[0].text));
    // skipped also closes a post; undo brings it back
    assert.equal((await markItem(db, deps, { item_id: n3[0].id, action: "skipped", reason: "not_interesting" }, NOW)).status, 200);
    assert.deepEqual(await news(), []);
    assert.equal((await all()).find((i) => i.id === n3[0].id).status, "skipped");
    assert.equal((await markItem(db, deps, { item_id: n3[0].id, action: "reopened" }, NOW)).status, 200);
    assert.equal((await news())[0].id, n3[0].id);
  } finally { await db.close(); }
});

test("upcoming: the /v1/events?within_days rule (not applied; due by the date, or overdue)", () => {
  const out = upcoming([ev({ ticker: "A", expected_adjustment_date: "2026-12-30" }), ev({ ticker: "B", adjusted_at: "2026-12-17T00:00:00Z" }), ev({ ticker: "C", status: "late", expected_adjustment_date: "2026-12-01" }), ev({ ticker: "D" })], "2026-12-25");
  assert.deepEqual(out.map((e) => e.ticker), ["C", "D"]);
});

async function seed(db: Awaited<ReturnType<typeof openDb>>) {
  await db.query(`INSERT INTO issuance_events (chain_id, contract_address, symbol, kind, total_supply_raw, identity_state, observed_block, source, run_id, detected_at) VALUES (8453, $1, 'TLTc', 'first_supply', 31100000000, 'verified', 72015285, 'issuance_watch', 'w', now() - interval '2 hours')`, [A]);
}

test("desk: live drafts; approve re-reads and refuses changed numbers; skip needs a reason and offers the next; summary counts", async () => {
  const db = await openDb();
  try {
    await seed(db);
    let top = 617079;
    const deps = { overview: async () => OV(top) };
    const d1 = ((await contentDesk(db, deps, NOW)).body as any).data;
    assert.equal(d1.choices_reason, null);
    const chart = d1.items.find((i: any) => i.slot === "chart");
    assert.equal(chart.status, "draft");
    assert.equal(chart.card.template, "rank");
    assert.ok(d1.items.some((i: any) => i.slot === "today" && i.text.includes("TLTc")), "first supply 2 h ago is in Today: new");
    assert.ok(!d1.items.some((i: any) => /adoption|launchpad|Clanker|Bankr/i.test(i.text)), "adoption stays monthly, off the weekly Desk");
    // approve with the hash the founder saw
    assert.equal((await markItem(db, deps, { item_id: chart.id, action: "approved", text_sha: "0".repeat(16) }, NOW)).status, 409);
    assert.equal((await markItem(db, deps, { item_id: chart.id, action: "approved", text_sha: chart.text_sha }, NOW)).status, 200);
    const stored = (await db.query<any>("SELECT text, text_sha FROM content_desk_marks ORDER BY id DESC LIMIT 1")).rows[0];
    assert.equal(stored.text, chart.text, "the server's own live text is stored, never the browser's");
    // the numbers move after approval: the Desk says approve again
    top = 700000;
    const d2 = ((await contentDesk(db, deps, NOW)).body as any).data;
    const c2 = d2.items.find((i: any) => i.id === chart.id);
    assert.equal(c2.status, "approved_changed");
    const changed = await markItem(db, deps, { item_id: chart.id, action: "approved", text_sha: chart.text_sha }, NOW);
    assert.equal(changed.status, 409);
    assert.equal((changed.body as any).error.code, "CHANGED");
    assert.match((changed.body as any).error.item.text, /\$700,000/);
    // skip: a reason is required
    const how = d2.items.filter((i: any) => i.slot === "how_it_works");
    assert.equal((await markItem(db, deps, { item_id: how[0].id, action: "skipped" }, NOW)).status, 400);
    assert.equal((await markItem(db, deps, { item_id: how[0].id, action: "skipped", reason: "number_wrong" }, NOW)).status, 200);
    const d3 = ((await contentDesk(db, deps, NOW)).body as any).data;
    assert.equal(d3.items.find((i: any) => i.id === how[0].id).status, "skipped");
    assert.equal(d3.skip_summary.number_wrong, 1);
    assert.deepEqual(d3.skip_summary.by_pillar_reason, [{ pillar: "data_reliability", reason: "number_wrong", n: 1 }]);
    // undo
    assert.equal((await markItem(db, deps, { item_id: how[0].id, action: "reopened" }, NOW)).status, 200);
    assert.equal(((await contentDesk(db, deps, NOW)).body as any).data.items.find((i: any) => i.id === how[0].id).status, "draft");
    // an item that is not in the live data cannot be marked; bad input is refused
    assert.equal((await markItem(db, deps, { item_id: "2026-12-14:nope", action: "posted" }, NOW)).status, 409);
    assert.equal((await markItem(db, deps, { item_id: chart.id, action: "publish" }, NOW)).status, 400);
    assert.equal((await markItem(db, deps, { item_id: "bad id!", action: "posted" }, NOW)).status, 400);
    // append-only
    await assert.rejects(db.query("DELETE FROM content_desk_marks"));
  } finally {
    await db.close();
  }
});

test("desk: a source that cannot be read is named and its posts left out; missing table still shows drafts", async () => {
  const db = await openDb();
  try {
    const desk = await buildDesk(db, { overview: async () => ({ status: 503, body: {} }) }, NOW);
    assert.ok(desk.gaps.includes("market overview"));
    assert.ok(!desk.items.some((i) => i.slot === "chart" || i.slot === "weekend"));
    const broken = { query: (sql: string, a?: unknown[]) => (sql.includes("content_desk_marks") ? Promise.reject(new Error('relation "content_desk_marks" does not exist')) : db.query(sql, a as never)) };
    const d = ((await contentDesk(broken as never, { overview: async () => OV() }, NOW)).body as any).data;
    assert.match(d.choices_reason, /one database step/);
    assert.ok(d.items.length > 0);
  } finally {
    await db.close();
  }
});

test("desk route: admin key only, never cached; POST records a choice", async () => {
  const db = await openDb();
  const srv = createServer((q, s) => void handle(db, q, s));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const prev = process.env.KELDRIN_ADMIN_TOKEN;
  try {
    await seed(db);
    process.env.KELDRIN_ADMIN_TOKEN = KEY;
    assert.equal((await fetch(`${base}/v1/internal/content-desk`)).status, 401);
    assert.equal((await fetch(`${base}/v1/internal/content-desk`, { method: "POST", body: "{}" })).status, 401);
    const h = { authorization: "Bearer " + KEY };
    const r = await fetch(`${base}/v1/internal/content-desk`, { headers: h });
    assert.equal(r.status, 200);
    assert.match(r.headers.get("cache-control") ?? "", /no-store/);
    const it = (await r.json()).data.items.find((i: any) => i.slot === "today");
    const p = await fetch(`${base}/v1/internal/content-desk`, { method: "POST", headers: { ...h, "content-type": "application/json" }, body: JSON.stringify({ item_id: it.id, action: "approved", text_sha: it.text_sha }) });
    assert.equal(p.status, 200);
    assert.equal((await fetch(`${base}/v1/internal/content-desk`, { method: "POST", headers: h, body: "not json" })).status, 400);
    assert.equal((await fetch(`${base}/v1/internal/inbox`, { method: "POST", headers: h })).status, 405, "other private routes stay read-only");
  } finally {
    if (prev === undefined) delete process.env.KELDRIN_ADMIN_TOKEN; else process.env.KELDRIN_ADMIN_TOKEN = prev;
    srv.close();
    await db.close();
  }
});

test("desk cards: locked templates, source footer, kept off the public /cards page", () => {
  assert.deepEqual(rankRows({ rows: [{ symbol: "NVDAc", depth_usd: 617079.03, dex_price_usd: "139.04" }] }), [{ rank: "1", symbol: "NVDAc", depth: "$617,079", dex: "$139.04" }]);
  assert.equal(issuanceRows({ rows: [{ symbol: "TLTc", what: "first supply onchain", detected_at: "2026-12-18T11:30:37Z" }] })[0].when, "18 Dec 2026, 11:30 UTC");
  assert.deepEqual(compareTiles({ episodes: 24, lasting: 3, open_now: 0, tokens: 529 }).map((t) => t[1]), ["24", "3", "0", "529"]);
  assert.deepEqual(compareTiles({}).map((t) => t[1]), ["—", "—", "—", "—"], "a missing value is a dash, never a guess");
  assert.match(footerLine("issuance", "2026-12-18T11:30:00Z"), /usekeldrin\.co\/v1\/issuance\/events · as of 18 Dec 2026, 11:30 UTC · facts, not advice/);
  for (const k of Object.keys(DESK_TEMPLATES)) {
    assert.ok(!(k in TEMPLATES));
    assert.equal(parseQuery(`?card=${k}`, ["NVDAc"]).card, "gap", "the public page ignores Desk templates");
  }
});

test("desk storage: one allow-listed write, granted only to the API through the function", () => {
  const pg = readFileSync("src/db/pg.ts", "utf8");
  assert.match(pg, /CONTENT_DESK_MARK_SQL = "SELECT content_desk_mark\(\$1, \$2, \$3, \$4, \$5, \$6\) AS result"/);
  assert.match(pg, /WRITE_ALLOWED = new Set\(\[[^\]]*CONTENT_DESK_MARK_SQL[,\]]/);
  const g = readFileSync("src/db/migrations/supabase/042_content_desk_grants.sql", "utf8");
  assert.match(g, /SECURITY DEFINER/);
  assert.match(g, /GRANT EXECUTE ON FUNCTION keldrin\.content_desk_mark\(text, text, text, text, text, text\) TO keldrin_reader/);
  assert.ok(!/GRANT (INSERT|UPDATE|DELETE)/.test(g), "no direct writes to the table");
  assert.equal(sha16("a").length, 16);
});

test("review fixes: overdue apart; weekend note waits for Friday's close; chart time is the overview's own", async () => {
  const w = weekAheadDrafts([ev({ ticker: "OLDc", status: "late", expected_adjustment_date: "2026-11-20", per_share: "0.1" }), ev({ ticker: "NVDAc" })], "2026-12-21", NOW.toISOString(), "2026-12-18");
  assert.match(w[0].text, /^Week ahead for tokenized stocks on Base: 1 corporate action expected/);
  assert.match(w[0].text, /Overdue \(expected earlier, not yet applied onchain\): OLDc dividend \$0\.1\/share \(20 Nov\)/);
  assert.deepEqual(weekAheadDrafts([ev({ ticker: "OLDc", status: "late", expected_adjustment_date: "2026-11-20" })], "2026-12-21", NOW.toISOString(), "2026-12-18"), [], "only overdue: no week-ahead post");
  // on a Wednesday next_open is Thursday's session: the Friday note must not say the market "reopens" then
  assert.deepEqual(weekendDrafts({ next_open: "2026-12-17T14:30:00.000Z" }, [], "2026-12-18", NOW.toISOString()), []);
  assert.match(weekendDrafts({ next_open: "2026-12-21T14:30:00.000Z" }, [], "2026-12-18", NOW.toISOString())[0].text, /reopens 21 Dec, 14:30 UTC/);
  const db = await openDb();
  try {
    const noTime = await buildDesk(db, { overview: async () => ({ status: 200, body: OV().body }) }, NOW);
    assert.ok(!noTime.items.some((i) => i.slot === "chart"), "an overview without its build time: no chart, never 'now'");
    const at = Date.parse("2026-12-18T17:58:00Z");
    const deps = { overview: async () => ({ ...OV(), at }) };
    const d1 = await buildDesk(db, deps, NOW);
    const chart = d1.items.find((i) => i.slot === "chart")!;
    assert.match(chart.text, /Read from the pools at 18 Dec, 17:58 UTC/);
    assert.equal(chart.as_of, "2026-12-18T17:58:00Z");
    // opened at 18:05, approved at 18:07 with the same overview: same text, approve works
    const later = new Date(NOW.getTime() + 2 * 60_000);
    assert.equal((await markItem(db, deps, { item_id: chart.id, action: "approved", text_sha: chart.text_sha }, later)).status, 200);
  } finally {
    await db.close();
  }
});

test("review fixes: posted needs an approval and records the approved text, even after the numbers moved", async () => {
  const db = await openDb();
  try {
    let top = 617079;
    const deps = { overview: async () => ({ ...OV(top), at: Date.parse("2026-12-18T17:58:00Z") + (top - 617079) }) };
    const chart = (await buildDesk(db, deps, NOW)).items.find((i) => i.slot === "chart")!;
    assert.equal((await markItem(db, deps, { item_id: chart.id, action: "posted" }, NOW)).status, 409, "not approved yet");
    assert.equal((await markItem(db, deps, { item_id: chart.id, action: "reopened" }, NOW)).status, 409, "nothing to undo");
    assert.equal((await markItem(db, deps, { item_id: chart.id, action: "approved", text_sha: chart.text_sha }, NOW)).status, 200);
    top = 650000;
    const d = ((await contentDesk(db, deps, NOW)).body as any).data.items.find((i: any) => i.id === chart.id);
    assert.equal(d.status, "approved_changed");
    assert.equal(d.approved_text, chart.text, "the approved version stays available to post");
    assert.match(d.text, /\$650,000/);
    assert.equal((await markItem(db, deps, { item_id: chart.id, action: "posted" }, NOW)).status, 200);
    const last = (await db.query<any>("SELECT action, text FROM content_desk_marks ORDER BY id DESC LIMIT 1")).rows[0];
    assert.deepEqual(last, { action: "posted", text: chart.text }, "the record says what was actually approved and posted");
  } finally {
    await db.close();
  }
});

test("Grok check: tone may change, facts may not; list layout is not a fact; banned words flagged", async () => {
  const { checkGrok, grokPrompt, facts } = await import("../public/desk-check.js");
  const o = "Chart of the week:\n\n1. NVDAc $617,079\n2. AMZNc $541,045\n\nRead from the pools at 18 Dec, 17:58 UTC.\n\nusekeldrin.co/gaps";
  assert.deepEqual(checkGrok(o, "Deepest pools this week: NVDAc leads with $617,079, then AMZNc at $541,045 (read 18 Dec, 17:58 UTC). usekeldrin.co/gaps").ok, true);
  const bad = checkGrok(o, "NVDAc leads with $620,000, AMZNc $541,045 (18 Dec, 17:58 UTC). Keldrin is safe to trade. usekeldrin.co/gaps");
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.missing, ["$617,079"]);
  assert.deepEqual(bad.added, ["$620,000"]);
  assert.deepEqual(bad.banned, ["safe to trade", "Keldrin"]);
  assert.deepEqual(checkGrok(o, "NVDAc $617,079, AMZNc $541,045, 18 Dec, 17:58 UTC").missing, ["usekeldrin.co/gaps"], "a dropped link is caught");
  assert.ok(checkGrok(o, "  ").empty);
  assert.ok(facts("TLTc block 72015285").includes("number:72015285"));
  assert.match(grokPrompt("x"), /Keep every number, date, ticker, link and @handle exactly/);
  const admin = readFileSync("public/admin.html", "utf8");
  assert.match(admin, /import \{ grokPrompt, checkGrok \} from "\/desk-check\.js"/);
  assert.ok(!/api\.x\.ai|grok\.com\/api/i.test(admin), "no Grok API call: copy and paste only");
});

test("homepage listings row: brand logos from /logos (each with a recorded source), https links, no partner wording", () => {
  const html = readFileSync("public/index.html", "utf8");
  const row = html.slice(html.indexOf('<div class="listed"'), html.indexOf("</div>", html.indexOf('<div class="listed"')));
  assert.match(row, /Find keldrin on/);
  const sources = readFileSync("public/logos/SOURCES.md", "utf8");
  for (const m of row.matchAll(/<img src="\/logos\/([a-z0-9-]+\.svg)"/g)) {
    assert.ok(sources.includes(`| ${m[1]} |`), `${m[1]} has a recorded source`);
    assert.ok(!/<script|on[a-z]+=|javascript:|<foreignObject/i.test(readFileSync(`public/logos/${m[1]}`, "utf8")), `${m[1]} is a plain image`);
  }
  assert.equal([...row.matchAll(/<a /g)].length, 5);
  assert.ok(!/partner|sponsor|official partner|integrated with/i.test(row));
  for (const m of row.matchAll(/href="([^"]+)"/g)) assert.match(m[1], /^https:\/\//);
  assert.match(row, /Listings checked \d{1,2} [A-Z][a-z]{2} 20\d\d/);
});

test("Grok check (review): wrong stock, unit, sign, ratio, new link and risky words fail; harmless edits pass", async () => {
  const { checkGrok } = await import("../public/desk-check.js");
  const o = "1. NVDAc $617,079\n2. AMZNc $541,045\n\nRead 18 Dec, 17:58 UTC. Gap +0.53%, size $1.2M, 2-for-1 split. @base\n\nusekeldrin.co/gaps";
  const g = (t: string) => checkGrok(o, t);
  const keep = "Gap +0.53%, size $1.2M, 2-for-1 split. @base usekeldrin.co/gaps";
  assert.equal(g(`NVDAc leads at $617,079, AMZNc $541,045 (read 18 Dec, 17:58 UTC). ${keep}`).ok, true);
  assert.equal(g(`AMZNc $617,079, NVDAc $541,045 (18 Dec, 17:58 UTC). ${keep}`).order, true, "a value moved to another stock");
  assert.equal(g(`NVDAc $617,079, AMZNc $541,045 (18 Dec, 17:58 UTC). Gap +0.53%, size $1.2B, 2-for-1 split. @base usekeldrin.co/gaps`).ok, false, "unit");
  assert.equal(g(`NVDAc $617,079, AMZNc $541,045 (18 Dec, 17:58 UTC). Gap -0.53%, size $1.2M, 2-for-1 split. @base usekeldrin.co/gaps`).ok, false, "sign");
  assert.equal(g(`NVDAc $617,079, AMZNc $541,045 (18 Dec, 17:58 UTC). Gap +0.53%, size $1.2M, 1-for-2 split. @base usekeldrin.co/gaps`).ok, false, "ratio");
  assert.equal(g(`NVDAc $617,079, AMZNc $541,045 (18 Dec, 17:58 UTC). ${keep} keldrin.xyz`).ok, false, "a new bare domain");
  assert.equal(g(`NVDAc $617K, AMZNc $541,045 (18 Dec, 17:58 UTC). ${keep}`).ok, false, "a shortened number");
  for (const w of ["risk-free", "a safe bet", "buy this", "KELDRIN says", "not financial advice"]) assert.equal(g(`NVDAc $617,079, AMZNc $541,045 (18 Dec, 17:58 UTC). ${keep} ${w}`).ok, false, w);
  // harmless: https://, trailing slash, "Dec 18 at", @Base
  assert.equal(g("NVDAc $617,079, AMZNc $541,045 (read Dec 18 at 17:58 UTC). Gap +0.53%, size $1.2M, 2-for-1 split. @Base https://usekeldrin.co/gaps/").ok, true);
});

test("weekly listing check: gone on 404 or not shown; a read error is information only", async () => {
  const { checkListings } = await import("../scripts/weekly-verify.ts");
  const list = [
    { name: "A", check: "https://a", live: (b: string) => b === "yes" },
    { name: "B", check: "https://b", live: (b: string) => b === "yes" },
    { name: "C", check: "https://c", live: (b: string) => b === "yes" },
    { name: "D", check: "https://d", live: (b: string) => b === "yes" },
  ];
  const stub = (async (u: string) => {
    if (u === "https://a") return new Response("yes");
    if (u === "https://b") return new Response("no", { status: 404 });
    if (u === "https://c") return new Response("no");
    throw new Error("timeout");
  }) as unknown as typeof fetch;
  assert.deepEqual(await checkListings(stub, list), { gone: ["B (404)", "C"], unread: ["D: timeout"] });
  const rate = (async () => new Response("slow down", { status: 429 })) as unknown as typeof fetch;
  assert.deepEqual((await checkListings(rate, list.slice(0, 1))).gone, [], "a rate limit never removes a listing");
});

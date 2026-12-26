// Phase 3 (founder-approved 2026-12-04): public /analytics (+ GET /v1/analytics) and /roadmap (+ /roadmap.json).
// Rules from the founder's spec: no number typed by hand, a failed source is null with a reason (never 0), requests
// are not people, plans are not promises, every shipped item has proof, no token content before launch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { openDb, upsertAsset, insertRecord, insertReview } from "../src/db/db.ts";
import { analytics, uptime } from "../src/api/analytics.ts";
import { serve } from "../src/api/server.ts";

const pub = (f: string) => readFileSync(new URL(`../public/${f}`, import.meta.url), "utf8");
const fx = JSON.parse(readFileSync(new URL("../fixtures/recorded/googlc-e82812a6.json", import.meta.url), "utf8"));
const rm = JSON.parse(pub("roadmap.json"));
// price/returns talk about a token, promises, people-counting: never on these pages or in the roadmap
// The token launched on 2026-12-08: from 2026-12-09 (founder approval) the roadmap may carry a separate $KELD section, so the
// KELD words are banned on /analytics and /verification only (TOKEN_WORDS); the price/returns/promise words stay banned everywhere.
const TOKEN_WORDS = [/\$KELD/i, /\bKELD\b/];
const BANNED = [/market cap/i, /guarantee/i, /\byield\b/i, /\bprofit\b/i, /\breturns?\b(?! a| the| an| 4)/i, /will ship by/i, /\busers\b/i, /token price/i, /airdrop/i, /cccc/i];
const ok200 = async () => ({ status: 200, body: { data: { market: { session: "closed", extended_session: "overnight", overnight_session: { status: "announced_not_confirmed" }, calendar_version: "nyse-2026-2027.1" }, stocks: [{ symbol: "NVDAc", staleness: { state: "expected_closed", extended: { state: "fresh" } } }, { symbol: "AAPLc", staleness: { state: "unexpectedly_stale" } }] }, meta: { as_of: "2026-12-04T10:00:00Z" } } });

test("roadmap.json: schema, proof for every shipped item, commit links only to this repository, plans are proposed or approved", () => {
  assert.equal(rm.schema_version, "roadmap-1");
  const cols = new Set(["shipped", "building", "next", "exploring"]);
  const ids = new Set<string>();
  for (const i of rm.items) {
    assert.ok(cols.has(i.column), i.id);
    assert.ok(!ids.has(i.id), `duplicate ${i.id}`); ids.add(i.id);
    assert.ok(i.title && i.why, i.id);
    if (i.column === "shipped") {
      assert.equal(i.status, "shipped");
      assert.match(i.date, /^2026-\d\d-\d\d$/);
      assert.ok(i.proof.length >= 1, `${i.id} has no proof`);
    } else {
      assert.equal(i.date, null, `${i.id}: future items carry no exact date`);
      assert.ok(i.target === null || /^Q[1-4] \d{4}$/.test(i.target), `${i.id} target ${i.target}`); // quarters (roadmap v4, founder 2026-12-19)
      if (i.approval === "approved") assert.match(i.approved_on, /^2026-\d\d-\d\d$/, `${i.id}: approved needs the DECISIONS.md date`);
      else assert.equal(i.status, "proposed", `${i.id}: not approved must be proposed`);
    }
    for (const p of i.proof) {
      assert.ok(["commit", "page", "endpoint", "post", "research", "changelog"].includes(p.type), p.type);
      if (p.type === "commit") assert.match(p.url, /^https:\/\/github\.com\/danbuildss\/Keldrin\/commit\/[0-9a-f]{7,40}$/);
      else assert.match(p.url, /^https:\/\/usekeldrin\.co\//);
    }
  }
  // exploring is never approved; next is proposed, or approved for a later month (status planned, with its DECISIONS.md date)
  for (const c of rm.items.filter((i: any) => i.column === "exploring")) assert.equal(c.approval, "proposed");
  for (const c of rm.items.filter((i: any) => i.column === "next")) assert.ok(c.approval === "proposed" || (c.approval === "approved" && c.status === "planned"), c.id);
  // changelog newest first, each tied to a shipped item with the same proof
  const dates = rm.changelog.map((c: any) => c.date);
  assert.deepEqual(dates, [...dates].sort().reverse());
  for (const c of rm.changelog) assert.ok(rm.items.some((i: any) => i.id === c.roadmap_item_id && i.column === "shipped"), c.id);
  const text = JSON.stringify(rm);
  for (const b of BANNED) assert.doesNotMatch(text, b, String(b));
  // six pillars, six months (Dec to May), live products and every item tied to a pillar
  const pillars = new Set(rm.pillars.map((p: any) => p.id));
  // roadmap v4 (founder "Approve roadmap v4", 2026-12-19): Verification, Monitoring, Intelligence, Agent infrastructure,
  // Stock ID, Community & Research, $KELD; quarters, "priorities, not promises"
  // 2026-12-26 (founder approved the 2027 plan and "Approve the plan"): grouped by product; month by month for the next
  // quarter, then by quarter, to Q4 2027
  assert.deepEqual([...pillars], ["core", "guard", "terminal", "investigations", "requests", "stockid", "community", "keld"]);
  assert.deepEqual(rm.months.map((m: any) => m.month), ["Dec 2026", "Jan 2027", "Feb–Mar 2027", "Q2 2027", "Q3 2027", "Q4 2027"]);
  // the public roadmap never carries revenue, customer-count or price targets (those stay in the private plan)
  assert.doesNotMatch(JSON.stringify([rm.months, rm.items.filter((i: any) => i.column !== "shipped")]), /MRR|\$\d|paying customers|revenue target/i);
  assert.match(rm.disclaimer, /^Priorities, not promises\./);
  for (const i of [...rm.items, ...rm.live]) assert.ok(pillars.has(i.pillar), `${i.id ?? i.title}: pillar`);
  for (const l of rm.live) assert.ok(l.url === null || /^https:\/\/usekeldrin\.co\//.test(l.url), l.title);
  // never promised on the public roadmap (founder 2026-12-09): token utility, stock distributions, staking, partner launch venues
  // (shipped items may name the launchpads keldrin reads data from; plans may not name partner venues)
  const plans = JSON.stringify([rm.months, rm.live, rm.items.filter((i: any) => i.column !== "shipped")]);
  for (const b of [/utility/i, /distribution of (tokenized )?stocks/i, /holders? (will )?receive/i, /staking/i, /Clanker/i, /Bankr/i, /Base App/i, /(an|the|its) Instinct token/i]) assert.doesNotMatch(plans, b, String(b));
  assert.doesNotMatch(JSON.stringify(rm), /Instinct/, "Instinct is paused (founder 2026-12-18): not on the public roadmap");
});

test("roadmap commits exist in this repository's history, and each shipped item is dated by its newest commit", async () => {
  const { execFileSync } = await import("node:child_process");
  let haveGit = true;
  try { execFileSync("git", ["rev-parse", "--git-dir"], { stdio: "ignore" }); } catch { haveGit = false; }
  if (!haveGit) return;
  // The research robot checks out only the latest commit and runs `npm test` before its work: a shallow clone must not
  // fail here (it did 4-6 Dec 2026 and skipped three nights of corporate-action discovery). CI checks out full history
  // (fetch-depth: 0), so the check still runs before every merge.
  if (execFileSync("git", ["rev-parse", "--is-shallow-repository"], { encoding: "utf8" }).trim() === "true") return;
  const day = (sha: string) => execFileSync("git", ["log", "-1", "--format=%as", `${sha}^{commit}`], { encoding: "utf8" }).trim();
  for (const it of [...rm.items, ...rm.changelog]) {
    const shas = (it.proof ?? []).filter((p: any) => p.type === "commit").map((p: any) => p.url.split("/").pop());
    if (!shas.length) continue;
    const days = shas.map((sha: string) => { try { return day(sha); } catch { assert.fail(`commit ${sha} not found (${it.id})`); } });
    if (it.column === "shipped" || it.roadmap_item_id) assert.equal(it.date, [...days].sort().at(-1), `${it.id}: date should be its newest commit's date`);
    // a "Merged PR #N (sha)" label must name the pull request that sha merged (review 2026-12-18 caught #137 pointing at #136's merge)
    for (const p of (it.proof ?? []).filter((q: any) => q.type === "commit")) {
      const m = /^Merged PR #(\d+) \(([0-9a-f]{7,40})\)$/.exec(p.label);
      if (!m) continue;
      assert.ok(p.url.endsWith(m[2]), `${it.id}: label and link name different commits`);
      const subject = execFileSync("git", ["log", "-1", "--format=%s", `${m[2]}^{commit}`], { encoding: "utf8" }).trim();
      if (/^Merge pull request #\d+/.test(subject)) assert.match(subject, new RegExp(`^Merge pull request #${m[1]}\\b`), `${it.id}: ${p.label} merges ${subject}`);
    }
  }
});

test("pages: /analytics and /roadmap use the shared menu, read live sources, no banned words, no token content", () => {
  for (const f of ["analytics.html", "roadmap.html", "verification.html"]) {
    const h = pub(f);
    assert.match(h, /<nav id="nav"><\/nav>/, f);
    assert.match(h, /<footer id="foot"><\/footer>/, f);
    // visible text and attributes only (code words such as `return` are not prose)
    const visible = h.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<style[\s\S]*?<\/style>/g, " ");
    const strings = [...h.matchAll(/(?:label|def|caveat|verify|missing): "([^"]*)"/g)].map((m) => m[1]).join(" | ");
    for (const b of f === "roadmap.html" ? BANNED : [...TOKEN_WORDS, ...BANNED]) { assert.doesNotMatch(visible, b, `${f}: ${b}`); assert.doesNotMatch(strings, b, `${f} (script text): ${b}`); }
    assert.doesNotMatch(h, /<script[^>]+src="https?:/, `${f}: no external scripts`);
  }
  const a = pub("analytics.html");
  assert.match(a, /getJson\("\/v1\/analytics"\)/);
  assert.match(a, /not yet measured/);
  assert.match(a, /unavailable right now/);
  assert.match(a, /hashed network addresses, not people|Hashed network addresses, not people/);
  // no live figure typed into the page: the only digits in visible prose are dates, times and fixed thresholds
  const prose = a.split("<script")[0].replace(/<[^>]+>/g, " ");
  assert.doesNotMatch(prose, /\b\d{2,}(,\d{3})+\b/, "no hard-coded counts");
  const r = pub("roadmap.html");
  assert.match(r, /getJson\("\/roadmap\.json"\)/);
  assert.match(r, /plans, not promises/);
  assert.match(r, /Nothing listed here yet/);
  assert.match(r, /could not be loaded right now/);
  assert.doesNotMatch(r, /Instinct/, "Instinct is paused (founder 2026-12-18)");
  assert.match(r, /You don't need it to use keldrin/);
  const js = pub("site.js");
  for (const href of ["/analytics", "/roadmap", "/status"]) assert.ok(js.includes(`"${href}"`), href);
  for (const u of ["/analytics", "/roadmap"]) assert.match(pub("sitemap.xml"), new RegExp(`usekeldrin\\.co${u}<`));
});

test("GET /v1/analytics: live sections, invariants, failed sources null with a reason, uptime once stored, no token block", async () => {
  const db = await openDb();
  try {
    await upsertAsset(db, { chain_id: 8453, contract_address: fx.record.asset.contract_address, symbol_registry: "GOOGLc", symbol_onchain: "GOOGLc", name: "x", decimals_registry: 8, decimals_onchain: 8, isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000377118676784179", registry_multiplier_double: 1, first_mint_date: null, observed_block: "1", checks: [], identity_state: "verified", total_supply_raw: "5" } as never);
    const ins = await insertRecord(db, structuredClone(fx.record));
    await insertReview(db, { review_id: "r1", record_id: fx.record.record_id, revision: 1, payload_sha256: ins.hash, reviewer: "t", checked_at: "2026-11-27T10:00:00Z", verdict: "CONFIRMED", claims: [], limitations: [] });
    const now = new Date("2026-12-04T10:00:00Z");
    let out = await analytics(db, ok200, now);
    assert.equal(out.status, 200);
    const d = (out.body as any).data;
    assert.equal("token" in d, false, "no token section before launch");
    assert.doesNotMatch(JSON.stringify(out.body), /\bKELD\b|cccc|fee_split/);
    assert.equal(d.corporate_actions.confirmed_records, 1);
    assert.equal(d.corporate_actions.applied_on_payable_date + d.corporate_actions.late + d.corporate_actions.applied_no_dated_declaration, 1);
    assert.equal(d.checks.invariants.find((i: any) => i.id === "ca_timing_sum").pass, true);
    assert.deepEqual(d.freshness.nav_staleness_counts, { fresh: 0, expected_closed: 1, unexpectedly_stale: 1, unknown: 0 });
    assert.equal(d.freshness.session.extended_session, "overnight");
    assert.equal(d.uptime.status, "not_yet_measured");
    assert.equal(d.uptime.value, null);
    assert.match(d.usage.note ?? d.usage.unavailable_reason, /not people|unavailable/);
    // a failed source is null with a reason, never 0
    out = await analytics(db, async () => ({ status: 503, body: {} }), now);
    assert.equal((out.body as any).data.freshness.value, null);
    assert.match((out.body as any).data.freshness.unavailable_reason, /unavailable right now/);
    // uptime: 3 status runs stored, 2 fully passed
    for (const [run, okk] of [["gh-1-1", true], ["gh-2-1", false], ["gh-3-1", true]] as const) {
      await db.query("SELECT status_check_record($1, 'status', 'website', true, '', null)", [run]);
      await db.query("SELECT status_check_record($1, 'status', 'coverage adds up', $2, '', 236)", [run, okk]);
      await db.query("SELECT status_check_record($1, 'status', 'run stored', true, '2 results stored', 2)", [run]);
    }
    // a run whose storage stopped halfway (no "run stored" row, or a count that does not match) never counts
    await db.query("SELECT status_check_record('gh-5-1', 'status', 'website', true, '', null)");
    await db.query("SELECT status_check_record('gh-6-1', 'status', 'website', true, '', null)");
    await db.query("SELECT status_check_record('gh-6-1', 'status', 'run stored', true, '3 results stored', 3)");
    await db.query("SELECT status_check_record('gh-4-1', 'weekly', 'verify-nav nvdac', false, '', null)"); // weekly runs are not uptime
    const u = await uptime(db, new Date(Date.now() + 60_000).toISOString());
    assert.equal(u.status, "measured");
    assert.equal(u.runs, 3);
    assert.equal(u.runs_all_passed, 2);
    assert.equal(u.value, 66.67);
    // weekly verification: only a completely stored run is shown, with every re-check as stored
    const { weeklyVerification } = await import("../src/api/analytics.ts");
    assert.equal((await weeklyVerification(db)).status, "not_yet_measured", "gh-4-1 has no run stored row");
    await db.query("SELECT status_check_record('gh-7-1', 'weekly', 'verify-nav nvdac', true, '10 of 10 match', null)");
    await db.query("SELECT status_check_record('gh-7-1', 'weekly', 'sec filings open and match quotes', true, '24 filings', null)");
    await db.query("SELECT status_check_record('gh-7-1', 'weekly', 'run stored', true, '2 results stored', 2)");
    const w = await weeklyVerification(db);
    assert.equal(w.status, "measured");
    assert.equal(w.all_passed, true);
    assert.deepEqual((w.checks as { name: string }[]).map((c) => c.name), ["verify-nav nvdac", "sec filings open and match quotes"]);
  } finally { await db.close(); }
});

test("HTTP: /v1/analytics is served, cached, and listed for agents", async () => {
  const db = await openDb();
  const srv = await serve(db, 0);
  try {
    const base = "http://127.0.0.1:" + (srv.address() as AddressInfo).port;
    const llms = await (await fetch(base + "/llms.txt")).text();
    for (const x of ["/v1/analytics", "/roadmap.json", "GET /analytics", "GET /roadmap"]) assert.ok(llms.includes(x), x);
    const oa = JSON.parse(readFileSync(new URL("../openapi/keldrin.v1.json", import.meta.url), "utf8"));
    assert.ok(oa.paths["/v1/analytics"], "openapi lists /v1/analytics");
    assert.ok(oa.paths["/roadmap.json"], "openapi lists /roadmap.json");
  } finally { srv.close(); await db.close(); }
});

test("/health and /v1/stats report the robot's own run, not the calendar completion marker (fix 2026-12-07)", async () => {
  const db = await openDb();
  await db.query("INSERT INTO runs (run_id, kind, started_at, finished_at, outcome, summary) VALUES ('r-1','discover',now() - interval '3 hours',now() - interval '170 minutes','ok','{}'), ('calendar:snap-1','calendar',now() - interval '169 minutes',now() - interval '150 minutes','complete','{}')"); // recent: /health is degraded once the nightly run is over 30 h old (freshness plan 2026-12-18)
  const srv = await serve(db, 0);
  try {
    const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
    const h = (await (await fetch(base + "/health")).json()).data;
    assert.equal(h.status, "ok");
    assert.equal(h.last_run.run_id, "r-1");
    const s = (await (await fetch(base + "/v1/stats")).json()).data.research_runs;
    assert.deepEqual([s.total, s.ok, s.last_outcome], [1, 1, "ok"], "the marker is not a research run");
  } finally { srv.close(); await db.close(); }
});

test("the privacy page's promise holds: /analytics lists each x402 payment transaction (moved from /transparency)", () => {
  const a = readFileSync(new URL("../public/analytics.html", import.meta.url), "utf8");
  assert.match(a, /getJson\("\/v1\/stats"\)/);
  assert.match(a, /px\.transactions\.map/);
  const legal = readFileSync(new URL("../public/legal.html", import.meta.url), "utf8");
  assert.match(legal, /publishes the transaction hashes on the Analytics page/);
  assert.doesNotMatch(legal, /Transparency page/);
});

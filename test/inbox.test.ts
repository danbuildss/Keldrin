// Founder inbox (2026-12-15, founder: "build"): private, admin key only, show-only; drafts waiting with preview links,
// campaign totals as counts only (never a wallet address), status and usage; a missing part never blanks the rest.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { openDb } from "../src/db/db.ts";
import { handle } from "../src/api/server.ts";
import { inbox } from "../src/api/inbox.ts";

const KEY = "k".repeat(32);
const WALLET = "0x" + "ab".repeat(20);
const TOKEN = "0123456789abcdef0123456789abcdef";

async function seed(db: Awaited<ReturnType<typeof openDb>>) {
  const payload = JSON.stringify({ headline: {}, adoption: { most_used_stocks_7d: [{ symbol: "NVDAc", swaps_7d: 43 }], by_platform: { bankr: { swaps_7d: 100 } } } });
  for (const id of ["2026-12-06", "2026-12-13"]) {
    await db.query("INSERT INTO weekly_reports (report_id, period_start, period_end, payload, payload_sha256, markdown) VALUES ($1, $2::timestamptz - interval '7 days', $2::timestamptz, $3, $4, 'md')", [id, id + "T22:00:00Z", payload, "0".repeat(64)]);
  }
  await db.query("INSERT INTO report_publications (report_id, approval) VALUES ('2026-12-06', 'Founder: test approval')");
  await db.query("INSERT INTO report_previews (report_id, token) VALUES ('2026-12-13', $1)", [TOKEN]);
  await db.query(`INSERT INTO stockid_campaigns (code, provider, partner_slug, title, rule_version, active_block, active_label, min_tx, starts_at, ends_at, status)
    VALUES ('xmas', 'giftedstock', 'giftedstock', 'Christmas', 'first_stock_v2', 1, '1 Dec', 3, now() - interval '1 day', now() + interval '1 day', 'live')`);
  await db.query("SELECT stockid_campaign_log('xmas', 'r1', $1, 'eligible', false, '{}'::jsonb)", [WALLET]);
  await db.query("SELECT stockid_campaign_log('xmas', 'r2', $1, 'holds_now', false, '{}'::jsonb)", ["0x" + "cd".repeat(20)]);
  await db.query("SELECT stockid_campaign_log('xmas', 'r3', $1, 'eligible', true, '{}'::jsonb)", [WALLET]);
  await db.query("SELECT stockid_campaign_reveal($1)", [WALLET]);
}

test("inbox: drafts waiting with preview path and approval words; published editions public; campaign counts without addresses", async () => {
  const db = await openDb();
  try {
    await seed(db);
    const out = await inbox(db);
    assert.equal(out.status, 200);
    const d = (out.body as any).data;
    assert.deepEqual(d.waiting.map((e: any) => e.report_id), ["2026-12-13"]);
    assert.equal(d.waiting[0].preview_path, `/research/preview/${TOKEN}`);
    assert.equal(d.waiting[0].approve_with, "publish edition 2026-12-13");
    assert.ok(d.waiting[0].title_options.length >= 1);
    const pub = d.editions.find((e: any) => e.report_id === "2026-12-06");
    assert.equal(pub.published, true);
    assert.equal(pub.preview_path, null, "a published edition never shows its preview token");
    assert.equal(pub.public_path, "/research/2026-12-06");
    const c = d.campaigns[0];
    assert.equal(c.checks, 2);
    assert.equal(c.test_checks, 1, "partner test calls are kept apart");
    assert.equal(c.wallets, 2);
    assert.equal(c.by_result.eligible, 1);
    assert.equal(c.reveals, 1);
    assert.ok(!JSON.stringify(d).toLowerCase().includes("ab".repeat(20)), "no wallet address in the inbox");
    assert.ok(d.waiting_count >= 1);
  } finally {
    await db.close();
  }
});

test("inbox: a missing campaign function says what to do; the other parts still answer", async () => {
  const db = await openDb();
  try {
    await seed(db);
    const broken = { query: (sql: string, a?: unknown[]) => (sql.includes("stockid_campaign_summary") ? Promise.reject(new Error('function stockid_campaign_summary() does not exist')) : db.query(sql, a as never)) };
    const d = ((await inbox(broken as never)).body as any).data;
    assert.equal(d.campaigns, null);
    assert.match(d.campaigns_reason, /one database step/);
    assert.equal(d.waiting.length, 1);
  } finally {
    await db.close();
  }
});

test("inbox route: 401 without or with a wrong key, never cached, answered with the key", async () => {
  const db = await openDb();
  const srv = createServer((q, s) => void handle(db, q, s));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const prev = process.env.KELDRIN_ADMIN_TOKEN;
  try {
    await seed(db);
    process.env.KELDRIN_ADMIN_TOKEN = KEY;
    assert.equal((await fetch(`${base}/v1/internal/inbox`)).status, 401);
    assert.equal((await fetch(`${base}/v1/internal/inbox`, { headers: { authorization: "Bearer " + "x".repeat(32) } })).status, 401);
    process.env.KELDRIN_ADMIN_TOKEN = "short";
    assert.equal((await fetch(`${base}/v1/internal/inbox`, { headers: { authorization: "Bearer short" } })).status, 401, "a short key is never accepted");
    process.env.KELDRIN_ADMIN_TOKEN = KEY;
    const r = await fetch(`${base}/v1/internal/inbox`, { headers: { authorization: "Bearer " + KEY } });
    assert.equal(r.status, 200);
    assert.match(r.headers.get("cache-control") ?? "", /no-store/);
    assert.equal((await r.json()).data.waiting[0].report_id, "2026-12-13");
  } finally {
    if (prev === undefined) delete process.env.KELDRIN_ADMIN_TOKEN; else process.env.KELDRIN_ADMIN_TOKEN = prev;
    srv.close();
    await db.close();
  }
});

test("admin page: private (noindex, no referrer), show-only, escapes output, not in the sitemap", () => {
  const html = readFileSync("public/admin.html", "utf8");
  assert.match(html, /noindex, nofollow/);
  assert.match(html, /name="referrer" content="no-referrer"/);
  assert.match(html, /\/v1\/internal\/inbox/);
  // the only writes from the page: the founder's choice on a Content Desk post (founder-approved 2026-12-18) and the
  // founder's moderation of an Investigation (founder-approved 2026-12-24)
  const writes = [...html.matchAll(/fetch\(([^,]+),\s*\{\s*method:\s*"(POST|PUT|DELETE|PATCH)"/g)].map((m) => m[1].trim());
  assert.deepEqual(writes, ['"/v1/internal/content-desk"', '"/v1/internal/investigations"'], "no other writes from the page");
  assert.match(html, /const esc = /);
  assert.ok(!readFileSync("public/sitemap.xml", "utf8").includes("/admin"));
  assert.ok(!readFileSync("public/site.js", "utf8").includes('"/admin"'), "not in the public menu");
});

test("inbox: a malformed stored payload never blanks the inbox; the key is not kept after the tab closes", async () => {
  const db = await openDb();
  try {
    await seed(db);
    const bad = { query: async (sql: string, a?: unknown[]) => { const r = await db.query<any>(sql, a as never); if (sql.includes("FROM weekly_reports")) r.rows.forEach((x: any) => { x.payload = "{not json"; }); return r; } };
    const d = ((await inbox(bad as never)).body as any).data;
    assert.equal(d.waiting[0].report_id, "2026-12-13");
    assert.deepEqual(d.waiting[0].title_options, []);
  } finally {
    await db.close();
  }
  for (const f of ["public/admin.html", "public/usage.html"]) assert.ok(!readFileSync(f, "utf8").includes("localStorage"), `${f}: key in sessionStorage only`);
});

test("inbox: a skipped draft leaves 'Waiting for you' but stays listed as skipped; publishing wins over a skip", async () => {
  const db = await openDb();
  try {
    await seed(db);
    let d = (await inbox(db)).body as any;
    assert.equal(d.data.waiting[0].skip_with, "skip edition 2026-12-13");
    const before = d.data.waiting_count;
    await db.query("INSERT INTO report_skips (report_id, approval) VALUES ('2026-12-13', 'Founder: test skip')");
    d = ((await inbox(db)).body as any).data;
    assert.deepEqual(d.waiting, [], "a skipped draft is no longer waiting");
    assert.equal(d.waiting_count, before - 1, "the count drops the skipped draft");
    const e = d.editions.find((x: any) => x.report_id === "2026-12-13");
    assert.equal(e.skipped, true);
    assert.equal(e.published, false);
    assert.equal(e.skip_with, null);
    assert.ok(e.skipped_at);
    await db.query("INSERT INTO report_skips (report_id, approval) VALUES ('2026-12-06', 'Founder: skip a published one')");
    const again = ((await inbox(db)).body as any).data.editions.find((x: any) => x.report_id === "2026-12-06");
    assert.equal(again.published, true);
    assert.equal(again.skipped, false, "a published edition is never shown as skipped");
  } finally {
    await db.close();
  }
});

test("inbox: without the report_skips table (database step not run yet) every edition still shows", async () => {
  const db = await openDb();
  try {
    await seed(db);
    await db.query("DROP TABLE report_skips");
    const d = ((await inbox(db)).body as any).data;
    assert.deepEqual(d.waiting.map((e: any) => e.report_id), ["2026-12-13"]);
    assert.equal(d.waiting[0].skipped, false);
    assert.equal(d.waiting[0].skip_with, "skip edition 2026-12-13");
    assert.equal(d.editions_reason, null);
  } finally {
    await db.close();
  }
});

test("inbox: new Investigations reports waiting for review raise the count and show as one card", async () => {
  const db = await openDb();
  try {
    await seed(db);
    const before = ((await inbox(db)).body as any).data;
    assert.equal(before.investigations_waiting, 0);
    await db.query("SELECT investigation_submit('missing_stock', '', 'PLTRc', 'Palantir seems to be missing from the list.', '', '', '', false, 'missing_stock:ticker:PLTRC', '0123456789abcdef', $1)", ["a".repeat(32)]);
    await db.query("SELECT investigation_submit('nav_dex_gap', '', 'TSLAc', 'TSLAc DEX price far above its NAV this morning.', '', '', '', false, 'nav_dex_gap:ticker:TSLAC', '0123456789abcdee', $1)", ["b".repeat(32)]);
    const after = ((await inbox(db)).body as any).data;
    assert.equal(after.investigations_waiting, 2);
    assert.equal(after.waiting_count, before.waiting_count + 1, "one card for all waiting reports");
    await db.query("SELECT investigation_moderate('KI-0001', 'status', 'under_review', '', 'ok', '')");
    assert.equal(((await inbox(db)).body as any).data.investigations_waiting, 1);
    assert.match(readFileSync("public/admin.html", "utf8"), /new report\$\{ivN === 1 \? "" : "s"\} to review/);
  } finally {
    await db.close();
  }
});

// keldrin Investigations, phase 1 (founder-approved 2026-12-24): private until reviewed, duplicates merged, 3 a day,
// no personal data, a submission never touches a record, the founder moderates with the admin key.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { openDb } from "../src/db/db.ts";
import { handle } from "../src/api/server.ts";
import { cleanText, cleanLink, trustedLink } from "../src/api/investigations.ts";

const KEY = "k".repeat(32);
const NVDA = "0x" + "1a".repeat(20);

async function boot() {
  const db = await openDb();
  await db.query(`INSERT INTO assets (chain_id, contract_address, symbol, name, identity_state, observed_block, identity) VALUES (8453, $1, 'NVDAc', 'NVIDIA', 'verified', 1, '{}'::jsonb)`, [NVDA]);
  process.env.KELDRIN_ADMIN_TOKEN = KEY;
  const srv = createServer((req, res) => handle(db, req, res));
  await new Promise<void>((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const post = (body: unknown, ip = "9.9.9.1") => fetch(base + "/v1/investigations", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify(body) });
  const mod = (body: unknown, key = KEY) => fetch(base + "/v1/internal/investigations", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + key }, body: JSON.stringify(body) });
  return { db, srv, base, post, mod };
}
const good = { category: "missing_corporate_action", asset: "NVDAc", description: "The June dividend for NVDA is not listed in corporate actions.", links: ["https://www.sec.gov/x", "https://example.com/y"] };

test("investigations: submit → private → approved → public timeline; duplicates merged; resolution needs evidence", async () => {
  const { db, srv, base, post, mod } = await boot();
  try {
    const records0 = (await db.query("SELECT count(*)::int AS n FROM records")).rows[0];
    const r = await post({ ...good, x: "@alice_1", credit: true });
    assert.equal(r.status, 201);
    const { id, result } = (await r.json()).data;
    assert.match(id, /^KI-\d{4}$/); assert.equal(result, "new");
    // private: the list shows nothing, the counts do, the detail shows only the ID and status
    let l = await (await fetch(base + "/v1/investigations")).json();
    assert.deepEqual(l.data, []); assert.equal(l.meta.counts_by_status.submitted, 1);
    let one = (await (await fetch(base + "/v1/investigations/" + id)).json()).data;
    assert.equal(one.public, false); assert.equal(one.description, undefined, "private text is never served");
    assert.equal(one.category, undefined, "a private one shows only its ID and status"); assert.equal(one.opened_at, undefined);
    // the same stock (by contract) and category from someone else is the same investigation
    const dup = await (await post({ ...good, asset: NVDA, description: "Dividend missing for NVDAc in the corporate actions list." }, "9.9.9.2")).json();
    assert.equal(dup.data.id, id); assert.equal(dup.data.result, "already_open");
    // the same person sending the same text again
    assert.equal((await (await post(good)).json()).data.result, "already_sent");
    // the founder approves
    assert.equal((await mod({ id, action: "status", status: "under_review" }, "x".repeat(32))).status, 401);
    assert.equal((await mod({ id, action: "status", status: "under_review", text: "Looking into it." })).status, 200);
    l = await (await fetch(base + "/v1/investigations")).json();
    assert.equal(l.data.length, 1);
    one = l.data[0];
    assert.equal(one.status, "under_review"); assert.equal(one.asset.symbol, "NVDAc"); assert.equal(one.also_reported, 1); assert.equal(one.reported_by, "alice_1");
    assert.deepEqual(one.links.map((x: any) => x.trusted), [true, false], "only primary sources are trusted");
    // resolution: a public note and keldrin evidence are required
    assert.equal((await mod({ id, action: "status", status: "resolved", text: "Record was right." })).status, 400);
    assert.equal((await mod({ id, action: "finding", text: "Chain shows no dividend announcement for June." })).status, 200);
    assert.equal((await mod({ id, action: "priority", priority: "high" })).status, 200);
    assert.equal((await mod({ id, action: "status", status: "resolved", text: "No June dividend was declared; the record is right.", url: "https://usekeldrin.co/v1/assets/x/check" })).status, 200);
    const d = (await (await fetch(base + "/v1/investigations/" + id)).json()).data;
    assert.equal(d.status, "resolved"); assert.match(d.resolution, /record is right/);
    assert.deepEqual(d.timeline.map((e: any) => e.kind), ["submitted", "status", "finding", "status"], "priority and also-reported stay out of the public timeline");
    // once resolved, the same issue opens a new investigation
    const again = await (await post({ ...good, description: "Still no June dividend shown for NVDAc today." }, "9.9.9.3")).json();
    assert.notEqual(again.data.id, id);
    // a submission never changed a record; and the timeline cannot be edited
    assert.deepEqual((await db.query("SELECT count(*)::int AS n FROM records")).rows[0], records0);
    await assert.rejects(db.query("UPDATE investigations SET description = 'x'"));
    await assert.rejects(db.query("DELETE FROM investigation_events"));
    // the HTML address redirects to the page
    const rd = await fetch(base + "/investigations/" + id, { redirect: "manual" });
    assert.equal(rd.status, 302); assert.equal(rd.headers.get("location"), "/investigations?id=" + id);
  } finally { srv.close(); await db.close(); }
});

test("investigations: rejected keeps the text private; validation, personal data, links, 3 a day, honeypot", async () => {
  const { db, srv, base, post, mod } = await boot();
  try {
    const id = (await (await post({ category: "suspected_fake_token", asset: "0x" + "ab".repeat(20), description: "This token claims to be a Coinbase stock but is not on the list." }, "8.8.8.1")).json()).data.id;
    assert.equal((await mod({ id, action: "status", status: "rejected" })).status, 400, "rejecting needs a public reason");
    assert.equal((await mod({ id, action: "status", status: "rejected", text: "Not a tokenized stock question." })).status, 200);
    const d = (await (await fetch(base + "/v1/investigations/" + id)).json()).data;
    assert.equal(d.public, false); assert.equal(d.reason, "Not a tokenized stock question."); assert.equal(d.description, undefined); assert.equal(d.category, undefined);
    const bad = async (body: unknown, code: string) => { const r = await post(body, "8.8.8.2"); assert.equal(r.status, 400); assert.equal((await r.json()).error.code, code); };
    await bad({ ...good, category: "price_tip" }, "BAD_CATEGORY");
    await bad({ ...good, asset: "<script>" }, "BAD_ASSET");
    await bad({ ...good, description: "too short" }, "TOO_SHORT");
    await bad({ ...good, description: "Please email me at someone@example.com about the dividend." }, "PERSONAL_INFO");
    await bad({ ...good, description: "Call me on +1 415 555 0100 about the missing dividend." }, "PERSONAL_INFO");
    await bad({ ...good, description: "Call me on +44 20 7946 0958 about the missing dividend." }, "PERSONAL_INFO");
    await bad({ ...good, links: ["https://example.com/?email=a%40b.com"] }, "PERSONAL_INFO");
    await bad({ ...good, description: "abc" + "😀".repeat(9) }, "TOO_SHORT");
    await bad({ ...good, links: ["http://example.com"] }, "BAD_LINK");
    await bad({ ...good, links: ["https://user:pw@example.com"] }, "BAD_LINK");
    await bad({ ...good, links: ["https://1.2.3.4/x"] }, "BAD_LINK");
    await bad({ ...good, links: ["https://a.com", "https://b.com", "https://c.com"] }, "TOO_MANY_LINKS");
    await bad({ ...good, x: "not a handle!" }, "BAD_X_HANDLE");
    assert.equal((await post({ ...good, website: "bot" }, "8.8.8.3")).status, 200);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM investigations")).rows[0].n, 1, "nothing invalid or from the honeypot was stored");
    const cats = ["missing_stock", "wrong_asset_info", "nav_dex_gap", "stale_price_feed"];
    const st = [];
    for (const c of cats) st.push((await post({ ...good, category: c, description: `Report number ${c} about NVDAc data looking odd.` }, "8.8.8.4")).status);
    assert.deepEqual(st, [201, 201, 201, 429], "3 a day per client");
    const row = (await db.query<Record<string, unknown>>("SELECT * FROM investigations LIMIT 1")).rows[0];
    assert.ok(!JSON.stringify(row).includes("8.8.8"), "no IP stored");
  } finally { srv.close(); await db.close(); }
});

test("investigations: cleaning and link rules; page escapes and never links unchecked hosts", () => {
  assert.equal(cleanText("  hi\u202E\u200B  now\u{E0041}\u061C ", 600), "hi now");
  assert.equal(cleanText("NAV < DEX by 5% and DEX > NAV elsewhere", 600), "NAV < DEX by 5% and DEX > NAV elsewhere", "comparisons survive; output is escaped instead");
  assert.equal(cleanLink(""), null);
  assert.equal(cleanLink("javascript:alert(1)"), false);
  assert.equal(trustedLink("https://www.sec.gov/a"), true);
  assert.equal(trustedLink("https://sec.gov.evil.com/a"), false);
  const page = readFileSync(new URL("../public/investigations.html", import.meta.url), "utf8");
  assert.match(page, /l\.trusted \?/, "only trusted links become anchors");
  assert.match(page, /rel="noopener nofollow ugc"/);
  assert.match(page, /no account, no wallet, no email/i);
  assert.doesNotMatch(page, /\$KELD|holders? only|airdrop|reward/i, "no token angle on the page");
  assert.match(readFileSync(new URL("../public/legal.html", import.meta.url), "utf8"), /Investigations form/);
});

test("investigations: /admin reads the whole answer (list and status labels) from the admin route", async () => {
  const { db, srv, base, post } = await boot();
  try {
    await post(good);
    const r = await fetch(base + "/v1/internal/investigations", { headers: { authorization: "Bearer " + KEY } });
    const j = await r.json();
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(j.data) && j.data.length === 1 && j.meta?.statuses?.under_review, "admin needs data and meta.statuses");
    const html = readFileSync(new URL("../public/admin.html", import.meta.url), "utf8");
    const fn = html.slice(html.indexOf("async function loadInv"), html.indexOf("document.addEventListener(\"click\", async (e) => {\n  const id = e.target.dataset?.invSave"));
    assert.doesNotMatch(fn, /await api\(/, "api() returns only data and drops meta");
    assert.match(fn, /fetch\("\/v1\/internal\/investigations"/);
  } finally { srv.close(); await db.close(); }
});

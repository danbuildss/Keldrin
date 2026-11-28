// Contact / partnership form (2026-11-28): validation, honeypot, rate limit, and storage only through contact_submit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { submitContact } from "../src/api/feedback.ts";
import { openDb } from "../src/db/db.ts";

const ok = { kind: "ecosystem_partnership", name: "Ada", email: "ada@example.com", company: "Example", link: "@example", message: "We launch tokens paired with stocks." };

test("contact: invalid input is refused with a plain message", async () => {
  const db = { query: async () => ({ rows: [{ result: "ok" }] }) };
  assert.equal((await submitContact(db, { ...ok, kind: "sales" }, "1.2.3.4")).status, 400);
  assert.equal((await submitContact(db, { ...ok, email: "nope" }, "1.2.3.4")).status, 400);
  assert.equal((await submitContact(db, { ...ok, message: "" }, "1.2.3.4")).status, 400);
  assert.equal((await submitContact(db, { ...ok, name: "x".repeat(121) }, "1.2.3.4")).status, 400);
  assert.equal((await submitContact(db, [], "1.2.3.4")).status, 400);
});

test("contact: a filled honeypot is quietly accepted and not stored", async () => {
  let called = false;
  const db = { query: async () => { called = true; return { rows: [{ result: "ok" }] }; } };
  assert.equal((await submitContact(db, { ...ok, website_hp: "spam" }, "1.2.3.4")).status, 200);
  assert.equal(called, false);
});

test("contact: stored through contact_submit on the real schema; 6th message in a day is rate limited", async () => {
  const db = await openDb();
  try {
    for (let i = 0; i < 5; i++) assert.equal((await submitContact(db as never, ok, "9.9.9.9")).status, 200);
    assert.equal((await submitContact(db as never, ok, "9.9.9.9")).status, 429);
    const rows = (await db.query<{ n: number; ip: number }>("SELECT count(*)::int AS n, count(*) FILTER (WHERE client_hash LIKE '%9.9.9.9%')::int AS ip FROM contact_requests")).rows[0];
    assert.equal(rows.n, 5);
    assert.equal(rows.ip, 0, "the network address itself is never stored");
  } finally {
    await db.close();
  }
});

test("contact: storage down answers 503, never a fake ok", async () => {
  const db = { query: async () => { throw new Error("permission denied"); } };
  assert.equal((await submitContact(db, ok, "1.2.3.4")).status, 503);
});

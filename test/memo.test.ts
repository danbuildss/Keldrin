import { test } from "node:test";
import assert from "node:assert/strict";
import { memo, memoForget } from "../src/api/memo.ts";

// infrastructure audit 2026-12-29, step 1: heavy derived reads are reused a few minutes, failures never
test("memo: reuses a result within the time limit, per handle and key, and reads again after it", async () => {
  const db = {}, other = {};
  let n = 0;
  const read = async () => ++n;
  assert.equal(await memo(db, "k", 1000, read, 0), 1);
  assert.equal(await memo(db, "k", 1000, read, 999), 1, "reused");
  assert.equal(await memo(other, "k", 1000, read, 999), 2, "another database handle reads on its own");
  assert.equal(await memo(db, "k2", 1000, read, 999), 3, "another key reads on its own");
  assert.equal(await memo(db, "k", 1000, read, 1000), 4, "read again after the limit");
  memoForget(db, "k2");
  assert.equal(await memo(db, "k2", 1000, read, 1001), 5, "forgotten by prefix");
  assert.equal(await memo(db, "k", 1000, read, 1001), 4, "other keys kept");
  memoForget(db);
  assert.equal(await memo(db, "k", 1000, read, 1002), 6, "forgotten for the handle");
});

test("memo: a throw or a null is passed through and never kept; concurrent callers share one read", async () => {
  const db = {};
  let n = 0;
  await assert.rejects(memo(db, "e", 1000, async () => { n++; throw new Error("timeout"); }, 0), /timeout/);
  assert.equal(await memo(db, "e", 1000, async () => (n++, "ok"), 1), "ok", "the failure was not kept");
  assert.equal(await memo(db, "z", 1000, async () => (n++, null), 0), null);
  assert.equal(await memo(db, "z", 1000, async () => (n++, 7), 1), 7, "the null was not kept");
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const slow = async () => { calls++; await gate; return "v"; };
  const a = memo(db, "c", 1000, slow, 0), b = memo(db, "c", 1000, slow, 1);
  release();
  assert.deepEqual(await Promise.all([a, b]), ["v", "v"]);
  assert.equal(calls, 1, "one read for both callers");
});

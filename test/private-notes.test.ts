// Founder's private notes on /admin (2026-12-15): admin key only, never cached; only listed Markdown/CSV files under the
// allowed folders can be read; unset configuration says what to do; nothing writes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { listNotes, readNote, NOTE_DIRS } from "../src/api/privateNotes.ts";

const TREE = { tree: [
  { path: "founder/TODO.md", type: "blob", size: 100 },
  { path: "growth/builder_prospects_2026-12-15.csv", type: "blob", size: 200 },
  { path: "strategy/PLAN_2026-12-08.md", type: "blob", size: 300 },
  { path: "strategy/old.md", type: "blob", size: 50 },
  { path: "secrets/keys.md", type: "blob", size: 10 },
  { path: "graphics/a.png", type: "blob", size: 10 },
  { path: "growth/link.md", type: "blob", mode: "120000", size: 10 },
  { path: "growth", type: "tree" },
] };
function fakeFetch(calls: string[]) {
  return (async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push(url);
    assert.match(String(init?.headers?.authorization), /^Bearer t{24}$/);
    if (url.includes("/git/trees/")) return new Response(JSON.stringify(TREE), { status: 200 });
    if (url.endsWith("/contents/founder/TODO.md")) return new Response("# todo\n- one", { status: 200 });
    return new Response("nope", { status: 404 });
  }) as typeof fetch;
}
function withEnv<T>(f: () => Promise<T>, env: Record<string, string | undefined>) {
  const prev = { r: process.env.KELDRIN_NOTES_REPO, t: process.env.KELDRIN_NOTES_TOKEN };
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  return f().finally(() => {
    if (prev.r === undefined) delete process.env.KELDRIN_NOTES_REPO; else process.env.KELDRIN_NOTES_REPO = prev.r;
    if (prev.t === undefined) delete process.env.KELDRIN_NOTES_TOKEN; else process.env.KELDRIN_NOTES_TOKEN = prev.t;
  });
}
const ENV = { KELDRIN_NOTES_REPO: "owner/notes", KELDRIN_NOTES_TOKEN: "t".repeat(24) };

test("notes: only Markdown and CSV in the allowed folders, newest first; other folders never listed", () => withEnv(async () => {
  const out = await listNotes(fakeFetch([]));
  assert.equal(out.status, 200);
  const paths = (out.body as any).data.notes.map((n: any) => n.path);
  assert.deepEqual(paths, ["growth/builder_prospects_2026-12-15.csv", "strategy/PLAN_2026-12-08.md", "founder/TODO.md", "strategy/old.md"]);
  assert.deepEqual([...NOTE_DIRS], ["founder", "growth", "strategy"]);
}, ENV));

test("notes: a listed file is read; an unlisted path or traversal is refused without fetching it", () => withEnv(async () => {
  const calls: string[] = [];
  const ok = await readNote("founder/TODO.md", fakeFetch(calls));
  assert.equal(ok.status, 200);
  assert.equal((ok.body as any).data.text, "# todo\n- one");
  for (const bad of ["secrets/keys.md", "../secrets/keys.md", "growth/../secrets/keys.md", "graphics/a.png", ""]) {
    const before = calls.length;
    assert.equal((await readNote(bad, fakeFetch(calls))).status, 404, bad);
    assert.ok(calls.slice(before).every((u) => u.includes("/git/trees/")), `${bad}: only the listing was fetched`);
  }
}, ENV));

test("notes: without configuration they say what to do and fetch nothing", () => withEnv(async () => {
  const calls: string[] = [];
  const out = await listNotes(fakeFetch(calls));
  assert.equal((out.body as any).data.set_up, false);
  assert.match((out.body as any).data.reason, /not set up/);
  assert.equal(calls.length, 0);
}, { KELDRIN_NOTES_REPO: undefined, KELDRIN_NOTES_TOKEN: undefined }));

test("notes routes: admin key required, never cached; the public code does not name the notes repository", async () => {
  const { createServer } = await import("node:http");
  const { openDb } = await import("../src/db/db.ts");
  const { handle } = await import("../src/api/server.ts");
  const db = await openDb();
  const srv = createServer((q, s) => void handle(db, q, s));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(srv.address() as any).port}`;
  const prev = process.env.KELDRIN_ADMIN_TOKEN;
  try {
    process.env.KELDRIN_ADMIN_TOKEN = "a".repeat(32);
    for (const p of ["/v1/internal/notes", "/v1/internal/notes/file?path=founder/TODO.md"]) {
      assert.equal((await fetch(base + p)).status, 401, p);
      assert.equal((await fetch(base + p, { headers: { authorization: "Bearer " + "b".repeat(32) } })).status, 401, p);
    }
    const r = await withEnv(() => fetch(base + "/v1/internal/notes", { headers: { authorization: "Bearer " + "a".repeat(32) } }), { KELDRIN_NOTES_REPO: undefined, KELDRIN_NOTES_TOKEN: undefined });
    assert.equal(r.status, 200);
    assert.match(r.headers.get("cache-control") ?? "", /no-store/);
  } finally {
    if (prev === undefined) delete process.env.KELDRIN_ADMIN_TOKEN; else process.env.KELDRIN_ADMIN_TOKEN = prev;
    srv.close();
    await db.close();
  }
  for (const f of ["src/api/privateNotes.ts", "src/api/server.ts", "public/admin.html"]) assert.ok(!readFileSync(f, "utf8").includes("keldrin-private"), f);
});

test("admin page: notes are escaped before formatting and links must be https", () => {
  const html = readFileSync("public/admin.html", "utf8");
  assert.match(html, /const inline = \(t\) => esc\(t\)/);
  assert.match(html, /\(https:\\\/\\\/\[\^\)\\s"\]\+\)/);
});

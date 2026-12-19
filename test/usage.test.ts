// Strategy v2 Phase 3: private request log, honest aggregates, our own checks excluded, private summary behind a key.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { openDb } from "../src/db/db.ts";
import { handle } from "../src/api/server.ts";
import { clientKind, routeTemplate } from "../src/api/usage.ts";

const NV = "0xb20000000000000000000078ee7ce2fE4908108C";
const req = (h: Record<string, string>, method = "GET") => ({ headers: h, method }) as never;

test("usage: route templates hide addresses and unknown paths; client kinds from headers", () => {
  assert.equal(routeTemplate(`/v1/assets/${NV}/market-context`, 200), "/v1/assets/{contract}/market-context");
  assert.equal(routeTemplate("/some/secret/path", 404), "(not found: other)");
  assert.equal(routeTemplate("/sse", 404), "(not found: MCP path)");
  assert.equal(routeTemplate("/api/mcp", 404), "(not found: MCP path)");
  assert.equal(routeTemplate("/mcp/v1/message:send", 404), "(not found: MCP path)");
  assert.equal(routeTemplate("/xmlrpc.php", 404), "(not found: scanner probe)");
  assert.equal(routeTemplate("/v1/prices/secret-thing", 404), "(not found: /v1/prices)");
  assert.equal(routeTemplate("/v1/AB%20cd", 404), "(not found: /v1/?)");
  assert.equal(routeTemplate("/v1/johnsmith", 404), "(not found: /v1/?)", "a /v1 word is kept only from a fixed list");
  // only known route shapes are stored, whatever the status
  assert.equal(routeTemplate("/v1/anything-free-text", 405), "(not found: /v1/?)");
  assert.equal(routeTemplate(`/v1/assets/${NV}/foo/bar/secretstuff`, 404), "(not found: /v1/assets)");
  assert.equal(routeTemplate("/v1/assets/NVDAc/johnsmith", 405), "(not found: /v1/assets)");
  assert.equal(routeTemplate(`/v1/assets/${NV}`, 404), "/v1/assets/{contract}", "an untracked token is demand worth seeing");
  assert.equal(routeTemplate("/research/preview/0123456789abcdef0123456789abcdef", 200), "/research/preview/{token}");
  assert.equal(routeTemplate("/research/2026-11-29.png", 200), "/research/{date}.png");
  assert.equal(routeTemplate("/stocks/NVDAc.png", 200), "/stocks/{symbol}.png");
  assert.equal(routeTemplate("/v1/actions/kld:8453:x", 404), "/v1/actions/{record_id}");
  assert.equal(routeTemplate("/mcp-demo.mjs", 404), "(not found: other)", "the demo file is not an MCP guess");
  assert.equal(routeTemplate("/v1/assets/NVDAc/check", 400), "/v1/assets/{symbol}/check");
  assert.equal(routeTemplate("/v1/assets/%7Bcontract%7D/nav/history", 400), "/v1/assets/{placeholder}/nav/history");
  assert.equal(routeTemplate("/v1/assets/0xZZ!/check", 400), "/v1/assets/{invalid}/check");
  assert.equal(clientKind(req({ "user-agent": "curl/8.5.0" }), "/v1/assets"), "script");
  assert.equal(clientKind(req({ "user-agent": "keldrin-cli/0.7.3" }), "/v1/assets"), "cli");
  assert.equal(clientKind(req({ "user-agent": "Mozilla/5.0", referer: "https://usekeldrin.co/explorer" }), "/v1/overview"), "website");
  assert.equal(clientKind(req({ "user-agent": "Mozilla/5.0" }), "/v1/overview"), "browser");
  assert.equal(clientKind(req({ "user-agent": "x" }, "POST"), "/mcp"), "mcp");
});

test("usage: every request is logged without IP or content; internal checks and the website are excluded from external counts", async () => {
  const db = await openDb();
  const srv = createServer((q, s) => void handle(db, q, s));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const prev = process.env.KELDRIN_ADMIN_TOKEN;
  try {
    await fetch(`${base}/v1/assets/${NV}/corporate-actions`, { headers: { "user-agent": "curl/8", "x-keldrin-client": "my-app" } });
    await fetch(`${base}/health`, { headers: { "user-agent": "node", "x-keldrin-internal": "1" } });
    await fetch(`${base}/v1/stats`, { headers: { "user-agent": "Mozilla/5.0", referer: "https://usekeldrin.co/" } });
    await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", "user-agent": "claude-code" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_market_session", arguments: {} } }) });
    await fetch(`${base}/nope/123`);
    const rows = (await db.query<any>("SELECT route, method, status, client_kind, client_name, tool, client_hash, internal FROM api_requests ORDER BY id")).rows;
    assert.equal(rows.length, 5);
    assert.deepEqual(rows.map((r) => r.route), ["/v1/assets/{contract}/corporate-actions", "/health", "/v1/stats", "/mcp", "(not found: other)"]);
    assert.equal(rows[0].client_name, "my-app");
    assert.equal(rows[1].internal, true);
    assert.equal(rows[2].client_kind, "website");
    assert.equal(rows[3].tool, "get_market_session");
    assert.ok(rows.every((r) => /^[0-9a-f]{32}$/.test(r.client_hash) && !String(r.client_hash).includes("127.0.0.1")));
    const s = (await (await fetch(`${base}/v1/stats`)).json()).data.usage;
    assert.equal(s.requests_internal, 1);
    assert.ok(s.requests_external >= 3, "curl, mcp and not-found count as external; internal and website don't");
    assert.equal(s.external_mcp_tool_calls, 1);
    assert.match(s.note, /not people/);
    // private summary: refused without the key, detailed with it
    process.env.KELDRIN_ADMIN_TOKEN = "t".repeat(32);
    assert.equal((await fetch(`${base}/v1/internal/usage`)).status, 401);
    assert.equal((await fetch(`${base}/v1/internal/usage`, { headers: { authorization: "Bearer wrong" } })).status, 401);
    const priv = await fetch(`${base}/v1/internal/usage?days=7`, { headers: { authorization: "Bearer " + "t".repeat(32) } });
    assert.equal(priv.status, 200);
    assert.equal((await priv.json()).data.named_clients[0].name, "my-app");
  } finally {
    if (prev === undefined) delete process.env.KELDRIN_ADMIN_TOKEN; else process.env.KELDRIN_ADMIN_TOKEN = prev;
    srv.close();
    await db.close();
  }
});

test("client name: x-keldrin-client header or ?client=; header wins; invalid names are dropped", async () => {
  const { clientName } = await import("../src/api/usage.ts");
  const req = (url: string, headers: Record<string, string> = {}) => ({ url, headers }) as never;
  assert.equal(clientName(req("/v1/assets?client=my-app")), "my-app");
  assert.equal(clientName(req("/v1/assets?client=my-app", { "x-keldrin-client": "hdr" })), "hdr");
  assert.equal(clientName(req("/v1/assets?client=bad%20name!")), null);
  assert.equal(clientName(req("/v1/assets")), null);
});

test("usage segments: internal, external, recurring and self-declared names (unverified) are kept apart", async () => {
  const db = await openDb();
  const srv = createServer((q, s) => void handle(db, q, s));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const prev = process.env.KELDRIN_ADMIN_TOKEN;
  try {
    await fetch(`${base}/v1/assets?client=tester-one`, { headers: { "user-agent": "curl/8" } });
    await fetch(`${base}/health`, { headers: { "user-agent": "node", "x-keldrin-internal": "1" } });
    // an older external request from the same address on another day: recurring
    const h = (await db.query<any>("SELECT client_hash FROM api_requests WHERE client_name = 'tester-one'")).rows[0].client_hash;
    await db.query("INSERT INTO api_requests (at, route, method, status, ms, client_kind, client_name, tool, client_hash, internal) VALUES (now() - interval '2 days', '/v1/assets', 'GET', 200, 5, 'script', 'tester-one', NULL, $1, false)", [h]);
    const s = (await (await fetch(`${base}/v1/stats`)).json()).data.usage;
    assert.equal(s.segments.internal_testing.counted_as_usage, false);
    assert.ok(s.segments.internal_testing.requests >= 1);
    assert.equal(s.segments.recurring_external.clients_approx, 1);
    assert.equal(s.segments.self_declared_names.names, 1);
    assert.equal(s.segments.self_declared_names.names_on_2_or_more_days, 1);
    assert.equal(s.segments.self_declared_names.verified, false);
    assert.equal(s.named_clients, undefined, "names are never public");
    process.env.KELDRIN_ADMIN_TOKEN = "t".repeat(32);
    const priv = (await (await fetch(`${base}/v1/internal/usage?days=7`, { headers: { authorization: "Bearer " + "t".repeat(32) } })).json()).data;
    assert.deepEqual([priv.named_clients[0].name, priv.named_clients[0].verified], ["tester-one", false]);
  } finally {
    if (prev === undefined) delete process.env.KELDRIN_ADMIN_TOKEN; else process.env.KELDRIN_ADMIN_TOKEN = prev;
    srv.close();
    await db.close();
  }
});

test("security review 19 Dec: the internal marker needs the key once it is set; image and share pages get a tighter budget and no cache-busting", async () => {
  const { internalOk, isHeavyPath, HEAVY_LIMIT } = await import("../src/api/server.ts");
  const KEY = "k".repeat(32);
  assert.equal(internalOk("1", ""), true, "before the key is set: as before");
  assert.equal(internalOk("1", KEY), false, "after: anyone sending 1 counts as external");
  assert.equal(internalOk(KEY, KEY), true);
  assert.equal(internalOk(KEY.slice(1), KEY), false);
  assert.equal(internalOk(undefined, KEY), false);
  assert.equal(internalOk("é" + "k".repeat(31), KEY), false, "same length in characters, not in bytes: false, never a crash");
  assert.ok(isHeavyPath("/stocks/NVDAc.png") && isHeavyPath("/stocks/NVDAc") && isHeavyPath(`/stockid/${NV}.png`) && isHeavyPath("/research/latest.png"));
  assert.ok(!isHeavyPath("/stockid/og.png") && !isHeavyPath("/v1/overview") && !isHeavyPath("/research/index.json"));
  const db = await openDb();
  const srv = createServer((q, s) => void handle(db, q, s));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const prev = process.env.KELDRIN_INTERNAL_KEY;
  try {
    process.env.KELDRIN_INTERNAL_KEY = KEY;
    await fetch(`${base}/health`, { headers: { "x-keldrin-internal": "1" } });
    await fetch(`${base}/health`, { headers: { "x-keldrin-internal": KEY } });
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual((await db.query<any>("SELECT internal FROM api_requests ORDER BY id")).rows.map((r) => r.internal), [false, true]);
    // a query string on an image redirects to the plain address (one cache entry per image)
    const r = await fetch(`${base}/stocks/NVDAc.png?x=${Math.random()}`, { redirect: "manual", headers: { "x-forwarded-for": "203.0.113.9" } });
    assert.equal(r.status, 308);
    assert.equal(r.headers.get("location"), "/stocks/NVDAc.png");
    // the tighter budget: past HEAVY_LIMIT a minute, 429 with retry-after (other routes keep their own budget)
    let last = 0;
    for (let i = 0; i <= HEAVY_LIMIT; i++) last = (await fetch(`${base}/stocks/NOPEc.png`, { headers: { "x-forwarded-for": "203.0.113.10" } })).status;
    assert.equal(last, 429);
    assert.notEqual((await fetch(`${base}/health`, { headers: { "x-forwarded-for": "203.0.113.10" } })).status, 429);
  } finally {
    if (prev === undefined) delete process.env.KELDRIN_INTERNAL_KEY; else process.env.KELDRIN_INTERNAL_KEY = prev;
    srv.close(); await db.close();
  }
});

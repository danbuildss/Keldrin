// Strategy v2 Phase 3: private request log, honest aggregates, our own checks excluded, private summary behind a key.
import { test } from "node:test";
import { memoForget } from "../src/api/memo.ts";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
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
    memoForget(db); // public usage counts are reused for 2 minutes (infrastructure audit step 1)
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

test("usage channels: app family, MCP client name, ref tag and linking host are short labels only", async () => {
  const { agentApp, mcpClientName, refTag, referrerHost, slugLabel } = await import("../src/api/usage.ts");
  const r = (h: Record<string, string>, url = "/v1/assets") => ({ headers: h, method: "GET", url }) as never;
  assert.equal(agentApp(r({ "user-agent": "claude-code/1.0.3" })), "claude-code");
  assert.equal(agentApp(r({ "user-agent": "Claude-User (+https://support.anthropic.com/)" })), "claude");
  assert.equal(agentApp(r({ "user-agent": "Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)" })), "crawler");
  assert.equal(agentApp(r({ "user-agent": "python-requests/2.32" })), "python");
  assert.equal(agentApp(r({ "user-agent": "node" })), "javascript");
  assert.equal(agentApp(r({ "user-agent": "keldrin-cli/0.7.4" })), "keldrin-cli");
  assert.equal(agentApp(r({ "user-agent": "Mozilla/5.0 (Macintosh)" })), "web-browser");
  assert.equal(agentApp(r({ "user-agent": "SomethingNew/1" })), "other");
  assert.equal(agentApp(r({})), null);
  assert.equal(mcpClientName({ method: "initialize", params: { clientInfo: { name: "Claude Desktop" } } }), "claude-desktop");
  assert.equal(mcpClientName({ method: "initialize", params: { clientInfo: { name: "<script>" } } }), "script");
  assert.equal(mcpClientName({ method: "tools/list", params: { clientInfo: { name: "x" } } }), null);
  assert.equal(mcpClientName({ method: "initialize", params: { clientInfo: { name: 42 } } }), null);
  assert.equal(slugLabel("x".repeat(80), 40)?.length, 40);
  assert.equal(refTag(r({}, "/mcp?ref=MCP-Registry")), "mcp-registry");
  assert.equal(refTag(r({ "x-keldrin-ref": "bankr skills" })), "bankr-skills");
  assert.equal(refTag(r({}, "/mcp?ref=%20")), null);
  assert.equal(referrerHost(r({ referer: "https://www.bankr.bot/skills/keldrin?secret=1" })), "bankr.bot", "host only, never the path or query");
  assert.equal(referrerHost(r({ referer: "https://usekeldrin.co/docs" })), null, "keldrin's own pages are not a channel");
  assert.equal(referrerHost(r({ referer: "not a url" })), null);
  assert.equal(referrerHost(r({ referer: "http://203.0.113.5:8080/app" })), null, "an IP address is never stored");
  assert.equal(referrerHost(r({ referer: "https://keldrin-git-main-dan.vercel.app/" })), null, "keldrin's own previews");
  assert.equal(agentApp(r({ "user-agent": "bankrbot/1.0" })), "bankr", "an agent with 'bot' in its name is not a crawler");
  assert.equal(agentApp(r({ "user-agent": "MyTradingBot/2" })), "other");
  assert.equal(agentApp(r({ "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" })), "crawler");
  const t0 = Date.now();
  assert.equal(mcpClientName({ method: "initialize", params: { clientInfo: { name: "a" + "-".repeat(65000) + "a" } } }), "a");
  assert.equal(slugLabel("--" + "é".repeat(60000), 40), null);
  assert.ok(Date.now() - t0 < 50, "a 64 KB label is cut before any pattern runs");
});

test("usage channels: stored per request and summarised as audiences, agent apps and channels", async () => {
  const db = await openDb();
  const srv = createServer((q, s) => void handle(db, q, s));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const prev = process.env.KELDRIN_ADMIN_TOKEN;
  try {
    const mcp = (body: unknown) => fetch(`${base}/mcp?ref=mcp-registry`, { method: "POST", headers: { "content-type": "application/json", "user-agent": "node" }, body: JSON.stringify(body) });
    await mcp({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Cursor", version: "1" } } });
    await mcp({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_market_session", arguments: {} } });
    await fetch(`${base}/v1/stats`, { headers: { "user-agent": "Mozilla/5.0", referer: "https://bankr.bot/skills/x" } });
    const rows = (await db.query<any>("SELECT route, app, mcp_client, ref, referrer_host FROM api_requests ORDER BY id")).rows;
    assert.deepEqual(rows.map((x) => [x.app, x.mcp_client, x.ref, x.referrer_host]), [["javascript", "cursor", "mcp-registry", null], ["javascript", null, "mcp-registry", null], ["web-browser", null, null, "bankr.bot"]]);
    process.env.KELDRIN_ADMIN_TOKEN = "t".repeat(32);
    const d = (await (await fetch(`${base}/v1/internal/usage?days=7`, { headers: { authorization: "Bearer " + "t".repeat(32) } })).json()).data;
    // all three requests come from one address (127.0.0.1), so one approximate user; its first channel is the ref tag
    assert.deepEqual(d.channels, [{ channel: "tag: mcp-registry", users_approx: 1, requests: 3 }]);
    assert.deepEqual(d.agent_apps, [{ app: "cursor", users_approx: 1, requests: 3, announced_over_mcp: true }]);
    assert.deepEqual(d.who, [{ audience: "ai_agents_mcp", users_approx: 1, requests: 3 }], "one user is one row: an AI agent if it ever used MCP");
    assert.equal(d.new_external_clients_approx, null, "logging started inside the window, so new cannot be told from old");
    assert.equal(d.external_clients_without_crawlers_approx, 1);
    assert.ok(d.channels_since);
    assert.equal(d.weekly.weeks[0].active, 1, "the private summary carries the weekly block");
  } finally {
    if (prev === undefined) delete process.env.KELDRIN_ADMIN_TOKEN; else process.env.KELDRIN_ADMIN_TOKEN = prev;
    srv.close();
    await db.close();
  }
});

test("usage channels: logging falls back to the old writer before the founder's SQL step has run", async () => {
  const { logRequest } = await import("../src/api/usage.ts");
  const { REQUEST_LOG_SQL, REQUEST_LOG_V1_SQL } = await import("../src/db/pg.ts");
  const seen: string[] = [];
  const db = { query: async () => ({ rows: [] }), writeOne: async (sql: string) => { seen.push(sql); if (sql === REQUEST_LOG_SQL) throw new Error("function request_log(13 args) does not exist"); return { rows: [] }; } };
  await logRequest(db as never, { route: "/health", method: "GET", status: 200, ms: 1, kind: "script", name: null, tool: null, client: "1.2.3.4", internal: false, app: "curl" });
  assert.deepEqual(seen, [REQUEST_LOG_SQL, REQUEST_LOG_V1_SQL]);
});

test("usage retention: finished days become permanent daily totals; all-time adds them up; old details go only once stored", async () => {
  const db = await openDb();
  try {
    const add = (at: string, kind: string, hash: string, extra: Record<string, string | null> = {}) => db.query("INSERT INTO api_requests (at, route, method, status, ms, client_kind, client_hash, internal, tool, app, mcp_client, ref, referrer_host) VALUES ($1, '/mcp', 'POST', 200, 5, $2, $3, false, $4, $5, $6, $7, $8)", [at, kind, hash.repeat(32).slice(0, 32), extra.tool ?? null, extra.app ?? null, extra.mcp ?? null, extra.ref ?? null, extra.referrer ?? null]);
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    await add(ago(400), "script", "a", { app: "python" }); // older than a year
    await add(ago(3), "mcp", "b", { tool: "check_asset", mcp: "cursor", ref: "mcp-registry" });
    await add(ago(3), "mcp", "b", { tool: "get_risk" });
    await add(ago(2), "mcp", "b", { tool: "check_asset" }); // returning user: not new again
    await add(ago(2), "browser", "c", { app: "web-browser", referrer: "bankr.bot" });
    await add(new Date().toISOString(), "script", "d", { app: "python" }); // today: live, not stored yet
    const live = (await db.query<{ u: any }>("SELECT usage_all_time() AS u")).rows[0].u;
    assert.equal((typeof live === "string" ? JSON.parse(live) : live).requests_external, 6, "before any day is stored, all-time is computed live: no dip at midnight");
    assert.equal((await db.query<{ n: number }>("SELECT usage_rollup(2) AS n")).rows[0].n, 2, "a logging call stores at most 2 days");
    const stored = (await db.query<{ n: number }>("SELECT usage_rollup(100000) AS n")).rows[0].n;
    assert.ok(stored >= 3, "the backfill stores every finished day since the first row");
    assert.equal((await db.query<{ n: number }>("SELECT usage_rollup(100000) AS n")).rows[0].n, 0, "running again stores nothing twice");
    assert.equal((await db.query<{ n: number }>("SELECT count(*)::int AS n FROM usage_daily WHERE day = current_date")).rows[0].n, 0, "today is never stored early");
    const day3 = (await db.query<any>("SELECT * FROM usage_daily WHERE day = $1::date", [ago(3).slice(0, 10)])).rows[0];
    assert.equal(day3.requests_external, 2);
    assert.equal(day3.new_users_approx, 1);
    assert.deepEqual(day3.new_by_channel, { "tag: mcp-registry": 1 });
    assert.deepEqual(day3.new_by_app, { cursor: 1 });
    assert.equal((await db.query<any>("SELECT * FROM usage_daily WHERE day = $1::date", [ago(2).slice(0, 10)])).rows[0].new_users_approx, 1, "b returned, only c is new");
    const r = (await db.query<{ u: any }>("SELECT usage_all_time() AS u")).rows[0].u;
    const a = typeof r === "string" ? JSON.parse(r) : r;
    assert.equal(a.requests_external, 6, "stored days plus today so far");
    assert.equal(a.users_approx, 4, "a, b, c and d, each once");
    assert.equal(a.mcp_tool_calls, 3);
    assert.equal(a.users_by_audience.ai_agents_mcp, 1);
    assert.equal(a.users_by_channel["link from bankr.bot"], 1);
    assert.equal(a.tool_calls.check_asset, 2);
    // the cleanup inside request_log: the 400-day-old row goes (its day is stored), everything else stays
    await db.query("DELETE FROM api_requests a WHERE a.at < now() - interval '365 days' AND EXISTS (SELECT 1 FROM usage_daily u WHERE u.day = a.at::date)");
    assert.equal((await db.query<{ n: number }>("SELECT count(*)::int AS n FROM api_requests")).rows[0].n, 5);
    const again = (await db.query<{ u: any }>("SELECT usage_all_time() AS u")).rows[0].u;
    assert.equal((typeof again === "string" ? JSON.parse(again) : again).requests_external, 6, "all-time totals do not go down when old details are removed");
  } finally {
    await db.close();
  }
});

test("usage weekly: users who come back, by UTC week; crawlers left out; new only after logging began", async () => {
  const db = await openDb();
  try {
    const add = (at: Date, kind: string, hash: string, app: string | null = null) => db.query("INSERT INTO api_requests (at, route, method, status, ms, client_kind, client_hash, internal, app) VALUES ($1, '/v1/assets', 'GET', 200, 5, $2, $3, false, $4)", [at.toISOString(), kind, hash.repeat(32).slice(0, 32), app]);
    const monday = new Date((await db.query<{ w: string }>("SELECT date_trunc('week', now() AT TIME ZONE 'UTC')::date::text AS w")).rows[0].w + "T12:00:00Z");
    const wk = (k: number) => new Date(monday.getTime() - k * 7 * 86_400_000);
    // a: weeks -3, -2, -1 (regular last full week); b: weeks -2 and -1 (returning); c: only week -1 (new); e: a crawler
    for (const k of [3, 2, 1]) await add(wk(k), "script", "a", "python");
    for (const k of [2, 1]) await add(wk(k), "mcp", "b");
    await add(wk(1), "browser", "c", "web-browser");
    for (const k of [2, 1]) await add(wk(k), "script", "e", "crawler");
    await add(monday, "script", "a", "python"); // this week, not finished
    await db.query("INSERT INTO api_requests (at, route, method, status, ms, client_kind, client_hash, internal) VALUES ($1, '/health', 'GET', 200, 5, 'script', $2, true)", [wk(1).toISOString(), "f".repeat(32)]);
    const r = (await db.query<{ u: any }>("SELECT usage_weekly(8) AS u")).rows[0].u;
    const u = typeof r === "string" ? JSON.parse(r) : r;
    assert.equal(u.weeks.length, 8);
    assert.equal(u.weeks[0].in_progress, true);
    assert.equal(u.weeks[0].active, 1);
    const last = u.weeks[1];
    assert.equal(last.in_progress, false);
    assert.deepEqual([last.active, last.returning, last.regular, last.new], [3, 2, 1, 1], "a regular, b returning, c new; crawler e and the internal check left out");
    assert.equal(last.full_history, false, "logging began 3 weeks ago, so the look-back is short");
    assert.equal(u.weeks[2].new, 1, "b was new in week -2 (a was already seen)");
    assert.equal(u.weeks[3].active, 1);
    assert.equal(u.weeks[3].new, null, "logging began inside that week, so new cannot be told from old");
    assert.equal(u.weeks[4].active, 0);
    // more edge cases: a visit exactly 4 weeks back does not count; an address that used MCP is never a crawler;
    // the week count is clamped
    await add(wk(5), "script", "d", "python");
    await add(wk(1), "script", "d", "python");
    await add(wk(1), "script", "1", "crawler");
    await add(wk(1), "script", "1", "crawler");
    await add(wk(1), "mcp", "1");
    const r2 = (await db.query<{ u: any }>("SELECT usage_weekly(8) AS u")).rows[0].u;
    const u2 = typeof r2 === "string" ? JSON.parse(r2) : r2;
    assert.deepEqual([u2.weeks[1].active, u2.weeks[1].returning], [5, 2], "d's visit 4 weeks earlier is outside the look-back; MCP user 1 counts, not as a crawler");
    for (const [arg, len] of [[null, 8], [0, 1], [99, 26]] as const) {
      const x = (await db.query<{ u: any }>("SELECT usage_weekly($1) AS u", [arg])).rows[0].u;
      assert.equal((typeof x === "string" ? JSON.parse(x) : x).weeks.length, len);
    }
  } finally {
    await db.close();
  }
});

test("usage page shows the weekly block and the grants file lets only the reader call it", () => {
  const h = readFileSync("public/usage.html", "utf8");
  assert.ok(h.includes("Users who come back") && h.includes("d.weekly"));
  const g = readFileSync("src/db/migrations/supabase/045_usage_weekly_grants.sql", "utf8");
  assert.match(g, /SECURITY DEFINER SET search_path = keldrin, pg_temp SET TimeZone = 'UTC'/);
  assert.match(g, /GRANT EXECUTE ON FUNCTION keldrin\.usage_weekly\(integer\) TO keldrin_reader/);
});

test("vAPI channel (2027-01-01): a payment header that names vapi tags only settled (200) paid calls; unpaid ones and free routes are not tagged", async () => {
  const db = await openDb();
  const srv = createServer((q, s) => void handle(db, q, s));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const header = Buffer.from(JSON.stringify({ x402Version: 2, extensions: { "builder-code": { info: { s: ["vapi"] } } } })).toString("base64");
  try {
    await fetch(`${base}/x402/risk?token=NVDAc`, { headers: { "payment-signature": header } });
    await fetch(`${base}/x402/risk?token=NVDAc&ref=agentic-market`, { headers: { "payment-signature": header } });
    await fetch(`${base}/v1/stats`, { headers: { "payment-signature": header } });
    const rows = (await db.query<{ route: string; ref: string | null }>("SELECT route, ref FROM api_requests ORDER BY id")).rows;
    assert.equal(rows[0].route, "/x402/risk");
    assert.deepEqual(rows.map((r) => r.ref), [null, "agentic-market", null], "no CDP keys here, so nothing settled: no vapi tag; an explicit ?ref= is kept; a free route never reads the payment header");
  } finally {
    await new Promise((r) => srv.close(r));
    await db.close();
  }
});

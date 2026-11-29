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
  assert.equal(routeTemplate("/some/secret/path", 404), "(not found)");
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
    assert.deepEqual(rows.map((r) => r.route), ["/v1/assets/{contract}/corporate-actions", "/health", "/v1/stats", "/mcp", "(not found)"]);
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

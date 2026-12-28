// Phase 13: docs-drift tests. Agents read skill.md, llms.txt, OpenAPI and the Bankr listing; these must never disagree
// with the code about prices, payees, URLs, versions or tool names.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PAID } from "../src/api/trial.ts";
import { TOOLS } from "../src/api/mcp.ts";
import { LLMS_TXT } from "../src/api/server.ts";
import { PACKAGE_VERSION } from "../src/version.ts";

const read = (p: string) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const skill = read("public/skill.md");
const openapi = JSON.parse(read("openapi/keldrin.v1.json"));
const bankr = JSON.parse(read("bankr/bankr.x402.json"));
const vercel = JSON.parse(read("vercel.json"));
const ROUTER = "0x8AEE621035D93Deb3C0C1177fac252dC2dd501a0";

test("one price and one payee everywhere: $0.05 = 50000 USDC units to Bankr's router", () => {
  for (const s of Object.values(bankr.services) as { price: string }[]) assert.equal(s.price, "0.05");
  assert.match(PAID.price, /^0\.05 USDC on Base$/);
  assert.match(skill, /`50000` or less/);
  assert.ok(skill.includes(ROUTER));
  for (const p of ["/api/snapshot", "/api/report"]) {
    const info = openapi.paths[p].get["x-payment-info"];
    assert.equal(info.amount, "50000");
    assert.equal(info.payTo, ROUTER);
    assert.equal(info.network, "eip155:8453");
  }
});

test("the paid URLs agree: code, guide, OpenAPI and the website forwards", () => {
  const rw = Object.fromEntries((vercel.rewrites as { source: string; destination: string }[]).map((r) => [r.source, r.destination]));
  assert.equal(rw["/api/snapshot"], PAID.snapshot);
  assert.equal(rw["/api/report"], PAID.report);
  for (const u of [PAID.snapshot, PAID.report]) assert.ok(skill.includes(u.replace(/\/keldrin-(snapshot|report)$/, "")), "guide names the Bankr endpoints");
  for (const name of Object.keys(bankr.services)) assert.ok(PAID.snapshot.endsWith(name) || PAID.report.endsWith(name), `${name} has a paid link`);
  // the forwards must come before the catch-all API rewrite
  const order = (vercel.rewrites as { source: string }[]).map((r) => r.source);
  assert.ok(order.indexOf("/api/snapshot") < order.indexOf("/:path*"));
});

test("one version everywhere", () => {
  assert.equal(JSON.parse(read("package.json")).version, PACKAGE_VERSION);
  assert.equal(JSON.parse(read("npm/package.json")).version, PACKAGE_VERSION);
  assert.equal(JSON.parse(read("server.json")).version, PACKAGE_VERSION);
  assert.equal(openapi.info.version, PACKAGE_VERSION);
  assert.ok(read("src/npm/cli.ts").includes(`const VERSION = "${PACKAGE_VERSION}"`));
  assert.ok(skill.includes(`keldrin@${PACKAGE_VERSION}`), "the guide pins the current CLI version");
});

test("agents can find the guide and every documented route exists", () => {
  assert.ok(LLMS_TXT.includes("/skill.md"));
  assert.ok(openapi.paths["/skill.md"]);
  for (const p of ["/v1/snapshot", "/v1/report", "/v1/assets/{contract}/market-context", "/v1/assets/{contract}/dex", "/v1/assets/{contract}/corporate-actions", "/v1/assets/{contract}/nav/history"]) assert.ok(openapi.paths[p], p);
  const names = TOOLS.map((t) => t.name);
  for (const t of ["get_snapshot", "get_report", "get_market_context", "get_dex_price"]) assert.ok(names.includes(t), t);
  for (const code of ["FREE_TRIES_USED", "INCOMPLETE", "UNKNOWN_ASSET", "AMBIGUOUS_SYMBOL", "NO_NAV_FEED"]) assert.ok(skill.includes(code), code);
});

test("server.json fits the MCP Registry schema limits (description and title at most 100 characters, remote URL)", () => {
  const s = JSON.parse(read("server.json"));
  assert.ok(s.description.length >= 1 && s.description.length <= 100, `description is ${s.description.length} chars`);
  assert.ok(s.title.length <= 100);
  assert.match(s.name, /^io\.github\.danbuildss\/[a-zA-Z0-9._-]+$/);
  assert.equal(s.remotes[0].url, "https://usekeldrin.co/mcp");
});

test("the Bankr skill package matches the live guide and Bankr's catalog rules", () => {
  assert.equal(read("integrations/bankr/skill/keldrin/SKILL.md"), skill, "SKILL.md must be an exact copy of public/skill.md");
  const cat = JSON.parse(read("integrations/bankr/skill/keldrin/catalog.json"));
  assert.equal(cat.schemaVersion, 1);
  assert.equal(cat.slug, "keldrin", "slug must equal the folder name");
  assert.equal(cat.install.repoPath, "keldrin");
  assert.match(skill, /^---\nname: keldrin\ndescription: /, "name + description frontmatter");
});

test("docs: the 60-second start and runnable examples for REST (curl, JS, Python), MCP and CLI are present", () => {
  const docs = read("public/docs.html");
  assert.match(docs, /id="start60"/);
  const ids = [...docs.matchAll(/data-example="([^"]+)" data-run="(shell|node|python)" data-expect="[^"]+"/g)].map((m) => m[1]);
  for (const need of ["rest-curl-first", "rest-js", "rest-python", "mcp-curl", "cli-context"]) assert.ok(ids.includes(need), need);
  assert.match(read("public/index.html"), /href="\/docs#start60"/);
});

test("x402 crawlers can tell free routes from paid ones (x402scan): free routes declare security [], paid ones don't; contact and favicon exist", () => {
  const paid = (p: string) => p.startsWith("/x402/") || p === "/api/snapshot" || p === "/api/report";
  for (const [p, ops] of Object.entries(openapi.paths as Record<string, Record<string, { security?: unknown[] }>>)) {
    for (const [m, op] of Object.entries(ops)) {
      if (!["get", "post", "put", "delete", "patch", "head", "options"].includes(m)) continue;
      if (paid(p)) assert.equal(op.security, undefined, `${m.toUpperCase()} ${p} is paid`);
      else assert.deepEqual(op.security, [], `${m.toUpperCase()} ${p} is free: needs "security": []`);
    }
  }
  assert.equal(openapi.info.contact?.url, "https://usekeldrin.co/contact");
  assert.equal(openapi.info.contact?.email, "dan@usekeldrin.co");
  assert.ok(read("public/favicon.ico").length > 0);
});

test("the OpenAPI /mcp description names exactly the MCP server's tools (directories such as Agent402 show it)", async () => {
  const { TOOLS } = await import("../src/api/mcp.ts");
  const d = openapi.paths["/mcp"].post.description as string;
  assert.ok(d.includes(`${TOOLS.length} read-only tools: ${TOOLS.map((t) => t.name).join(", ")}.`), d);
});

test("payment window: skill.md and the status check accept the same maximum, and it covers Bankr's current 120 s", () => {
  const m = read("scripts/status-check.mjs").match(/const MAX_PAYMENT_WINDOW_S = (\d+);/);
  assert.ok(m, "status-check.mjs must define MAX_PAYMENT_WINDOW_S");
  const max = Number(m[1]);
  assert.equal(max, 120, "payment window is pinned to Bankr's current 120 s (founder decision, 28 Dec 2026)");
  const row = skill.match(/\| `maxTimeoutSeconds` \| `(\d+)` or less/);
  assert.ok(row, "skill.md must state the maxTimeoutSeconds bound");
  assert.equal(Number(row[1]), max, "skill.md and the status check must agree on the payment window");
  assert.ok(!/`maxTimeoutSeconds` \| `60` or less/.test(skill), "the old 60 s rule would make agents refuse Bankr's 120 s terms");
  const bankrCopy = read("integrations/bankr/skill/keldrin/SKILL.md").match(/\| `maxTimeoutSeconds` \| `(\d+)` or less/);
  assert.ok(bankrCopy && Number(bankrCopy[1]) === max, "the Bankr skill copy must state the same payment window");
  assert.match(read("integrations/bankr/skill/keldrin/catalog.json"), new RegExp(`maxTimeoutSeconds <= ${max}\\b`), "the Bankr catalog must state the same payment window");
});

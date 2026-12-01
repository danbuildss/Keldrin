// Every page that states how many MCP tools keldrin has must match the server's actual tool list (2026-12-01:
// founder rule "every number on the site has to be live"; the tool count is a code fact, so a test enforces it).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TOOLS } from "../src/api/mcp.ts";

test("stated MCP tool counts match the real tool list", () => {
  const n = TOOLS.length;
  const files = ["public/agents.html", "public/docs.html", "public/index.html", "src/api/server.ts"];
  let seen = 0;
  for (const f of files) {
    const s = readFileSync(new URL("../" + f, import.meta.url), "utf8");
    for (const m of s.matchAll(/\b(\d+) (?:read-only )?tools\b/g)) {
      seen++;
      assert.equal(Number(m[1]), n, `${f} says "${m[0]}" but the MCP server has ${n} tools`);
    }
  }
  assert.ok(seen >= 4, "the tool count is stated on the site");
});

test("the Stock ID heading reads the live wallet count, not a typed-in number", () => {
  const s = readFileSync(new URL("../public/stockid.html", import.meta.url), "utf8");
  const h = s.match(/<h2 id="snaphead">([^<]*)<\/h2>/);
  assert.ok(h, "heading present");
  assert.doesNotMatch(h![1], /\d/, "no number written into the heading");
  assert.match(s, /\$\("#snaphead"\)\.textContent = `\$\{fmt\(s\.wallets_ever\)\} wallets/);
});

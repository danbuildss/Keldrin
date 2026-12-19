// keldrin skill pack for Aeon (integrations/aeon, founder-approved 2026-12-19): the manifest follows Aeon's published
// pack rules and matches each SKILL.md; every skill is read-only, free and never phrased as advice; every API field a
// skill names resolves to a documented (promised) field in openapi/keldrin.v1.json, by its full path.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const root = new URL("../integrations/aeon/", import.meta.url);
const pack = JSON.parse(readFileSync(new URL("skills-pack.json", root), "utf8"));
const doc = JSON.parse(readFileSync(new URL("../openapi/keldrin.v1.json", import.meta.url), "utf8"));
const CAPS = ["read_only", "external_api", "writes_external_host", "onchain_writes", "agent_messaging", "sends_notifications"];
const md = (s: any) => readFileSync(new URL(s.path + "/SKILL.md", root), "utf8");

// follow a dotted path through a schema ($ref, anyOf, array items); null when a step is not documented
function resolve(schema: any, path: string[]): any {
  let n = schema;
  for (const key of path) {
    for (let i = 0; i < 6 && n; i++) {
      if (n.$ref) n = doc.components.schemas[n.$ref.split("/").pop()];
      else if (n.anyOf) n = n.anyOf.find((x: any) => x.$ref || x.properties);
      else if (n.items) n = n.items;
      else break;
    }
    n = n?.properties?.[key];
    if (!n) return null;
  }
  return n;
}
const data = (p: string) => doc.paths[p].get.responses["200"].content["application/json"].schema.properties.data;
const ROOT: Record<string, any> = {
  "keldrin-watchlist": data("/v1/assets/{contract}/check"),
  "keldrin-nav-watch": data("/v1/assets/{contract}/market-context"),
  "keldrin-price-gap": data("/v1/assets/{contract}/market-context"),
};
// fields named without a data. prefix (list endpoints), checked against the item schema
const ITEM_FIELDS: Record<string, [string, string[]]> = {
  "keldrin-corporate-actions": ["/v1/calendar", ["entry_id", "token", "expected_adjustment_date", "declaration", "basis"]],
  "keldrin-new-listings": ["/v1/issuance/events", ["detected_at", "contract_address", "kind", "identity_state", "symbol"]],
};

test("aeon pack: manifest follows Aeon's rules and matches each SKILL.md", () => {
  assert.ok(pack.name && pack.version && pack.description && pack.license === "MIT");
  assert.equal(pack.skills.length, 5);
  for (const s of pack.skills) {
    assert.match(s.slug, /^[a-z0-9][a-z0-9-]*$/);
    assert.ok(!s.path.includes("..") && !s.path.startsWith("/") && !s.path.endsWith("/"));
    const cron = s.schedule.split(/\s+/);
    assert.equal(cron.length, 5, `${s.slug}: 5-field cron`);
    assert.match(cron[1], /^(\d{1,2}|\d{1,2}-\d{1,2})$/, `${s.slug}: hour field`);
    assert.equal(s.default_enabled, false);
    assert.deepEqual(s.secrets_required, [], `${s.slug}: keyless`);
    for (const c of s.capabilities) assert.ok(CAPS.includes(c), c);
    assert.ok(!s.capabilities.includes("onchain_writes") && !s.capabilities.includes("writes_external_host"));
    assert.ok(existsSync(new URL(s.path + "/SKILL.md", root)), s.path);
    const m = md(s);
    assert.match(m, new RegExp(`^---\\nname: ${s.slug}\\ndescription: ${s.description.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\n`), `${s.slug}: name and description match the manifest`);
    const fmCaps = [...m.split("---")[1].matchAll(/^\s+- (\w+)$/gm)].map((x) => x[1]).filter((x) => CAPS.includes(x));
    assert.deepEqual(fmCaps.sort(), [...s.capabilities].sort(), `${s.slug}: capabilities match`);
    assert.match(m, /^  mode: read-only$/m);
    assert.match(m, /^  category: crypto$/m);
  }
});

test("aeon pack: skills are read-only, free and never phrased as advice", () => {
  for (const s of pack.skills) {
    const m = md(s);
    assert.match(m, /Never give investment advice/);
    for (const line of m.split("\n").filter((l) => /safe to trade|buy|sell/i.test(l))) assert.match(line, /never|not|is not a statement/i, `${s.slug}: ${line}`);
    const curls = m.split("\n").filter((l) => l.includes("curl "));
    assert.ok(curls.length >= 1);
    for (const l of curls) {
      assert.match(l, /https:\/\/usekeldrin\.co\/v1\//, "only the free /v1 API");
      assert.doesNotMatch(l, /\/v1\/(snapshot|report)|\/api\//, "never a paid endpoint");
      assert.match(l, /User-Agent: keldrin-aeon-pack/);
    }
  }
});

test("aeon pack: every field a skill names is a documented response field, by full path", () => {
  for (const s of pack.skills) {
    const m = md(s);
    for (const x of m.matchAll(/`data\.([a-z0-9_.\[\]]+)`/g)) {
      assert.ok(ROOT[s.slug], `${s.slug} names data.${x[1]} but has no root schema in this test`);
      const p = x[1].replace(/\[\]/g, "").split(".");
      assert.ok(resolve(ROOT[s.slug], p), `${s.slug}: data.${x[1]} is not documented in openapi/keldrin.v1.json`);
    }
    const it = ITEM_FIELDS[s.slug];
    if (it) for (const f of it[1]) {
      assert.ok(m.includes("`" + f) || m.includes(f), `${s.slug}: test lists ${f} but the skill does not use it`);
      assert.ok(resolve(data(it[0]), [f]), `${s.slug}: ${f} is not documented for ${it[0]}`);
    }
    for (const sub of ["token.symbol", "token.contract_address", "declaration.per_share", "declaration.form"]) if (s.slug === "keldrin-corporate-actions") assert.ok(m.includes(sub));
  }
});

// The public contract keldrin promises not to break within /v1 (versioning, founder-approved 2026-12-19): routes and
// their parameters, declared schema fields, every reason code, the Asset Check answer's fields and check ids, coverage
// capabilities, and MCP tool names and arguments. test/contract.test.ts compares it with test/contract/v1.json.
import { openDb, upsertAsset } from "../../src/db/db.ts";
import { assetCheck, liveSupply } from "../../src/api/assetCheck.ts";
import { reasonCodes } from "../../src/api/versioning.ts";
import { UNKNOWN_COVERAGE } from "../../src/api/coverage.ts";
import { TOOLS } from "../../src/api/mcp.ts";
import OPENAPI from "../../openapi/keldrin.v1.json" with { type: "json" };

/** "a.b[].c" paths of every key in a JSON value (arrays collapsed to []); values are not part of the contract. */
export function fieldPaths(v: unknown, at = ""): string[] {
  if (Array.isArray(v)) return v.length ? [...new Set(v.flatMap((x) => fieldPaths(x, at + "[]")))] : [at + "[]"];
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => [`${at ? at + "." : ""}${k}`, ...fieldPaths(x, `${at ? at + "." : ""}${k}`)]);
  return [];
}

export async function surface(): Promise<string[]> {
  const out = new Set<string>();
  const doc = OPENAPI as unknown as { paths: Record<string, Record<string, { parameters?: { name: string; in: string }[] }>>; components?: { schemas?: Record<string, { properties?: Record<string, { type?: string }> }> } };
  for (const [path, ops] of Object.entries(doc.paths)) for (const [method, op] of Object.entries(ops)) {
    if (!["get", "post"].includes(method)) continue;
    out.add(`route ${method.toUpperCase()} ${path}`);
    for (const p of op.parameters ?? []) out.add(`param ${method.toUpperCase()} ${path} ${p.in}:${p.name}`);
  }
  for (const [name, s] of Object.entries(doc.components?.schemas ?? {})) for (const [prop, d] of Object.entries(s.properties ?? {})) out.add(`schema ${name}.${prop}${d.type ? ":" + d.type : ""}`);
  for (const g of reasonCodes().data.groups) for (const c of g.codes) out.add(`code ${g.where.split(" →")[0].split(" ")[0] === "GET" ? g.where.split(" ")[1] : "nav"} ${c.code}`);
  for (const k of Object.keys(reasonCodes().data.results)) out.add(`check-result ${k}`);
  for (const k of Object.keys(reasonCodes().data.statuses)) out.add(`check-status ${k}`);
  for (const k of Object.keys(UNKNOWN_COVERAGE.capabilities)) out.add(`capability ${k}`);
  for (const t of TOOLS) {
    out.add(`mcp ${t.name}`);
    for (const a of Object.keys((t.inputSchema as { properties?: Record<string, unknown> }).properties ?? {})) out.add(`mcp ${t.name}(${a})`);
  }
  // the Asset Check answer, from a fixed fixture (no network): its field paths and its check ids
  const prev = liveSupply.read;
  liveSupply.read = async () => null;
  const db = await openDb();
  try {
    const A = "0xb2000000000000000000002d0ba3164cc74f58b7";
    await upsertAsset(db, { chain_id: 8453, contract_address: A, symbol_registry: "TESTc", symbol_onchain: "TESTc", name: "Test", decimals_registry: 8, decimals_onchain: 8, isin_registry: null, isin_onchain: null, is_b20: true, multiplier_wad: "1000000000000000000", registry_multiplier_double: 1, first_mint_date: null, observed_block: "100", checks: [], identity_state: "verified", total_supply_raw: "5000000000" } as never);
    const noRound = async () => { throw new Error("no feed"); };
    const noDex = async () => ({ status: 200, body: { data: { main: null, unavailable_reason: "no_verified_pools" } } });
    const body = (await assetCheck(db, A, new Date("2026-11-29T15:00:00Z"), noRound as never, noDex)).body as { data: { checks: { id: string }[] } };
    for (const f of fieldPaths(body)) if (!/^meta\.(as_of)$/.test(f)) out.add(`field /v1/assets/{contract}/check ${f}`);
    for (const c of body.data.checks) out.add(`check-id ${c.id}`);
  } finally { await db.close(); liveSupply.read = prev; }
  return [...out].sort();
}

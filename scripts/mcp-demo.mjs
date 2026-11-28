#!/usr/bin/env node
// Reproducible MCP demo: connects to keldrin's remote MCP server exactly as an agent client does (JSON-RPC over
// Streamable HTTP), lists the tools, and calls the free ones an agent would use to answer
// "Is NVDAc's price trustworthy right now, and is a dividend coming?".
// Zero dependencies, Node 20+. Read-only: it never calls the paid tools and never pays.
//   node scripts/mcp-demo.mjs                       # against https://keldrin.vercel.app/mcp
//   node scripts/mcp-demo.mjs http://localhost:8787/mcp
// Exit code 0 = every step passed; 1 = a step failed (the failing step is printed).
const URL_ = process.argv[2] || process.env.KELDRIN_MCP || "https://keldrin.vercel.app/mcp";
const TOKEN = "0xb20000000000000000000078ee7ce2fE4908108C"; // NVDAc (Coinbase tokenized NVIDIA on Base)
let id = 0, failed = 0;

async function rpc(method, params) {
  const t = Date.now();
  const res = await fetch(URL_, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "user-agent": "keldrin-mcp-demo" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, ...(params ? { params } : {}) }),
  });
  const text = await res.text();
  const body = text.startsWith("event:") || text.startsWith("data:") ? JSON.parse(text.split("\n").find((l) => l.startsWith("data:")).slice(5)) : JSON.parse(text);
  return { status: res.status, ms: Date.now() - t, body };
}

function step(n, title, ok, detail) {
  if (!ok) failed++;
  console.log(`\n${ok ? "PASS" : "FAIL"}  ${n}. ${title}`);
  if (detail) console.log(detail.split("\n").map((l) => "      " + l).join("\n"));
}

/** tools/call → the one-line summary the agent reads first, plus the full JSON (structuredContent). */
async function call(name, args) {
  const r = await rpc("tools/call", { name, arguments: args });
  const res = r.body.result;
  return { ...r, isError: !!res?.isError || !!r.body.error, json: res?.structuredContent ?? null, text: res?.content?.[0]?.text ?? JSON.stringify(r.body.error ?? r.body).slice(0, 300) };
}

console.log(`keldrin MCP demo → ${URL_}`);

// 1. handshake, as every MCP client does first
const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "keldrin-mcp-demo", version: "1" } });
const info = init.body.result;
step(1, "initialize (handshake)", init.status === 200 && info?.serverInfo?.name === "keldrin", info ? `server ${info.serverInfo.name} ${info.serverInfo.version}, protocol ${info.protocolVersion}, ${init.ms} ms` : JSON.stringify(init.body).slice(0, 300));
await rpc("notifications/initialized").catch(() => {});

// 2. discover tools
const list = await rpc("tools/list");
const tools = list.body.result?.tools ?? [];
step(2, "tools/list (discover tools)", tools.length > 0 && tools.every((t) => t.annotations?.readOnlyHint === true), `${tools.length} tools, all read-only:\n${tools.map((t) => t.name).join(", ")}`);

// 3. is the US market open?
const s = await call("get_market_session", {});
step(3, "get_market_session", !s.isError && !!s.json?.data?.session, s.text);

// 4. find the token by name (prefer the contract address afterwards)
const a = await call("list_assets", { query: "NVDA" });
const nv = a.json?.data?.find((x) => x.contract_address?.toLowerCase() === TOKEN.toLowerCase());
step(4, "list_assets {query: NVDA}", !a.isError && !!nv, `${a.text}${nv ? `\n${nv.symbol} ${nv.contract_address}, multiplier (WAD) ${nv.multiplier_wad}` : ""}`);

// 5. is the price trustworthy right now? live NAV with round id, freshness, DEX gap
const m = await call("get_market_context", { token: TOKEN });
const md = m.json?.data;
step(5, "get_market_context {token: NVDAc}", !m.isError && !!md?.nav?.round_id, md ? [
  m.text,
  `proof: Chainlink round ${md.nav.round_id} (phase ${md.nav.phase_id}), updated ${md.nav.updated_at}; staleness ${md.staleness?.state ?? "—"}`,
  `DEX ${md.dex?.price_usd ?? "—"} USD on ${md.dex?.venue ?? "—"} at block ${md.dex?.block ?? "—"}; gap_reflects_market_closure: ${md.dex?.gap_reflects_market_closure ?? "—"}`,
].join("\n") : m.text);

// 6. is a dividend or split coming? (evidence: SEC filing + onchain tx)
const c = await call("get_corporate_actions", { token: TOKEN });
const items = Array.isArray(c.json?.data) ? c.json.data : [];
const next = items.find((e) => !e.adjusted_at) ?? items[0];
step(6, "get_corporate_actions {token: NVDAc}", !c.isError && items.length > 0, next ? [
  c.text,
  `${next.event_type} ${next.per_share ? "$" + next.per_share + "/share " : ""}status ${next.status}${next.status_description ? ": " + next.status_description : ""}`,
  `evidence: ${next.sec_filing_url ?? next.onchain_tx ?? "—"}`,
].join("\n") : c.text);

// 7. failing closed: an unknown token is a clear error, never a made-up value
const u = await call("get_market_context", { token: "ZZZc" });
step(7, "unknown token fails closed", u.isError, u.text.slice(0, 200));

console.log(`\n${failed ? `${failed} step(s) FAILED` : "All steps passed."} Paid tools (get_snapshot, get_report) were not called: they use 3 free tries a day, then return an x402 payment link and never pay by themselves.`);
process.exit(failed ? 1 : 0);

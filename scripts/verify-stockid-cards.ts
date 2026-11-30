// Independent check of Stock ID cards: re-derive each claim from raw chain data (not from keldrin's index or code).
import { sbQuery } from "../src/db/supabase.ts";
import { RPC_URL, RPC_AUTH_HEADERS } from "../src/config.ts";
const call = async (method: string, params: unknown[]): Promise<any> => {
  for (let i = 0; i < 6; i++) { const j = await (await fetch(RPC_URL, { method: "POST", headers: { "content-type": "application/json", ...RPC_AUTH_HEADERS }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json();
    if (!j.error) return j.result; if (i === 5) throw new Error(method + " " + JSON.stringify(j.error).slice(0, 150)); await new Promise((z) => setTimeout(z, 800 * (i + 1))); } };
const toks = await sbQuery<any>(`SELECT lower(contract_address) c, symbol FROM keldrin.assets WHERE COALESCE((identity->>'total_supply_raw')::numeric,0) > 0 OR identity->>'total_supply_raw' IS NULL`);
const run = (await sbQuery<any>(`SELECT to_block FROM keldrin.holder_index_runs ORDER BY to_block DESC LIMIT 1`))[0];
// usage: node scripts/verify-stockid-cards.ts [count=25] [extra,addresses]   (read-only; uses the admin SQL API for the sample)
const n = Math.min(200, Math.max(1, Number(process.argv[2] ?? 25) || 25));
const sample = (await sbQuery<any>(`SELECT address FROM keldrin.holder_index WHERE NOT is_contract ORDER BY random() LIMIT ${n}`)).map((x: any) => x.address);
const extra = (process.argv[3] ?? "").split(",").filter((x) => /^0x[0-9a-fA-F]{40}$/.test(x)).map((x) => x.toLowerCase()); const addrs = [...sample, ...extra];
const GEN = 49_874_556, END = Number(run.to_block), TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const sym = (c: string) => toks.find((t: any) => t.c === c)?.symbol;
let issues = 0;
for (const a of addrs) {
  const card = (await (await fetch("https://usekeldrin.co/v1/stockid/" + a)).json()).data;
  const blk = "0x" + BigInt(card.as_of.holdings_block).toString(16);
  // 1. balances, one plain eth_call per token at the card's block
  const held: string[] = [];
  for (const t of toks) { const r = await call("eth_call", [{ to: t.c, data: "0x70a08231" + a.slice(2).padStart(64, "0") }, blk]); if (r && BigInt(r) > 0n) held.push(t.symbol); }
  // 2. first received: every Transfer(to=a) with value>0 in any issued stock, genesis..index block
  let first: any = null; const to = "0x" + a.slice(2).padStart(64, "0");
  let span = 2_000_000;
  for (let from = GEN; from <= END && !first; ) {
    const hi = Math.min(from + span - 1, END);
    try { const logs = await call("eth_getLogs", [{ fromBlock: "0x" + from.toString(16), toBlock: "0x" + hi.toString(16), address: toks.map((t: any) => t.c), topics: [TRANSFER, null, to] }]);
      const pos = logs.filter((l: any) => BigInt(l.data) > 0n).sort((x: any, y: any) => Number(BigInt(x.blockNumber) - BigInt(y.blockNumber)) || Number(BigInt(x.logIndex) - BigInt(y.logIndex)));
      if (pos.length) first = pos[0]; from = hi + 1; } catch (e) { if (span <= 10_000) throw e; span = Math.floor(span / 4); }
  }
  let firstIso: string | null = null;
  if (first) { const b = await call("eth_getBlockByNumber", [first.blockNumber, false]); firstIso = new Date(Number(BigInt(b.timestamp)) * 1000).toISOString().replace(".000", ""); }
  const probs: string[] = [];
  if (held.sort().join() !== [...card.held].sort().join()) probs.push(`held card=${card.held} chain=${held}`);
  if ((firstIso ?? null) !== (card.first_held ?? null)) probs.push(`first_held card=${card.first_held} chain=${firstIso}`);
  if (first && sym(first.address.toLowerCase()) !== card.first_token_symbol) probs.push(`first_token card=${card.first_token_symbol} chain=${sym(first.address.toLowerCase())}`);
  if (probs.length) issues++;
  console.log(a.slice(0, 10), card.label.padEnd(11), probs.length ? "MISMATCH " + probs.join(" | ") : `ok (held ${held.length}, first ${firstIso?.slice(0, 10) ?? "none"})`);
}
console.log("wallets checked", addrs.length, "with mismatches", issues);

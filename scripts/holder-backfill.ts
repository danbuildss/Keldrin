// Stock ID holder index: one-off backfill from the first Coinbase tokenized-stock mint on Base (block 49,874,556) to the
// latest finalized block. Reads every ERC-20 Transfer of the issued stock tokens, keeps per address the first block it
// received a token (value > 0) and its net balance per token, marks contracts (eth_getCode), and writes holder_index.
// Admin write through the Supabase management API (used once); daily updates run in the robot with the writer login.
//   node --max-old-space-size=6144 scripts/holder-backfill.ts [--from=49874556] [--to=<block>]
import { sbQuery } from "../src/db/supabase.ts";
import { ENTRY_POINT_SELECTOR, kindFromCode } from "../src/pipeline/walletKind.ts";

const RPC = process.env.BASE_RPC_URL!;
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const ZERO = "0x0000000000000000000000000000000000000000";
const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1];
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function call(method: string, params: unknown[], tries = 6): Promise<any> {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      const j = await r.json();
      if (j.error?.code === 429 || r.status === 429) throw new Error("rate limited (retry)");
      if (j.error) throw Object.assign(new Error(j.error.message ?? "rpc error"), { code: j.error.code });
      return j.result;
    } catch (e) {
      const msg = String((e as Error).message);
      if (!/rate limited/.test(msg) && /block range|too many|10000|response size|log response/i.test(msg)) throw e; // caller splits the range
      if (i >= tries) throw e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    }
  }
}
async function batch(reqs: { method: string; params: unknown[] }[]): Promise<any[]> {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(reqs.map((q, id) => ({ jsonrpc: "2.0", id, ...q }))) });
      const j = await r.json();
      if (!Array.isArray(j)) throw new Error("batch: " + JSON.stringify(j).slice(0, 120));
      const out: any[] = new Array(reqs.length);
      for (const x of j) { if (x.error) throw new Error(x.error.message); out[x.id] = x.result; }
      return out;
    } catch (e) {
      if (i >= 6) throw e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    }
  }
}

const tokens: string[] = (await sbQuery<{ c: string }>("SELECT lower(contract_address) c FROM keldrin.assets WHERE (identity->>'total_supply_raw')::numeric > 0 ORDER BY 1")).map((r) => r.c);
const tokIdx = new Map(tokens.map((t, i) => [t, i]));
const FROM = BigInt(arg("from") ?? "49874556");
const head = BigInt(await call("eth_blockNumber", []));
const TO = BigInt(arg("to") ?? String(head - 30n)); // ~6 s behind head: Base finalizes fast; daily runs re-scan the tail
log(`tokens ${tokens.length}, blocks ${FROM}..${TO} (${TO - FROM} blocks)`);

const first = new Map<string, { b: number; t: number; tok: number }>();
const bal = new Map<string, bigint>();
let transfers = 0, calls = 0;
const addr = (topic: string) => "0x" + topic.slice(26);
function ingest(l: any) {
  const value = BigInt(l.data === "0x" ? 0 : l.data);
  if (value === 0n) return;
  const tok = tokIdx.get(l.address.toLowerCase());
  if (tok === undefined) return;
  const from = addr(l.topics[1]), to = addr(l.topics[2]);
  const b = Number(BigInt(l.blockNumber)), t = Number(BigInt(l.blockTimestamp));
  transfers++;
  if (to !== ZERO) {
    const f = first.get(to);
    if (!f || b < f.b) first.set(to, { b, t, tok });
    const k = to + ":" + tok; bal.set(k, (bal.get(k) ?? 0n) + value);
  }
  if (from !== ZERO) { const k = from + ":" + tok; bal.set(k, (bal.get(k) ?? 0n) - value); }
}
async function scan(a: bigint, z: bigint): Promise<void> {
  try {
    calls++;
    const logs = await call("eth_getLogs", [{ address: tokens, topics: [TRANSFER], fromBlock: "0x" + a.toString(16), toBlock: "0x" + z.toString(16) }]);
    for (const l of logs) ingest(l);
  } catch (e) {
    if (z <= a) throw e;
    const m = (a + z) / 2n;
    await scan(a, m);
    await scan(m + 1n, z);
  }
}

// parallel workers over fixed windows
const WINDOW = 1000n, WORKERS = 8;
let next = FROM, done = 0n;
const total = TO - FROM + 1n, t0 = Date.now();
await Promise.all(Array.from({ length: WORKERS }, async () => {
  while (next <= TO) {
    const a = next, z = a + WINDOW - 1n > TO ? TO : a + WINDOW - 1n;
    next = z + 1n;
    await scan(a, z);
    done += z - a + 1n;
    if (Number(done / WINDOW) % 2000 === 0) log(`${(Number(done) / Number(total) * 100).toFixed(1)}% · ${transfers} transfers · ${first.size} addresses · ${calls} calls · ${Math.round((Date.now() - t0) / 1000)} s`);
  }
}));
log(`scan done: ${transfers} transfers, ${first.size} addresses, ${calls} calls, ${Math.round((Date.now() - t0) / 1000)} s`);

// stocks held at TO: tokens with a positive net balance; positive balances are stored for the daily update
const stocks = new Map<string, number>();
const positive: [string, string, bigint][] = [];
for (const [k, v] of bal) if (v > 0n) { const a = k.slice(0, 42); stocks.set(a, (stocks.get(a) ?? 0) + 1); positive.push([a, tokens[Number(k.slice(43))], v]); }
bal.clear();
log(`positive balances: ${positive.length}`);
for (let i = 0; i < positive.length; i += 3000) {
  const vals = positive.slice(i, i + 3000).map(([a, t, v]) => `('${a}','${t}',${v})`).join(",");
  await sbQuery(`INSERT INTO keldrin.holder_balances (address, token, balance) VALUES ${vals} ON CONFLICT (address, token) DO UPDATE SET balance = EXCLUDED.balance`);
}
log("balances written");

// wallets vs app contracts (src/pipeline/walletKind.ts rule): no code or EIP-7702 → wallet; otherwise a contract unless
// it answers entryPoint() (ERC-4337 smart account → wallet). Batched; a failed batch is retried, never guessed.
const addrs = [...first.keys()];
const isContract = new Map<string, boolean>();
const tag = "latest"; // classify by current code (EIP-7702 delegations can change); see walletKind.ts
const needCheck: string[] = [];
for (let i = 0; i < addrs.length; i += 500 * 6) {
  await Promise.all(Array.from({ length: 6 }, async (_, w) => {
    const chunk = addrs.slice(i + w * 500, i + (w + 1) * 500);
    if (!chunk.length) return;
    const codes = await batch(chunk.map((a) => ({ method: "eth_getCode", params: [a, tag] })));
    chunk.forEach((a, j) => {
      if (typeof codes[j] !== "string") throw new Error("missing code result for " + a);
      const k = kindFromCode(codes[j]);
      if (k === "check") needCheck.push(a); else isContract.set(a, false);
    });
  }));
}
for (let i = 0; i < needCheck.length; i += 500) {
  const chunk = needCheck.slice(i, i + 500);
  const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(chunk.map((a, id) => ({ jsonrpc: "2.0", id, method: "eth_call", params: [{ to: a, data: ENTRY_POINT_SELECTOR }, tag] }))) });
  const j: any[] = await r.json();
  for (const x of j) { const v = String(x.result ?? ""); isContract.set(chunk[x.id], !(!x.error && /^0x0{24}[0-9a-fA-F]{40}$/.test(v) && !/^0x0+$/.test(v))); }
}
log(`wallet check: ${needCheck.length} addresses with code; ${[...isContract.values()].filter(Boolean).length} app contracts`);

// write holder_index (upsert keeps the earliest first block), then the run summary
const toTime = Number(BigInt((await call("eth_getBlockByNumber", [tag, false])).timestamp));
const lit = (s: string) => "'" + s.replace(/'/g, "") + "'";
for (let i = 0; i < addrs.length; i += 2000) {
  const vals = addrs.slice(i, i + 2000).map((a) => { const f = first.get(a)!; return `(${lit(a)},${f.b},to_timestamp(${f.t}),${lit(tokens[f.tok])},${isContract.get(a) ? "true" : "false"},${stocks.get(a) ?? 0},${TO})`; }).join(",");
  await sbQuery(`INSERT INTO keldrin.holder_index (address, first_block, first_time, first_token, is_contract, stocks_now, indexed_block) VALUES ${vals}
    ON CONFLICT (address) DO UPDATE SET first_block = least(keldrin.holder_index.first_block, EXCLUDED.first_block),
      first_time = CASE WHEN EXCLUDED.first_block < keldrin.holder_index.first_block THEN EXCLUDED.first_time ELSE keldrin.holder_index.first_time END,
      first_token = CASE WHEN EXCLUDED.first_block < keldrin.holder_index.first_block THEN EXCLUDED.first_token ELSE keldrin.holder_index.first_token END,
      is_contract = EXCLUDED.is_contract, stocks_now = EXCLUDED.stocks_now, indexed_block = EXCLUDED.indexed_block`);
  if ((i / 2000) % 25 === 0) log(`written ${Math.min(i + 2000, addrs.length)}/${addrs.length}`);
}
const contracts = [...isContract.values()].filter(Boolean).length;
const walletsEver = addrs.length - contracts;
const walletsNow = addrs.filter((a) => !isContract.get(a) && (stocks.get(a) ?? 0) > 0).length;
await sbQuery(`INSERT INTO keldrin.holder_index_runs (from_block, to_block, to_time, transfers, addresses, wallets_ever, wallets_now, contracts) VALUES (${FROM}, ${TO}, to_timestamp(${toTime}), ${transfers}, ${addrs.length}, ${walletsEver}, ${walletsNow}, ${contracts})`);
log(`DONE: ${addrs.length} addresses (${contracts} contracts), wallets ever ${walletsEver}, wallets holding now ${walletsNow}, to block ${TO}`);

// Demo: "keldrin catches wrong financial data" (verification integrity review, founder-approved 2026-12-07).
// Reproducible by anyone with Node 22 and this repository; read-only, no keys, no payments.
//
//   node scripts/demo-wrong-data.ts [SYMBOL]          (default NVDAc)
//
// Part 1 and 2 use the PUBLISHED keldrin CLI code (src/npm/cli.ts, the same as `npx keldrin`). It is pointed first at
// the real API and then at a local copy of the API that serves ONE wrong number. The CLI re-reads the chain itself
// (Base's public RPC) and must say "match" for the real answer and "MISMATCH" for the wrong one.
// Part 3 runs keldrin's independent corporate-action verifier on the real published record, then on copies with one
// wrong fact each. Every wrong copy must come back REJECTED, with the reason.
// The local copy listens on 127.0.0.1 only and is stopped at the end. Nothing is written anywhere.
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { verifyIssuerAction } from "../src/verify/verify.ts";

const run = promisify(execFile);
const API = "https://usekeldrin.co";
const SYMBOL = process.argv[2] ?? "NVDAc";
const CLI = new URL("../src/npm/cli.ts", import.meta.url).pathname;
const line = (s = "") => console.log(s);

/** A local copy of the API: every request is passed to usekeldrin.co, and `tamper` may change one answer. */
async function tamperedApi(tamper: (path: string, body: any) => boolean) {
  let changed = "";
  const srv = createServer(async (req, res) => {
    const r = await fetch(API + req.url, { headers: { accept: "application/json", "user-agent": "keldrin-demo" } });
    const body = await r.json();
    if (tamper(req.url ?? "", body)) changed = req.url ?? "";
    res.writeHead(r.status, { "content-type": "application/json" }).end(JSON.stringify(body));
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${(srv.address() as { port: number }).port}`, close: () => srv.close(), changed: () => changed };
}
async function cli(args: string[], api?: string): Promise<{ code: number; out: string }> {
  try {
    const env = { ...process.env };
    delete env.BASE_RPC_URL; // the CLI then reads Base's public RPC (an empty value would not fall back)
    const { stdout } = await run(process.execPath, [CLI, ...args, ...(api ? [`--api=${api}`] : [])], { env, timeout: 120_000 });
    return { code: 0, out: stdout.trim() };
  } catch (e: any) {
    return { code: e.code ?? 2, out: String(e.stdout ?? "").trim() || String(e.stderr ?? "").trim() };
  }
}
const last = (s: string) => s.split("\n").filter(Boolean).at(-1) ?? "";

line(`keldrin: catching wrong financial data (${SYMBOL}, ${new Date().toISOString()})`);
line("Every value below is re-read from the Base chain through its public RPC; nothing is taken on trust.");

// ---- 1. NAV ----
line("\n1. Official NAV (Chainlink rounds)");
const real = await cli(["verify-nav", SYMBOL, "--n=5"]);
line(`   real API:  ${last(real.out)}  → exit ${real.code}`);
const nav = await tamperedApi((p, b) => {
  if (!p.includes("/nav/history") || !Array.isArray(b?.data) || !b.data.length) return false;
  const i = 0; // the first round the CLI checks
  b.data[i].answer_raw = (BigInt(b.data[i].answer_raw) * 101n / 100n).toString(); // one NAV value 1% too high
  b.data[i].nav = (Number(b.data[i].nav) * 1.01).toString();
  return true;
});
const bad = await cli(["verify-nav", SYMBOL, "--n=5"], nav.url);
nav.close();
const mis = bad.out.split("\n").find((l) => l.includes("MISMATCH"));
line(`   one round served 1% too high:`);
if (mis) line(`              ${mis.trim()}`);
line(`              ${last(bad.out)}  → exit ${bad.code}`);

// ---- 2. DEX price ----
line("\n2. Verified DEX price");
const realDex = await cli(["verify-dex", SYMBOL]);
line(`   real API:  ${last(realDex.out)}  → exit ${realDex.code}`);
if (!/skipped|no main pool/.test(realDex.out)) {
  const dex = await tamperedApi((p, b) => {
    if (!/\/dex$/.test(p.split("?")[0]) || !b?.data?.main) return false;
    b.data.main.price_quote = (Number(b.data.main.price_quote) * 1.05).toString(); // price served 5% too high
    return true;
  });
  const badDex = await cli(["verify-dex", SYMBOL], dex.url);
  dex.close();
  line(`   price served 5% too high:`);
  line(`              ${last(badDex.out)}  → exit ${badDex.code}`);
}

// ---- 3. Corporate actions and identity ----
line("\n3. Corporate action and token identity (keldrin's independent verifier)");
const events = (await (await fetch(`${API}/v1/events?status=verified_matched`)).json()).data as any[];
const ev = events.find((e) => e.ticker === SYMBOL) ?? events[0];
const rec = (await (await fetch(`${API}/v1/actions/${encodeURIComponent(ev.record_id)}`)).json()).data;
const record = rec.record ?? rec.payload ?? rec;
const cases: [string, (r: any) => void][] = [
  ["the published record, unchanged", () => {}],
  ["multiplier after the dividend changed by 0.1%", (r) => { r.action.multiplier_after_wad = (BigInt(r.action.multiplier_after_wad) * 1001n / 1000n).toString(); }],
  ["applied one block later than it was", (r) => { r.action.effective.block = String(Number(r.action.effective.block) + 1); }],
  ["another stock's token contract", (r) => { r.asset.contract_address = r.asset.symbol === "AAPLc" ? "0xb20000000000000000000078ee7ce2fE4908108C" : events.find((e) => e.ticker !== r.asset.symbol)!.contract_address; }],
];
line(`   record ${ev.record_id} (${record.asset.symbol} ${ev.event_type}, applied ${String(ev.adjusted_at).slice(0, 10)})`);
for (const [name, mutate] of cases) {
  const r = structuredClone(record);
  mutate(r);
  const v = await verifyIssuerAction(r);
  const why = v.claims.filter((c) => c.verdict !== "CONFIRMED").slice(0, 2).map((c) => c.claim).join("; ");
  line(`   ${v.verdict.padEnd(9)} ${name}${why ? `: ${why}` : ` (${v.claims.length} claims re-derived)`}`);
}
line("\nWrong numbers are caught by re-reading the chain; missing or unreachable evidence gives UNSURE or unknown, never a pass.");
line("Reproduce: git clone https://github.com/danbuildss/Keldrin && cd Keldrin && npm ci && node scripts/demo-wrong-data.ts");

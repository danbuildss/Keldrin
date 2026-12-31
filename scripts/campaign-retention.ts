// Campaign retention follow-up (founder asked 2026-12-28: winners at +7 and +30 days; Christmas first-timers at +7).
// Read-only: live balanceOf for every issued tokenized stock on Base, per wallet. Prints totals; addresses stay local.
//
//   node scripts/campaign-retention.ts wallets.json [--rpc https://…]
//
// wallets.json: a JSON array of addresses, or the /v1/internal/newyear?format=export file (its eligible claims are
// used, split into first-timers and holders). "Came back for another check" cannot be measured after the window:
// keldrin stores campaign checks only while the campaign is open, and the usage log holds no wallet addresses.
import { readFileSync } from "node:fs";
import { multicall, rpcAt } from "../src/api/dex.ts";

const [file, ...rest] = process.argv.slice(2);
if (!file) { console.error("usage: node scripts/campaign-retention.ts wallets.json [--rpc URL]"); process.exit(2); }
const ri = rest.indexOf("--rpc");
const rpcUrl = ri >= 0 && rest[ri + 1] ? rest[ri + 1] : "https://mainnet.base.org";
const raw = JSON.parse(readFileSync(file, "utf8"));
const ADDR = /^0x[0-9a-f]{40}$/;
type Group = { name: string; wallets: string[] };
const groups: Group[] = Array.isArray(raw)
  ? [{ name: "wallets", wallets: raw.map((a: string) => String(a).toLowerCase()) }]
  : (() => {
      const claims = ((raw.data ?? raw).claims ?? []).filter((c: { result: string }) => c.result === "eligible");
      const pick = (by: string) => [...new Set(claims.filter((c: { eligible_by: string }) => c.eligible_by === by).map((c: { wallet: string }) => c.wallet.toLowerCase()))] as string[];
      return [{ name: "first_timers", wallets: pick("checked_first_time") }, { name: "holders", wallets: pick("checked_holder") }];
    })();
for (const g of groups) g.wallets = g.wallets.filter((a) => ADDR.test(a));

const assets = (await (await fetch("https://usekeldrin.co/v1/assets")).json()).data as { contract_address: string; total_supply_raw: string; identity_state: string }[];
const tokens = assets.filter((a) => a.identity_state === "verified" && BigInt(a.total_supply_raw || "0") > 0n).map((a) => a.contract_address.toLowerCase());
const rpc = rpcAt(rpcUrl);
const head = BigInt(await rpc("eth_blockNumber", []));
console.log(`as of block ${head} · ${tokens.length} issued tokenized stocks · ${new Date().toISOString()}`);

for (const g of groups) {
  let holding = 0, unknown = 0; const counts: number[] = [];
  for (const w of g.wallets) {
    const bals = await multicall(rpc, tokens.map((t) => ({ target: t, fn: "balanceOf", args: [w] })), head).catch(() => null);
    if (!bals || bals.some((b) => b === null)) { unknown++; continue; }
    const n = bals.filter((b) => BigInt(b!) > 0n).length;
    counts.push(n); if (n > 0) holding++;
  }
  const known = g.wallets.length - unknown;
  const pct = known ? ((holding / known) * 100).toFixed(1) : "—";
  const avg = counts.length ? (counts.reduce((a, b) => a + b, 0) / counts.length).toFixed(2) : "—";
  console.log(`${g.name}: ${g.wallets.length} wallets · still holding a tokenized stock: ${holding}/${known} (${pct}%) · avg stocks held: ${avg} · unreadable: ${unknown}`);
}

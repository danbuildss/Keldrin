// Guard dry run (G1): read keldrin's public read-only API for a list of stocks, run every detector twice (baseline,
// then again after a pause) and print what would have fired. Writes nothing, stores nothing, sends nothing.
// Usage: node scripts/guard-dryrun.ts [--gap-seconds 120] [--passes 2] [--out events.jsonl] [SYMBOL ...]
import * as D from "../src/guard/detectors.ts";
import * as O from "../src/guard/observe.ts";

const BASE = process.env.KELDRIN_API ?? "https://usekeldrin.co";
const args = process.argv.slice(2);
const gi = args.indexOf("--gap-seconds");
const gap = gi >= 0 ? Number(args.splice(gi, 2)[1]) : 120;
const pi = args.indexOf("--passes");
const passes = pi >= 0 ? Math.max(2, Number(args.splice(pi, 2)[1])) : 2;
const oi = args.indexOf("--out");
const out = oi >= 0 ? args.splice(oi, 2)[1] : null;
import { appendFileSync } from "node:fs";
const symbols = args.length ? args : ["NVDAc", "TSLAc", "AAPLc", "MSFTc", "AMZNc", "GOOGLc", "METAc", "AMDc", "PLTRc", "MSTRc", "HOODc", "NFLXc", "AVGOc", "JPMc", "LLYc", "KOc", "QQQc", "ORCLc", "INTCc", "UBERc", "BAc", "AAc"];

async function get(path: string): Promise<any | null> {
  try {
    const r = await fetch(BASE + path, { headers: { "user-agent": "keldrin-guard-dryrun/1" }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) return null;
    const j: any = await r.json();
    return j?.data ?? j;
  } catch { return null; }
}

type S = Record<string, any>;
async function pass(state: S, now: string) {
  const events: D.GuardEvent[] = [];
  const holds: string[] = [];
  const h = O.healthFromStatusHistory(await get("/v1/status/history?limit=1"));
  if (!h) holds.push("source_health");
  const rh = D.detectSourceHealth(state.health ?? null, h, now); state.health = rh.state; events.push(...rh.events);
  for (const sym of symbols) {
    const mc = await get(`/v1/assets/${sym}/market-context`);
    const contract = mc?.token;
    if (!contract) { holds.push(`${sym}:unresolved`); continue; }
    const a: D.Asset = { chain_id: 8453, contract, symbol: mc.symbol ?? sym };
    const st = (state[contract] ??= {});
    const [evs, iss] = await Promise.all([get(`/v1/events?contract=${contract}`), get(`/v1/issuance/events?contract=${contract}&limit=50`)]);
    const steps: [string, () => { events: D.GuardEvent[]; state: unknown }, unknown][] = [
      ["corporate", () => D.detectCorporateActions(a, st.corporate ?? null, O.corporateActionsFromEvents(evs), now), O.corporateActionsFromEvents(evs)],
      ["nav", () => D.detectNavFreshness(a, st.nav ?? null, O.navFromMarketContext(mc), now), O.navFromMarketContext(mc)],
      ["gap", () => D.detectPriceGap(a, st.gap ?? null, O.gapFromMarketContext(mc), now), O.gapFromMarketContext(mc)],
      ["liquidity", () => D.detectLiquidity(a, st.liquidity ?? null, O.liquidityFromMarketContext(mc), now), O.liquidityFromMarketContext(mc)],
      ["issuance", () => D.detectIssuance(a, st.issuance ?? null, O.issuanceFromEvents(iss), now), O.issuanceFromEvents(iss)],
    ];
    for (const [name, run, input] of steps) {
      if (input === null) holds.push(`${sym}:${name}`);
      const r = run(); st[name] = r.state; events.push(...r.events);
    }
  }
  return { events, holds };
}

const state: S = {};
const t0 = new Date().toISOString();
const p1 = await pass(state, t0);
console.log(`pass 1 (baseline) ${t0}: ${p1.events.length} events (must be 0), ${p1.holds.length} held inputs`);
let total = 0;
const byType: Record<string, number> = {};
let last = p1;
for (let i = 2; i <= passes; i++) {
  await new Promise((r) => setTimeout(r, gap * 1000));
  const t = new Date().toISOString();
  const p = await pass(state, t);
  last = p;
  total += p.events.length;
  console.log(`pass ${i} ${t}: ${p.events.length} events, ${p.holds.length} held inputs`);
  for (const e of p.events) {
    byType[e.type] = (byType[e.type] ?? 0) + 1;
    const line = JSON.stringify({ pass: i, ...e });
    if (out) appendFileSync(out, line + "\n");
    console.log(JSON.stringify({ type: e.type, asset: e.asset?.symbol ?? "all", reason: e.reason, before: e.before, after: e.after, evidence: e.evidence }));
  }
}
console.log(`done: ${passes} passes, ${total} events`, JSON.stringify(byType));
const holdCounts: Record<string, number> = {};
for (const h of last.holds) { const k = h.split(":")[1]; holdCounts[k] = (holdCounts[k] ?? 0) + 1; }
console.log("held (fail-closed) inputs by detector (last pass):", JSON.stringify(holdCounts), "examples:", last.holds.slice(0, 12).join(", "));

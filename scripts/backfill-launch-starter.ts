// One-off (2026-11-30): record who started each stored Clanker launch, so Stock ID credits only launches the creator
// started itself (Clanker lets a launcher name any wallet as creator). Insert-only into platform_launch_starters; the
// robot does the same on every run for new launches, so this only catches up the launches stored before the fix.
//   node scripts/backfill-launch-starter.ts
import { SupabaseDb } from "../src/db/supabase.ts";
import { RPC_URL, RPC_AUTH_HEADERS } from "../src/config.ts";
import { recordStarters } from "../src/pipeline/platforms/core.ts";
import { clankerV5 } from "../src/pipeline/platforms/clanker.ts";

const rpc = async (method: string, params: unknown[]): Promise<any> => {
  for (let i = 0; ; i++) {
    const j = await (await fetch(RPC_URL, { method: "POST", headers: { "content-type": "application/json", ...RPC_AUTH_HEADERS }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json();
    if (!j.error && j.result) return j.result;
    if (i >= 4) throw new Error(`${method} failed`);
    await new Promise((z) => setTimeout(z, 1000 * (i + 1)));
  }
};
const r = await recordStarters(new SupabaseDb() as never, clankerV5, rpc);
console.log(`checked ${r.checked} launches; started by the named creator: ${r.started}; creator named by another wallet: ${r.checked - r.started}`);

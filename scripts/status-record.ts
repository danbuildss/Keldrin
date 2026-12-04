// Store a status-check run (written by scripts/status-check.mjs with STATUS_RESULTS_FILE) through the robot's
// writer login, and run the issued-count jump check. Usage in .github/workflows/status.yml:
//   node scripts/status-record.ts <results.json> <status|weekly>
// Needs KELDRIN_WRITER_URL (+ DATABASE_CA_CERT). Exits 1 if the jump check fails or storing fails, so GitHub emails
// the owner. Before the founder has run supabase/036 (the function does not exist yet) it prints a notice and
// exits 0: storage is new, the checks themselves still alert from status-check.mjs.
import { readFileSync } from "node:fs";
import { openPgWriter } from "../src/db/pg.ts";
import { recordRun, type Run } from "../src/ops/statusRecord.ts";

const [file, kind] = process.argv.slice(2);
if (!file || (kind !== "status" && kind !== "weekly")) {
  console.error("usage: node scripts/status-record.ts <results.json> <status|weekly>");
  process.exit(2);
}
const run = JSON.parse(readFileSync(file, "utf8")) as Run;
const runId = `gh-${process.env.GITHUB_RUN_ID ?? Date.now()}-${process.env.GITHUB_RUN_ATTEMPT ?? 1}`;
const db = openPgWriter(process.env.KELDRIN_WRITER_URL ?? "");
try {
  const stored = await recordRun(db, runId, kind, run);
  const extra = stored.slice(run.results.length);
  for (const r of extra) console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name}: ${r.detail}`);
  console.log(`stored ${stored.length} results as ${runId}`);
  process.exitCode = extra.some((r) => !r.ok) ? 1 : 0;
} catch (e) {
  const code = (e as { code?: string }).code;
  // only "the storage itself does not exist yet"; any other missing-function or type error is a real failure
  const msg = String((e as Error)?.message ?? "");
  if ((code === "42883" && /status_check_(record|last_value)\(/.test(msg) && !/argument types|operator/.test(msg)) || (code === "42P01" && /status_checks/.test(msg))) {
    console.log("notice: status_checks storage is not set up yet (founder SQL step supabase/036 pending); results not stored");
  } else {
    console.error(`storing results failed: ${String((e as Error).message ?? e).slice(0, 200)}`);
    process.exitCode = 1;
  }
} finally {
  await db.close();
}

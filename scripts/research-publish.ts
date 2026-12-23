// Publish a weekly keldrin Research edition, only on the founder's explicit word ("publish edition <date>").
// Admin write through the Supabase management API. Numbers are never edited: only the approval, an optional hook title
// and an optional founder's note are stored.
//   node scripts/research-publish.ts 2026-12-06 --approval='Founder: "publish edition 2026-12-06"' [--title='…'] [--note='…']
//   node scripts/research-publish.ts preview 2026-12-06      (prints the private preview link for the founder)
//   node scripts/research-publish.ts skip 2026-12-06 --approval='Founder: "skip edition 2026-12-06"'   (kept, leaves the inbox)
import { sbQuery } from "../src/db/supabase.ts";

const arg = (k: string) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : null; };
const lit = (s: string | null) => (s === null ? "NULL" : "'" + s.replace(/'/g, "''") + "'");
const [cmd, maybeDate] = process.argv.slice(2);
const date = cmd === "preview" || cmd === "skip" ? maybeDate : cmd;
if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) { console.error("usage: research-publish.ts <YYYY-MM-DD> --approval=… [--title=…] [--note=…] | preview <YYYY-MM-DD> | skip <YYYY-MM-DD> --approval=…"); process.exit(2); }

const rows = await sbQuery<{ report_id: string; token: string | null; published: boolean }>(`SELECT w.report_id, v.token, (p.report_id IS NOT NULL) AS published FROM keldrin.weekly_reports w LEFT JOIN keldrin.report_previews v ON v.report_id = w.report_id LEFT JOIN keldrin.report_publications p ON p.report_id = w.report_id WHERE w.report_id = ${lit(date)}`);
if (!rows.length) { console.error(`no edition ${date}`); process.exit(1); }
if (cmd === "preview") {
  if (!rows[0].token) { console.error(`edition ${date} has no preview token`); process.exit(1); }
  console.log(`https://usekeldrin.co/research/preview/${rows[0].token}${rows[0].published ? "  (already published)" : "  (draft)"}`);
  process.exit(0);
}
const approval = arg("approval");
if (!approval || approval.length < 5) { console.error("--approval is required: quote the founder's words"); process.exit(2); }
if (cmd === "skip") {
  if (rows[0].published) { console.error(`edition ${date} is already published; nothing to skip`); process.exit(1); }
  const added = await sbQuery<{ report_id: string }>(`INSERT INTO keldrin.report_skips (report_id, approval) VALUES (${lit(date)}, ${lit(approval)}) ON CONFLICT (report_id) DO NOTHING RETURNING report_id`);
  console.log(added.length ? `skipped edition ${date} (kept; no longer waiting in the inbox)` : `edition ${date} was already skipped (first approval kept)`);
  process.exit(0);
}
const title = arg("title"), note = arg("note");
await sbQuery(`INSERT INTO keldrin.report_publications (report_id, title, founder_note, approval) VALUES (${lit(date)}, ${lit(title)}, ${lit(note)}, ${lit(approval)})
  ON CONFLICT (report_id) DO UPDATE SET title = EXCLUDED.title, founder_note = EXCLUDED.founder_note, approval = keldrin.report_publications.approval || ' | ' || EXCLUDED.approval`);
console.log(`published edition ${date}: https://usekeldrin.co/research/${date}`);

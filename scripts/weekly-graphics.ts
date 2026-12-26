// "This Week in the Record": renders the two weekly graphics to PNG from one weekly JSON file.
//
//   node scripts/weekly-graphics.ts graphics/weekly/2026-12-21.json            (or: npm run weekly:graphics -- <file>)
//   options: --scale 2   render at 2× (3000 × 1200 and 2160 × 2160)
//            --out DIR   output folder (default output/weekly/<week_start>/)
//
// Any metric set to "auto" is filled from keldrin's own data, and the script prints where each came from:
//   stock_ids         live /v1/stockid/stats (Stock ID cards per UTC day, summed for this week and last week)
//   new_integrations  live /v1/stats confirmed_external_integrations (since date inside the week)
//   prs_merged        GitHub search (merged PRs in danbuildss/Keldrin by merge date), needs the gh CLI
//   builders: "auto"  the integrations confirmed this week, with their logos from public/logos
// "hook" (max 3 words, e.g. "62K") adds weekly.png, the "keldrin weekly" thumbnail cover with the builders' logos
// as background texture (up to 12). A file with only week_start, week_end, hook and builders makes just weekly.png.
// Weekly requests, addresses, MCP calls and followers are typed in from scripts/weekly-graphics.sql and X;
// the public API only has a rolling 7-day window. A value that is not known stays null and shows "—".
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, extname } from "node:path";
import { execFileSync } from "node:child_process";
import { coverSvg, statsSvg, thumbSvg, validate, validateThumb, type WeekData, type Builder, type Metric } from "../src/graphics/weekly.ts";

const API = process.env.KELDRIN_API ?? "https://usekeldrin.co";
const REPO = "danbuildss/Keldrin";
// Builder name → logo file in public/logos (keldrin shows these to credit teams that confirmed in writing)
const LOGOS: Record<string, string> = {
  metraxia: "metraxia.png", agentstaq: "agentstaq.png", zeus: "zeus.png", "agent launchpad": "agentlaunchpad.png",
  chipworks: "chipworks.png", r0: "r0.png", sotano: "sotano.png", bankr: "bankr.svg",
};

const args = process.argv.slice(2);
const file = args.find((a) => a.endsWith(".json"));
if (!file) { console.error("usage: node scripts/weekly-graphics.ts graphics/weekly/<week_start>.json [--scale 2] [--out DIR]"); process.exit(2); }
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const scale = Number(opt("--scale") ?? 1);
if (!(scale >= 1 && scale <= 3)) { console.error("--scale must be 1 to 3"); process.exit(2); }

const raw = JSON.parse(readFileSync(file, "utf8"));
const src: string[] = [];
const addDays = (s: string, n: number) => new Date(Date.parse(s + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const inWeek = (t: string, start: string) => t >= start && t <= addDays(start, 6);
async function get(path: string): Promise<any> {
  const r = await fetch(API + path + (path.includes("?") ? "&" : "?") + "x=" + Date.now(), { headers: { "x-keldrin-client": "weekly-graphics" } });
  if (!r.ok) throw new Error(`${path} answered ${r.status}`);
  return (await r.json()).data;
}
function logoUri(name: string): string | null {
  const f = LOGOS[name.trim().toLowerCase()];
  if (!f) return null;
  const p = join("public", "logos", f);
  if (!existsSync(p)) return null;
  return `data:${extname(f) === ".svg" ? "image/svg+xml" : "image/png"};base64,${readFileSync(p).toString("base64")}`;
}

const start: string = raw.week_start, prevStart = addDays(start, -7);
const metric = (v: unknown): Metric => (v && typeof v === "object" ? (v as Metric) : { value: null });
let stats: any = null;
const needStats = raw.new_integrations === "auto" || raw.builders === "auto" || (Array.isArray(raw.builders) && raw.builders.length);

if (needStats) stats = await get("/v1/stats").catch((e) => { console.warn("! /v1/stats unavailable:", e.message); return null; });
const confirmed: { name: string; since: string }[] = stats?.confirmed_external_integrations ?? [];

if (raw.stock_ids === "auto") {
  try {
    const days: { t: string; n: number }[] = (await get("/v1/stockid/stats")).series.days;
    const sum = (s: string) => days.filter((x) => inWeek(x.t, s)).reduce((a, x) => a + x.n, 0);
    raw.stock_ids = { value: sum(start), prev: sum(prevStart) };
    src.push(`stock_ids ${raw.stock_ids.value} (last week ${raw.stock_ids.prev}): live /v1/stockid/stats`);
  } catch (e) { console.warn("! stock_ids: live read failed:", (e as Error).message); raw.stock_ids = { value: null }; }
}
if (raw.new_integrations === "auto") {
  if (stats) {
    raw.new_integrations = { value: confirmed.filter((c) => inWeek(c.since, start)).length, prev: confirmed.filter((c) => inWeek(c.since, prevStart)).length, note: `${confirmed.length} in total` };
    src.push(`new_integrations ${raw.new_integrations.value} (last week ${raw.new_integrations.prev}): live /v1/stats`);
  } else raw.new_integrations = { value: null };
}
if (raw.prs_merged === "auto") {
  try {
    const n = (s: string) => Number(execFileSync("gh", ["api", "-X", "GET", "search/issues", "-f", `q=repo:${REPO} is:pr is:merged merged:${s}..${addDays(s, 6)}`, "--jq", ".total_count"], { encoding: "utf8" }).trim());
    raw.prs_merged = { value: n(start), prev: n(prevStart) };
    src.push(`prs_merged ${raw.prs_merged.value} (last week ${raw.prs_merged.prev}): GitHub search`);
  } catch { console.warn("! prs_merged: gh search unavailable; type the number in the JSON"); raw.prs_merged = { value: null }; }
}
let builders: Builder[];
if (raw.builders === "auto") {
  builders = confirmed.filter((c) => inWeek(c.since, start)).slice(0, 12).map((c) => ({ name: c.name, since: c.since }));
  src.push(`builders: ${builders.map((b) => b.name).join(", ") || "(none this week)"} from /v1/stats`);
} else builders = (raw.builders ?? []).map((b: string | Builder) => (typeof b === "string" ? { name: b } : b));
for (const b of builders) {
  b.logo ??= logoUri(b.name);
  b.since ??= confirmed.find((c) => c.name.toLowerCase() === b.name.trim().toLowerCase())?.since ?? null;
  if (!b.logo) console.warn(`! no logo file for "${b.name}"; showing initials (add it to LOGOS in this script)`);
}

const thumbOnly = !Array.isArray(raw.requests_weeks);
const hasHook = typeof raw.hook === "string" && raw.hook.trim() !== "";
if (thumbOnly && !hasHook) { console.error('this file has neither requests_weeks (stats + cover) nor a hook (keldrin weekly cover)'); process.exit(2); }
const thumb = hasHook ? validateThumb({ week_start: start, week_end: raw.week_end, hook: raw.hook, builders }) : null;
const data: WeekData | null = thumbOnly ? null : validate({
  week_start: start, week_end: raw.week_end, as_of: raw.as_of ?? null, requests_weeks: raw.requests_weeks,
  addresses: metric(raw.addresses), mcp_calls: metric(raw.mcp_calls), stock_ids: metric(raw.stock_ids),
  new_integrations: metric(raw.new_integrations), followers: metric(raw.followers), prs_merged: metric(raw.prs_merged), builders: builders.slice(0, 6),
});

// resvg (WebAssembly) with keldrin's bundled fonts (the same files the Stock ID cards use)
const dir = join(process.cwd(), "assets", "stockid");
const resvg = await import("@resvg/resvg-wasm");
await resvg.initWasm(readFileSync(join(dir, "resvg.wasm")));
const fonts = ["Inter_400Regular.ttf", "Inter_600SemiBold.ttf", "Inter_700Bold.ttf", "JetBrainsMono_400Regular.ttf"].map((f) => new Uint8Array(readFileSync(join(dir, f))));
const png = (svg: string, w: number) => new resvg.Resvg(svg, { fitTo: { mode: "width", value: Math.round(w * scale) }, font: { fontBuffers: fonts, loadSystemFonts: false, defaultFontFamily: "Inter" } }).render().asPng();

const out = opt("--out") ?? join("output", "weekly", start);
mkdirSync(out, { recursive: true });
const suffix = scale === 1 ? "" : `@${scale}x`;
const wrote: string[] = [];
const save = (name: string, svg: string, w: number) => { const f = join(out, `${name}${suffix}.png`); writeFileSync(f, png(svg, w)); wrote.push(f); };
if (thumb) save("weekly", thumbSvg(thumb), 1500);
if (data) { save("cover", coverSvg(data), 1500); save("stats", statsSvg(data), 1080); }
for (const s of src) console.log("·", s);
if (data) for (const k of ["addresses", "mcp_calls", "stock_ids", "new_integrations", "followers", "prs_merged"] as const) if (data[k].value == null) console.warn(`! ${k} is not set; the tile shows "—"`);
console.log("wrote " + wrote.join(", "));

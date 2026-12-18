// Weekly independent verification (phase 3, founder-approved 2026-12-04). Re-checks served facts at their source:
//   1. NAV: `keldrin verify-nav` on 3 stocks (rotating weekly through every NAV feed): served rounds vs getRoundData
//      on Base's public RPC, which is not the provider the robot indexes with.
//   2. DEX: `keldrin verify-dex` on the same 3 stocks: served pool price vs slot0 at the same block.
//   3. SEC: every SEC filing linked from /v1/events opens (HTTP 200 on sec.gov, with keldrin's configured contact as
//      SEC asks) and still contains the quoted clause the event cites.
//   4. Roadmap: every proof link in public/roadmap.json (if present) resolves.
//   5. Watch (founder yes 2026-12-18): are any of the 8 Coinbase-named Chainlink feeds that are not on Coinbase's NAV
//      list now on it? Information only, never a failure: a listed feed reaches keldrin through the normal NAV
//      path (independent review first); this line just says when it happened.
// Writes STATUS_RESULTS_FILE (stored by scripts/status-record.ts as kind "weekly"); exits 1 on any failure so
// GitHub emails the owner. Read-only: no secrets beyond the public SEC contact, no payments, no writes.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { htmlToText } from "../src/pipeline/declarations.ts";

const SITE = process.env.KELDRIN_SITE || "https://usekeldrin.co";
const UA = process.env.SEC_USER_AGENT || "";
type R = { name: string; ok: boolean; detail: string };
const results: R[] = [];
const push = (name: string, ok: boolean, detail: string) => {
  results.push({ name, ok, detail: detail.slice(0, 300) });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${detail}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const json = async (p: string) => {
  const r = await fetch(SITE + p, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(45_000) });
  if (!r.ok) throw new Error(`${p} HTTP ${r.status}`);
  return (await r.json()) as any;
};

/** Three NAV stocks for this ISO week, cycling through all of them. */
export function pickWeek(symbols: string[], now = new Date()): string[] {
  const s = [...symbols].sort();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const week = Math.floor((d.getTime() / 864e5 + 3) / 7); // weeks since 1970-01-01 (a Thursday), stable within a week
  return [0, 1, 2].map((i) => s[(week * 3 + i) % s.length]).filter((x, i, a) => a.indexOf(x) === i);
}

/** The listings named on the homepage, each with the machine endpoint that proves it is live. Keep in step with public/index.html. */
export const HOMEPAGE_LISTINGS: { name: string; check: string; live: (body: string) => boolean }[] = [
  { name: "Bankr Skills", check: "https://raw.githubusercontent.com/BankrBot/skills/main/keldrin/SKILL.md", live: (b) => /^name:\s*["']?keldrin["']?\s*$/m.test(b) },
  { name: "Official MCP Registry", check: "https://registry.modelcontextprotocol.io/v0/servers?search=io.github.danbuildss/keldrin&version=latest", live: (b) => { try { return (JSON.parse(b).servers ?? []).some((x: any) => (x.server ?? x).name === "io.github.danbuildss/keldrin" && x._meta?.["io.modelcontextprotocol.registry/official"]?.status === "active"); } catch { return false; } } },
  { name: "npm", check: "https://registry.npmjs.org/keldrin", live: (b) => { try { return typeof JSON.parse(b)["dist-tags"]?.latest === "string"; } catch { return false; } } },
  { name: "Agentic Market", check: "https://agentic.market/services/usekeldrin-co", live: (b) => b.includes("usekeldrin.co") },
  { name: "Agent402", check: "https://agent402.tools/api/index?seller=usekeldrin.co", live: (b) => { try { const d = JSON.parse(b); return d.origin === "https://usekeldrin.co" && Number(d.toolCount) > 0; } catch { return false; } } },
];

/** Check every homepage listing. A listing that is gone (404, or the endpoint no longer shows it) is `gone`; a read that
 *  errors (timeout, 5xx, rate limit) is `unread`, information only. */
export async function checkListings(fetchFn: typeof fetch = fetch, list = HOMEPAGE_LISTINGS): Promise<{ gone: string[]; unread: string[] }> {
  const gone: string[] = [], unread: string[] = [];
  for (const l of list) {
    try {
      const r = await fetchFn(l.check, { signal: AbortSignal.timeout(30_000) });
      if (r.status === 404) { gone.push(`${l.name} (404)`); continue; }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      if (!l.live(await r.text())) gone.push(l.name);
    } catch (e) {
      unread.push(`${l.name}: ${(e as Error).message}`);
    }
  }
  return { gone, unread };
}

/** Chainlink feeds on Base named for Coinbase but not on Coinbase's NAV list on 18 Dec 2026 (reference / 24/7 prices). */
export const WATCHED_FEEDS: Record<string, string> = {
  "NFLX ref": "0x47B87f45bD4b579c39384BfDEc9B22aF43946E23",
  "NOW ref": "0x5DC18AD2c67B136f56B17352fFEC2B7685691269",
  "ORCL ref": "0xA38eE6B67F266FdAcAcf7555226C792c75104687",
  "PLTR ref": "0xe4A7ae370fbaed5B05F9bA1af56D2B5E10c8A0a5",
  "AMD ref": "0xCF5fc199F6Fd382c06268Eb68205C134E533baF1",
  "GOOGL 24/7": "0xdD9b9EC942477AA672a15adF91AC5089BD86cD85",
  "NVDA 24/7": "0x48D9731AF6cc55b879FE76a4Bd1A6c2C0bDaf944",
  "TSLA 24/7": "0xa5Ccd0315346b9A8A1D0AFEcD7Cc4e820e405e96",
};

/** Which watched feeds Coinbase's nav-feeds answer now lists (case-insensitive), and how many feeds it lists. */
export function watchedListed(navFeeds: unknown, watched = WATCHED_FEEDS): { total: number; listed: string[] } {
  const list = Array.isArray((navFeeds as any)?.nav_feeds) ? ((navFeeds as any).nav_feeds as any[]) : null;
  if (!list) throw new Error("unexpected nav-feeds answer");
  const have = new Set(list.map((f) => String(f?.nav_feed_address ?? "").toLowerCase()));
  return { total: list.length, listed: Object.entries(watched).filter(([, a]) => have.has(a.toLowerCase())).map(([n]) => n) };
}

/** Every part of a quoted clause (parts joined by " … ") appears in the filing's normalised text. */
export function quoteFound(text: string, quote: string): boolean {
  const norm = (x: string) => x.replace(/\s+/g, " ").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').trim().toLowerCase();
  const t = norm(text);
  return quote.split(" … ").map(norm).filter(Boolean).every((p) => t.includes(p));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const env = { ...process.env };
  delete env.BASE_RPC_URL; // Base's public RPC: not the provider the robot indexes with
  const cli = (args: string[]) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, ["src/npm/cli.ts", ...args, `--api=${SITE}`, "--json"], { encoding: "utf8", timeout: 120_000, env, stdio: ["ignore", "pipe", "pipe"] }) };
    } catch (e: any) {
      const err = String(e.stderr ?? e.message ?? "").split("\n").filter((l) => l && !/^\(node:|--trace-warnings/.test(l)).join(" ");
      return { code: e.status ?? 2, out: (String(e.stdout ?? "") + " " + err).trim() };
    }
  };
  // 1-2: NAV and DEX
  try {
    const stocks = (await json("/v1/overview")).data.stocks.filter((s: any) => s.nav || s.nav_unavailable_reason !== "no_nav_feed").map((s: any) => s.symbol);
    for (const sym of pickWeek(stocks)) {
      const n = cli(["verify-nav", sym, "--n=10"]);
      push(`verify-nav ${sym}`.toLowerCase(), n.code === 0, n.out.replace(/\s+/g, " ").slice(0, 200));
      const d = cli(["verify-dex", sym]);
      // a stock with no pool deep enough to price has nothing to verify: recorded as skipped, not as a failure
      const none = /no main pool to verify/.test(d.out);
      push(`verify-dex ${sym}`.toLowerCase(), d.code === 0 || none, (none ? "skipped: " : "") + d.out.replace(/\s+/g, " ").slice(0, 200));
    }
  } catch (e) {
    push("verify-nav/dex", false, String((e as Error).message ?? e));
  }
  // 3: SEC filings
  try {
    if (!UA || /contact pending/i.test(UA)) throw new Error("SEC_USER_AGENT (repository variable) is not set; sec.gov refuses anonymous clients");
    const events = (await json("/v1/events")).data as any[];
    const byUrl = new Map<string, string[]>();
    for (const e of events) if (e.sec_filing_url) byUrl.set(e.sec_filing_url, [...(byUrl.get(e.sec_filing_url) ?? []), ...(e.quoted_text ? [e.quoted_text] : [])]);
    const bad: string[] = [];
    for (const [url, quotes] of byUrl) {
      await sleep(250); // SEC fair access: well under 10 requests a second
      try {
        if (new URL(url).host !== "www.sec.gov") throw new Error("not sec.gov");
        const r = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(30_000) });
        if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
        const text = htmlToText(await r.text());
        const missing = quotes.filter((q) => !quoteFound(text, q));
        if (missing.length) throw new Error(`${missing.length} quoted clause(s) not found`);
      } catch (e) {
        bad.push(`${url.split("/").slice(-1)[0]}: ${(e as Error).message}`);
      }
    }
    push("sec filings open and match quotes", !bad.length, bad.length ? `${bad.length} of ${byUrl.size}: ${bad.slice(0, 4).join("; ")}` : `${byUrl.size} filings, every quoted clause found`);
  } catch (e) {
    push("sec filings open and match quotes", false, String((e as Error).message ?? e));
  }
  // 4: roadmap proof links
  if (existsSync("public/roadmap.json")) {
    const rm = JSON.parse(readFileSync("public/roadmap.json", "utf8"));
    const urls = [...new Set([...(rm.items ?? []), ...(rm.changelog ?? [])].flatMap((x: any) => (x.proof ?? []).map((p: any) => p.url)).filter(Boolean))] as string[];
    const bad: string[] = [];
    for (const u of urls) {
      await sleep(200);
      try {
        const r = await fetch(u.startsWith("/") ? SITE + u : u, { redirect: "follow", signal: AbortSignal.timeout(30_000) });
        if (r.status >= 400) bad.push(`${u} HTTP ${r.status}`);
      } catch (e) {
        bad.push(`${u} ${(e as Error).message}`);
      }
    }
    push("roadmap proof links", !bad.length, bad.length ? `${bad.length} of ${urls.length} broken: ${bad.slice(0, 4).join("; ")}` : `${urls.length} links resolve`);
  }
  // 5: watch, information only (always ok)
  try {
    const r = await fetch("https://api.coinbase.com/v1/tokenized-stocks/nav-feeds", { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const w = watchedListed(await r.json());
    push("watch: extra chainlink feeds on coinbase nav list", true, w.listed.length ? `NOW LISTED (${w.listed.length} of 8): ${w.listed.join(", ")}; Coinbase lists ${w.total} NAV feeds` : `none of the 8 watched feeds listed yet; Coinbase lists ${w.total} NAV feeds`);
  } catch (e) {
    push("watch: extra chainlink feeds on coinbase nav list", true, `could not read Coinbase's list this week (${(e as Error).message}); information only`);
  }
  // 6: the homepage "Find keldrin on" row (founder-approved 2026-12-18) names only live listings. Each is read from its
  // machine endpoint; a listing that is gone fails (the homepage would be wrong), a read that errors is information only.
  {
    const { gone, unread } = await checkListings();
    push("homepage listings still live", !gone.length, gone.length ? `GONE: ${gone.join(", ")}: remove from the homepage row` : `${HOMEPAGE_LISTINGS.length - unread.length} of ${HOMEPAGE_LISTINGS.length} confirmed${unread.length ? `; not read this week: ${unread.join("; ")}` : ""}`);
  }
  if (process.env.STATUS_RESULTS_FILE) writeFileSync(process.env.STATUS_RESULTS_FILE, JSON.stringify({ checked_at: new Date().toISOString(), results, metrics: {} }, null, 1));
  const bad = results.filter((r) => !r.ok).length;
  console.log(bad ? `\n${bad} check(s) failed` : `\nall ${results.length} checks passed`);
  process.exit(bad ? 1 : 0);
}

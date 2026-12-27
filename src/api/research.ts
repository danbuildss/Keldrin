// keldrin Research (founder-approved 2026-11-29): the weekly "State of Tokenized Equities on Base" editions as web pages.
// Editions are written by the research robot from verified records and stored append-only (weekly_reports). They are
// public only after the founder approves them (a row in report_publications); until then they are drafts, reachable
// only through a private preview link. Numbers are never edited by hand; the title and an optional founder's note are
// the only human-written parts, and the note is shown separately as opinion.
import { svgToPng } from "./stockid.ts";

type J = Record<string, any>;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string) => { const d = new Date(iso); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
const n = (v: unknown) => (typeof v === "number" && isFinite(v) ? v.toLocaleString("en-US") : "—");
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

/**
 * Hook titles from the edition's own numbers, strongest first. Facts only: no predictions, no "buy/sell/pump", nothing
 * that reads as a trading signal. The founder may reword the chosen title at review; the numbers never change.
 */
export function hookTitles(p: J): string[] {
  const out: { score: number; t: string }[] = [];
  const h = p.headline ?? {};
  const liq = p.liquidity ?? {}, top = liq.top?.[0];
  const total = Number(liq.total_depth_2pct_usd ?? (liq.top ?? []).reduce((s: number, x: J) => s + Number(x.depth_2pct_usd || 0), 0));
  if (top && total > 0) {
    const share = Math.round((Number(top.depth_2pct_usd) / total) * 100);
    if (share >= 25) out.push({ score: share, t: `One stock holds ${share}% of all tokenized-stock liquidity on Base` });
  }
  const lead = p.adoption?.most_used_stocks_7d?.[0];
  const trades7 = Object.values(p.adoption?.by_platform ?? {}).reduce((s: number, v: any) => s + Number(v.swaps_7d || 0), 0);
  if (lead && trades7 > 0) {
    const share = Math.round((Number(lead.swaps_7d) / trades7) * 100);
    if (share >= 40) out.push({ score: share - 5, t: `${lead.symbol} took ${share}% of this week's stock-paired trades on Base` });
  }
  if (h.issued && h.with_official_nav !== undefined) out.push({ score: 30, t: `Only ${n(h.with_official_nav)} of ${n(h.issued)} issued tokenized stocks have an official price feed` });
  if (h.corporate_actions_upcoming_30d) out.push({ score: 28, t: `${n(h.corporate_actions_upcoming_30d)} dividends land on Base in the next 30 days` });
  if (h.stock_paired_launches && h.stocks_with_launches) out.push({ score: 26, t: `${n(h.stock_paired_launches)} launches on ${n(h.stocks_with_launches)} stocks: who is building on tokenized equities` });
  const c = p.change_vs_previous ?? {};
  if (typeof c.stock_paired_launches === "number" && c.stock_paired_launches > 0) out.push({ score: 35, t: `${n(c.stock_paired_launches)} new stock-paired launches on Base this week` });
  out.push({ score: 0, t: `State of Tokenized Equities on Base: ${day(p.period?.end ?? p.generated_at)}` });
  return [...new Set(out.sort((a, b) => b.score - a.score).map((x) => x.t))];
}

const CSS = `:root{--blue:#0000FF;--ink:#0B0B0F;--mute:#6B6B73;--line:#E3E6EC;--soft:#F5F5F8;--text:#44444C;--mono:"JetBrains Mono",ui-monospace,monospace}
*{box-sizing:border-box;margin:0;padding:0}body{font-family:Inter,system-ui,sans-serif;color:var(--ink);background:#fff;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased;overflow-x:hidden}
a{color:inherit}.wrap{max-width:980px;margin:0 auto;padding:0 20px}
nav{position:sticky;top:0;z-index:5;background:rgba(255,255,255,.9);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}nav .wrap{display:flex;justify-content:space-between;align-items:center;height:60px}
.brand{display:flex;gap:9px;align-items:center;font-weight:700;font-size:19px;letter-spacing:-.02em;text-decoration:none}.links{display:flex;gap:22px;font-size:14px}.links a{text-decoration:none;color:#333}.links a.on{color:var(--blue)}
@media(max-width:760px){.links a:not(.on):not(.keep){display:none}}
.label{font-family:var(--mono);font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:var(--mute);display:inline-flex;gap:8px;align-items:center}.label::before{content:"";width:7px;height:7px;background:var(--blue)}
h1{font-size:clamp(30px,5vw,48px);font-weight:600;letter-spacing:-.04em;line-height:1.05;margin-top:14px}
.meta{display:flex;gap:16px;flex-wrap:wrap;font-family:var(--mono);font-size:12px;color:var(--mute);margin-top:16px}
.draft{background:#FFF4D6;border-bottom:1px solid #F0D98A;font-size:14px;padding:12px 0}.draft b{color:#8A5A00}
.alts{margin-top:10px;font-size:13.5px;color:var(--text)}.alts li{margin-left:18px;margin-top:4px}
.note-box{margin-top:26px;border-left:3px solid var(--blue);background:var(--soft);padding:16px 18px;border-radius:0 12px 12px 0}
.note-box b{font-size:12px;font-family:var(--mono);letter-spacing:.08em;color:var(--blue)}.note-box p{margin-top:8px;color:var(--text);line-height:1.6;white-space:pre-line}
.tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-top:24px}
.tile{border:1px solid var(--line);border-radius:14px;padding:16px}.tile b{display:block;font-size:28px;font-weight:600;letter-spacing:-.03em;color:var(--blue)}.tile span{font-size:13px;color:var(--mute)}
h2{font-size:22px;letter-spacing:-.02em;margin-top:44px}.h2sub{color:var(--mute);font-size:14px;margin-top:4px;line-height:1.5}
.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;margin-top:14px;font-size:14px}th{font-family:var(--mono);font-size:10.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--mute);text-align:left;padding:8px;border-bottom:1px solid var(--ink);white-space:nowrap}td{padding:10px 8px;border-bottom:1px solid var(--line)}td a{color:var(--blue)}
.bar{height:10px;background:var(--blue);border-radius:0 4px 4px 0;min-width:2px}
.limits{margin-top:44px;background:var(--soft);border-radius:16px;padding:20px;font-size:13.5px;color:var(--text);line-height:1.6}.limits li{margin-left:18px}
.share{display:flex;gap:8px;margin-top:30px;flex-wrap:wrap}.share a,.share button{font:600 13px Inter,sans-serif;border:1px solid var(--ink);padding:9px 14px;border-radius:10px;text-decoration:none;background:#fff;color:var(--ink);cursor:pointer}
footer{margin-top:60px;border-top:1px solid var(--line);padding:22px 0 40px;font-size:12.5px;color:var(--mute)}footer .wrap{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}footer a{color:var(--mute)}
@media(max-width:700px){.tiles{grid-template-columns:repeat(2,minmax(0,1fr))}table{font-size:13px}}`;

const LOGO = `<svg width="22" height="22" viewBox="0 0 32 32" aria-hidden="true"><path fill="#0000FF" fill-rule="evenodd" d="M3 4h26l-5 24H8L3 4zm11 6v12h4V10h-4z"/></svg>`;
const SEC = /^https:\/\/(www\.)?sec\.gov\//;

/** One edition as a full HTML page. `draft` adds a banner, the alternative hook titles and noindex. */
export function renderEdition(p: J, o: { edition: string; sha: string; title: string | null; note: string | null; draft: boolean; previewPath?: string }): string {
  const titles = hookTitles(p), title = o.title || titles[0];
  const h = p.headline ?? {}, url = `https://usekeldrin.co/research/${o.edition}`;
  const plat = Object.entries(p.adoption?.by_platform ?? {}) as [string, J][];
  const most = (p.adoption?.most_used_stocks_7d ?? []).slice(0, 8) as J[];
  const liq = p.liquidity ?? {}, ltop = (liq.top ?? []).slice(0, 8) as J[], lmax = Math.max(1, ...ltop.map((t) => Number(t.depth_2pct_usd) || 0));
  const div = p.nav_dex_divergence ?? {};
  const ca = p.corporate_actions ?? {};
  const up = ((ca.upcoming_30d ?? []) as J[]).slice().sort((a, b) => String(a.expected_adjustment_date).localeCompare(String(b.expected_adjustment_date)));
  const applied = (ca.applied_in_period ?? ca.applied ?? []) as J[];
  const today = new Date().toISOString().slice(0, 10);
  const secLink = (u: unknown) => (typeof u === "string" && SEC.test(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener">SEC filing</a>` : "—");
  const desc = `${n(h.issued)} of ${n(h.registered)} registered tokenized stocks issued on Base, ${n(h.with_official_nav)} with an official NAV, ${n(h.stock_paired_launches)} stock-paired launches, ${n(h.corporate_actions_upcoming_30d)} dividends expected in 30 days. Facts with provenance, not advice.`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · keldrin Research</title>
<meta name="description" content="${esc(desc)}">
${o.draft ? '<meta name="robots" content="noindex, nofollow">' : `<link rel="canonical" href="${url}"><meta property="og:type" content="article"><meta property="og:url" content="${url}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:image" content="${url}.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${url}.png">`}
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Cpath fill='%230000FF' fill-rule='evenodd' d='M3 4h26l-5 24H8L3 4zm11 6v12h4V10h-4z'/%3E%3C/svg%3E">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>${CSS}</style></head><body>
<nav id="nav"></nav><script type="module">import { nav } from "/site.js"; nav("Research");</script>
${o.draft ? `<div class="draft"><div class="wrap"><b>DRAFT · not published.</b> Private preview for review. Nothing here is public until the founder says "publish edition ${esc(o.edition)}".<div class="alts">Hook title options (the founder may pick or reword one):<ul>${titles.slice(0, 4).map((t) => `<li>${esc(t)}</li>`).join("")}</ul></div></div></div>` : ""}
<main class="wrap" style="padding-top:44px">
  <span class="label">keldrin Research · Edition ${esc(o.edition)}</span>
  <h1>${esc(title)}</h1>
  <div class="meta"><span>State of Tokenized Equities on Base</span><span>Period ${esc(day(p.period?.start))} – ${esc(day(p.period?.end))}</span><span>Generated ${esc(String(p.generated_at ?? "").slice(0, 16).replace("T", " "))} UTC</span><span>Facts with provenance, not advice</span></div>
  ${o.note ? `<div class="note-box"><b>FOUNDER'S NOTE · OPINION</b><p>${esc(o.note)}</p></div>` : ""}
  <div class="tiles">
    <div class="tile"><b>${n(h.issued)}</b><span>issued of ${n(h.registered)} registered</span></div>
    <div class="tile"><b>${n(h.with_official_nav)}</b><span>with an official Chainlink NAV</span></div>
    <div class="tile"><b>${n(h.stock_paired_launches)}</b><span>stock-paired launches (${esc(plat.map(([k]) => k).join(" + ") || "launch platforms")})</span></div>
    <div class="tile"><b>${n(h.corporate_actions_upcoming_30d)}</b><span>dividends expected in 30 days</span></div>
  </div>
  <p class="h2sub" style="margin-top:12px">${p.change_vs_previous?.previous_edition ? `Changes are versus the edition of ${esc(p.change_vs_previous.previous_edition)}.` : "First edition: no comparison yet."}</p>

  <h2>Launch activity</h2><p class="h2sub">Verified stock-paired pools on ${esc(plat.map(([k]) => k).join(", ").replace(/, ([^,]*)$/, " and $1") || "launch platforms")}.</p>
  <div class="scroll"><table><thead><tr><th>Platform</th><th>Launches (7d)</th><th>Trades (7d)</th><th>Launches (all)</th><th>Trades (all)</th><th>Stocks</th></tr></thead><tbody>
  ${plat.map(([k, v]) => `<tr><td><b>${esc(k)}</b></td><td>${n(v.launches_7d)}</td><td>${n(v.swaps_7d)}</td><td>${n(v.launches_all)}</td><td>${n(v.swaps_all)}</td><td>${n(v.stocks)}</td></tr>`).join("")}</tbody></table></div>

  <h2>Most used stocks this week</h2>
  <div class="scroll"><table><thead><tr><th>Stock</th><th>Trades (7d)</th><th>Launches (7d)</th><th>Platforms</th></tr></thead><tbody>
  ${most.map((s) => `<tr><td><b><a href="/explorer?token=${encodeURIComponent(s.symbol)}" style="color:inherit">${esc(s.symbol)}</a></b></td><td>${n(s.swaps_7d)}</td><td>${n(s.launches_7d)}</td><td>${esc((s.platforms ?? []).join(", "))}</td></tr>`).join("")}</tbody></table></div>

  <h2>Liquidity</h2><p class="h2sub">Main-pool 2% buy depth: USD needed to push each stock's price up 2% in its main verified pool${liq.observed_block ? `, at block ${n(Number(liq.observed_block))}` : ""}.${liq.depth_calc === "tick-walk-2026-12-27" ? "" : " <b>Correction:</b> reports before 27 Dec 2026 used an estimate that was later found wrong for concentrated-liquidity pools (too low for some stocks, too high for others); see usekeldrin.co/docs#depth."} ${n(liq.tokens_priceable)} of ${n(liq.tokens_with_verified_pools)} stocks with verified pools were priceable.</p>
  <div class="scroll"><table><tbody>${ltop.map((t) => `<tr><td style="width:100px"><b>${esc(t.symbol)}</b></td><td><div class="bar" style="width:${((Number(t.depth_2pct_usd) || 0) / lmax) * 100}%"></div></td><td style="width:100px;text-align:right">$${n(Number(t.depth_2pct_usd))}</td></tr>`).join("")}</tbody></table></div>

  <h2>NAV vs DEX</h2><p class="h2sub">${esc(div.method ?? "")}</p>
  ${(div.stocks ?? []).length ? `<div class="scroll"><table><thead><tr><th>Stock</th><th>Official NAV</th><th>DEX price</th><th>Gap</th></tr></thead><tbody>${((div.stocks ?? []) as J[]).slice().sort((a, b) => Math.abs(b.gap_pct ?? 0) - Math.abs(a.gap_pct ?? 0)).slice(0, 8).map((s) => `<tr><td><b>${esc(s.symbol)}</b></td><td>$${Number(s.nav).toFixed(2)}</td><td>${s.dex_price_usd ? "$" + Number(s.dex_price_usd).toFixed(2) : "—"}</td><td>${typeof s.gap_pct === "number" ? (s.gap_pct >= 0 ? "+" : "") + s.gap_pct.toFixed(2) + "%" : "withheld"}</td></tr>`).join("")}</tbody></table></div>` : ""}

  <h2>Dividends</h2>
  ${applied.length ? `<p class="h2sub">Applied this period</p><div class="scroll"><table><tbody>${applied.map((a) => `<tr><td><b>${esc(a.ticker)}</b></td><td>${esc(a.event_type ?? "dividend")}${a.per_share ? " $" + esc(a.per_share) + "/share" : ""}</td><td>${esc(String(a.adjusted_at ?? "").slice(0, 10))}</td><td>${secLink(a.sec_filing_url)}</td></tr>`).join("")}</tbody></table></div>` : ""}
  <p class="h2sub" style="margin-top:14px">Expected in the next 30 days (or overdue)</p>
  <div class="scroll"><table><thead><tr><th>Stock</th><th>Per share</th><th>Expected</th><th>Source</th></tr></thead><tbody>
  ${up.length ? up.map((a) => `<tr><td><b>${esc(a.ticker)}</b></td><td>${a.per_share ? "$" + esc(a.per_share) : "—"}</td><td>${esc(day(String(a.expected_adjustment_date) + "T00:00:00Z"))}${String(a.expected_adjustment_date) < today ? " · overdue" : ""}</td><td>${secLink(a.sec_filing_url)}</td></tr>`).join("") : `<tr><td colspan="4">None on keldrin's calendar.</td></tr>`}</tbody></table></div>

  ${o.draft ? "" : `<div class="share"><a target="_blank" rel="noopener" href="https://x.com/intent/post?text=${encodeURIComponent(title + "\n\nkeldrin Research, edition " + o.edition + ". Facts with provenance, not advice.")}&url=${encodeURIComponent(url)}">Share on X</a><button type="button" onclick="navigator.clipboard.writeText('${url}').then(()=>this.textContent='Copied')">Copy link</button><a href="/research/${esc(o.edition)}.json">JSON</a><a href="/research/${esc(o.edition)}.md">Markdown</a></div>`}

  <div class="limits"><b>Verification, sources and limits</b><p style="margin-top:8px">${esc(p.verification ?? "")}</p><ul style="margin-top:8px">${((p.limitations ?? []) as string[]).map((l) => `<li>${esc(l.replace(/\s*\(docs\/research\/[A-Z_]+\.md\)/, ""))}</li>`).join("")}</ul>
  <p style="margin-top:8px">Sources: ${((p.sources ?? []) as string[]).map((s) => (s.startsWith("https://usekeldrin.co/") ? `<a href="${esc(s)}">${esc(s.replace("https://usekeldrin.co", ""))}</a>` : esc(s))).join(" · ")}. Methodology: <a href="/docs#verification">/docs#verification</a>. Edition sha256 <span style="font-family:var(--mono)">${esc(o.sha.slice(0, 16))}</span>.</p></div>
</main>
<footer><div class="wrap"><span><a href="/research">All editions</a> · <a href="/">keldrin</a> · <a href="/legal#privacy">Privacy</a></span><span>${esc(p.not_advice ?? "Facts with provenance, not investment advice.")} The only official $KELD address is at <a href="/token">usekeldrin.co/token</a>.</span></div></footer>
</body></html>`;
}

/** 1200×630 share card for an edition: the hook title and the four headline numbers. */
export function editionCardSvg(p: J, edition: string, title: string): string {
  const h = p.headline ?? {};
  const words = title.split(" "), lines: string[] = []; let cur = "";
  for (const w of words) { if ((cur + " " + w).trim().length > 34) { lines.push(cur.trim()); cur = w; } else cur += " " + w; }
  if (cur.trim()) lines.push(cur.trim());
  const size = lines.length > 3 ? 46 : 54;
  const tiles: [string, string][] = [[n(h.issued), "issued stocks"], [n(h.with_official_nav), "with official NAV"], [n(h.stock_paired_launches), "stock-paired launches"], [n(h.corporate_actions_upcoming_30d), "dividends in 30 days"]];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<rect width="1200" height="630" fill="#fff"/><rect width="1200" height="10" fill="#0000FF"/>
<path transform="translate(64,58) scale(1.2)" fill="#0000FF" fill-rule="evenodd" d="M3 4h26l-5 24H8L3 4zm11 6v12h4V10h-4z"/>
<text x="110" y="88" font-family="Inter" font-weight="700" font-size="30" letter-spacing="-1" fill="#0B0B0F">keldrin</text>
<text x="1136" y="86" text-anchor="end" font-family="JetBrains Mono" font-size="17" letter-spacing="2" fill="#6B6B73">RESEARCH · EDITION ${esc(edition)}</text>
${lines.slice(0, 4).map((l, i) => `<text x="64" y="${190 + i * (size + 10)}" font-family="Inter" font-weight="600" font-size="${size}" letter-spacing="-2" fill="#0B0B0F">${esc(l)}</text>`).join("")}
${tiles.map(([v, l], i) => `<rect x="${64 + i * 272}" y="436" width="256" height="112" rx="16" fill="#F5F5F8"/><text x="${88 + i * 272}" y="490" font-family="Inter" font-weight="600" font-size="38" letter-spacing="-1" fill="#0000FF">${esc(v)}</text><text x="${88 + i * 272}" y="524" font-family="Inter" font-size="17" fill="#6B6B73">${esc(l)}</text>`).join("")}
<text x="64" y="594" font-family="JetBrains Mono" font-size="16" fill="#6B6B73">State of Tokenized Equities on Base · usekeldrin.co/research · facts with provenance, not advice</text>
</svg>`;
}
export const editionCardPng = (p: J, edition: string, title: string) => svgToPng(editionCardSvg(p, edition, title));

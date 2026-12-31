// Shared helpers for keldrin's product pages. Every number shown comes from a live API response; nothing is hard-coded.
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const $ = (s) => document.querySelector(s);
// Stock image: the company's logo where an open-source copy exists (public/logos, Simple Icons, CC0 data;
// trademarks of their owners, shown only to identify the company), otherwise a ticker badge on brand colours.
const LOGOS = new Set(["AAPL", "ANT", "CRCL", "GOOGL", "INTC", "META", "NVDA", "SPCX", "TSLA"]);
const TINTS = [["#0000FF", "#FFFFFF"], ["#D1D7FF", "#0000FF"], ["#111111", "#FFFFFF"], ["#E8EBFF", "#111111"]];
export function badge(symbol, size = 32) {
  const base = String(symbol ?? "").replace(/c$/, "").toUpperCase();
  if (LOGOS.has(base)) return `<span class="badge logo" aria-hidden="true" style="width:${size}px;height:${size}px"><img src="/logos/${base}.svg" alt="" width="${Math.round(size * 0.6)}" height="${Math.round(size * 0.6)}" loading="lazy"></span>`;
  const t = base.slice(0, 4);
  let h = 0; for (const ch of t) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const [bg, fg] = TINTS[h % TINTS.length];
  const fs = Math.round(size * (t.length > 3 ? 0.3 : 0.36));
  return `<span class="badge" aria-hidden="true" style="width:${size}px;height:${size}px;background:${bg};color:${fg};font-size:${fs}px">${esc(t)}</span>`;
}
export const short = (a) => (a ? a.slice(0, 6) + "…" + a.slice(-4) : "");
export const basescan = (kind, v) => `https://basescan.org/${kind}/${v}`;
export async function getJson(path, init) {
  const t0 = performance.now();
  // a gateway failure (502/504) or network error is tried once more after a short pause before a page says "unavailable"
  const get = (init?.method ?? "GET").toUpperCase() === "GET";
  let r;
  try { r = await fetch(path, init); } catch (e) { if (!get) throw e; }
  if (get && (!r || r.status === 502 || r.status === 504)) { await new Promise((ok) => setTimeout(ok, 1500)); r = await fetch(path, init); }
  const text = await r.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: r.status, ok: r.ok, ms: Math.round(performance.now() - t0), body };
}
export const money = (v, d = 2) => (v === null || v === undefined || v === "" ? "—" : "$" + Number(v).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }));
export const pct = (v) => (typeof v === "number" ? `<span class="${v >= 0 ? "up" : "down"}">${v >= 0 ? "+" : ""}${v.toFixed(2)}%</span>` : "—");
export const ago = (iso) => { const s = (Date.now() - Date.parse(iso)) / 1000; return s < 3600 ? Math.round(s / 60) + " min ago" : s < 172800 ? Math.round(s / 3600) + " h ago" : Math.round(s / 86400) + " d ago"; };
/** Coverage level pill, one colour per level (same palette as the home page and the share cards). */
export const COVERAGE = { full: "verified NAV, risk, market context and corporate actions", market: "verified DEX pools, no verified NAV yet", identity: "identity and corporate actions", unverified: "identity not verified", unknown: "coverage unknown" };
export function covPill(level, count) {
  const k = Object.hasOwn(COVERAGE, level) ? level : "unknown";
  return `<span class="cov ${k}" title="${esc(COVERAGE[k])}">${esc(k)}${count === undefined ? "" : " " + Number(count).toLocaleString("en-US")}</span>`;
}
export function stalePill(state) {
  const cls = { fresh: "good", expected_closed: "blue", unexpectedly_stale: "bad", unknown: "warn" }[state] || "warn";
  return `<span class="pill ${cls}">${esc(state || "unknown")}</span>`;
}
const FOOT = `<div class="wrap"><div class="fcols"><div><a class="fbrand" href="/"><svg viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M3 4h26l-5 24H8L3 4zm11 6v12h4V10h-4z"/></svg>keldrin</a><p>Intelligence for programmable equities. The verified record for tokenized stocks on Base, with an API, MCP and CLI for apps and agents.</p><div class="fsoc"><a class="soc" href="https://x.com/usekeldrin" target="_blank" rel="noopener" aria-label="keldrin on X"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>X</a><a class="soc" href="https://t.me/usekeldrin" target="_blank" rel="noopener" aria-label="keldrin community on Telegram"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg>Telegram</a><a class="soc" href="https://github.com/danbuildss/Keldrin" target="_blank" rel="noopener" aria-label="keldrin code on GitHub"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>GitHub</a></div></div><div><h5>Products</h5><a href="/core">Core</a><a href="/terminal">Terminal</a><a href="/guard">Guard</a><a href="/investigations">Investigations</a><a href="/requests">Requests</a><a href="/stockid">Stock ID</a></div><div><h5>Live tools</h5><a href="/explorer">Explorer</a><a href="/adoption">Adoption</a><a href="/gaps">Gaps (DEX vs NAV)</a><a href="/mismatches">Mismatch board</a><a href="/cards">Stock cards</a></div><div><h5>Developers</h5><a href="/kits">Starter kits</a><a href="/docs">Docs</a><a href="/agents">Agents (MCP)</a><a href="/playground">Playground</a><a href="/changelog">Changelog</a><a href="/docs#x402">x402 payments</a></div><div><h5>Transparency</h5><a href="/analytics">Analytics</a><a href="/verification">Verification</a><a href="/status">Status</a><a href="/roadmap">Roadmap</a></div><div><h5>Company</h5><a href="/ecosystem">Ecosystem</a><a href="/built-with">Built with keldrin</a><a href="/research">Research</a><a href="/token">Token</a><a href="/contact">Contact</a><a href="/legal">Privacy and terms</a></div></div><div class="fbar"><span>© 2026 keldrin · A product of <a href="https://somehowinternet.app/" target="_blank" rel="noopener">Somehow Internet</a></span><span>Facts with provenance, not investment advice. Not affiliated with Base, Coinbase or Chainlink. The only official $KELD address is at <a href="/token">usekeldrin.co/token</a>.</span></div></div>`;
/** Site menu. Restructured 2026-12-26 (founder-approved 2027 product structure, DECISIONS.md): Products ▾ (the six
 * products from public/products.json, each with its real stage, plus the live tools) · Developers ▾ · Ecosystem ▾ ·
 * Research ▾ · Roadmap, plus Stock ID and Start building. Items: [href, title, description, stage?]; "-" starts a sub-list. */
const MENU = [
  ["Products", [["/core", "Core", "Verified financial data infrastructure", "live"], ["/terminal", "Terminal", "Tokenized equity intelligence", "planned"], ["/guard", "Guard", "Continuous financial monitoring", "planned"], ["/investigations", "Investigations", "Open verification and evidence", "live"], ["/requests", "Requests", "Intelligence on demand", "planned"], ["/stockid", "Stock ID", "Your onchain stock identity", "live"], ["-", "Live tools"], ["/explorer", "Explorer", "Every verified tokenized stock"], ["/adoption", "Adoption", "Stock-paired launches on Base"], ["/gaps", "Gaps", "DEX price vs official NAV, live"], ["/mismatches", "Mismatch board", "When the sources disagree"], ["/cards", "Stock cards", "Share live tokenized-stock data"]]],
  ["Developers", [["/kits", "Starter kits", "Add keldrin in an afternoon: launchpads and agents"], ["/docs", "Docs", "Quickstart, API reference, examples"], ["/agents", "Agents (MCP)", "Connect an AI agent in one command"], ["/playground", "Playground", "Try every endpoint in your browser"], ["/changelog", "Changelog", "Every API change and the compatibility promise"], ["/status", "Status", "Every check, every 6 hours"]]],
  ["Ecosystem", [["/ecosystem", "Ecosystem", "How Core, the products and builders fit together"], ["/built-with", "Built with keldrin", "Teams using keldrin in production"], ["/build", "Builder campaign", "Build on keldrin, win a share of $230"]]],
  ["Research", [["/research", "Research", "Reports from keldrin's own data"], ["/paper", "Research Paper 01", "Verified records for tokenized equities on Base"], ["/verification", "Verification", "How every fact is checked, with proof"]]],
];
const NAV_CSS = `nav.kn{position:sticky;top:0;z-index:60;background:#fff;border-bottom:1px solid #E3E6EC;font-family:Inter,system-ui,sans-serif}
nav.kn .kn-w{max-width:1200px;margin:0 auto;padding:0 20px;height:62px;display:flex;align-items:center;justify-content:space-between;gap:16px}
nav.kn .kn-brand{display:flex;align-items:center;gap:9px;font-weight:700;font-size:19px;letter-spacing:-.02em;text-decoration:none;color:#0B0B0F}
nav.kn .kn-brand svg{width:22px;height:22px;color:#0000FF}
nav.kn .kn-menu{display:flex;align-items:center;gap:4px;font-size:14px}
nav.kn .kn-menu > a,nav.kn .kn-btn{background:none;border:0;font:inherit;color:#333;padding:8px 12px;border-radius:8px;cursor:pointer;display:inline-flex;align-items:center;gap:6px;text-decoration:none}
nav.kn .kn-menu > a:hover,nav.kn .kn-btn:hover,nav.kn .kn-dd.open .kn-btn{background:#F5F5F8;color:#0B0B0F}
nav.kn .kn-menu > a.on,nav.kn .kn-btn.on{color:#0000FF}
nav.kn .kn-menu > a.kn-sid{background:#0000FF;color:#fff;font-weight:600}nav.kn .kn-menu > a.kn-sid:hover{background:#0000cc;color:#fff}
nav.kn .kn-chev{width:8px;height:8px;border-right:1.6px solid currentColor;border-bottom:1.6px solid currentColor;transform:rotate(45deg) translateY(-2px);transition:transform .2s}
nav.kn .kn-dd.open .kn-chev{transform:rotate(225deg) translateY(-1px)}
nav.kn .kn-dd{position:relative}
nav.kn .kn-panel{display:none;position:absolute;top:calc(100% + 6px);left:0;min-width:270px;background:#fff;border:1px solid #E3E6EC;border-radius:12px;box-shadow:0 6px 16px rgba(11,11,15,.06);padding:6px}
nav.kn .kn-dd.open .kn-panel{display:block}
nav.kn .kn-panel::before{content:"";position:absolute;left:0;right:0;top:-10px;height:10px}
nav.kn .kn-panel a{display:block;padding:8px 12px;border-radius:8px;white-space:nowrap;text-decoration:none;color:#0B0B0F}
nav.kn .kn-panel a:hover,nav.kn .kn-panel a:focus-visible{background:#F5F5F8;outline:none}
nav.kn .kn-panel a.on b{color:#0000FF}
nav.kn .kn-panel b{display:block;font-size:14px;font-weight:500}
nav.kn .kn-st{font-style:normal;font-family:'JetBrains Mono',monospace;font-size:9.5px;letter-spacing:.08em;text-transform:uppercase;padding:1px 5px;border:1px solid currentColor;margin-left:6px;vertical-align:2px}nav.kn .kn-st-live{color:#0A7A3D}nav.kn .kn-st-planned{color:#8A8A93}
nav.kn .kn-sep{font-family:'JetBrains Mono',monospace;font-size:10.5px;letter-spacing:.1em;text-transform:uppercase;color:#8A8A93;padding:10px 12px 4px;border-top:1px solid #E3E6EC;margin-top:4px}nav.kn .kn-panel span{display:block;font-size:12.5px;color:#6B6B73;margin-top:2px}
nav.kn .kn-cta{background:#0B0B0F;color:#fff;font-weight:600;font-size:14px;padding:9px 15px;border-radius:10px;text-decoration:none;white-space:nowrap}
nav.kn .kn-more,nav.kn .kn-menu > a.kn-mcta,nav.kn .kn-menu > a.kn-sid{display:none}
nav.kn .kn-w{display:grid;grid-template-columns:1fr auto 1fr}nav.kn .kn-menu{justify-self:center}
nav.kn .kn-right{justify-self:end;display:flex;align-items:center;gap:8px}
nav.kn .kn-sid2{font-weight:600;font-size:14px;padding:8px 14px;border:1px solid #0000FF;color:#0000FF;border-radius:10px;text-decoration:none;white-space:nowrap}nav.kn .kn-sid2:hover{background:#0000FF;color:#fff}
nav.kn .kn-toggle{display:none;font:inherit;font-size:13px;font-weight:600;padding:8px 12px;border:1px solid #E3E6EC;background:#fff;border-radius:8px;cursor:pointer;color:#0B0B0F}
@media(max-width:900px){nav.kn .kn-sep{padding-left:0}nav.kn .kn-w{display:flex}nav.kn .kn-menu{justify-self:stretch}nav.kn .kn-menu,nav.kn .kn-right{display:none}nav.kn.open .kn-menu > a.kn-sid{display:block}nav.kn .kn-toggle{display:inline-flex}
  nav.kn.open .kn-menu{display:flex;flex-direction:column;align-items:stretch;gap:0;position:absolute;top:62px;left:0;right:0;background:#fff;border-bottom:1px solid #E3E6EC;box-shadow:0 12px 30px rgba(0,0,0,.08);padding:10px 20px 18px;max-height:calc(100vh - 62px);overflow:auto}
  nav.kn.open .kn-menu > a{padding:13px 0;border-bottom:1px solid #E3E6EC;border-radius:0;font-size:16px;color:#0B0B0F;background:none}
  nav.kn.open .kn-menu > a.kn-sid{background:#0000FF;color:#fff;border-radius:10px;padding:13px 14px;border:0;margin:4px 0 6px}
  nav.kn.open .kn-btn{padding:16px 0 4px;font-family:"JetBrains Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#6B6B73;background:none;cursor:default}
  nav.kn.open .kn-more{display:block;padding:16px 0 4px;font-family:"JetBrains Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#6B6B73}
  nav.kn.open .kn-menu > a.kn-mcta{display:block;background:#0B0B0F;color:#fff;text-align:center;font-weight:600;border:0;border-radius:10px;margin-top:14px}
  nav.kn.open .kn-chev{display:none}
  nav.kn.open .kn-panel{display:block;position:static;transform:none;width:auto;border:0;box-shadow:none;padding:0}
  nav.kn.open .kn-panel a{padding:12px 0;border-bottom:1px solid #E3E6EC;border-radius:0}nav.kn.open .kn-panel b{font-weight:400;font-size:16px}nav.kn.open .kn-panel span{display:none}}`;
/** Builder campaign 01 (founder-approved 2026-12-21): a thin bar above the menu on every page and a tag on the homepage,
 *  both shown only until the submission deadline and then gone by themselves. Closing the bar is remembered in this browser. */
export const CAMPAIGN = { ends: Date.parse("2027-01-04T23:59:59Z"), href: "/build", key: "kn-camp01-closed" };
export const campaignLive = (now = Date.now()) => now <= CAMPAIGN.ends;
const BAR_CSS = `.kn-camp{background:#0000FF;color:#fff;font:500 13px/1.4 Inter,system-ui,sans-serif;position:relative}
.kn-camp .w{max-width:1200px;margin:0 auto;padding:9px 48px 9px 20px;display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap;text-align:center}
.kn-camp a{color:#fff;text-decoration:none}.kn-camp a b{text-decoration:underline;text-underline-offset:3px}
.kn-camp .dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#fff;margin-right:8px;vertical-align:1px}
.kn-camp .x{position:absolute;right:10px;top:50%;transform:translateY(-50%);background:none;border:0;color:#fff;font-size:18px;line-height:1;cursor:pointer;padding:6px 8px}
@media (max-width:600px){.kn-camp .extra{display:none}}`;
function campaignBar(el) {
  if (!campaignLive() || location.pathname.replace(/\.html$/, "").replace(/\/$/, "") === CAMPAIGN.href || document.querySelector(".kn-camp")) return;
  try { if (localStorage.getItem(CAMPAIGN.key) === "1") return; } catch { /* storage blocked: show the bar */ }
  const st = document.createElement("style"); st.textContent = BAR_CSS; document.head.appendChild(st);
  const bar = document.createElement("div"); bar.className = "kn-camp"; bar.setAttribute("role", "region"); bar.setAttribute("aria-label", "Builder campaign");
  bar.innerHTML = `<div class="w"><a href="${CAMPAIGN.href}"><span class="dot" aria-hidden="true"></span>Builder campaign 01 is live<span class="extra"> · $230 for the 3 best things built on keldrin</span> · ends 4 Jan → <b>Join</b></a></div><button class="x" type="button" aria-label="Close">×</button>`;
  bar.querySelector(".x").addEventListener("click", () => { bar.remove(); try { localStorage.setItem(CAMPAIGN.key, "1"); } catch { /* fine */ } });
  el.parentNode.insertBefore(bar, el);
}
export function nav(active) {
  const el = document.querySelector("#nav");
  if (!el) return;
  campaignBar(el);
  if (!document.getElementById("kn-css")) { const st = document.createElement("style"); st.id = "kn-css"; st.textContent = NAV_CSS; document.head.appendChild(st); }
  el.className = "kn";
  const groups = MENU.map(([g, items], i) => {
    const on = items.some(([, t]) => t === active);
    return `<div class="kn-dd"><button class="kn-btn${on ? " on" : ""}" type="button" aria-expanded="false" aria-controls="kn-p${i}">${g} <i class="kn-chev" aria-hidden="true"></i></button><div class="kn-panel" id="kn-p${i}">${items.map(([h, t, d, st]) => h === "-" ? `<div class="kn-sep">${t}</div>` : `<a href="${h}" class="${active === t ? "on" : ""}"><b>${t}${st ? ` <i class="kn-st kn-st-${st}">${st === "live" ? "Live" : "Planned"}</i>` : ""}</b><span>${d}</span></a>`).join("")}</div></div>`;
  }).join("");
  el.innerHTML = `<div class="kn-w"><a class="kn-brand" href="/"><svg viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M3 4h26l-5 24H8L3 4zm11 6v12h4V10h-4z"/></svg>keldrin</a><div class="kn-menu" id="kn-menu"><a class="kn-sid" href="/stockid">Stock ID</a>${groups}<span class="kn-more">More</span><a href="/roadmap" class="${active === "Roadmap" ? "on" : ""}">Roadmap</a><a class="kn-mcta" href="/docs#start60">Start building</a></div><div class="kn-right"><a class="kn-sid2" href="/stockid">Stock ID</a><a class="kn-cta" href="/docs#start60">Start building</a></div><button class="kn-toggle" type="button" aria-expanded="false" aria-controls="kn-menu">Menu</button></div>`;
  const dds = [...el.querySelectorAll(".kn-dd")], wide = () => matchMedia("(min-width: 901px)").matches;
  const close = (except) => dds.forEach((d) => { if (d !== except) { d.classList.remove("open"); d.querySelector(".kn-btn").setAttribute("aria-expanded", "false"); } });
  let openedAt = 0;
  const open = (d) => { if (!d.classList.contains("open")) openedAt = Date.now(); close(d); d.classList.add("open"); d.querySelector(".kn-btn").setAttribute("aria-expanded", "true"); };
  for (const d of dds) {
    const b = d.querySelector(".kn-btn");
    // a hover opens the menu just before the click lands: a click right after a hover keeps it open instead of closing it
    b.addEventListener("click", () => { if (!wide()) return; if (d.classList.contains("open") && Date.now() - openedAt > 400) close(); else open(d); });
    // a short grace period before closing, so moving the pointer from the button into the panel never closes it
    let t;
    d.addEventListener("mouseenter", () => { clearTimeout(t); if (wide() && matchMedia("(hover: hover)").matches) open(d); });
    d.addEventListener("mouseleave", () => { if (wide() && matchMedia("(hover: hover)").matches) t = setTimeout(() => { d.classList.remove("open"); d.querySelector(".kn-btn").setAttribute("aria-expanded", "false"); }, 250); });
  }
  const tog = el.querySelector(".kn-toggle");
  const setMobile = (o) => { el.classList.toggle("open", o); tog.setAttribute("aria-expanded", String(o)); tog.textContent = o ? "Close" : "Menu"; };
  tog.addEventListener("click", () => setMobile(!el.classList.contains("open")));
  document.addEventListener("click", (e) => { if (!el.contains(e.target)) close(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { close(); setMobile(false); } });
  el.querySelectorAll(".kn-menu a").forEach((a) => a.addEventListener("click", () => setMobile(false)));
  const foot = document.querySelector("#foot");
  if (foot) foot.innerHTML = FOOT;
}
/** Turns every <pre data-copy> into a code block with a copy button. */
export function copyButtons(root = document) {
  for (const pre of root.querySelectorAll("pre[data-copy]")) {
    if (pre.parentElement?.classList.contains("cb")) continue;
    const wrap = document.createElement("div");
    wrap.className = "cb";
    pre.replaceWith(wrap);
    wrap.appendChild(pre);
    const b = document.createElement("button");
    b.type = "button"; b.className = "copy"; b.textContent = "Copy"; b.setAttribute("aria-label", "Copy to clipboard");
    b.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(pre.innerText.replace(/^\$ /gm, "")); b.textContent = "Copied"; }
      catch { b.textContent = "Select and copy"; }
      setTimeout(() => (b.textContent = "Copy"), 1600);
    });
    wrap.appendChild(b);
  }
}

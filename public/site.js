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
  const r = await fetch(path, init);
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
export function nav(active) {
  const items = [["/explorer", "Explorer"], ["/adoption", "Adoption"], ["/stockid", "Stock ID"], ["/research", "Research"], ["/agents", "Agents"], ["/docs", "Docs"], ["/playground", "Playground"], ["/transparency", "Transparency"], ["/contact", "Contact"], ["/#doors", "Pricing"], ["/legal", "Privacy and terms", "only-sm"]];
  const el = document.querySelector("#nav");
  el.innerHTML = `<div class="wrap"><a class="brand" href="/"><svg viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M3 4h26l-5 24H8L3 4zm11 6v12h4V10h-4z"/></svg>keldrin</a><div class="links" id="navlinks">${items.map(([h, t, c]) => `<a href="${h}" class="${c || ""} ${active === t ? "on" : ""}">${t}</a>`).join("")}</div><button class="menu" type="button" aria-expanded="false" aria-controls="navlinks">Menu</button></div>`;
  const btn = el.querySelector(".menu");
  const set = (open) => { el.classList.toggle("open", open); btn.setAttribute("aria-expanded", String(open)); btn.textContent = open ? "Close" : "Menu"; };
  btn.addEventListener("click", () => set(!el.classList.contains("open")));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") set(false); });
  document.querySelector("#foot").innerHTML = `<div class="wrap"><span>A product of <a href="https://somehowinternet.app/" target="_blank" rel="noopener">Somehow Internet</a>. · <a class="soc" href="https://x.com/usekeldrin" target="_blank" rel="noopener" aria-label="keldrin on X"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg></a> · <a class="soc" href="https://t.me/usekeldrin" target="_blank" rel="noopener" aria-label="keldrin community on Telegram"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg></a> · <a href="/docs">Docs</a> · <a href="/contact">Contact</a></span><span>Facts with provenance, not investment advice. Not affiliated with Base, Coinbase or Chainlink. <a href="/legal">Privacy and terms</a></span></div>`;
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

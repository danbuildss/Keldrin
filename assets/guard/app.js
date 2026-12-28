// keldrin Guard dashboard, design preview v3 (private, behind the founder access code). Plain JS, no dependencies.
// Live values come from keldrin's public read-only API (same origin). Anything Guard has not produced yet is marked
// EXAMPLE or SAMPLE. User actions (acknowledge, watchlist, pins, profile, rules) are kept in this browser only
// (localStorage) because no Guard backend or accounts exist yet; sign-in with Privy comes with the Guard build.
"use strict";
const API = ""; // same origin (the site CSP allows connect-src self only)
const DEFAULT_WATCH = ["NVDAc", "TSLAc", "AAPLc", "MSFTc", "AMZNc", "GOOGLc", "METAc", "KOc", "ORCLc", "GILDc", "AMDc", "PLTRc"];
const NOTE = "Facts with provenance from keldrin's verified records. Not investment advice or a trading signal.";
const ENDPOINT = "https://hooks.example.com/keldrin";
const GROUPS = { corporate_action: "Corporate actions", nav: "NAV freshness", price: "NAV vs DEX gap", liquidity: "Liquidity", issuance: "Issuance", source: "keldrin sources" };

// ---------- helpers
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const usd = (n, d = 2) => (n == null || n === "" ? "—" : "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
const age = (s) => (s == null ? "—" : s < 3600 ? Math.max(1, Math.round(s / 60)) + " min" : s < 172800 ? Math.round(s / 3600) + " h" : Math.round(s / 86400) + " days");
const safeUrl = (u) => (/^https:\/\//i.test(String(u || "")) ? String(u) : null);
const words = (s) => String(s ?? "").replace(/_/g, " ");
const group = (type) => type.split(".")[0];
const cache = new Map();
function get(path) {
  if (!cache.has(path)) cache.set(path, fetch(API + path).then((r) => (r.ok ? r.json() : null)).then((j) => (j ? j.data ?? j : null)).catch(() => null));
  return cache.get(path);
}
function toast(msg) {
  $(".toast")?.remove();
  const t = document.createElement("div");
  t.className = "toast"; t.setAttribute("role", "status"); t.textContent = msg;
  document.body.append(t); setTimeout(() => t.remove(), 2800);
}
const tagFor = (e) => (e.example ? '<span class="tag ex">EXAMPLE</span>' : '<span class="tag live">LIVE</span>');
const sev = (s) => `<span class="sev ${esc(s)}">${{ review: "Review", info: "Info", resolved: "Resolved" }[s] || esc(s)}</span>`;
const I = (name) => `<svg class="ic" viewBox="0 0 20 20" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
const ICONS = {
  inbox: "M3 11l2-7h10l2 7v5H3zM3 11h4l1 2h4l1-2h4",
  stocks: "M3 16V9M8 16V4M13 16v-5M18 16V7",
  calendar: "M3 5h14v12H3zM3 9h14M7 3v4M13 3v4",
  rules: "M4 5h12M4 10h8M4 15h5M15 13l2 2-2 2",
  delivery: "M3 10l14-6-5 14-2-6z",
  keys: "M12 3a4 4 0 110 8 4 4 0 010-8zM9 10l-6 6v1h3v-2h2v-2h2",
  help: "M10 17v.01M10 13c0-3 3-3 3-6a3 3 0 00-6 0",
  user: "M10 10a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM3 18c1-4 4-5 7-5s6 1 7 5",
  side: "M3 3h14v14H3zM8 3v14",
  plus: "M10 4v12M4 10h12",
  star: "M10 3l2.2 4.6 5 .7-3.6 3.5.9 5L10 14.5 5.5 16.8l.9-5L2.8 8.3l5-.7z",
  download: "M10 3v10M6 9l4 4 4-4M4 17h12",
  close: "M5 5l10 10M15 5L5 15",
  menu: "M3 5h14M3 10h14M3 15h14",
};

// ---------- browser-only state
const STORE_KEY = "keldrin-guard-preview-v3";
const S = Object.assign({ ack: {}, resolved: {}, muted: {}, rules: null, watch: null, pins: [], side: "open", profile: null, digest: "daily", dest: {} }, JSON.parse(localStorage.getItem(STORE_KEY) || "{}"));
if (!S.watch) S.watch = DEFAULT_WATCH.slice();
if (!S.profile) S.profile = { name: "Pilot user", email: "", workspace: "Pilot workspace" };
if (!S.rules) S.rules = [
  { id: "r1", stock: "Any watched stock", metric: "2% depth (main pool)", op: "falls by", value: "30", unit: "%", to: "Webhook" },
  { id: "r2", stock: "Any watched stock", metric: "NAV vs DEX gap", op: "goes above", value: "2", unit: "%", to: "Webhook" },
  { id: "r3", stock: "Any watched stock", metric: "Corporate action", op: "is announced or changes", value: "", unit: "", to: "Telegram" },
];
const save = () => localStorage.setItem(STORE_KEY, JSON.stringify(S));
const stateOf = (e) => (S.resolved[e.id] ? "resolved" : S.ack[e.id] ? "acknowledged" : "unread");
const initials = (n) => String(n || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || "").join("") || "?";

// ---------- data
const D = { assets: [], bySym: new Map(), rows: [], upcoming: [], events: [], failed: false, loaded: false };
async function loadRows(symbols) {
  const out = await Promise.all(symbols.map(async (sym) => {
    const a = D.bySym.get(sym.toLowerCase());
    if (!a) return null;
    const mc = a.capabilities?.market_context ? await get(`/v1/assets/${a.contract_address}/market-context`) : null;
    const failed = !!a.capabilities?.market_context && !(mc && mc.token);
    return { sym: a.symbol, asset: a, failed, mc: mc && mc.token ? mc : { token: a.contract_address, symbol: a.symbol, feed: null, nav: null, staleness: { state: "unknown" }, dex: { unavailable_reason: a.missing?.dex_price || "no_verified_pools" } } };
  }));
  return out.filter(Boolean);
}
async function load() {
  const [assets, upcoming] = await Promise.all([get("/v1/assets"), get("/v1/events?within_days=90")]);
  D.assets = Array.isArray(assets) ? assets : [];
  D.bySym = new Map(D.assets.map((a) => [String(a.symbol).toLowerCase(), a]));
  D.rows = await loadRows(S.watch);
  D.failed = D.assets.length === 0;
  D.eventsFailed = !Array.isArray(upcoming);
  D.upcoming = (Array.isArray(upcoming) ? upcoming : []).sort((a, b) => (a.expected_adjustment_date || "").localeCompare(b.expected_adjustment_date || ""));
  D.events = buildEvents();
  D.loaded = true;
}
function stockState(r) {
  const mc = r.mc, cap = r.asset?.capabilities || {}, miss = r.asset?.missing || {};
  const d = mc.dex || {}, st = mc.staleness || {};
  const hasNav = !!mc.nav, hasPool = !d.unavailable_reason && d.depth_2pct_usd != null;
  const stale = st.state === "unexpectedly_stale" || st.extended?.state === "unexpectedly_stale";
  const gapOver = hasNav && hasPool && d.nav_premium_pct != null && !d.gap_reflects_market_closure && Math.abs(d.nav_premium_pct) > 2;
  const review = stale ? "NAV not updating" : gapOver ? "gap above 2%" : d.thin_market === true ? "thin market" : null;
  const cov = [
    { k: "CA", name: "Corporate actions", on: cap.corporate_actions !== false, why: "not covered yet" },
    { k: "NAV", name: "NAV freshness", on: hasNav, why: r.failed ? "could not load right now" : words(miss.market_context || "no Chainlink NAV feed in keldrin") },
    { k: "GAP", name: "NAV vs DEX gap", on: hasNav && hasPool, why: r.failed ? "could not load right now" : !hasNav ? "needs a NAV feed" : "needs a verified pool" },
    { k: "LIQ", name: "Liquidity", on: hasPool || cap.dex_pools_verified === true, why: r.failed ? "could not load right now" : words(miss.dex_pools_verified || "no verified pool yet") },
    { k: "ISS", name: "Issuance", on: true },
  ];
  return { hasNav, hasPool, review, cov };
}
const failedRows = () => D.rows.filter((r) => r.failed);
const dotClass = (r) => (r.failed ? "fail" : S.muted[r.sym] > new Date().toISOString() ? "mute" : stockState(r).review ? "review" : r.mc.nav || stockState(r).hasPool ? "ok" : "none");
function buildEvents() {
  const now = new Date().toISOString();
  const watched = new Map(D.rows.map((r) => [r.mc.token.toLowerCase(), r]));
  const live = D.upcoming.filter((e) => watched.has(String(e.contract_address).toLowerCase()) && e.expected_adjustment_date <= new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10)).slice(0, 4).map((e) => ({
    id: "gev_" + [...String(e.event_id)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(8, "0"),
    type: "corporate_action.upcoming", severity: "info", sym: e.ticker, contract: e.contract_address, when: "now", iso: now,
    title: `${e.event_type} of ${usd(e.per_share)} per share expected ${e.expected_adjustment_date}`,
    desc: e.status_description || words(e.status), reason: "corporate_action_new",
    before: null, after: { event_type: e.event_type, status: e.status, expected_adjustment_date: e.expected_adjustment_date, per_share: e.per_share },
    evidence: e.sec_filing_url ? [{ source: "sec_filing", url: e.sec_filing_url, verification: "CONFIRMED" }] : [],
  }));
  const mc = (s) => D.rows.find((r) => r.sym === s)?.mc;
  const tsla = mc("TSLAc"), nvda = mc("NVDAc"), aapl = mc("AAPLc");
  const depth = tsla?.dex?.depth_2pct_usd ? Math.round(tsla.dex.depth_2pct_usd) : 128000;
  const ex = [
    { type: "liquidity.changed", severity: "review", sym: "TSLAc", contract: tsla?.token, when: "14:05 UTC", title: "2% depth fell 34% on the main pool", desc: "Past your 30% rule. The pool is still verified and still the main pool.", reason: "depth_down",
      before: { depth_2pct_usd: depth }, after: { depth_2pct_usd: Math.round(depth * 0.66), thin_market: false }, evidence: [{ source: "dex_main_pool", ref: `${tsla?.dex?.venue || "aerodrome_cl"} ${tsla?.dex?.pool || ""}`, verification: "pool CONFIRMED" }] },
    { type: "nav.stale", severity: "review", sym: "NVDAc", contract: nvda?.token, when: "13:40 UTC", title: "NAV has not updated during the regular session", desc: "No new Chainlink round for longer than this feed's usual in-session gap.", reason: "regular_session_stale",
      before: { stale: false }, after: { stale: true, state: "unexpectedly_stale" }, evidence: [{ source: "chainlink_nav", ref: `${nvda?.feed || ""} round ${nvda?.nav?.round_id || ""}`, verification: "CONFIRMED" }] },
    { type: "price.gap_back", severity: "resolved", sym: "AAPLc", contract: aapl?.token, when: "11:20 UTC", title: "NAV vs DEX gap back under 1.5%", desc: "It crossed your 2% rule at the open and is now back inside the band.", reason: "gap_back_within_threshold",
      before: { over: true }, after: { over: false, threshold_pct: 2 }, evidence: [{ source: "dex_main_pool", ref: aapl?.dex?.pool || "main pool" }, { source: "chainlink_nav", ref: `round ${aapl?.nav?.round_id || ""}`, verification: "CONFIRMED" }] },
    { type: "source.degraded", severity: "review", sym: "All stocks", contract: null, when: "yesterday", title: "A keldrin source check failed", desc: "Guard tells you when its own inputs fail instead of going quiet.", reason: "system_check_failed",
      before: { degraded: false }, after: { degraded: true }, evidence: [{ source: "keldrin_status_check", ref: "run id" }] },
  ].map((e, i) => ({ ...e, id: "gev_example" + (i + 1), example: true, iso: now }));
  return [ex[0], ex[1], ...live, ex[2], ex[3]];
}
const findEvent = (id) => D.events.find((e) => e.id === id);
const unread = () => D.events.filter((e) => stateOf(e) === "unread").length;

// ---------- shell: side panel, My stocks, profile
function renderSide() {
  const side = $("#side");
  const collapsed = S.side === "closed";
  $(".app").classList.toggle("collapsed", collapsed);
  const nav = [["inbox", "Inbox", "inbox"], ["stocks", "Stocks", "stocks"], ["calendar", "Calendar", "calendar"], ["rules", "Alert rules", "rules"], ["delivery", "Alert delivery", "delivery"], ["keys", "API keys", "keys"], ["shortcuts", "Shortcuts", "help"]];
  const mine = [...D.rows].sort((a, b) => (S.pins.includes(b.sym) - S.pins.includes(a.sym)));
  side.innerHTML = `
    <div class="side-top">
      <a class="brand" href="#/inbox" aria-label="keldrin Guard home"><svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M3 4h26l-5 24H8L3 4zm11 6v12h4V10h-4z"/></svg><span class="lbl">keldrin <small>GUARD</small></span></a>
      <button class="iconbtn collapse" id="collapse" aria-label="${collapsed ? "Open" : "Close"} side panel" aria-expanded="${!collapsed}" title="${collapsed ? "Open" : "Close"} side panel ( [ )">${I("side")}</button>
      <button class="iconbtn menu" id="menu" aria-label="Menu" aria-expanded="false" aria-controls="drawer">${I("menu")}</button>
    </div>
    <div class="drawer" id="drawer">
      <button class="jump" id="jump" type="button" title="Jump to a stock (⌘K)">${I("stocks")}<span class="lbl">Jump to a stock…</span><kbd class="lbl">⌘K</kbd></button>
      <nav class="nav" aria-label="Guard">${nav.map(([k, t, ic]) => `<a href="#/${k}" data-nav="${k}" title="${t}">${I(ic)}<span class="lbl">${t}</span>${k === "inbox" ? `<span class="count lbl" id="unread">${unread() || ""}</span>` : ""}</a>`).join("")}</nav>
      <div class="mine lbl" aria-label="My stocks">
        <div class="sec"><span>My stocks</span><button class="linkbtn" data-add>+ Add</button></div>
        <ul>${mine.slice(0, 12).map((r) => `<li><a href="#/stock/${esc(r.sym)}"><span class="sdot ${dotClass(r)}" aria-hidden="true"></span>${esc(r.sym)}${S.pins.includes(r.sym) ? '<span class="pin" aria-label="pinned">★</span>' : ""}</a></li>`).join("")}</ul>
        ${mine.length > 12 ? `<a class="more" href="#/stocks">All ${mine.length} stocks</a>` : ""}
      </div>
      <div class="profile">
        <button class="pbtn" id="pbtn" aria-controls="pmenu" aria-expanded="false" title="${esc(S.profile.name)}"><span class="avatar" aria-hidden="true">${esc(initials(S.profile.name))}</span><span class="lbl"><b>${esc(S.profile.name)}</b><span>${esc(S.profile.workspace)}</span></span></button>
        <div class="pmenu" id="pmenu" hidden>
          <a href="#/profile">${I("user")} Edit profile</a>
          <a href="#/accounts">${I("delivery")} Connected accounts</a>
          <a href="#/signin">${I("keys")} Sign-in screen (preview)</a>
          <form method="post" action="/guard/logout"><button type="submit">${I("close")} Sign out</button></form>
        </div>
      </div>
    </div>`;
  $("#collapse").addEventListener("click", toggleSide);
  $("#menu").addEventListener("click", () => setDrawer(!side.classList.contains("open")));
  $("#jump").addEventListener("click", openPalette);
  $$("[data-add]", side).forEach((b) => b.addEventListener("click", openAdd));
  $("#pbtn").addEventListener("click", (e) => { e.stopPropagation(); const m = $("#pmenu"); m.hidden = !m.hidden; $("#pbtn").setAttribute("aria-expanded", String(!m.hidden)); if (!m.hidden) m.querySelector("a")?.focus(); });
  markNav();
}
function toggleSide() { S.side = S.side === "closed" ? "open" : "closed"; save(); renderSide(); $("#collapse").focus(); }
function setDrawer(open) {
  const s = $("#side"); const was = s.classList.contains("open");
  s.classList.toggle("open", open); $("#menu")?.setAttribute("aria-expanded", String(open)); $("#scrim").hidden = !open;
  if (open && !was) setTimeout(() => $("#drawer a, #drawer button")?.focus(), 50);
}
// keep Tab inside the phone drawer while it is open
document.addEventListener("keydown", (e) => {
  if (e.key !== "Tab" || !$("#side").classList.contains("open")) return;
  const f = $$("#drawer a, #drawer button").filter((x) => x.offsetParent !== null);
  if (!f.length) return;
  if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
  else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
});
document.addEventListener("click", (e) => { const m = $("#pmenu"); if (m && !m.hidden && !e.target.closest(".profile")) { m.hidden = true; $("#pbtn")?.setAttribute("aria-expanded", "false"); } });
$("#scrim").addEventListener("click", () => setDrawer(false));
function markNav() {
  const view = (location.hash || "#/inbox").split("/")[1] || "inbox";
  const k = view === "stock" ? "stocks" : view === "alert" ? "inbox" : view;
  $$("[data-nav]").forEach((a) => (a.dataset.nav === k ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
}

// ---------- inbox
const UI = { tab: "unread", groups: new Set(), sevs: new Set(), stocks: new Set(), q: "", sel: new Set(), cur: 0, view: null };
function parseQuery(q) {
  const out = { text: [] };
  for (const tok of q.trim().split(/\s+/).filter(Boolean)) {
    const m = tok.match(/^(type|stock|severity|state):(.+)$/i);
    if (m) out[m[1].toLowerCase()] = m[2].toLowerCase(); else out.text.push(tok.toLowerCase());
  }
  return out;
}
function filtered() {
  const q = parseQuery(UI.q);
  return D.events.filter((e) => {
    const st = stateOf(e);
    if (UI.tab !== "all" && st !== UI.tab) return false;
    if (UI.groups.size && !UI.groups.has(group(e.type))) return false;
    if (UI.sevs.size && !UI.sevs.has(e.severity)) return false;
    if (UI.stocks.size && !UI.stocks.has(e.sym)) return false;
    if (q.type && !e.type.toLowerCase().startsWith(q.type)) return false;
    if (q.stock && !e.sym.toLowerCase().startsWith(q.stock)) return false;
    if (q.severity && e.severity !== q.severity) return false;
    if (q.state && st !== q.state) return false;
    const hay = (e.title + " " + e.desc + " " + e.sym + " " + e.type).toLowerCase();
    return q.text.every((t) => hay.includes(t));
  });
}
function renderInbox(main) {
  const counts = { unread: 0, acknowledged: 0, resolved: 0, all: D.events.length };
  D.events.forEach((e) => counts[stateOf(e)]++);
  const needs = D.rows.filter((r) => stockState(r).review);
  const in30 = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  const mine = D.upcoming.filter((e) => e.expected_adjustment_date <= in30 && D.rows.some((r) => r.mc.token.toLowerCase() === String(e.contract_address).toLowerCase()));
  const all30 = D.upcoming.filter((e) => e.expected_adjustment_date <= in30).length;
  const syms = [...new Set(D.events.map((e) => e.sym))];
  const nf = UI.groups.size + UI.sevs.size + UI.stocks.size;
  main.innerHTML = `
  <div class="head"><div><h1>Inbox</h1><p class="sub">${D.rows.length} stocks · checked every 5 minutes · alerts usually within 5–10 minutes, not real-time</p></div>
    <div class="actions"><button class="btn quiet" data-add>${I("plus")} Add stocks</button><a class="btn primary" href="#/delivery">Send test alert</a></div></div>
  <div class="chips" aria-label="My stocks">${D.rows.map((r) => `<a class="schip" href="#/stock/${esc(r.sym)}"><span class="sdot ${dotClass(r)}" aria-hidden="true"></span>${esc(r.sym)}</a>`).join("")}<button class="schip add" data-add aria-label="Add stocks">+</button></div>
  <div class="tiles">
    <div class="tile"><div class="k">Unread alerts</div><div class="v blue">${counts.unread}</div><div class="n">${counts.acknowledged} acknowledged · ${counts.resolved} resolved</div></div>
    <div class="tile"><div class="k">Stocks needing a look <span class="tag live">LIVE</span></div><div class="v ${needs.length ? "review" : ""}">${needs.length || !failedRows().length ? needs.length : "—"}</div><div class="n">${needs.length ? esc(needs.map((r) => r.sym).join(", ")) + (failedRows().length ? ` · ${failedRows().length} could not load` : "") : failedRows().length ? `could not load ${failedRows().length} stock${failedRows().length > 1 ? "s" : ""}` : "none right now"}</div></div>
    <a class="tile link" href="#/calendar"><div class="k">Corporate actions · 30 days <span class="tag live">LIVE</span></div><div class="v">${D.eventsFailed ? "—" : mine.length}</div><div class="n">${D.eventsFailed ? "could not load right now" : `on your stocks · ${all30} across all covered`}</div></a>
    <div class="tile"><div class="k">Alert delivery · 24h <span class="tag ex">SAMPLE</span></div><div class="v">99.6%</div><div class="n">webhook + Telegram · 0 failing</div></div>
  </div>
  <div class="inbox">
    <details class="facets" id="facets"><summary>Filters <span class="mono muted">${nf ? nf + " on" : ""}</span></summary><div class="fs">
      <fieldset><legend>Alert type</legend>${Object.entries(GROUPS).map(([k, v]) => `<label><input type="checkbox" data-f="groups" value="${k}" ${UI.groups.has(k) ? "checked" : ""}>${v}</label>`).join("")}</fieldset>
      <fieldset><legend>Severity</legend>${["review", "info", "resolved"].map((k) => `<label><input type="checkbox" data-f="sevs" value="${k}" ${UI.sevs.has(k) ? "checked" : ""}>${sev(k)}</label>`).join("")}</fieldset>
      <fieldset><legend>Stock</legend>${syms.map((k) => `<label><input type="checkbox" data-f="stocks" value="${esc(k)}" ${UI.stocks.has(k) ? "checked" : ""}>${esc(k)}</label>`).join("")}</fieldset>
    </div></details>
    <section class="card" aria-label="Alerts">
      <div class="tabs" role="tablist" aria-label="Alert state">${["unread", "acknowledged", "resolved", "all"].map((t) => `<button role="tab" data-tab="${t}" aria-selected="${UI.tab === t}">${t[0].toUpperCase() + t.slice(1)}<span class="c">${counts[t]}</span></button>`).join("")}</div>
      <div class="toolbar">
        <label class="search"><span class="sr">Search alerts</span><input id="q" type="search" value="${esc(UI.q)}" placeholder="Search, or type:nav stock:TSLAc" autocomplete="off"></label>
        <button class="btn" id="ackSel" disabled>Acknowledge</button>
        <button class="btn quiet" id="resSel" disabled>Resolve</button>
        <button class="btn quiet" id="export" title="Download the alerts in this view as JSON and CSV">${I("download")} Export</button>
      </div>
      <div class="views" role="group" aria-label="Saved views"><span class="lbl">Views</span>
        <button class="chip" data-view="review" aria-pressed="${UI.view === "review"}">Needs review</button>
        <button class="chip" data-view="ca" aria-pressed="${UI.view === "ca"}">Corporate actions</button>
        <button class="chip" data-view="sources" aria-pressed="${UI.view === "sources"}">Source health</button>
      </div>
      <ul class="list" id="list"></ul>
    </section>
  </div>
  <p class="foot">${esc(NOTE)} Shortcuts: J / K move, E acknowledge, Enter open, [ side panel, ⌘K jump, ? all.</p>`;
  if (matchMedia("(min-width:1441px)").matches || nf) $("#facets").open = true;
  drawList();
  $$("[data-add]", main).forEach((b) => b.addEventListener("click", openAdd));
  $$("[data-f]", main).forEach((c) => c.addEventListener("change", () => { UI[c.dataset.f][c.checked ? "add" : "delete"](c.value); UI.view = null; drawList(); }));
  $$("[data-tab]", main).forEach((b) => b.addEventListener("click", () => { UI.tab = b.dataset.tab; UI.cur = 0; route(); }));
  $("#q", main).addEventListener("input", (ev) => { UI.q = ev.target.value; UI.cur = 0; drawList(); });
  $$("[data-view]", main).forEach((b) => b.addEventListener("click", () => {
    const v = b.dataset.view; const on = UI.view !== v;
    UI.view = on ? v : null; UI.groups.clear(); UI.sevs.clear(); UI.stocks.clear(); UI.tab = "all";
    if (on && v === "review") UI.sevs.add("review");
    if (on && v === "ca") UI.groups.add("corporate_action");
    if (on && v === "sources") UI.groups.add("source");
    route();
  }));
  $("#ackSel", main).addEventListener("click", () => bulk("ack"));
  $("#resSel", main).addEventListener("click", () => bulk("resolved"));
  $("#export", main).addEventListener("click", exportAlerts);
}
function drawList() {
  const list = $("#list"); if (!list) return;
  const items = filtered();
  UI.cur = Math.min(UI.cur, Math.max(0, items.length - 1));
  const nf = UI.groups.size + UI.sevs.size + UI.stocks.size;
  if (!items.length) {
    list.innerHTML = `<li class="empty">${UI.tab === "unread" && !UI.q && !nf ? "<b>All caught up</b>Nothing unread. New alerts appear here and go to your delivery channels at the same time." : "<b>No alerts match</b>Try another tab, clear the filters, or change the search."}</li>`;
  } else {
    list.innerHTML = items.map((e, i) => { const st = stateOf(e); return `
    <li class="row ${i === UI.cur ? "cur" : ""} ${st !== "unread" ? "read" : ""}" data-id="${e.id}">
      <input type="checkbox" aria-label="Select alert: ${esc(e.sym)} ${esc(e.title)}" ${UI.sel.has(e.id) ? "checked" : ""}>
      <div class="rmain"><div class="meta">${sev(e.severity)}<span class="type">${esc(e.type)}</span>${tagFor(e)}${st !== "unread" ? `<span class="state">${st}</span>` : ""}</div>
        <div class="title"><a href="#/alert/${e.id}">${esc(e.sym)} · ${esc(e.title)}</a></div><div class="desc">${esc(e.desc)}</div></div>
      <div class="when">${esc(e.when)}${st === "unread" ? '<span class="unread" aria-label="unread"></span>' : ""}</div>
    </li>`; }).join("");
  }
  $$(".row input", list).forEach((c) => c.addEventListener("change", () => { const id = c.closest(".row").dataset.id; c.checked ? UI.sel.add(id) : UI.sel.delete(id); syncBulk(); }));
  syncBulk();
}
function syncBulk() { const n = UI.sel.size; const a = $("#ackSel"), r = $("#resSel"); if (a) { a.disabled = !n; a.textContent = n ? `Acknowledge ${n}` : "Acknowledge"; } if (r) r.disabled = !n; }
function bulk(kind) { for (const id of UI.sel) S[kind][id] = true; const n = UI.sel.size; UI.sel.clear(); save(); toast(`${n} alert${n > 1 ? "s" : ""} ${kind === "ack" ? "acknowledged" : "resolved"}`); route(); }
// C4: export the alerts in view, with their evidence. Examples stay marked as examples in the file.
function exportAlerts() {
  const items = filtered();
  const rows = items.map((e) => ({ event_id: e.id, example: !!e.example, type: e.type, severity: e.severity, state: stateOf(e), symbol: e.sym, contract: e.contract, detected: e.when, title: e.title, reason: e.reason, before: e.before, after: e.after, evidence: e.evidence }));
  const json = JSON.stringify({ exported_at: new Date().toISOString(), note: NOTE + " Rows with example=true were not produced by Guard.", alerts: rows }, null, 2);
  const cell = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  const csv = ["event_id,example,type,severity,state,symbol,contract,title,reason,evidence", ...rows.map((r) => [r.event_id, r.example, r.type, r.severity, r.state, r.symbol, r.contract, r.title, r.reason, r.evidence.map((v) => v.url || v.ref).join(" | ")].map(cell).join(","))].join("\n");
  const dl = (name, text, type) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
  const day = new Date().toISOString().slice(0, 10);
  dl(`keldrin-guard-alerts-${day}.json`, json, "application/json");
  dl(`keldrin-guard-alerts-${day}.csv`, csv, "text/csv");
  toast(`Exported ${rows.length} alert${rows.length === 1 ? "" : "s"} as JSON and CSV`);
}

// ---------- alert detail
function renderAlert(main, id) {
  const e = findEvent(id);
  if (!e) { main.innerHTML = `<div class="empty"><b>Alert not found</b><a href="#/inbox">Back to the inbox</a></div>`; return; }
  if (!S.ack[e.id] && !S.resolved[e.id]) { S.ack[e.id] = true; save(); updateUnread(); }
  const st = stateOf(e);
  const attempts = e.example ? `<table class="cards"><thead><tr><th>Attempt</th><th>Sent (UTC)</th><th>Destination</th><th class="num">Status</th><th class="num">Time</th><th></th></tr></thead><tbody>
      <tr><td data-label="Attempt">1</td><td data-label="Sent">${esc(e.when)}</td><td data-label="Destination" class="mono">${ENDPOINT}</td><td data-label="Status" class="num ok">200 OK</td><td data-label="Time" class="num">212 ms</td><td><button class="btn quiet" data-resend>Resend</button></td></tr>
      <tr><td data-label="Attempt">1</td><td data-label="Sent">${esc(e.when)}</td><td data-label="Destination">Telegram · @your_team</td><td data-label="Status" class="num ok">sent</td><td data-label="Time" class="num">0.4 s</td><td><button class="btn quiet" data-resend>Resend</button></td></tr></tbody></table>
      <p class="help pad"><span class="tag ex">SAMPLE</span> Webhooks are signed with <span class="mono">keldrin-signature: v1=…</span> and retried for up to 24 hours.</p>`
    : `<div class="body">Not sent: Guard is not live yet. When it is, this alert goes to your delivery channels and is retried for up to 24 hours.</div>`;
  main.innerHTML = `
  <div class="crumbs"><a href="#/inbox">Inbox</a> / ${esc(e.id)}</div>
  <div class="head"><div><div class="meta">${sev(e.severity)}<span class="mono muted">${esc(e.type)}</span>${tagFor(e)}<span class="state">${st}</span></div>
      <h1>${esc(e.sym)} · ${esc(e.title)}</h1><p class="sub">${esc(e.desc)}</p></div>
    <div class="actions">
      ${e.contract ? `<a class="btn quiet" href="#/stock/${esc(e.sym)}">Open ${esc(e.sym)}</a>` : ""}
      <button class="btn quiet" id="mute" ${e.contract ? "" : "disabled"}>Mute 1 day</button>
      <button class="btn ${st === "resolved" ? "quiet" : "primary"}" id="resolve">${st === "resolved" ? "Reopen" : "Resolve"}</button>
    </div></div>
  <div class="tiles">
    <div class="tile"><div class="k">Detected</div><div class="v sm">${esc(e.when)}</div><div class="n">${e.example ? "example" : "from keldrin's live calendar"}</div></div>
    <div class="tile"><div class="k">Stock</div><div class="v sm">${esc(e.sym)}</div><div class="n mono wrap">${esc(e.contract || "all watched stocks")}</div></div>
    <div class="tile"><div class="k">State</div><div class="v sm">${st}</div><div class="n">${st === "resolved" ? "closed by you" : "open"}</div></div>
    <div class="tile"><div class="k">Delivery</div><div class="v sm">${e.example ? "Delivered" : "Not sent"}</div><div class="n">${e.example ? "webhook + Telegram" : "Guard is not live yet"}</div></div>
  </div>
  <div class="grid2">
    <div class="stack">
      <section class="card"><header><h2>Cause</h2></header><div class="body"><div class="cause">${esc(e.reason)}</div>
        <h2 class="mt">What changed</h2><div class="ba"><div><b>Before</b>${e.before ? esc(Object.entries(e.before).map(([k, v]) => `${k}: ${v}`).join("\n")) : "— (new)"}</div><div><b>After</b>${esc(Object.entries(e.after).map(([k, v]) => `${k}: ${v}`).join("\n"))}</div></div></div></section>
      <section class="card"><header><h2>Delivery attempts</h2></header>${attempts}</section>
      <section class="card"><header><h2>Payload</h2><button class="btn quiet" id="copy">Copy JSON</button></header><pre id="json">${esc(JSON.stringify({ event_id: e.id, type: e.type, severity: e.severity, asset: e.contract ? { chain_id: 8453, contract: e.contract, symbol: e.sym } : null, detected_at: e.iso, before: e.before, after: e.after, reason: e.reason, evidence: e.evidence, note: NOTE }, null, 2))}</pre></section>
    </div>
    <section class="card start"><header><h2>Evidence</h2></header><div class="body">${e.evidence.length ? e.evidence.map((v) => `<div class="evid"><b>${esc(v.source)}</b> ${v.verification ? `<span class="tag ${e.example ? "ex" : "live"}">${esc(v.verification)}${e.example ? " · example" : ""}</span>` : ""}<div class="mono">${safeUrl(v.url) ? `<a href="${esc(safeUrl(v.url))}" target="_blank" rel="noopener">${esc(v.url)}</a>` : esc(v.url || v.ref || "")}</div></div>`).join("") : '<p class="muted">No evidence link for this alert.</p>'}
      <p class="help">Every alert carries its sources. keldrin never sends an alert from unverified data.</p></div></section>
  </div>`;
  $("#resolve").addEventListener("click", () => { if (S.resolved[e.id]) delete S.resolved[e.id]; else S.resolved[e.id] = true; save(); toast(S.resolved[e.id] ? "Alert resolved" : "Alert reopened"); route(); });
  $("#mute").addEventListener("click", () => { S.muted[e.sym] = new Date(Date.now() + 864e5).toISOString(); save(); renderSide(); toast(`${e.sym} muted for 1 day. Alerts are still recorded, just not sent.`); });
  $("#copy").addEventListener("click", () => navigator.clipboard?.writeText($("#json").textContent).then(() => toast("JSON copied"), () => toast("Copy not allowed here")));
  $$("[data-resend]").forEach((b) => b.addEventListener("click", () => toast("SAMPLE: delivery re-queued")));
}

// ---------- stocks
function renderStocks(main) {
  main.innerHTML = `<div class="head"><div><h1>Stocks</h1><p class="sub">Your watchlist. “Alerts available” shows what Guard can watch for each stock, and why when it cannot.</p></div><div class="actions"><button class="btn primary" data-add>${I("plus")} Add stocks</button></div></div>
  <section class="card mt16">${D.rows.length ? `<table class="cards"><thead><tr><th>Stock</th><th class="num">NAV</th><th class="num">NAV age</th><th class="num">DEX price</th><th class="num">Gap</th><th class="num">2% depth</th><th>Alerts available</th><th>State</th><th><span class="sr">Actions</span></th></tr></thead><tbody>
  ${D.rows.map((r) => { const s = stockState(r), mc = r.mc, d = mc.dex || {}; const muted = S.muted[r.sym] > new Date().toISOString(); const pinned = S.pins.includes(r.sym);
    return `<tr><td data-label="Stock"><a href="#/stock/${esc(r.sym)}">${esc(r.sym)}</a></td><td data-label="NAV" class="num">${s.hasNav ? usd(mc.nav.nav) : "—"}</td><td data-label="NAV age" class="num">${s.hasNav ? age(mc.nav.age_s) : "—"}</td><td data-label="DEX price" class="num">${d.price_usd ? usd(d.price_usd) : "—"}</td><td data-label="Gap" class="num">${d.nav_premium_pct == null ? "—" : (d.nav_premium_pct > 0 ? "+" : "") + Number(d.nav_premium_pct).toFixed(2) + "%" + (d.gap_reflects_market_closure ? " (closed)" : "")}</td><td data-label="2% depth" class="num">${s.hasPool ? usd(d.depth_2pct_usd, 0) : r.failed ? "could not load" : esc(words(d.unavailable_reason || "—"))}</td><td data-label="Alerts"><div class="cov">${s.cov.map((c) => `<span class="${c.on ? "y" : "n"}" title="${esc(c.name)}: ${c.on ? "available" : esc(c.why)}">${c.k}<span class="sr">${c.on ? " available" : " unavailable: " + esc(c.why)}</span></span>`).join("")}</div></td><td data-label="State">${r.failed ? '<span class="state bad">could not load</span>' : muted ? '<span class="state">muted</span>' : s.review ? sev("review") : !s.hasNav ? '<span class="state">no NAV feed</span>' : '<span class="sev resolved">OK</span>'}</td>
    <td class="acts"><button class="iconbtn" data-pin="${esc(r.sym)}" aria-pressed="${pinned}" aria-label="${pinned ? "Unpin" : "Pin"} ${esc(r.sym)}" title="${pinned ? "Unpin" : "Pin to top"}">${I("star")}</button><button class="iconbtn" data-remove="${esc(r.sym)}" aria-label="Remove ${esc(r.sym)} from watchlist" title="Remove">${I("close")}</button></td></tr>`; }).join("")}
  </tbody></table>` : `<div class="empty"><b>No stocks yet</b>Add the stocks you want Guard to watch. <button class="btn primary" data-add>${I("plus")} Add stocks</button></div>`}</section>
  <p class="foot"><span class="tag live">LIVE</span> values from keldrin now. CA corporate actions · NAV freshness · GAP NAV vs DEX · LIQ liquidity · ISS issuance. Struck through = not available for that stock.</p>`;
  $$("[data-add]", main).forEach((b) => b.addEventListener("click", openAdd));
  $$("[data-pin]", main).forEach((b) => b.addEventListener("click", () => { const s = b.dataset.pin; S.pins = S.pins.includes(s) ? S.pins.filter((x) => x !== s) : [...S.pins, s]; save(); renderSide(); route(); $(`#main [data-pin="${CSS.escape(s)}"]`)?.focus(); }));
  $$("[data-remove]", main).forEach((b) => b.addEventListener("click", async () => { const s = b.dataset.remove; S.watch = S.watch.filter((x) => x.toLowerCase() !== s.toLowerCase()); S.pins = S.pins.filter((x) => x !== s); save(); D.rows = D.rows.filter((r) => r.sym !== s); D.events = buildEvents(); renderSide(); route(); toast(`${s} removed from your watchlist`); $("#main [data-add]")?.focus(); }));
}
async function renderStock(main, sym) {
  const r = D.rows.find((x) => x.sym.toLowerCase() === sym.toLowerCase());
  if (!r) {
    const a = D.bySym.get(sym.toLowerCase());
    main.innerHTML = `<div class="empty"><b>${esc(sym)} is not on your watchlist</b>${a ? `<button class="btn primary" id="addOne">${I("plus")} Add ${esc(a.symbol)}</button>` : `keldrin does not track that ticker. <a href="#/stocks">Back to stocks</a>`}</div>`;
    $("#addOne")?.addEventListener("click", () => addStocks([a.symbol]).then(() => route()));
    return;
  }
  const mc = r.mc, s = stockState(r), d = mc.dex || {}, st = mc.staleness || {};
  const muted = S.muted[r.sym] > new Date().toISOString();
  const evs = D.events.filter((e) => e.sym === r.sym);
  const dc = dotClass(r);
  main.innerHTML = `<div class="crumbs"><a href="#/stocks">Stocks</a> / ${esc(r.sym)}</div>
  <div class="head"><div><h1>${esc(r.sym)} <span class="h1sub">${esc(r.asset?.name || "")}</span></h1>
    <p class="sub"><span class="pill ${dc}"><span class="sdot ${dc}" aria-hidden="true"></span>${muted ? "Muted until " + esc(S.muted[r.sym].slice(0, 16).replace("T", " ")) + " UTC" : s.review ? "Needs a look: " + esc(s.review) : "Watching"}</span> keldrin data loaded ${new Date().toISOString().slice(11, 16)} UTC <span class="tag live">LIVE</span></p></div>
    <div class="actions"><button class="btn quiet" id="pinS">${I("star")} ${S.pins.includes(r.sym) ? "Unpin" : "Pin"}</button><button class="btn quiet" id="muteS">${muted ? "Unmute" : "Mute 1 day"}</button><a class="btn primary" href="#/rules">Edit thresholds</a></div></div>
  <div class="tiles">
    <div class="tile"><div class="k">NAV</div><div class="v">${s.hasNav ? usd(mc.nav.nav) : "—"}</div><div class="n">${s.hasNav ? "last round " + age(mc.nav.age_s) + " ago" : r.failed ? "could not load right now" : "no NAV feed in keldrin"}</div></div>
    <div class="tile"><div class="k">DEX price · main pool</div><div class="v">${d.price_usd ? usd(d.price_usd) : "—"}</div><div class="n">${d.nav_premium_pct == null ? "no gap measured" : "gap " + (d.nav_premium_pct > 0 ? "+" : "") + Number(d.nav_premium_pct).toFixed(2) + "%" + (d.gap_reflects_market_closure ? ", market closed" : "")}</div></div>
    <div class="tile"><div class="k">2% depth · main pool</div><div class="v">${s.hasPool ? usd(d.depth_2pct_usd, 0) : "—"}</div><div class="n">${s.hasPool ? (d.thin_market ? "thin market" : "not thin") + " · " + esc(d.venue || "") : r.failed ? "could not load right now" : esc(words(d.unavailable_reason))}</div></div>
    <div class="tile"><div class="k">Alerts on this stock</div><div class="v">${evs.length}</div><div class="n">${evs.filter((e) => !e.example).length} live · ${evs.filter((e) => e.example).length} example</div></div>
  </div>
  <div class="grid2">
    <div class="stack">
      <section class="card"><header><h2>NAV, last 60 days <span class="tag live">LIVE</span></h2><span class="mono muted xs">daily close round</span></header><div class="body chartbox" id="chart">${s.hasNav ? '<div class="sk"></div><div class="sk"></div><div class="sk"></div>' : r.failed ? '<p class="bad">Could not load NAV data right now. Guard would hold, not guess.</p>' : '<p class="muted">No Chainlink NAV feed for this stock in keldrin, so there is no NAV history and Guard cannot send NAV or gap alerts for it.</p>'}</div></section>
      <section class="card"><header><h2>Alert timeline</h2></header>${evs.length ? `<ul class="timeline">${evs.map((e) => `<li><span class="t">${esc(e.when)}</span><span>${sev(e.severity)} <a href="#/alert/${e.id}">${esc(e.title)}</a> ${tagFor(e)}</span></li>`).join("")}</ul>` : '<div class="empty"><b>No alerts yet</b>When something changes for this stock, it appears here.</div>'}</section>
    </div>
    <div class="stack">
      <section class="card"><header><h2>Alerts available</h2></header>${s.cov.map((c) => `<div class="kv"><span>${esc(c.name)}</span><span class="v ${c.on ? "ok" : "muted"}">${c.on ? "watching" : "unavailable: " + esc(c.why)}</span></div>`).join("")}</section>
      <section class="card"><header><h2>NAV feed <span class="tag live">LIVE</span></h2></header>${s.hasNav ? `
        <div class="kv"><span>Feed</span><span class="v">${esc(mc.feed)}</span></div>
        <div class="kv"><span>Last round</span><span class="v">${esc(mc.nav.round_id)}</span></div>
        <div class="kv"><span>Updated</span><span class="v">${esc(String(mc.nav.updated_at).slice(0, 16).replace("T", " "))} UTC</span></div>
        <div class="kv"><span>Usual longest gap in session</span><span class="v">${st.p99_in_session_gap_s ? age(st.p99_in_session_gap_s) : "—"}</span></div>
        <div class="kv"><span>Freshness now</span><span class="v">${esc(words(st.state || "unknown"))}</span></div>` : '<div class="body muted">None for this stock.</div>'}</section>
      <section class="card"><header><h2>Corporate actions <span class="tag live">LIVE</span></h2></header><div id="ca"><div class="body"><div class="sk"></div></div></div></section>
    </div>
  </div>`;
  $("#pinS").addEventListener("click", () => { S.pins = S.pins.includes(r.sym) ? S.pins.filter((x) => x !== r.sym) : [...S.pins, r.sym]; save(); renderSide(); route(); });
  $("#muteS").addEventListener("click", () => { if (muted) delete S.muted[r.sym]; else S.muted[r.sym] = new Date(Date.now() + 864e5).toISOString(); save(); renderSide(); route(); });
  const [hist, ca] = await Promise.all([s.hasNav ? get(`/v1/assets/${mc.token}/nav/history?interval=daily&from=${new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10)}`) : null, get(`/v1/events?contract=${mc.token}`)]);
  if (location.hash.toLowerCase() !== `#/stock/${sym.toLowerCase()}`) return;
  if (s.hasNav) $("#chart").innerHTML = Array.isArray(hist) && hist.length > 1 ? chart(hist) : '<p class="muted">NAV history unavailable right now.</p>';
  const list = Array.isArray(ca) ? ca.slice(0, 6) : null;
  $("#ca").innerHTML = list === null ? '<div class="body bad">Could not load corporate actions. Guard would hold, not guess.</div>' : list.length ? list.map((e) => `<div class="kv"><span>${esc(e.event_type)} ${e.per_share ? usd(e.per_share) : ""}</span><span class="v">${esc(e.adjusted_at ? e.adjusted_at.slice(0, 10) : e.expected_adjustment_date || "—")} · ${esc(words(e.status))}</span></div>`).join("") : '<div class="body muted">None recorded.</div>';
}
function chart(hist) {
  const pts = hist.map((h) => ({ t: h.session_day, v: Number(h.nav) })).filter((p) => Number.isFinite(p.v));
  const W = 640, H = 180, P = 28, L = 72, min = Math.min(...pts.map((p) => p.v)), max = Math.max(...pts.map((p) => p.v)), span = max - min || 1;
  const x = (i) => L + (i * (W - L - P)) / (pts.length - 1), y = (v) => H - P - ((v - min) / span) * (H - P * 2);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
  const first = pts[0], last = pts[pts.length - 1], ch = ((last.v / first.v - 1) * 100).toFixed(2);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="NAV from ${first.t} to ${last.t}: ${usd(first.v)} to ${usd(last.v)}, ${ch}%, low ${usd(min)}, high ${usd(max)}">
    <line class="gl" x1="${L}" x2="${W - P}" y1="${y(max)}" y2="${y(max)}"/><line class="gl" x1="${L}" x2="${W - P}" y1="${y(min)}" y2="${y(min)}"/>
    <path class="ar" d="${line}L${x(pts.length - 1)},${H - P}L${L},${H - P}Z"/><path class="ln" d="${line}"/>
    <text x="${L - 8}" y="${y(max) + 4}" text-anchor="end">${usd(max)}</text><text x="${L - 8}" y="${y(min) + 4}" text-anchor="end">${usd(min)}</text>
    <text x="${L}" y="${H - 6}">${first.t}</text><text x="${W - P}" y="${H - 6}" text-anchor="end">${last.t}</text></svg>
    <p class="help">${pts.length} sessions · ${usd(first.v)} → ${usd(last.v)} (${ch > 0 ? "+" : ""}${ch}%). Total-return NAV: already includes dividends and splits.</p>`;
}

// ---------- C3: calendar of corporate actions on the watchlist
function renderCalendar(main) {
  const mine = new Set(D.rows.map((r) => r.mc.token.toLowerCase()));
  const evs = D.upcoming.filter((e) => mine.has(String(e.contract_address).toLowerCase()));
  const byMonth = {};
  for (const e of evs) (byMonth[(e.expected_adjustment_date || "").slice(0, 7)] ??= []).push(e);
  const mname = (ym) => new Date(ym + "-01T00:00:00Z").toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  main.innerHTML = `<div class="head"><div><h1>Calendar</h1><p class="sub">Upcoming dividends, splits and multiplier changes on your stocks, next 90 days. <span class="tag live">LIVE</span></p></div><div class="actions"><button class="btn quiet" data-add>${I("plus")} Add stocks</button></div></div>
  ${D.eventsFailed ? `<section class="card mt16"><div class="empty"><b class="bad">Could not load corporate actions right now</b>Guard would hold and retry, not guess. <button class="btn" id="calRetry">Try again</button></div></section>` : evs.length ? Object.entries(byMonth).map(([ym, list]) => `<section class="card mt16"><header><h2>${esc(mname(ym))}</h2><span class="mono muted xs">${list.length} event${list.length > 1 ? "s" : ""}</span></header>
    <table class="cards"><thead><tr><th>Expected</th><th>Stock</th><th>Event</th><th class="num">Per share</th><th>Status</th><th>Evidence</th></tr></thead><tbody>
    ${list.map((e) => `<tr><td data-label="Expected" class="mono">${esc(e.expected_adjustment_date)}</td><td data-label="Stock"><a href="#/stock/${esc(e.ticker)}">${esc(e.ticker)}</a></td><td data-label="Event">${esc(e.event_type)}</td><td data-label="Per share" class="num">${e.per_share ? usd(e.per_share) : "—"}</td><td data-label="Status"><span class="state ${e.status === "predicted" ? "" : "unack"}" title="${esc(e.status_description || "")}">${esc(words(e.status))}</span></td><td data-label="Evidence">${safeUrl(e.sec_filing_url) ? `<a href="${esc(safeUrl(e.sec_filing_url))}" target="_blank" rel="noopener">SEC filing ↗</a>` : '<span class="muted">pattern-based</span>'}</td></tr>`).join("")}
    </tbody></table></section>`).join("") : `<section class="card mt16"><div class="empty"><b>Nothing scheduled on your stocks in the next 90 days</b>${D.upcoming.length} upcoming across all covered stocks.</div></section>`}
  <p class="foot">“predicted” = expected from the company's past pattern, not yet declared. Declared events link to their SEC filing. Dates are when the token is expected to adjust.</p>`;
  $$("[data-add]", main).forEach((b) => b.addEventListener("click", openAdd));
  $("#calRetry")?.addEventListener("click", () => location.reload());
}

// ---------- C1: alert delivery (webhook, Telegram, Discord, email)
function renderDelivery(main) {
  const ch = [
    ["telegram", "Telegram", "Alerts in a Telegram chat or group. You add the keldrin bot and pick the chat."],
    ["discord", "Discord", "Alerts in a Discord channel through a channel webhook or the keldrin bot."],
    ["email", "Email", "One email per alert, or only the daily digest."],
  ];
  const rows = [["14:05:41", "liquidity.changed", "TSLAc", "Webhook", "200", "212 ms"], ["14:05:42", "liquidity.changed", "TSLAc", "Telegram", "sent", "0.4 s"], ["13:40:22", "nav.stale", "NVDAc", "Webhook", "200", "188 ms"], ["11:20:09", "price.gap_back", "AAPLc", "Webhook", "503", "10.0 s"], ["11:21:10", "price.gap_back", "AAPLc", "Webhook", "200", "240 ms"]];
  main.innerHTML = `<div class="head"><div><h1>Alert delivery</h1><p class="sub">Where Guard sends alerts. Every channel gets the same alert with its evidence. <span class="tag ex">EXAMPLE</span> connections are not live yet.</p></div><div class="actions"><button class="btn primary" id="testE">Send test alert</button></div></div>
  <div class="dest mt16">
    <section class="card"><header><h2>Webhook</h2><span class="tag ex">SAMPLE</span></header><div class="body"><div class="mono wrap">${ENDPOINT}</div><p class="help">Signed POST requests. Verify the <span class="mono">keldrin-signature</span> header and reject anything older than 5 minutes. Secret <span class="mono">whsec_••••3f9a</span>.</p><div class="actions mt8"><button class="btn quiet" id="rot">Rotate secret</button><button class="btn quiet" id="addE">Add endpoint</button></div></div></section>
    ${ch.map(([k, t, d]) => `<section class="card"><header><h2>${t}</h2>${S.dest[k] ? '<span class="tag ex">CONNECTED · EXAMPLE</span>' : '<span class="tag ex">EXAMPLE</span>'}</header><div class="body"><p class="help nm">${d}</p><div class="actions mt8"><button class="btn ${S.dest[k] ? "quiet" : "primary"}" data-dest="${k}">${S.dest[k] ? "Disconnect" : "Connect " + t}</button></div></div></section>`).join("")}
  </div>
  <div class="stack mt12">
    <section class="card"><header><h2>Recent deliveries <span class="tag ex">SAMPLE</span></h2></header><table class="cards"><thead><tr><th>Sent (UTC)</th><th>Event</th><th>Stock</th><th>Channel</th><th class="num">Status</th><th class="num">Time</th><th></th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td data-label="Sent">${r[0]}</td><td data-label="Event" class="mono">${r[1]}</td><td data-label="Stock">${r[2]}</td><td data-label="Channel">${r[3]}</td><td data-label="Status" class="num ${r[4] === "503" ? "bad" : "ok"}">${r[4]}</td><td data-label="Time" class="num">${r[5]}</td><td><button class="btn quiet" data-resend>Resend</button></td></tr>`).join("")}
    </tbody></table></section>
    <section class="card"><header><h2>Retries</h2></header><div class="body help nm">Webhook: any 2xx within 10 s counts as delivered. Otherwise retried after 1 m, 5 m, 15 m, 1 h, 3 h, 6 h and 12 h, then marked failed; you can resend it. Telegram and Discord follow their own rate limits; failures show here.</div></section>
  </div>`;
  $("#testE").addEventListener("click", () => toast("SAMPLE: guard.test alert sent to every connected channel"));
  $("#rot").addEventListener("click", () => toast("SAMPLE: new secret created; the old one works for 24 hours"));
  $("#addE").addEventListener("click", () => toast("In the beta: add an https endpoint; the secret is shown once"));
  $$("[data-dest]", main).forEach((b) => b.addEventListener("click", () => { const k = b.dataset.dest; S.dest[k] = !S.dest[k]; save(); toast(S.dest[k] ? `EXAMPLE: ${k} marked connected in this preview only` : `${k} disconnected`); route(); }));
  $$("[data-resend]", main).forEach((b) => b.addEventListener("click", () => toast("SAMPLE: delivery re-queued")));
}

// ---------- rules + C2 digest
const METRICS = { "2% depth (main pool)": { ops: ["falls by", "rises by"], unit: "%", def: "30" }, "NAV vs DEX gap": { ops: ["goes above"], unit: "%", def: "2" }, "NAV freshness": { ops: ["stops updating when it should"], unit: "", def: "" }, "Corporate action": { ops: ["is announced or changes", "is applied onchain"], unit: "", def: "" }, "Issuance": { ops: ["changes"], unit: "", def: "" } };
const CHANNELS = ["Webhook", "Telegram", "Discord", "Email"];
function digestText() {
  const mine = new Set(D.rows.map((r) => r.mc.token.toLowerCase()));
  const in7 = new Date(Date.now() + (S.digest === "weekly" ? 30 : 7) * 864e5).toISOString().slice(0, 10);
  const soon = D.upcoming.filter((e) => mine.has(String(e.contract_address).toLowerCase()) && e.expected_adjustment_date <= in7);
  const needs = D.rows.filter((r) => stockState(r).review);
  const noNav = D.rows.filter((r) => !r.mc.nav && !r.failed).length;
  const failedN = D.rows.filter((r) => r.failed).length;
  const liveUnread = D.events.filter((e) => !e.example && stateOf(e) === "unread").length;
  return [`keldrin Guard · ${S.digest} digest · ${new Date().toISOString().slice(0, 10)}`, "",
    `Watching ${D.rows.length} stocks. ${needs.length ? "Needs a look: " + needs.map((r) => `${r.sym} (${stockState(r).review})`).join(", ") + "." : D.rows.some((r) => r.failed) ? "Could not check every stock right now." : "Nothing needs a look right now."}`,
    D.eventsFailed ? "Corporate actions could not be loaded right now." : soon.length ? `Coming up (${S.digest === "weekly" ? "30" : "7"} days): ` + soon.map((e) => `${e.ticker} ${e.event_type} ${usd(e.per_share)} on ${e.expected_adjustment_date} (${words(e.status)})`).join("; ") + "." : `No corporate actions on your stocks in the next ${S.digest === "weekly" ? "30" : "7"} days.`,
    `Unread live alerts: ${liveUnread}.${failedN ? ` Market data for ${failedN} stock${failedN > 1 ? "s" : ""} could not be loaded.` : ""}${noNav ? ` ${noNav} of your stocks have no NAV feed, so NAV and gap alerts are off for them.` : ""}`, "", NOTE].join("\n");
}
function renderRules(main) {
  const stocks = ["Any watched stock", ...D.rows.map((r) => r.sym)];
  const sentence = (r) => `When <b>${esc(r.stock)}</b> · <b>${esc(r.metric)}</b> ${esc(r.op)}${r.value ? ` <b>${esc(r.value)}${esc(r.unit)}</b>` : ""} → send to <b>${esc(r.to)}</b>`;
  main.innerHTML = `<div class="head"><div><h1>Alert rules</h1><p class="sub">Each rule reads as a sentence. The same rules can be set through the API as JSON.</p></div></div>
  <section class="card mt16"><header><h2>New rule</h2></header><form class="body" id="rf">
    <div class="sentence"><span>When</span>
      <div class="field"><label for="rs">Stock</label><select id="rs">${stocks.map((s) => `<option>${esc(s)}</option>`).join("")}</select></div>
      <div class="field"><label for="rm">Measure</label><select id="rm">${Object.keys(METRICS).map((m) => `<option>${esc(m)}</option>`).join("")}</select></div>
      <div class="field"><label for="ro">Condition</label><select id="ro"></select></div>
      <div class="field" id="rvw"><label for="rv">Amount (<span id="ru"></span>)</label><input id="rv" inputmode="decimal" aria-describedby="rvh"></div>
      <span>→ send to</span>
      <div class="field"><label for="rt">Channel</label><select id="rt">${CHANNELS.map((c) => `<option>${c}</option>`).join("")}</select></div>
      <button class="btn primary" type="submit">Add rule</button></div>
    <p class="help" id="rvh">Guard checks every 5 minutes. A rule never fires on data keldrin cannot verify; it waits instead.</p>
    <p class="help bad" id="rerr" role="alert" hidden></p>
    <pre id="rjson" class="mt8"></pre></form></section>
  <section class="card mt12"><header><h2>Active rules</h2><span class="mono muted xs">${S.rules.length}</span></header><div>${S.rules.length ? S.rules.map((r) => `<div class="rule"><span class="s">${sentence(r)}</span><button class="btn quiet" data-del="${esc(r.id)}" aria-label="Delete rule: ${esc(r.metric)} ${esc(r.op)}">Delete</button></div>`).join("") : '<div class="empty"><b>No rules</b>Add one above. Without rules Guard uses safe defaults.</div>'}</div></section>
  <section class="card mt12"><header><h2>Digest <span class="tag live">LIVE PREVIEW</span></h2><div class="seg" role="radiogroup" aria-label="Digest frequency">${["off", "daily", "weekly"].map((f) => `<button role="radio" aria-checked="${S.digest === f}" data-dg="${f}">${f[0].toUpperCase() + f.slice(1)}</button>`).join("")}</div></header>
    <div class="body">${S.digest === "off" ? '<p class="muted">No digest. Alerts still arrive one by one.</p>' : `<p class="help nm">A short summary of your stocks, to be sent to <b>Telegram</b> and <b>email</b> at 13:00 UTC${S.digest === "weekly" ? " on Mondays" : ""} once Guard is live. Built from live keldrin data, like this:</p><pre class="digest mt8">${esc(digestText())}</pre>`}</div></section>`;
  const sync = () => {
    const m = METRICS[$("#rm").value];
    $("#ro").innerHTML = m.ops.map((o) => `<option>${esc(o)}</option>`).join("");
    $("#rvw").hidden = !m.unit; $("#ru").textContent = m.unit; if (!$("#rv").value || !m.unit) $("#rv").value = m.def;
    preview();
  };
  const preview = () => { const m = METRICS[$("#rm").value]; $("#rjson").textContent = JSON.stringify({ stock: $("#rs").value === "Any watched stock" ? "*" : $("#rs").value, measure: $("#rm").value, condition: $("#ro").value, ...(m.unit ? { amount: Number($("#rv").value), unit: m.unit } : {}), channel: $("#rt").value.toLowerCase() }, null, 2); };
  $("#rm").addEventListener("change", sync); ["#rs", "#ro", "#rv", "#rt"].forEach((s) => $(s).addEventListener("input", preview)); sync();
  $("#rf").addEventListener("submit", (ev) => {
    ev.preventDefault(); const m = METRICS[$("#rm").value]; const v = $("#rv").value.trim(); const err = $("#rerr");
    if (m.unit && !(Number(v) > 0 && Number(v) <= 100)) { err.hidden = false; err.textContent = "Enter an amount between 0 and 100."; $("#rv").setAttribute("aria-invalid", "true"); $("#rv").focus(); return; }
    S.rules.push({ id: "r" + Date.now(), stock: $("#rs").value, metric: $("#rm").value, op: $("#ro").value, value: m.unit ? v : "", unit: m.unit, to: $("#rt").value }); save(); toast("Rule added (saved in this browser only)"); route();
  });
  $$("[data-del]", main).forEach((b) => b.addEventListener("click", () => { S.rules = S.rules.filter((r) => r.id !== b.dataset.del); save(); toast("Rule deleted"); route(); }));
  $$("[data-dg]", main).forEach((b) => b.addEventListener("click", () => { S.digest = b.dataset.dg; save(); route(); }));
}

// ---------- keys, shortcuts, profile, accounts, sign-in preview
function renderKeys(main) {
  main.innerHTML = `<div class="head"><div><h1>API keys</h1><p class="sub">Keys are shown once when created and stored only as a hash. Use them on your server, never in a browser or app.</p></div><div class="actions"><button class="btn primary" id="newK">Create key</button></div></div>
  <section class="card mt16"><table class="cards"><thead><tr><th>Name</th><th>Key</th><th>Created</th><th>Last used</th><th></th></tr></thead><tbody>
  <tr><td data-label="Name">Production server</td><td data-label="Key" class="mono">kg_live_3f9a••••</td><td data-label="Created">example</td><td data-label="Last used">2 min ago</td><td><button class="btn quiet" data-rev>Revoke</button></td></tr>
  <tr><td data-label="Name">Local testing</td><td data-label="Key" class="mono">kg_test_81c2••••</td><td data-label="Created">example</td><td data-label="Last used">yesterday</td><td><button class="btn quiet" data-rev>Revoke</button></td></tr>
  </tbody></table></section><p class="foot"><span class="tag ex">SAMPLE</span> rows. keldrin's existing keyless API, MCP and CLI stay keyless; only Guard needs a key.</p>`;
  $("#newK").addEventListener("click", () => toast("In the beta: the full key is shown once here, then never again"));
  $$("[data-rev]", main).forEach((b) => b.addEventListener("click", () => toast("SAMPLE: key revoked")));
}
function renderShortcuts(main) {
  main.innerHTML = `<h1>Keyboard shortcuts</h1><section class="card keys mt16"><table><tbody>
  ${[["⌘K or Ctrl K", "Jump to a stock"], ["A", "Add stocks"], ["[", "Close or open the side panel"], ["/", "Search alerts"], ["J / K", "Next / previous alert"], ["Enter", "Open the selected alert"], ["E", "Acknowledge the selected alert"], ["X", "Select the alert for bulk actions"], ["G then I", "Go to the inbox"], ["?", "This page"], ["Esc", "Close a dialog or menu"]].map(([k, v]) => `<tr><td><kbd>${k}</kbd></td><td>${v}</td></tr>`).join("")}
  </tbody></table></section>`;
}
function renderProfile(main) {
  const p = S.profile;
  main.innerHTML = `<div class="head"><div><h1>Profile</h1><p class="sub">Saved in this browser only for now. With accounts, your profile comes from your sign-in (Google or X, through Privy).</p></div></div>
  <section class="card mt16 narrow"><form class="body form" id="pf">
    <div class="prow"><span class="avatar lg" aria-hidden="true">${esc(initials(p.name))}</span><div><b>${esc(p.name)}</b><div class="muted">${esc(p.workspace)}</div></div></div>
    <div class="field"><label for="pn">Name</label><input id="pn" value="${esc(p.name)}" maxlength="60" required></div>
    <div class="field"><label for="pw">Workspace</label><input id="pw" value="${esc(p.workspace)}" maxlength="60" required></div>
    <div class="field"><label for="pe">Email for alerts and the digest</label><input id="pe" type="email" value="${esc(p.email)}" maxlength="120" placeholder="you@company.com"></div>
    <div class="actions"><button class="btn primary" type="submit">Save</button><a class="btn quiet" href="#/accounts">Connected accounts</a></div>
  </form></section>`;
  $("#pf").addEventListener("submit", (e) => { e.preventDefault(); S.profile = { name: $("#pn").value.trim() || "Pilot user", workspace: $("#pw").value.trim() || "Pilot workspace", email: $("#pe").value.trim() }; save(); renderSide(); toast("Profile saved (this browser only)"); route(); });
}
function renderAccounts(main) {
  const acc = [
    ["google", "Google", "Sign in with your Google account.", "Sign-in"],
    ["x", "X", "Sign in with X and show your handle on your profile.", "Sign-in"],
    ["telegram", "Telegram", "Link your Telegram so Guard can send alerts and the digest to you.", "Alerts"],
    ["discord", "Discord", "Link Discord so Guard can post alerts to your server's channel.", "Alerts"],
  ];
  main.innerHTML = `<div class="head"><div><h1>Connected accounts</h1><p class="sub">Sign-in uses Privy (Google or X). Telegram and Discord are where alerts can go. <span class="tag ex">EXAMPLE</span> nothing connects yet in this preview.</p></div></div>
  <section class="card mt16 narrow">${acc.map(([k, t, d, use]) => `<div class="rule"><div class="acc"><span class="logo ${k}" aria-hidden="true">${t[0]}</span><div><b>${t}</b> <span class="mono muted xs">${use}</span><div class="help nm">${d}</div></div></div><button class="btn ${S.dest[k] ? "quiet" : ""}" data-acc="${k}">${S.dest[k] ? "Disconnect" : "Connect"}</button></div>`).join("")}</section>
  <p class="foot">When accounts go live, connecting happens in a Privy window; keldrin never sees your password.</p>`;
  $$("[data-acc]", main).forEach((b) => b.addEventListener("click", () => { const k = b.dataset.acc; S.dest[k] = !S.dest[k]; save(); toast(S.dest[k] ? `EXAMPLE: ${k} marked connected in this preview only` : `${k} disconnected`); route(); }));
}
function renderSignin(main) {
  main.innerHTML = `<div class="crumbs"><a href="#/accounts">Connected accounts</a> / Sign-in screen</div>
  <div class="head"><div><h1>Sign-in screen <span class="tag ex">EXAMPLE</span></h1><p class="sub">How sign-up will look once accounts are live. Buttons do nothing in this preview.</p></div></div>
  <div class="signin mt16"><div class="sbox">
    <div class="brand"><svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M3 4h26l-5 24H8L3 4zm11 6v12h4V10h-4z"/></svg>keldrin <small>GUARD</small></div>
    <h2>Sign in to keldrin</h2><p class="help nm">Watch your tokenized stocks and get alerts with evidence.</p>
    <button class="btn wide" data-demo><span class="logo google" aria-hidden="true">G</span>Continue with Google</button>
    <button class="btn wide" data-demo><span class="logo x" aria-hidden="true">X</span>Continue with X</button>
    <p class="help xs">Sign-in by Privy. By continuing you accept keldrin's terms and privacy policy.</p>
  </div></div>`;
  $$("[data-demo]", main).forEach((b) => b.addEventListener("click", () => toast("EXAMPLE: Privy sign-in comes with accounts in the Guard build")));
}

// ---------- add stocks dialog (A4: add in one click, wherever you are)
let addSel = new Set();
function openAdd() {
  addSel = new Set();
  const d = $("#addDlg"); $("#addq").value = ""; drawAdd(); d.showModal(); $("#addq").focus();
}
function guardCan(a) {
  const c = a.capabilities || {};
  const on = [c.corporate_actions !== false && "corporate actions", c.market_context && "NAV", c.market_context && c.dex_price_usable && "gap", c.dex_pools_verified && "liquidity", "issuance"].filter(Boolean);
  return on.join(" · ");
}
function drawAdd() {
  const q = $("#addq").value.trim().toLowerCase();
  const watching = new Set(S.watch.map((s) => s.toLowerCase()));
  const lvl = { full: 0, market: 1, identity: 2 };
  const list = D.assets.filter((a) => !q || a.symbol.toLowerCase().includes(q) || String(a.name || "").toLowerCase().includes(q))
    .sort((a, b) => (lvl[a.coverage_level] ?? 3) - (lvl[b.coverage_level] ?? 3) || a.symbol.localeCompare(b.symbol)).slice(0, 40);
  $("#addl").innerHTML = list.length ? list.map((a) => { const w = watching.has(a.symbol.toLowerCase()); return `<li><label class="arow ${w ? "on" : ""}"><input type="checkbox" value="${esc(a.symbol)}" ${w ? "checked disabled" : addSel.has(a.symbol) ? "checked" : ""}><span class="asym">${esc(a.symbol)}</span><span class="aname">${esc(a.name || "")}</span><span class="cl ${esc(a.coverage_level)}">${esc(a.coverage_level)}</span><span class="acan">${w ? "watching" : esc(guardCan(a))}</span></label></li>`; }).join("") : '<li class="empty">No tokenized stock in keldrin matches.</li>';
  $$("#addl input:not([disabled])").forEach((c) => c.addEventListener("change", () => { c.checked ? addSel.add(c.value) : addSel.delete(c.value); syncAdd(); }));
  syncAdd();
}
function syncAdd() { const n = addSel.size; const b = $("#addGo"); b.disabled = !n; b.textContent = n ? `Add ${n} stock${n > 1 ? "s" : ""}` : "Add stocks"; }
async function addStocks(syms) {
  const fresh = syms.filter((s) => !S.watch.some((w) => w.toLowerCase() === s.toLowerCase()));
  S.watch.push(...fresh); save();
  D.rows.push(...(await loadRows(fresh)));
  D.events = buildEvents(); renderSide();
  toast(`${fresh.length} stock${fresh.length > 1 ? "s" : ""} added: ${fresh.join(", ")}`);
}
$("#addq").addEventListener("input", drawAdd);
$("#addGo").addEventListener("click", async () => { const syms = [...addSel]; $("#addGo").disabled = true; $("#addGo").textContent = "Adding…"; await addStocks(syms); $("#addDlg").close(); route(); $("#main [data-add]")?.focus(); });
$("#addX").addEventListener("click", () => $("#addDlg").close());

// ---------- command palette
let palItems = [], palCur = 0;
function openPalette() { const d = $("#pal"); $("#palq").value = ""; palCur = 0; drawPal(); d.showModal(); $("#palq").focus(); }
function drawPal() {
  const q = $("#palq").value.trim().toLowerCase();
  palItems = D.rows.filter((r) => r.sym.toLowerCase().includes(q)).map((r) => ({ sym: r.sym, note: r.failed ? "could not load" : stockState(r).review || (r.mc.nav ? "watching" : "no NAV feed") }));
  palCur = Math.min(palCur, Math.max(0, palItems.length - 1));
  $("#pall").innerHTML = palItems.length ? palItems.map((p, i) => `<li><button role="option" aria-selected="${i === palCur}" data-sym="${esc(p.sym)}"><b>${esc(p.sym)}</b><span class="muted">${esc(p.note)}</span></button></li>`).join("") : `<li class="empty">Not on your watchlist. <button class="btn quiet" id="palAdd">Add a stock</button></li>`;
  $$("#pall button[data-sym]").forEach((b) => b.addEventListener("click", () => goStock(b.dataset.sym)));
  $("#palAdd")?.addEventListener("click", () => { $("#pal").close(); openAdd(); });
}
function goStock(sym) { $("#pal").close(); location.hash = "#/stock/" + sym; }
$("#palq").addEventListener("input", () => { palCur = 0; drawPal(); });
$("#palq").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { palCur = Math.min(palCur + 1, palItems.length - 1); drawPal(); e.preventDefault(); }
  if (e.key === "ArrowUp") { palCur = Math.max(palCur - 1, 0); drawPal(); e.preventDefault(); }
  if (e.key === "Enter" && palItems[palCur]) goStock(palItems[palCur].sym);
});

// ---------- keyboard
let gPressed = false;
function updateUnread() { const u = $("#unread"); if (u) u.textContent = unread() || ""; }
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openPalette(); return; }
  if (e.key === "Escape") { const m = $("#pmenu"); if (m && !m.hidden) { m.hidden = true; $("#pbtn").focus(); return; } if ($("#side").classList.contains("open")) { setDrawer(false); $("#menu").focus(); return; } }
  const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName) || $("#pal").open || $("#addDlg").open || $("#pmenu")?.hidden === false;
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === "?") { location.hash = "#/shortcuts"; return; }
  if (e.key === "[") { toggleSide(); return; }
  if (e.key === "a") { e.preventDefault(); openAdd(); return; }
  if (e.key === "g") { gPressed = true; setTimeout(() => (gPressed = false), 800); return; }
  if (gPressed && e.key === "i") { location.hash = "#/inbox"; return; }
  if (!location.hash.startsWith("#/inbox") && location.hash !== "") return;
  const items = filtered();
  if (e.key === "/") { e.preventDefault(); $("#q")?.focus(); return; }
  if (!items.length) return;
  if (e.key === "j" || e.key === "k") { UI.cur = Math.max(0, Math.min(items.length - 1, UI.cur + (e.key === "j" ? 1 : -1))); drawList(); $(".row.cur")?.scrollIntoView({ block: "nearest" }); }
  if (e.key === "Enter" && !document.activeElement?.closest("button,a,summary,label,[role=tab]")) location.hash = "#/alert/" + items[UI.cur].id;
  if (e.key === "e") { S.ack[items[UI.cur].id] = true; save(); updateUnread(); toast("Acknowledged"); renderInbox($("#main")); }
  if (e.key === "x") { const id = items[UI.cur].id; UI.sel.has(id) ? UI.sel.delete(id) : UI.sel.add(id); drawList(); }
});

// ---------- router
function skeleton(main) { main.innerHTML = `<h1>Loading…</h1><div class="tiles">${"<div class='tile'><div class='sk'></div><div class='sk'></div></div>".repeat(4)}</div><div class="card mt12 pad16">${"<div class='sk'></div>".repeat(6)}</div>`; }
function route() {
  const main = $("#main");
  const [, view = "inbox", arg] = (location.hash || "#/inbox").split("/");
  markNav(); setDrawer(false); updateUnread();
  if (!D.loaded) return skeleton(main);
  if (D.failed && view !== "shortcuts") { main.innerHTML = `<div class="card mt16"><div class="empty"><b>keldrin's data is unreachable right now</b>Guard would send a source.degraded alert and hold every other alert rather than guess. <button class="btn" id="retry">Try again</button></div></div>`; $("#retry").addEventListener("click", () => location.reload()); return; }
  const views = { inbox: renderInbox, stocks: renderStocks, stock: (m) => { let s = ""; try { s = decodeURIComponent(arg || ""); } catch { s = arg || ""; } renderStock(m, s); }, alert: (m) => renderAlert(m, arg), calendar: renderCalendar, delivery: renderDelivery, webhooks: renderDelivery, rules: renderRules, keys: renderKeys, shortcuts: renderShortcuts, profile: renderProfile, accounts: renderAccounts, signin: renderSignin };
  (views[view] || renderInbox)(main);
  document.title = `${view[0].toUpperCase() + view.slice(1)} · keldrin Guard (preview)`;
}
let lastView = "";
window.addEventListener("hashchange", () => { const v = location.hash.split("/")[1]; route(); if (v !== lastView) { $("#main").focus({ preventScroll: true }); window.scrollTo(0, 0); } lastView = v; });
renderSide();
route();
load().then(() => { renderSide(); route(); document.body.dataset.ready = "1"; });

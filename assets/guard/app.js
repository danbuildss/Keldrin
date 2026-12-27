// keldrin Guard dashboard, design preview v2. Plain JS, no dependencies. Live values come from keldrin's public read-only
// API; anything Guard has not produced yet is marked EXAMPLE or SAMPLE. User actions (acknowledge, resolve, mute, rules)
// are kept in this browser only (localStorage) because no Guard backend exists yet.
"use strict";
const API = ""; // same origin (the site CSP allows connect-src self only)
const WATCH = ["NVDAc", "TSLAc", "AAPLc", "MSFTc", "AMZNc", "GOOGLc", "METAc", "KOc", "ORCLc", "GILDc", "AMDc", "PLTRc"];
const NOTE = "Facts with provenance from keldrin's verified records. Not investment advice or a trading signal.";
const ENDPOINT = "https://hooks.example.com/keldrin";
const GROUPS = { corporate_action: "Corporate actions", nav: "NAV freshness", price: "NAV vs DEX gap", liquidity: "Liquidity", issuance: "Issuance", source: "keldrin sources" };

// ---------- helpers
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const usd = (n, d = 2) => (n == null || n === "" ? "—" : "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
const age = (s) => (s == null ? "—" : s < 3600 ? Math.max(1, Math.round(s / 60)) + " min" : s < 172800 ? Math.round(s / 3600) + " h" : Math.round(s / 86400) + " days");
const group = (type) => type.split(".")[0];
const cache = new Map();
async function get(path) {
  if (cache.has(path)) return cache.get(path);
  const p = fetch(API + path).then((r) => (r.ok ? r.json() : null)).then((j) => (j ? j.data ?? j : null)).catch(() => null);
  cache.set(path, p);
  return p;
}
function toast(msg) {
  $(".toast")?.remove();
  const t = document.createElement("div");
  t.className = "toast"; t.setAttribute("role", "status"); t.textContent = msg;
  document.body.append(t); setTimeout(() => t.remove(), 2600);
}
const tagFor = (e) => (e.example ? '<span class="tag ex">EXAMPLE</span>' : '<span class="tag live">LIVE</span>');
const sev = (s) => `<span class="sev ${esc(s)}">${{ review: "Review", info: "Info", resolved: "Resolved" }[s] || esc(s)}</span>`;

// ---------- browser-only state
const STORE_KEY = "keldrin-guard-preview-v2";
const S = Object.assign({ ack: {}, resolved: {}, muted: {}, rules: null }, JSON.parse(localStorage.getItem(STORE_KEY) || "{}"));
if (!S.rules) S.rules = [
  { id: "r1", stock: "Any watched stock", metric: "2% depth (main pool)", op: "falls by", value: "30", unit: "%", to: ENDPOINT },
  { id: "r2", stock: "Any watched stock", metric: "NAV vs DEX gap", op: "goes above", value: "2", unit: "%", to: ENDPOINT },
  { id: "r3", stock: "Any watched stock", metric: "Corporate action", op: "is announced or changes", value: "", unit: "", to: ENDPOINT },
];
const save = () => localStorage.setItem(STORE_KEY, JSON.stringify(S));
const stateOf = (e) => (S.resolved[e.id] ? "resolved" : S.ack[e.id] ? "acknowledged" : "unread");

// ---------- data
const D = { rows: [], upcoming: [], status: null, events: [], failed: false, loaded: false };
async function load() {
  const [mcs, upcoming, status] = await Promise.all([Promise.all(WATCH.map((s) => get(`/v1/assets/${s}/market-context`))), get("/v1/events?within_days=30"), get("/v1/status/history?limit=1")]);
  D.rows = WATCH.map((s, i) => ({ sym: s, mc: mcs[i] })).filter((r) => r.mc && r.mc.token);
  D.failed = D.rows.length === 0;
  D.upcoming = (Array.isArray(upcoming) ? upcoming : []).sort((a, b) => (a.expected_adjustment_date || "").localeCompare(b.expected_adjustment_date || ""));
  D.status = status;
  D.events = buildEvents();
  D.loaded = true;
}
function stockState(mc) {
  const d = mc.dex || {}, st = mc.staleness || {};
  const hasNav = !!mc.nav, hasPool = !d.unavailable_reason && d.depth_2pct_usd != null;
  const stale = st.state === "unexpectedly_stale" || st.extended?.state === "unexpectedly_stale";
  const gapOver = hasNav && hasPool && d.nav_premium_pct != null && !d.gap_reflects_market_closure && Math.abs(d.nav_premium_pct) > 2;
  const thin = d.thin_market === true;
  const review = stale ? "NAV not updating" : gapOver ? "gap above 2%" : thin ? "thin market" : null;
  const cov = [
    { k: "CA", name: "Corporate actions", on: true },
    { k: "NAV", name: "NAV freshness", on: hasNav, why: "no Chainlink NAV feed for this stock in keldrin" },
    { k: "GAP", name: "NAV vs DEX gap", on: hasNav && hasPool, why: !hasNav ? "needs a NAV feed" : "needs a verified pool" },
    { k: "LIQ", name: "Liquidity", on: true },
    { k: "ISS", name: "Issuance", on: true },
  ];
  return { hasNav, hasPool, review, cov };
}
function buildEvents() {
  const now = new Date().toISOString();
  const watched = new Map(D.rows.map((r) => [r.mc.token.toLowerCase(), r]));
  const live = D.upcoming.filter((e) => watched.has(String(e.contract_address).toLowerCase())).slice(0, 4).map((e) => ({
    id: "gev_" + [...String(e.event_id)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(8, "0"),
    type: "corporate_action.upcoming", severity: "info", sym: e.ticker, contract: e.contract_address, when: "now", iso: now,
    title: `${e.event_type} of ${usd(e.per_share)} per share expected ${e.expected_adjustment_date}`,
    desc: e.status_description || "", reason: "corporate_action_new",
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
function updateUnread() { $("#unread").textContent = D.events.filter((e) => stateOf(e) === "unread").length || ""; }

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
    if (UI.tab === "unread" && st !== "unread") return false;
    if (UI.tab === "acknowledged" && st !== "acknowledged") return false;
    if (UI.tab === "resolved" && st !== "resolved") return false;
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
  const review = D.rows.filter((r) => stockState(r.mc).review).length;
  const mine = D.upcoming.filter((e) => D.rows.some((r) => r.mc.token.toLowerCase() === String(e.contract_address).toLowerCase()));
  const syms = [...new Set(D.events.map((e) => e.sym))];
  main.innerHTML = `
  <div class="head"><div><h1>Inbox</h1><p class="sub">Watchlist “Core holdings” · ${D.rows.length} stocks · checked every 5 minutes · alerts usually within 5–10 minutes, not real-time</p></div>
    <div class="actions"><a class="btn quiet" href="#/stocks">Add stocks</a><a class="btn primary" href="#/webhooks">Send test webhook</a></div></div>
  <div class="tiles">
    <div class="tile"><div class="k">Unread alerts</div><div class="v blue">${counts.unread}</div><div class="n">${counts.acknowledged} acknowledged · ${counts.resolved} resolved</div></div>
    <div class="tile"><div class="k">Stocks needing a look <span class="tag live">LIVE</span></div><div class="v ${review ? "review" : ""}">${review}</div><div class="n">${review ? esc(D.rows.filter((r) => stockState(r.mc).review).map((r) => r.sym).join(", ")) : "none right now"}</div></div>
    <div class="tile"><div class="k">Corporate actions · 30 days <span class="tag live">LIVE</span></div><div class="v">${mine.length}</div><div class="n">on this watchlist · ${D.upcoming.length} across all covered stocks</div></div>
    <div class="tile"><div class="k">Webhook delivery · 24h <span class="tag ex">SAMPLE</span></div><div class="v">99.6%</div><div class="n">p95 41 s after detection · 0 failing</div></div>
  </div>
  <div class="inbox">
    <details class="facets" ${matchMedia("(min-width:1101px)").matches ? "open" : ""}><summary>Filters <span class="mono muted" id="fcount"></span></summary><div class="fs">
      <fieldset><legend>Alert type</legend>${Object.entries(GROUPS).map(([k, v]) => `<label><input type="checkbox" data-f="groups" value="${k}" ${UI.groups.has(k) ? "checked" : ""}>${v}</label>`).join("")}</fieldset>
      <fieldset><legend>Severity</legend>${["review", "info", "resolved"].map((k) => `<label><input type="checkbox" data-f="sevs" value="${k}" ${UI.sevs.has(k) ? "checked" : ""}>${sev(k)}</label>`).join("")}</fieldset>
      <fieldset><legend>Stock</legend>${syms.map((k) => `<label><input type="checkbox" data-f="stocks" value="${esc(k)}" ${UI.stocks.has(k) ? "checked" : ""}>${esc(k)}</label>`).join("")}</fieldset>
    </div></details>
    <section class="card" aria-label="Alerts">
      <div class="tabs" role="tablist" aria-label="Alert state">${["unread", "acknowledged", "resolved", "all"].map((t) => `<button role="tab" data-tab="${t}" aria-selected="${UI.tab === t}">${t[0].toUpperCase() + t.slice(1)}<span class="c">${counts[t]}</span></button>`).join("")}</div>
      <div class="toolbar">
        <label class="search"><span class="sr">Search alerts</span><input id="q" type="search" value="${esc(UI.q)}" placeholder="Search, or type:nav stock:TSLAc severity:review" autocomplete="off"></label>
        <button class="btn" id="ackSel" disabled>Acknowledge selected</button>
        <button class="btn quiet" id="resSel" disabled>Resolve</button>
      </div>
      <div class="views" role="group" aria-label="Saved views"><span class="lbl">Saved views</span>
        <button class="chip" data-view="review" aria-pressed="${UI.view === "review"}">Needs review</button>
        <button class="chip" data-view="ca" aria-pressed="${UI.view === "ca"}">Corporate actions</button>
        <button class="chip" data-view="sources" aria-pressed="${UI.view === "sources"}">Source health</button>
      </div>
      <ul class="list" id="list"></ul>
    </section>
  </div>
  <p class="foot">${esc(NOTE)} Shortcuts: J / K to move, E to acknowledge, Enter to open, ⌘K to jump to a stock, ? for all.</p>`;
  drawList();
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
}
function drawList() {
  const list = $("#list"); if (!list) return;
  const items = filtered();
  UI.cur = Math.min(UI.cur, Math.max(0, items.length - 1));
  const n = UI.groups.size + UI.sevs.size + UI.stocks.size; const fc = $("#fcount"); if (fc) fc.textContent = n ? `${n} on` : "";
  if (!items.length) {
    list.innerHTML = `<li class="empty">${UI.tab === "unread" && !UI.q && !n ? "<b>All caught up</b>Nothing unread. New alerts appear here and go to your webhook at the same time." : "<b>No alerts match</b>Try another tab, clear the filters, or change the search."}</li>`;
  } else {
    list.innerHTML = items.map((e, i) => { const st = stateOf(e); return `
    <li class="row ${i === UI.cur ? "cur" : ""} ${st !== "unread" ? "read" : ""}" data-id="${e.id}">
      <input type="checkbox" aria-label="Select alert: ${esc(e.sym)} ${esc(e.title)}" ${UI.sel.has(e.id) ? "checked" : ""}>
      <div><div class="meta">${sev(e.severity)}<span>${esc(e.type)}</span>${tagFor(e)}${st !== "unread" ? `<span class="state">${st}</span>` : ""}</div>
        <div class="title"><a href="#/alert/${e.id}">${esc(e.sym)} · ${esc(e.title)}</a></div><div class="desc">${esc(e.desc)}</div></div>
      <div class="when">${esc(e.when)}${st === "unread" ? '<span class="unread" aria-label="unread"></span>' : ""}</div>
    </li>`; }).join("");
  }
  $$(".row input", list).forEach((c) => c.addEventListener("change", () => { const id = c.closest(".row").dataset.id; c.checked ? UI.sel.add(id) : UI.sel.delete(id); syncBulk(); }));
  syncBulk();
}
function syncBulk() { const n = UI.sel.size; const a = $("#ackSel"), r = $("#resSel"); if (a) { a.disabled = !n; a.textContent = n ? `Acknowledge ${n}` : "Acknowledge selected"; } if (r) r.disabled = !n; }
function bulk(kind) { for (const id of UI.sel) S[kind][id] = true; const n = UI.sel.size; UI.sel.clear(); save(); updateUnread(); toast(`${n} alert${n > 1 ? "s" : ""} ${kind === "ack" ? "acknowledged" : "resolved"}`); route(); }

// ---------- alert detail
function renderAlert(main, id) {
  const e = findEvent(id);
  if (!e) { main.innerHTML = `<div class="empty"><b>Alert not found</b><a href="#/inbox">Back to the inbox</a></div>`; return; }
  if (!S.ack[e.id] && !S.resolved[e.id]) { S.ack[e.id] = true; save(); updateUnread(); }
  const st = stateOf(e);
  const attempts = e.example ? `<table class="cards"><thead><tr><th>Attempt</th><th>Sent (UTC)</th><th>Endpoint</th><th class="num">Status</th><th class="num">Time</th><th></th></tr></thead><tbody>
      <tr><td data-label="Attempt">1</td><td data-label="Sent">${esc(e.when)}</td><td data-label="Endpoint" class="mono">${ENDPOINT}</td><td data-label="Status" class="num ok">200 OK</td><td data-label="Time" class="num">212 ms</td><td><button class="btn quiet" data-resend>Resend</button></td></tr></tbody></table>
      <p class="help" style="padding:0 var(--s4) var(--s3)"><span class="tag ex">SAMPLE</span> Signed with <span class="mono">keldrin-signature: v1=…</span>; retried for up to 24 hours on failure.</p>`
    : `<div class="body">Not sent: Guard is not live yet. When it is, this alert goes to your endpoints signed, and is retried for up to 24 hours. <span class="tag live">LIVE DATA</span></div>`;
  main.innerHTML = `
  <div class="crumbs"><a href="#/inbox">Inbox</a> / ${esc(e.id)}</div>
  <div class="head"><div><div class="meta" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${sev(e.severity)}<span class="mono muted">${esc(e.type)}</span>${tagFor(e)}<span class="state ${st === "unread" ? "unack" : ""}">${st}</span></div>
      <h1 style="margin-top:8px">${esc(e.sym)} · ${esc(e.title)}</h1><p class="sub">${esc(e.desc)}</p></div>
    <div class="actions">
      ${e.contract ? `<a class="btn quiet" href="#/stock/${esc(e.sym)}">Open ${esc(e.sym)}</a>` : ""}
      <button class="btn quiet" id="mute" ${e.contract ? "" : "disabled"}>Mute ${esc(e.sym)} for 1 day</button>
      <button class="btn ${st === "resolved" ? "quiet" : "primary"}" id="resolve">${st === "resolved" ? "Reopen" : "Resolve"}</button>
    </div></div>
  <div class="tiles">
    <div class="tile"><div class="k">Detected</div><div class="v" style="font-size:17px">${esc(e.when)}</div><div class="n">by guard-tick, every 5 min</div></div>
    <div class="tile"><div class="k">Stock</div><div class="v" style="font-size:17px">${esc(e.sym)}</div><div class="n mono" style="font-size:12px;word-break:break-all">${esc(e.contract || "all watched stocks")}</div></div>
    <div class="tile"><div class="k">State</div><div class="v" style="font-size:17px">${st}</div><div class="n">${st === "resolved" ? "closed by you" : "open"}</div></div>
    <div class="tile"><div class="k">Delivery</div><div class="v" style="font-size:17px">${e.example ? "Delivered" : "Not sent"}</div><div class="n">${e.example ? "1 endpoint, first attempt" : "Guard is not live yet"}</div></div>
  </div>
  <div class="grid2">
    <div class="stack">
      <section class="card"><header><h2>Cause</h2></header><div class="body"><div class="cause">${esc(e.reason)}</div>
        <h2 style="margin:16px 0 8px">What changed</h2><div class="ba"><div><b>Before</b>${e.before ? esc(Object.entries(e.before).map(([k, v]) => `${k}: ${v}`).join("\n")) : "— (new)"}</div><div><b>After</b>${esc(Object.entries(e.after).map(([k, v]) => `${k}: ${v}`).join("\n"))}</div></div></div></section>
      <section class="card"><header><h2>Delivery attempts</h2></header>${attempts}</section>
      <section class="card"><header><h2>Webhook payload</h2><button class="btn quiet" id="copy">Copy JSON</button></header><pre id="json">${esc(JSON.stringify({ event_id: e.id, type: e.type, severity: e.severity, asset: e.contract ? { chain_id: 8453, contract: e.contract, symbol: e.sym } : null, detected_at: e.iso, before: e.before, after: e.after, reason: e.reason, evidence: e.evidence, note: NOTE }, null, 2))}</pre></section>
    </div>
    <section class="card" style="align-self:start"><header><h2>Evidence</h2></header><div class="body">${e.evidence.length ? e.evidence.map((v) => `<div class="evid"><b>${esc(v.source)}</b> ${v.verification ? `<span class="tag live">${esc(v.verification)}</span>` : ""}<div class="mono">${v.url ? `<a href="${esc(v.url)}" target="_blank" rel="noopener">${esc(v.url)}</a>` : esc(v.ref || "")}</div></div>`).join("") : '<p class="muted">No evidence link for this alert.</p>'}
      <p class="help">Every alert carries its sources. keldrin never sends an alert from unverified data.</p></div></section>
  </div>`;
  $("#resolve").addEventListener("click", () => { if (S.resolved[e.id]) delete S.resolved[e.id]; else S.resolved[e.id] = true; save(); updateUnread(); toast(S.resolved[e.id] ? "Alert resolved" : "Alert reopened"); route(); });
  $("#mute").addEventListener("click", () => { S.muted[e.sym] = new Date(Date.now() + 864e5).toISOString(); save(); toast(`${e.sym} muted for 1 day. Alerts are still recorded, just not sent.`); });
  $("#copy").addEventListener("click", () => navigator.clipboard?.writeText($("#json").textContent).then(() => toast("JSON copied"), () => toast("Copy not allowed here")));
  $("[data-resend]")?.addEventListener("click", () => toast("SAMPLE: delivery re-queued"));
}

// ---------- stocks
function renderStocks(main) {
  main.innerHTML = `<div class="head"><div><h1>Stocks</h1><p class="sub">Your watchlist. “Alerts available” shows what Guard can watch for each stock, and says why when it cannot.</p></div><div class="actions"><button class="btn quiet" id="addS">Add stocks</button></div></div>
  <section class="card" style="margin-top:16px"><table class="cards"><thead><tr><th>Stock</th><th class="num">NAV</th><th class="num">NAV age</th><th class="num">DEX price</th><th class="num">Gap</th><th class="num">2% depth (main pool)</th><th>Alerts available</th><th>State</th></tr></thead><tbody>
  ${D.rows.map(({ sym, mc }) => { const s = stockState(mc), d = mc.dex || {}; const muted = S.muted[sym] && S.muted[sym] > new Date().toISOString();
    return `<tr><td data-label="Stock"><a href="#/stock/${esc(sym)}">${esc(mc.symbol || sym)}</a></td><td data-label="NAV" class="num">${s.hasNav ? usd(mc.nav.nav) : "—"}</td><td data-label="NAV age" class="num">${s.hasNav ? age(mc.nav.age_s) : "—"}</td><td data-label="DEX price" class="num">${d.price_usd ? usd(d.price_usd) : "—"}</td><td data-label="Gap" class="num">${d.nav_premium_pct == null ? "—" : (d.nav_premium_pct > 0 ? "+" : "") + Number(d.nav_premium_pct).toFixed(2) + "%" + (d.gap_reflects_market_closure ? " (market closed)" : "")}</td><td data-label="2% depth" class="num">${s.hasPool ? usd(d.depth_2pct_usd, 0) : esc(String(d.unavailable_reason || "—").replace(/_/g, " "))}</td><td data-label="Alerts"><div class="cov">${s.cov.map((c) => `<span class="${c.on ? "y" : "n"}" title="${esc(c.name)}: ${c.on ? "available" : esc(c.why)}">${c.k}<span class="sr">${c.on ? " available" : " unavailable: " + esc(c.why)}</span></span>`).join("")}</div></td><td data-label="State">${muted ? '<span class="state">muted</span>' : s.review ? sev("review") : !s.hasNav ? '<span class="state">no NAV feed</span>' : '<span class="sev resolved">OK</span>'}</td></tr>`; }).join("")}
  </tbody></table></section>
  <p class="foot"><span class="tag live">LIVE</span> values from keldrin now. CA corporate actions · NAV freshness · GAP NAV vs DEX · LIQ liquidity · ISS issuance. Struck through = not available for that stock.</p>`;
  $("#addS").addEventListener("click", () => openPalette());
}
async function renderStock(main, sym) {
  const r = D.rows.find((x) => x.sym.toLowerCase() === sym.toLowerCase());
  if (!r) { main.innerHTML = `<div class="empty"><b>${esc(sym)} is not on this watchlist</b>In the beta you add it from here. <a href="#/stocks">Back to stocks</a></div>`; return; }
  const mc = r.mc, s = stockState(mc), d = mc.dex || {}, st = mc.staleness || {};
  const muted = S.muted[r.sym] && S.muted[r.sym] > new Date().toISOString();
  const evs = D.events.filter((e) => e.sym === r.sym);
  main.innerHTML = `<div class="crumbs"><a href="#/stocks">Stocks</a> / ${esc(r.sym)}</div>
  <div class="head"><div class="status"><span class="dot ${muted ? "mute" : s.review ? "review" : ""}" aria-hidden="true"></span><div><h1>${esc(mc.symbol || r.sym)}</h1>
    <p class="sub">${muted ? "Muted until " + esc(S.muted[r.sym].slice(0, 16).replace("T", " ")) + " UTC" : s.review ? "Needs a look: " + esc(s.review) : "Watching"} · checked by keldrin just now · every 5 minutes <span class="tag live">LIVE</span></p></div></div>
    <div class="actions"><button class="btn quiet" id="test">Send test alert</button><button class="btn quiet" id="muteS">${muted ? "Unmute" : "Mute for 1 day"}</button><a class="btn primary" href="#/rules">Edit thresholds</a></div></div>
  <div class="tiles">
    <div class="tile"><div class="k">NAV</div><div class="v">${s.hasNav ? usd(mc.nav.nav) : "—"}</div><div class="n">${s.hasNav ? "last round " + age(mc.nav.age_s) + " ago" : "no NAV feed in keldrin"}</div></div>
    <div class="tile"><div class="k">DEX price · main pool</div><div class="v">${d.price_usd ? usd(d.price_usd) : "—"}</div><div class="n">${d.nav_premium_pct == null ? "no gap measured" : "gap " + (d.nav_premium_pct > 0 ? "+" : "") + Number(d.nav_premium_pct).toFixed(2) + "%" + (d.gap_reflects_market_closure ? ", market closed" : "")}</div></div>
    <div class="tile"><div class="k">2% depth · main pool</div><div class="v">${s.hasPool ? usd(d.depth_2pct_usd, 0) : "—"}</div><div class="n">${s.hasPool ? (d.thin_market ? "thin market" : "not thin") + " · " + esc(d.venue || "") : esc(String(d.unavailable_reason || "").replace(/_/g, " "))}</div></div>
    <div class="tile"><div class="k">Alerts on this page</div><div class="v">${evs.length}</div><div class="n">${evs.filter((e) => !e.example).length} live · ${evs.filter((e) => e.example).length} example</div></div>
  </div>
  <div class="grid2">
    <div class="stack">
      <section class="card"><header><h2>NAV, last 60 days <span class="tag live">LIVE</span></h2><span class="mono muted" style="font-size:12px">daily close round</span></header><div class="body" id="chart">${s.hasNav ? '<div class="sk"></div><div class="sk"></div><div class="sk"></div>' : '<p class="muted">No Chainlink NAV feed for this stock in keldrin, so there is no NAV history and Guard cannot send NAV or gap alerts for it.</p>'}</div></section>
      <section class="card"><header><h2>Alert timeline</h2></header>${evs.length ? `<ul class="timeline">${evs.map((e) => `<li><span class="t">${esc(e.when)}</span><span>${sev(e.severity)} <a href="#/alert/${e.id}">${esc(e.title)}</a> ${tagFor(e)}</span></li>`).join("")}</ul>` : '<div class="empty"><b>No alerts yet</b>When something changes for this stock, it appears here.</div>'}</section>
    </div>
    <div class="stack">
      <section class="card"><header><h2>Alerts available</h2></header>${s.cov.map((c) => `<div class="kv"><span>${esc(c.name)}</span><span class="v ${c.on ? "ok" : "muted"}">${c.on ? "watching" : "unavailable: " + esc(c.why)}</span></div>`).join("")}</section>
      <section class="card"><header><h2>NAV feed <span class="tag live">LIVE</span></h2></header>${s.hasNav ? `
        <div class="kv"><span>Feed</span><span class="v">${esc(mc.feed)}</span></div>
        <div class="kv"><span>Last round</span><span class="v">${esc(mc.nav.round_id)}</span></div>
        <div class="kv"><span>Updated</span><span class="v">${esc(mc.nav.updated_at.slice(0, 16).replace("T", " "))} UTC</span></div>
        <div class="kv"><span>Usual longest gap in session</span><span class="v">${st.p99_in_session_gap_s ? age(st.p99_in_session_gap_s) : "—"}</span></div>
        <div class="kv"><span>Freshness now</span><span class="v">${esc(String(st.state || "unknown").replace(/_/g, " "))}</span></div>` : '<div class="body muted">None for this stock.</div>'}</section>
      <section class="card"><header><h2>Corporate actions <span class="tag live">LIVE</span></h2></header><div id="ca"><div class="body"><div class="sk"></div></div></div></section>
    </div>
  </div>`;
  $("#test").addEventListener("click", () => toast(`SAMPLE: signed guard.test alert for ${r.sym} sent to your endpoint`));
  $("#muteS").addEventListener("click", () => { if (muted) delete S.muted[r.sym]; else S.muted[r.sym] = new Date(Date.now() + 864e5).toISOString(); save(); route(); });
  const [hist, ca] = await Promise.all([s.hasNav ? get(`/v1/assets/${mc.token}/nav/history?interval=daily&from=${new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10)}`) : null, get(`/v1/events?contract=${mc.token}`)]);
  if (location.hash.toLowerCase() !== `#/stock/${sym.toLowerCase()}`) return;
  if (s.hasNav) $("#chart").innerHTML = Array.isArray(hist) && hist.length > 1 ? chart(hist) : '<p class="muted">NAV history unavailable right now.</p>';
  const list = Array.isArray(ca) ? ca.slice(0, 6) : null;
  $("#ca").innerHTML = list === null ? '<div class="body bad">Could not load corporate actions. Guard would hold, not guess.</div>' : list.length ? list.map((e) => `<div class="kv"><span>${esc(e.event_type)} ${e.per_share ? usd(e.per_share) : ""}</span><span class="v">${esc(e.adjusted_at ? e.adjusted_at.slice(0, 10) : e.expected_adjustment_date || "—")} · ${esc(e.status)}</span></div>`).join("") : '<div class="body muted">None recorded.</div>';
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

// ---------- webhooks, rules, keys, shortcuts
function renderWebhooks(main) {
  const rows = [["14:05:41", "liquidity.changed", "TSLAc", "200", "212 ms", 1], ["13:40:22", "nav.stale", "NVDAc", "200", "188 ms", 1], ["11:20:09", "price.gap_back", "AAPLc", "503", "10.0 s", 1], ["11:21:10", "price.gap_back", "AAPLc", "200", "240 ms", 2]];
  main.innerHTML = `<div class="head"><div><h1>Webhooks</h1><p class="sub">Signed POST requests to your server. Verify the <span class="mono">keldrin-signature</span> header and reject anything older than 5 minutes.</p></div><div class="actions"><button class="btn quiet" id="addE">Add endpoint</button><button class="btn primary" id="testE">Send test event</button></div></div>
  <div class="tiles"><div class="tile"><div class="k">Endpoint <span class="tag ex">SAMPLE</span></div><div class="v" style="font-size:15px;word-break:break-all">${ENDPOINT}</div><div class="n ok">Healthy</div></div>
    <div class="tile"><div class="k">Success · 24h</div><div class="v">99.6%</div><div class="n">1 retry, 0 failed for good</div></div>
    <div class="tile"><div class="k">p95 after detection</div><div class="v">41 s</div><div class="n">detection runs every 5 min</div></div>
    <div class="tile"><div class="k">Signing secret</div><div class="v" style="font-size:15px">whsec_••••3f9a</div><div class="n">shown once at creation</div></div></div>
  <div class="grid2"><section class="card"><header><h2>Recent deliveries <span class="tag ex">SAMPLE</span></h2></header><table class="cards"><thead><tr><th>Sent (UTC)</th><th>Event</th><th>Stock</th><th class="num">Status</th><th class="num">Time</th><th class="num">Attempt</th><th></th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td data-label="Sent">${r[0]}</td><td data-label="Event" class="mono">${r[1]}</td><td data-label="Stock">${r[2]}</td><td data-label="Status" class="num ${r[3] === "200" ? "ok" : "bad"}">${r[3]}</td><td data-label="Time" class="num">${r[4]}</td><td data-label="Attempt" class="num">${r[5]}</td><td><button class="btn quiet" data-resend>Resend</button></td></tr>`).join("")}
  </tbody></table></section>
  <div class="stack"><section class="card"><header><h2>Events sent to this endpoint</h2></header><div class="body">${Object.entries(GROUPS).map(([k, v]) => `<label style="display:flex;gap:8px;align-items:center;min-height:32px"><input type="checkbox" checked style="width:16px;height:16px;accent-color:var(--blue)"> ${v}</label>`).join("")}</div></section>
    <section class="card"><header><h2>Secret</h2></header><div class="body"><p class="help" style="margin:0 0 12px">Rotating creates a new secret. The old one keeps working for 24 hours so you can switch without missing alerts.</p><button class="btn quiet" id="rot">Rotate secret</button></div></section>
    <section class="card"><header><h2>Retries</h2></header><div class="body help" style="margin:0">Any 2xx within 10 s counts as delivered. Otherwise retried after 1 m, 5 m, 15 m, 1 h, 3 h, 6 h and 12 h, then marked failed; you can resend it. An endpoint failing for 72 hours straight is paused and shown here.</div></section></div></div>`;
  $("#testE").addEventListener("click", () => toast("SAMPLE: signed guard.test event sent"));
  $("#addE").addEventListener("click", () => toast("In the beta: add an https endpoint; the secret is shown once"));
  $("#rot").addEventListener("click", () => toast("SAMPLE: new secret created; the old one works for 24 hours"));
  $$("[data-resend]", main).forEach((b) => b.addEventListener("click", () => toast("SAMPLE: delivery re-queued")));
}
const METRICS = { "2% depth (main pool)": { ops: ["falls by", "rises by"], unit: "%", def: "30" }, "NAV vs DEX gap": { ops: ["goes above"], unit: "%", def: "2" }, "NAV freshness": { ops: ["stops updating when it should"], unit: "", def: "" }, "Corporate action": { ops: ["is announced or changes", "is applied onchain"], unit: "", def: "" }, "Issuance": { ops: ["changes"], unit: "", def: "" } };
function renderRules(main) {
  const stocks = ["Any watched stock", ...D.rows.map((r) => r.sym)];
  const sentence = (r) => `When <b>${esc(r.stock)}</b> · <b>${esc(r.metric)}</b> ${esc(r.op)}${r.value ? ` <b>${esc(r.value)}${esc(r.unit)}</b>` : ""} → send to <span class="mono">${esc(r.to)}</span>`;
  main.innerHTML = `<div class="head"><div><h1>Alert rules</h1><p class="sub">Each rule reads as a sentence. The same rules can be set through the API as JSON.</p></div></div>
  <section class="card" style="margin-top:16px"><header><h2>New rule</h2></header><form class="body" id="rf">
    <div class="sentence"><span>When</span>
      <div class="field"><label for="rs">Stock</label><select id="rs">${stocks.map((s) => `<option>${esc(s)}</option>`).join("")}</select></div>
      <div class="field"><label for="rm">Measure</label><select id="rm">${Object.keys(METRICS).map((m) => `<option>${esc(m)}</option>`).join("")}</select></div>
      <div class="field"><label for="ro">Condition</label><select id="ro"></select></div>
      <div class="field" id="rvw"><label for="rv">Amount (<span id="ru"></span>)</label><input id="rv" inputmode="decimal" aria-describedby="rvh"></div>
      <span>→ send to</span>
      <div class="field"><label for="rt">Endpoint</label><select id="rt"><option>${ENDPOINT}</option></select></div>
      <button class="btn primary" type="submit">Add rule</button></div>
    <p class="help" id="rvh">Guard checks every 5 minutes. A rule never fires on data keldrin cannot verify; it waits instead.</p>
    <p class="help bad" id="rerr" role="alert" hidden></p>
    <pre id="rjson" style="margin-top:12px"></pre></form></section>
  <section class="card" style="margin-top:12px"><header><h2>Active rules</h2><span class="mono muted" style="font-size:12px">${S.rules.length}</span></header><div id="rl">${S.rules.length ? S.rules.map((r) => `<div class="rule"><span class="s">${sentence(r)}</span><button class="btn quiet" data-del="${r.id}" aria-label="Delete rule: ${esc(r.metric)} ${esc(r.op)}">Delete</button></div>`).join("") : '<div class="empty"><b>No rules</b>Add one above. Without rules Guard uses safe defaults.</div>'}</div></section>`;
  const sync = () => {
    const m = METRICS[$("#rm").value];
    $("#ro").innerHTML = m.ops.map((o) => `<option>${esc(o)}</option>`).join("");
    $("#rvw").hidden = !m.unit; $("#ru").textContent = m.unit; if (!$("#rv").value || !m.unit) $("#rv").value = m.def;
    preview();
  };
  const preview = () => { const m = METRICS[$("#rm").value]; $("#rjson").textContent = JSON.stringify({ stock: $("#rs").value === "Any watched stock" ? "*" : $("#rs").value, measure: $("#rm").value, condition: $("#ro").value, ...(m.unit ? { amount: Number($("#rv").value), unit: m.unit } : {}), endpoint: $("#rt").value }, null, 2); };
  $("#rm").addEventListener("change", sync); ["#rs", "#ro", "#rv", "#rt"].forEach((s) => $(s).addEventListener("input", preview)); sync();
  $("#rf").addEventListener("submit", (ev) => {
    ev.preventDefault(); const m = METRICS[$("#rm").value]; const v = $("#rv").value.trim(); const err = $("#rerr");
    if (m.unit && !(Number(v) > 0 && Number(v) <= 100)) { err.hidden = false; err.textContent = "Enter an amount between 0 and 100."; $("#rv").setAttribute("aria-invalid", "true"); $("#rv").focus(); return; }
    S.rules.push({ id: "r" + Date.now(), stock: $("#rs").value, metric: $("#rm").value, op: $("#ro").value, value: m.unit ? v : "", unit: m.unit, to: $("#rt").value }); save(); toast("Rule added (saved in this browser only)"); route();
  });
  $$("[data-del]", main).forEach((b) => b.addEventListener("click", () => { S.rules = S.rules.filter((r) => r.id !== b.dataset.del); save(); toast("Rule deleted"); route(); }));
}
function renderKeys(main) {
  main.innerHTML = `<div class="head"><div><h1>API keys</h1><p class="sub">Keys are shown once when created and stored only as a hash. Use them on your server, never in a browser or app.</p></div><div class="actions"><button class="btn primary" id="newK">Create key</button></div></div>
  <section class="card" style="margin-top:16px"><table class="cards"><thead><tr><th>Name</th><th>Key</th><th>Created</th><th>Last used</th><th></th></tr></thead><tbody>
  <tr><td data-label="Name">Production server</td><td data-label="Key" class="mono">kg_live_3f9a••••</td><td data-label="Created">20 Jan 2027</td><td data-label="Last used">2 min ago</td><td><button class="btn quiet" data-rev>Revoke</button></td></tr>
  <tr><td data-label="Name">Local testing</td><td data-label="Key" class="mono">kg_test_81c2••••</td><td data-label="Created">20 Jan 2027</td><td data-label="Last used">yesterday</td><td><button class="btn quiet" data-rev>Revoke</button></td></tr>
  </tbody></table></section><p class="foot"><span class="tag ex">SAMPLE</span> rows. Existing keyless endpoints, MCP and CLI stay keyless; only Guard needs a key.</p>`;
  $("#newK").addEventListener("click", () => toast("In the beta: the full key is shown once here, then never again"));
  $$("[data-rev]", main).forEach((b) => b.addEventListener("click", () => toast("SAMPLE: key revoked")));
}
function renderShortcuts(main) {
  main.innerHTML = `<h1>Keyboard shortcuts</h1><section class="card keys" style="margin-top:16px"><table><tbody>
  ${[["⌘K or Ctrl K", "Jump to a stock"], ["/", "Search alerts"], ["J / K", "Next / previous alert"], ["Enter", "Open the selected alert"], ["E", "Acknowledge the selected alert"], ["X", "Select the alert for bulk actions"], ["G then I", "Go to the inbox"], ["?", "This page"], ["Esc", "Close a dialog"]].map(([k, v]) => `<tr><td><kbd>${k}</kbd></td><td>${v}</td></tr>`).join("")}
  </tbody></table></section>`;
}

// ---------- command palette
let palItems = [], palCur = 0;
function openPalette() {
  const d = $("#pal"); $("#palq").value = ""; drawPal(); d.showModal(); $("#palq").focus();
}
function drawPal() {
  const q = $("#palq").value.trim().toLowerCase();
  palItems = D.rows.filter((r) => r.sym.toLowerCase().includes(q)).map((r) => ({ sym: r.sym, note: stockState(r.mc).review || (r.mc.nav ? "watching" : "no NAV feed") }));
  palCur = Math.min(palCur, Math.max(0, palItems.length - 1));
  $("#pall").innerHTML = palItems.length ? palItems.map((p, i) => `<li><button role="option" aria-selected="${i === palCur}" data-sym="${esc(p.sym)}"><b>${esc(p.sym)}</b><span class="muted">${esc(p.note)}</span></button></li>`).join("") : '<li class="empty">No stock on this watchlist matches.</li>';
  $$("#pall button").forEach((b) => b.addEventListener("click", () => goStock(b.dataset.sym)));
}
function goStock(sym) { $("#pal").close(); location.hash = "#/stock/" + sym; }
$("#palq").addEventListener("input", () => { palCur = 0; drawPal(); });
$("#palq").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { palCur = Math.min(palCur + 1, palItems.length - 1); drawPal(); e.preventDefault(); }
  if (e.key === "ArrowUp") { palCur = Math.max(palCur - 1, 0); drawPal(); e.preventDefault(); }
  if (e.key === "Enter" && palItems[palCur]) goStock(palItems[palCur].sym);
});
$("#jump").addEventListener("click", openPalette);
$("#menu").addEventListener("click", () => { const s = $("#side"); const o = s.classList.toggle("open"); $("#menu").setAttribute("aria-expanded", String(o)); });

// ---------- keyboard
let gPressed = false;
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openPalette(); return; }
  const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName) || $("#pal").open;
  if (typing) return;
  if (e.key === "?") { location.hash = "#/shortcuts"; return; }
  if (e.key === "g") { gPressed = true; setTimeout(() => (gPressed = false), 800); return; }
  if (gPressed && e.key === "i") { location.hash = "#/inbox"; return; }
  if (!location.hash.startsWith("#/inbox") && location.hash !== "") return;
  const items = filtered();
  if (e.key === "/") { e.preventDefault(); $("#q")?.focus(); return; }
  if (!items.length) return;
  if (e.key === "j" || e.key === "k") { UI.cur = Math.max(0, Math.min(items.length - 1, UI.cur + (e.key === "j" ? 1 : -1))); drawList(); $(".row.cur")?.scrollIntoView({ block: "nearest" }); }
  if (e.key === "Enter") location.hash = "#/alert/" + items[UI.cur].id;
  if (e.key === "e") { S.ack[items[UI.cur].id] = true; save(); updateUnread(); toast("Acknowledged"); renderInbox($("#main")); }
  if (e.key === "x") { const id = items[UI.cur].id; UI.sel.has(id) ? UI.sel.delete(id) : UI.sel.add(id); drawList(); }
});

// ---------- router
function skeleton(main) { main.innerHTML = `<h1>Loading…</h1><div class="tiles">${"<div class='tile'><div class='sk'></div><div class='sk'></div></div>".repeat(4)}</div><div class="card" style="margin-top:12px;padding:16px">${"<div class='sk'></div>".repeat(6)}</div>`; }
function route() {
  const main = $("#main");
  const [, view = "inbox", arg] = (location.hash || "#/inbox").split("/");
  $$("[data-nav]").forEach((a) => (a.dataset.nav === (view === "stock" ? "stocks" : view === "alert" ? "inbox" : view) ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  $("#side").classList.remove("open");
  if (!D.loaded) return skeleton(main);
  if (D.failed && view !== "shortcuts") { main.innerHTML = `<div class="card" style="margin-top:16px"><div class="empty"><b>keldrin's data is unreachable right now</b>Guard would send a source.degraded alert and hold every other alert rather than guess. <button class="btn" onclick="location.reload()">Try again</button></div></div>`; return; }
  const views = { inbox: renderInbox, stocks: renderStocks, stock: (m) => renderStock(m, decodeURIComponent(arg || "")), alert: (m) => renderAlert(m, arg), webhooks: renderWebhooks, rules: renderRules, keys: renderKeys, shortcuts: renderShortcuts };
  (views[view] || renderInbox)(main);
  document.title = `${view[0].toUpperCase() + view.slice(1)} · keldrin Guard (design preview)`;
}
let lastView = "";
window.addEventListener("hashchange", () => { const v = location.hash.split("/")[1]; route(); if (v !== lastView) { $("#main").focus({ preventScroll: true }); window.scrollTo(0, 0); } lastView = v; });
route();
load().then(() => { updateUnread(); route(); document.body.dataset.ready = "1"; });

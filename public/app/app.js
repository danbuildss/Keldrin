// keldrin app for Guard teams (founder approved 2027-01-02). Plain browser JavaScript; every call goes to this same
// site's /v1/app/* routes with the sign-in cookie. The page never sees an API key except a new one, once, when the
// team makes it. Everything shown comes from keldrin's API; nothing is made up on the page.
"use strict";
(() => {
  const PRIVY_APP_ID = "cmy6p3tjw026l0ggwk3dm1iuo"; // public by design
  const TREASURY = "0x0AC6f85C955c1658570e9d3d1CB3b3e72A1A9726"; // keldrin's USDC address on Base (same as x402)
  const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
  const FEEDBACK = "https://usekeldrin.co/contact";
  const root = document.getElementById("root");
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const $ = (s, el = root) => el.querySelector(s);
  const $$ = (s, el = root) => [...el.querySelectorAll(s)];
  const when = (iso) => { if (!iso) return ""; const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" }); };
  const day = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }); };
  const usd = (v) => v === null || v === undefined ? "" : "$" + Number(v).toFixed(2);

  // ---- icons (inline, 16px, stroke 1.5) ----
  const P = {
    overview: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    stocks: '<path d="M4 19V5M4 19h16"/><path d="M8 15l3-4 3 2 5-6"/>',
    alerts: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    events: '<path d="M12 8v4l3 2"/><circle cx="12" cy="12" r="9"/>',
    keys: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M14 9l2 2"/>',
    credits: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h3"/>',
    account: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
    left: '<path d="M15 6l-6 6 6 6"/>', right: '<path d="M9 6l6 6-6 6"/>', menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
    hook: '<path d="M10 14a4 4 0 1 1-2-7.5M14 10a4 4 0 1 1 2 7.5M12 12l4 6M12 12l-4 6"/>',
  };
  const ic = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${P[n] ?? ""}</svg>`;
  const TG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.5 4.3 2.9 11.5c-1.3.5-1.3 1.2-.2 1.5l4.8 1.5 1.8 5.6c.2.6.4.8.9.8.4 0 .6-.2.9-.5l2.3-2.2 4.7 3.5c.9.5 1.5.2 1.7-.8l3.1-14.5c.3-1.3-.5-1.9-1.4-1.6zM8.6 14l8.8-5.6c.4-.3.8-.1.5.2l-7.3 6.6-.3 3.2z"/></svg>';
  const DC = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19.5 5.3A16.4 16.4 0 0 0 15.4 4l-.5 1a15 15 0 0 0-5.8 0l-.5-1a16.4 16.4 0 0 0-4.1 1.3C1.9 9.2 1.2 13 1.5 16.7A16.6 16.6 0 0 0 6.5 19.2l1-1.6a10.6 10.6 0 0 1-1.7-.8l.4-.3a11.8 11.8 0 0 0 11.6 0l.4.3c-.5.3-1.1.6-1.7.8l1 1.6a16.5 16.5 0 0 0 5-2.5c.4-4.3-.7-8-3-11.4zM8.7 14.5c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2zm6.6 0c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2z"/></svg>';

  // ---- API ----
  async function api(method, path, body) {
    const r = await fetch("/v1/app" + path, { method, headers: body !== undefined ? { "content-type": "application/json" } : {}, body: body !== undefined ? JSON.stringify(body) : undefined, credentials: "same-origin" });
    let j = null;
    try { j = await r.json(); } catch { /* not JSON */ }
    if (r.status === 401 && path !== "/session" && path !== "/me") { state.me = null; render(); }
    return { status: r.status, ok: r.status >= 200 && r.status < 300, data: j?.data, error: j?.error };
  }
  const say = (msg, bad = false) => {
    const t = document.createElement("div");
    t.className = "toast" + (bad ? " bad" : "");
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 4200);
  };
  const fail = (r, what) => say(`${what}: ${r.error?.message ?? "something went wrong; try again"}`, true);

  // ---- state and routing ----
  const state = { me: undefined, page: "overview", collapsed: localStorage.getItem("keldrin-app-collapsed") === "1", open: false, assets: null };
  const PAGES = [
    ["overview", "Overview"], ["stocks", "Stocks"], ["alerts", "Alerts"], ["events", "Events"],
    ["keys", "API keys"], ["credits", "Credits"], ["account", "Account"],
  ];
  // On app.usekeldrin.co pages have clean addresses (/credits); elsewhere (previews, localhost) the page sits at /app with
  // #/credits. Old /app#/credits links on the app host move to the clean address.
  const CLEAN = location.hostname === "app.usekeldrin.co";
  const isPage = (k) => PAGES.some(([p]) => p === k);
  const href = (k) => (CLEAN ? "/" + k : "#/" + k);
  const fromHash = () => { const h = CLEAN ? location.pathname.slice(1) : location.hash.replace(/^#\/?/, ""); return isPage(h) ? h : "overview"; };
  if (CLEAN && !isPage(location.pathname.slice(1))) {
    const h = location.hash.replace(/^#\/?/, "");
    history.replaceState(null, "", "/" + (isPage(h) ? h : "overview") + location.search);
  }
  const go = (k) => { if (CLEAN) history.pushState(null, "", "/" + k); else location.hash = "/" + k; state.page = k; state.open = false; render(); window.scrollTo(0, 0); };
  window.addEventListener(CLEAN ? "popstate" : "hashchange", () => { state.page = fromHash(); state.open = false; render(); });
  document.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest("a[data-page]");
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault(); go(a.dataset.page);
  });

  // ---- sign-in with Privy (X or Google) ----
  let privyP = null;
  function privy() {
    if (!privyP) privyP = new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = "/app/privy.js"; s.onload = async () => {
        try {
          const { Privy, LocalStorage } = window.KeldrinPrivy;
          const p = new Privy({ appId: PRIVY_APP_ID, storage: new LocalStorage(), sessions: { cookieWriteBehavior: "never" } });
          await p.initialize();
          res(p);
        } catch (e) { rej(e); }
      };
      s.onerror = () => rej(new Error("could not load the sign-in code"));
      document.head.appendChild(s);
    });
    return privyP;
  }
  const returnTo = () => location.origin + location.pathname;
  async function startSignIn(provider) {
    try {
      $$(".auth .btn").forEach((b) => (b.disabled = true));
      const p = await privy();
      sessionStorage.setItem("keldrin-app-provider", provider);
      const r = await p.auth.oauth.generateURL(provider, returnTo());
      location.href = r.url;
    } catch (e) {
      $$(".auth .btn").forEach((b) => (b.disabled = false));
      say("Sign-in could not start. Please try again.", true);
    }
  }
  async function finishSignIn(q) {
    const provider = q.get("privy_oauth_provider") || sessionStorage.getItem("keldrin-app-provider") || "twitter";
    history.replaceState(null, "", location.pathname + location.hash);
    try {
      const p = await privy();
      await p.auth.oauth.loginWithCode(q.get("privy_oauth_code"), q.get("privy_oauth_state"), provider);
      const token = await p.getAccessToken();
      const r = await api("POST", "/session", { token });
      if (!r.ok) { say(r.error?.message ?? "Sign-in failed", true); return false; }
      state.me = r.data;
      return true;
    } catch { say("Sign-in did not finish. Please try again.", true); return false; }
  }
  async function signOut() {
    await api("DELETE", "/session");
    try { for (const k of Object.keys(localStorage)) if (k.startsWith("privy:")) localStorage.removeItem(k); } catch { /* ignore */ }
    state.me = null; if (CLEAN) history.replaceState(null, "", "/overview"); else location.hash = ""; state.page = "overview"; render();
  }

  // ---- screens outside the app ----
  function signInScreen() {
    root.innerHTML = `<div class="center"><div class="auth">
      <div class="brand"><span class="mark"><svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M3 4h26l-5 24H8L3 4zm11 6v12h4V10h-4z"/></svg></span>keldrin <small>GUARD</small></div>
      <div class="card">
        <h1>Sign in</h1>
        <p class="lead">Alerts for the tokenized stocks your team works with.</p>
        <button class="btn primary" data-p="twitter">Continue with X</button>
        <button class="btn" data-p="google">Continue with Google</button>
      </div>
      <div class="legal">Guard is in a private beta. You need a beta code from keldrin the first time.<br><a href="https://usekeldrin.co/legal">Privacy and terms</a></div>
    </div></div>`;
    $$(".auth [data-p]").forEach((b) => b.addEventListener("click", () => startSignIn(b.dataset.p)));
  }
  function codeScreen() {
    root.innerHTML = `<div class="center"><div class="auth">
      <div class="brand"><span class="mark"><svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M3 4h26l-5 24H8L3 4zm11 6v12h4V10h-4z"/></svg></span>keldrin <small>GUARD</small></div>
      <div class="card">
        <h1>Enter your beta code</h1>
        <p class="lead">You're signed in${state.me?.label ? " as " + esc(state.me.label) : ""}. Your code sets up your team.</p>
        <input class="input mono" id="code" placeholder="KELD-XXXX-XXXX-XXXX" autocomplete="off" spellcheck="false">
        <button class="btn primary" id="go">Join Guard</button>
        <div id="msg"></div>
      </div>
      <div class="legal">No code yet? <a href="${FEEDBACK}">Ask keldrin for one</a> · <a href="#" id="out">Sign out</a></div>
    </div></div>`;
    const go = async () => {
      const code = $("#code").value.trim();
      if (!code) return;
      $("#go").disabled = true;
      const r = await api("POST", "/redeem", { code });
      $("#go").disabled = false;
      if (r.ok) { state.me = r.data; say(`Welcome to Guard, ${r.data.name ?? "team"}.`); render(); return; }
      $("#msg").innerHTML = `<div class="notice bad">${esc(r.error?.message ?? "That didn't work")}</div>`;
    };
    $("#go").addEventListener("click", go);
    $("#code").addEventListener("keydown", (e) => e.key === "Enter" && go());
    $("#out").addEventListener("click", (e) => { e.preventDefault(); signOut(); });
  }

  // ---- the app shell ----
  function shell(content) {
    const me = state.me, initial = (me.label ?? me.name ?? "?").replace(/^@/, "").slice(0, 1).toUpperCase();
    root.innerHTML = `<div class="shell${state.collapsed ? " collapsed" : ""}${state.open ? " open" : ""}">
      <aside class="side">
        <div class="brand"><span class="mark"><svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M3 4h26l-5 24H8L3 4zm11 6v12h4V10h-4z"/></svg></span><span class="label">keldrin</span> <small>GUARD</small></div>
        <nav class="nav">${PAGES.map(([k, t]) => `<a href="${href(k)}" data-page="${k}" class="${state.page === k ? "on" : ""}" title="${t}">${ic(k)}<span class="label">${t}</span></a>`).join("")}</nav>
        <button class="collapse" id="collapse">${ic(state.collapsed ? "right" : "left")}<span class="label">Collapse</span></button>
        <div class="grow"></div>
        <div class="me"><div class="avatar">${esc(initial)}</div><div class="who"><div>${esc(me.name ?? "")}</div><div class="dim">${esc(me.label ?? "")}</div></div></div>
        <div class="foot"><button class="out" id="signout">Sign out</button><button class="theme" id="theme" title="Light or dark">${ic("sun")}</button></div>
      </aside>
      <div>
        <div class="topbar"><button id="menu" aria-label="Menu">${ic("menu")}</button><b>keldrin</b> <span class="pill">Guard</span></div>
        <main class="main" id="main">${content}</main>
      </div>
    </div>
    <a class="feedback" href="${FEEDBACK}" target="_blank" rel="noopener">${ic("chat")}<span>Feedback</span></a>`;
    $("#collapse").addEventListener("click", () => { state.collapsed = !state.collapsed; localStorage.setItem("keldrin-app-collapsed", state.collapsed ? "1" : "0"); render(); });
    $("#signout").addEventListener("click", signOut);
    $("#theme").addEventListener("click", () => {
      const light = document.documentElement.dataset.theme !== "light";
      document.documentElement.dataset.theme = light ? "light" : "dark";
      localStorage.setItem("keldrin-app-theme", light ? "light" : "dark");
    });
    $("#menu").addEventListener("click", () => { state.open = !state.open; $(".shell").classList.toggle("open", state.open); });
    $(".side").addEventListener("click", (e) => { if (e.target.closest(".nav a")) state.open = false; });
  }
  const loading = (title, sub) => `<div class="crumbs">guard / ${String(title).toLowerCase()}</div><h1>${title}</h1><p class="sub">${sub}</p><div class="card"><div class="empty">Loading…</div></div>`;

  // ---- data helpers ----
  async function assets() {
    if (state.assets) return state.assets;
    const r = await fetch("/v1/assets").then((x) => x.json()).catch(() => null);
    state.assets = (r?.data ?? []).map((a) => ({ c: a.contract_address.toLowerCase(), s: a.symbol, n: a.name, issued: a.supply_state !== "registered_not_issued" }));
    return state.assets;
  }
  const symOf = (c, list) => list.find((a) => a.c === String(c).toLowerCase())?.s ?? String(c).slice(0, 8) + "…";
  const TYPE_LABEL = {
    "corporate_action.upcoming": "Corporate action coming up", "corporate_action.applied": "Corporate action applied",
    "nav.stale": "NAV update is late", "nav.recovered": "NAV updates are back", "price.gap_over": "DEX price far from NAV",
    "price.gap_back": "DEX price back near NAV", "liquidity.changed": "Liquidity changed", "issuance.changed": "Issuance changed",
    "source.degraded": "Data source problem", "source.restored": "Data source back", "guard.test": "Test alert",
  };
  const GROUPS = [
    ["Corporate actions", "Splits, dividends and other actions, before and when they apply", ["corporate_action.upcoming", "corporate_action.applied"]],
    ["NAV is late", "The Chainlink NAV stops updating, and when it's back", ["nav.stale", "nav.recovered"]],
    ["Price gap", "The DEX price moves far from NAV, and when it's back", ["price.gap_over", "price.gap_back"]],
    ["Liquidity changed", "Pool depth for a stock changes a lot", ["liquidity.changed"]],
    ["Issuance changed", "A stock's supply onchain changes", ["issuance.changed"]],
    ["keldrin data sources", "A source keldrin reads has problems, and when it's back", ["source.degraded", "source.restored"]],
  ];
  const ALL_KINDS = GROUPS.flatMap((g) => g[2]);

  // ---- pages ----
  async function overview() {
    shell(loading("Overview", "Your team at a glance."));
    const [u, c, e, list] = await Promise.all([api("GET", "/guard/usage"), api("GET", "/guard/credits"), api("GET", "/guard/events?limit=5"), assets()]);
    if (state.page !== "overview") return;
    const today = u.data?.days?.[0] ?? null;
    const lim = u.data?.limits ?? {};
    const events = Array.isArray(e.data) ? e.data : [];
    $("#main").innerHTML = `<div class="crumbs">guard / overview</div><h1>Overview</h1><p class="sub">${esc(state.me.name)}</p>${creditBanner(c.data?.usage)}
      <div class="grid4">
        <div class="stat"><div class="n">${u.data?.stocks_watched ?? 0}<span class="dim"> / ${lim.assets ?? "?"}</span></div><div class="l">Stocks watched</div></div>
        <div class="stat"><div class="n">${u.data?.endpoints ?? 0}<span class="dim"> / ${lim.endpoints ?? "?"}</span></div><div class="l">Alert destinations</div></div>
        <div class="stat"><div class="n">${today?.events ?? 0}</div><div class="l">Alerts today</div></div>
        <div class="stat"><div class="n">${c.data ? usd(c.data.balance_usd) : "–"}</div><div class="l">Credit balance</div></div>
      </div>
      <div class="grid2">
        <div class="card"><div class="head"><h2 class="grow">Latest alerts</h2><a class="btn small" href="${href("events")}" data-page="events">All</a></div>
          <div class="list">${events.length ? events.map((x) => eventRow(x, list)).join("") : `<div class="empty">No alerts yet. They appear here when something changes on a stock you watch.</div>`}</div></div>
        <div class="card"><h2>Get set up</h2><p class="muted" style="margin:6px 0 14px">Three steps, about two minutes.</p>
          <div class="list">
            ${step(u.data?.stocks_watched > 0, "Pick the stocks to watch", "stocks")}
            ${step(u.data?.endpoints > 0, "Choose where alerts go: Telegram, Discord or a webhook", "alerts")}
            ${step(false, "Send a test alert to check it arrives", "alerts", true)}
          </div></div>
      </div>`;
  }
  const cap = (s) => s ? s[0].toUpperCase() + s.slice(1) : "";
  // credits are used per stock watched, per day (founder 2027-01-02); this banner shows when they run short
  const creditBanner = (u) => {
    if (!u || !["low", "grace", "paused"].includes(u.state)) return "";
    const left = u.days_left === null || u.days_left === undefined ? "" : ` About ${u.days_left} day${u.days_left === 1 ? "" : "s"} left.`;
    const text = u.state === "low" ? `Credits are running low.${left} Top up to keep alerts running.`
      : u.state === "grace" ? `Out of credits. Alerts keep running until ${esc(when(u.grace_until))}; top up before then or alerts pause.`
      : "Alerts are paused: no credits left. Guard still records your events. Top up to restart alerts.";
    return `<div class="notice ${u.state === "low" ? "" : "bad"}" style="margin-bottom:14px">${text} ${state.page === "credits" ? "" : `<a href="${href("credits")}" data-page="credits">Add credit</a>`}</div>`;
  };
  const perStock = (v) => "$" + String(v ?? "0.00").replace(/(\.\d\d\d*?)0+$/, "$1");
  const step = (done, text, page, neutral) => `<div class="item"><span class="pill ${done ? "ok" : neutral ? "" : "warn"}">${done ? "Done" : neutral ? "Then" : "To do"}</span><div class="grow">${esc(text)}</div><a class="btn small" href="${href(page)}" data-page="${page}">Open</a></div>`;
  const eventRow = (x, list) => {
    const sym = x.asset ? (x.asset.symbol ?? symOf(x.asset.contract, list)) : "All stocks";
    const sev = x.severity === "review" ? "warn" : x.severity === "resolved" ? "ok" : "";
    return `<div class="item"><span class="pill ${sev}">${esc(sym)}</span><div class="grow"><div>${esc(TYPE_LABEL[x.type] ?? x.type)}</div><div class="dim">${esc(x.reason ?? "")}</div></div><span class="dim">${esc(when(x.detected_at))}</span></div>`;
  };

  async function stocks() {
    shell(loading("Stocks", "Pick the tokenized stocks your team wants alerts for."));
    const [w, list, u] = await Promise.all([api("GET", "/guard/watchlists"), assets(), api("GET", "/guard/usage")]);
    if (state.page !== "stocks") return;
    const wl = Array.isArray(w.data) ? w.data[0] : null;
    const picked = new Set((wl?.assets ?? []).map((a) => a.toLowerCase()));
    const max = u.data?.limits?.assets ?? 50;
    const sorted = [...list].sort((a, b) => Number(b.issued) - Number(a.issued) || a.s.localeCompare(b.s));
    $("#main").innerHTML = `<div class="crumbs">guard / stocks</div><h1>Stocks</h1><p class="sub">Pick the tokenized stocks your team wants alerts for. Your plan covers up to ${max}.</p>
      <div class="card">
        <div class="head"><input class="input" id="q" placeholder="Search by symbol or name" style="max-width:320px"><div class="grow"></div><span class="dim" id="count"></span><button class="btn primary" id="save">Save</button></div>
        <div class="stocks" id="grid">${sorted.map((a) => `<label class="stock${picked.has(a.c) ? " on" : ""}" data-s="${esc((a.s + " " + a.n).toLowerCase())}"><input type="checkbox" value="${esc(a.c)}"${picked.has(a.c) ? " checked" : ""}><div class="nm"><div><b>${esc(a.s)}</b>${a.issued ? "" : ' <span class="pill">not issued yet</span>'}</div><div>${esc(a.n)}</div></div></label>`).join("")}</div>
        <p class="help">All alert kinds are on for these stocks. Choose which kinds each channel gets under Alerts.</p>
      </div>`;
    const count = () => { const n = $$("#grid input:checked").length; $("#count").textContent = `${n} of ${max} picked`; $("#count").style.color = n > max ? "var(--bad)" : ""; };
    count();
    $("#grid").addEventListener("change", (e) => { e.target.closest(".stock").classList.toggle("on", e.target.checked); count(); });
    $("#q").addEventListener("input", (e) => { const q = e.target.value.trim().toLowerCase(); $$("#grid .stock").forEach((el) => (el.style.display = !q || el.dataset.s.includes(q) ? "" : "none")); });
    $("#save").addEventListener("click", async () => {
      const chosen = $$("#grid input:checked").map((i) => i.value);
      const body = { name: wl?.name ?? "My stocks", assets: chosen, types: wl?.types, thresholds: wl?.thresholds, active: true };
      $("#save").disabled = true;
      const r = wl ? await api("PUT", `/guard/watchlists/${wl.id}`, body) : await api("POST", "/guard/watchlists", body);
      $("#save").disabled = false;
      if (r.ok) { say(`Saved. Watching ${chosen.length} stock${chosen.length === 1 ? "" : "s"}.`); stocks(); } else fail(r, "Not saved");
    });
  }

  async function alerts() {
    shell(loading("Alerts", "Choose where your team's alerts go."));
    const r = await api("GET", "/guard/endpoints");
    if (state.page !== "alerts") return;
    const eps = Array.isArray(r.data) ? r.data : [];
    const tg = eps.find((e) => e.kind === "telegram"), dc = eps.find((e) => e.kind === "discord"), hooks = eps.filter((e) => (e.kind ?? "webhook") === "webhook");
    const status = (e) => !e ? `<span class="pill">Not connected</span>` : e.active ? `<span class="pill ok">Connected</span>` : `<span class="pill bad">${esc(e.disabled_reason === "paused by the account" ? "Paused" : "Switched off")}</span>`;
    const kinds = (e) => `<h3 style="margin-top:18px">Alert me when</h3><div class="toggles">${GROUPS.map(([t, d, ks], i) => {
      const on = !e.types || ks.every((k) => e.types.includes(k));
      return `<div class="tog"><div class="t"><div>${esc(t)}</div><div>${esc(d)}</div></div><button class="switch${on ? " on" : ""}" data-ep="${esc(e.id)}" data-g="${i}" aria-label="${esc(t)}" aria-pressed="${on}"></button></div>`;
    }).join("")}</div>`;
    const actions = (e) => `<div class="row" style="margin-top:12px"><button class="btn small" data-test="${esc(e.id)}">Test alert</button>${e.active ? "" : `<button class="btn small" data-resume="${esc(e.id)}">Turn back on</button>`}<button class="btn small danger" data-del="${esc(e.id)}">Disconnect</button></div>${e.disabled_reason && e.disabled_reason !== "paused by the account" ? `<div class="notice bad">${esc(e.disabled_reason)}</div>` : ""}`;
    $("#main").innerHTML = `<div class="crumbs">guard / alerts</div><h1>Alerts</h1><p class="sub">Choose where your team's alerts go. Each channel can get all alert kinds or only some.</p>
      <div class="grid2">
        <div class="card"><div class="head"><div class="logo tg">${TG}</div><div class="grow"><div class="row"><h2>Telegram</h2>${status(tg)}</div>${tg?.label ? `<div class="dim">${esc(tg.label)}</div>` : ""}</div></div>
          ${tg ? `<div class="dim">Connected ${esc(day(tg.created_at))}</div>${actions(tg)}${kinds(tg)}`
            : `<p class="muted">Get alerts in a Telegram chat. Press Connect, then press Start in keldrin's bot.</p><button class="btn primary" id="tg">Connect Telegram</button><div id="tgmsg"></div>`}
        </div>
        <div>
          <div class="card"><div class="head"><div class="logo dc">${DC}</div><div class="grow"><div class="row"><h2>Discord</h2>${status(dc)}</div>${dc ? `<div class="dim mono">${esc(dc.url ?? "")}</div>` : ""}</div></div>
            ${dc ? `${actions(dc)}${kinds(dc)}<hr class="sep"><label class="f">Use a different channel</label>` : `<p class="muted">Paste a Discord webhook URL to get alerts in any channel.</p>`}
            <input class="input mono" id="dcurl" placeholder="https://discord.com/api/webhooks/…" autocomplete="off" spellcheck="false">
            <button class="btn primary wide" id="dcsave" style="margin-top:10px">Save</button>
          </div>
          <div class="card"><h3>How to get a Discord webhook URL</h3><ol class="steps">
            <li>Open your Discord server, pick a channel, then Edit Channel</li>
            <li>Go to Integrations, then Webhooks, then New Webhook</li>
            <li>Copy the webhook URL and paste it above</li></ol></div>
        </div>
      </div>
      <div class="card"><div class="head"><div class="logo wh">${ic("hook")}</div><div class="grow"><h2>Webhooks</h2><div class="dim">For your own code: keldrin sends each alert as signed JSON to your URL.</div></div></div>
        <div class="list">${hooks.length ? hooks.map((e) => `<div class="item"><div class="grow"><div class="mono">${esc(e.url)}</div><div class="dim">Signing secret starts ${esc(e.secret_prefix ?? "")}… · added ${esc(day(e.created_at))}</div></div>${status(e)}<button class="btn small" data-test="${esc(e.id)}">Test</button>${e.active ? "" : `<button class="btn small" data-resume="${esc(e.id)}">Turn on</button>`}<button class="btn small danger" data-del="${esc(e.id)}">Remove</button></div>`).join("") : `<div class="empty">No webhooks yet.</div>`}</div>
        <div class="row" style="margin-top:12px"><input class="input mono" id="whurl" placeholder="https://your-server.example/keldrin" style="flex:1;min-width:220px"><button class="btn" id="whadd">Add webhook</button></div>
        <p class="help">How to check the signature: <a href="https://usekeldrin.co/docs">keldrin docs</a>.</p>
      </div>`;
    $("#tg")?.addEventListener("click", async () => {
      const x = await api("POST", "/channels/telegram", {});
      if (!x.ok) { $("#tgmsg").innerHTML = `<div class="notice bad">${esc(x.error?.code === "NOT_CONFIGURED" ? "Telegram alerts aren't switched on yet. keldrin is setting up its Telegram bot; use Discord or a webhook for now." : x.error?.message ?? "Telegram didn't connect. Try again.")}</div>`; return; }
      window.open(x.data.url, "_blank", "noopener");
      $("#tgmsg").innerHTML = `<div class="notice">Telegram opened keldrin's bot. Press <b>Start</b> there. The link works once, for 10 minutes. <a href="${esc(x.data.url)}" target="_blank" rel="noopener">Open it again</a><div class="row" style="margin-top:10px"><button class="btn small" id="tgdone">I pressed Start</button></div></div>`;
      $("#tgdone").addEventListener("click", alerts);
    });
    $("#dcsave").addEventListener("click", async () => {
      const url = $("#dcurl").value.trim();
      if (!url) return;
      const x = await api("POST", "/channels/discord", { url });
      if (x.ok) { say("Discord connected. Send a test alert to check it."); alerts(); } else fail(x, "Discord");
    });
    $("#whadd").addEventListener("click", async () => {
      const url = $("#whurl").value.trim();
      if (!url) return;
      const x = await api("POST", "/guard/endpoints", { url });
      if (!x.ok) return fail(x, "Webhook");
      shownOnce("Webhook added", "This is the webhook's signing secret. Copy it now: keldrin keeps it only encrypted and won't show it again.", x.data.secret, alerts);
    });
    $$("[data-test]").forEach((b) => b.addEventListener("click", async () => {
      b.disabled = true;
      const x = await api("POST", `/guard/endpoints/${b.dataset.test}/test`, {});
      b.disabled = false;
      // instant test alerts (051): sent at once; if that fails, Guard retries within a few minutes
      if (!x.ok) return fail(x, "Test");
      x.data?.status === "delivered" ? say("Test alert sent. It should be there now.")
        : say(`Couldn't send it just now${x.data?.error ? ` (${x.data.error})` : ""}. Guard will try again within a few minutes.`);
    }));
    $$("[data-resume]").forEach((b) => b.addEventListener("click", async () => { const x = await api("PATCH", `/guard/endpoints/${b.dataset.resume}`, { active: true }); x.ok ? alerts() : fail(x, "Not turned on"); }));
    $$("[data-del]").forEach((b) => b.addEventListener("click", async () => {
      if (!confirm("Stop sending alerts here?")) return;
      const x = await api("DELETE", `/guard/endpoints/${b.dataset.del}`);
      x.ok ? (say("Disconnected."), alerts()) : fail(x, "Not removed");
    }));
    $$(".switch[data-ep]").forEach((b) => b.addEventListener("click", async () => {
      const e = eps.find((x) => x.id === b.dataset.ep);
      const cur = new Set(e.types ?? ALL_KINDS), g = GROUPS[Number(b.dataset.g)][2], on = b.classList.contains("on");
      g.forEach((k) => (on ? cur.delete(k) : cur.add(k)));
      if (!cur.size) return say("Keep at least one kind on, or disconnect the channel.", true);
      b.classList.toggle("on", !on);
      const x = await api("PUT", `/channels/${e.id}/types`, { types: [...cur] });
      if (x.ok) e.types = x.data.types; else { b.classList.toggle("on", on); fail(x, "Not saved"); }
    }));
  }

  async function events() {
    shell(loading("Events", "Every alert for your team's stocks."));
    const [r, list] = await Promise.all([api("GET", "/guard/events?limit=100"), assets()]);
    if (state.page !== "events") return;
    const ev = Array.isArray(r.data) ? r.data : [];
    $("#main").innerHTML = `<div class="crumbs">guard / events</div><h1>Events</h1><p class="sub">Every alert for your team's stocks, newest first. Facts from keldrin's records; not advice or a trading signal.</p>
      <div class="card"><div class="list">${ev.length ? ev.map((x) => eventRow(x, list)).join("") : `<div class="empty">No alerts yet.</div>`}</div></div>`;
  }

  async function keys() {
    shell(loading("API keys", "Keys for your own code."));
    const r = await api("GET", "/keys");
    if (state.page !== "keys") return;
    const ks = Array.isArray(r.data) ? r.data : [];
    const live = ks.filter((k) => !k.revoked_at);
    $("#main").innerHTML = `<div class="crumbs">guard / api keys</div><h1>API keys</h1><p class="sub">Only needed if your own code calls keldrin Guard. You don't need a key to use this app.</p>
      <div class="card"><div class="head"><h2 class="grow">Your team's keys</h2><span class="dim">${live.length} of 5</span></div>
        <div class="list">${ks.length ? ks.map((k) => `<div class="item"><div class="grow"><div class="mono">${esc(k.prefix)}…</div><div class="dim">${esc(k.label ?? "No name")} · made ${esc(day(k.created_at))}${k.last_used_at ? " · last used " + esc(when(k.last_used_at)) : " · never used"}</div></div>${k.revoked_at ? `<span class="pill">Cancelled</span>` : `<button class="btn small danger" data-rev="${esc(k.prefix)}">Cancel</button>`}</div>`).join("") : `<div class="empty">No keys yet.</div>`}</div>
        <div class="row" style="margin-top:14px"><input class="input" id="klabel" maxlength="60" placeholder="Name, e.g. trading bot" style="flex:1;min-width:200px"><button class="btn primary" id="kmake"${live.length >= 5 ? " disabled" : ""}>Make a key</button></div>
        <p class="help">A new key is shown once. keldrin keeps only a fingerprint of it. Cancel a key here if it leaks.</p>
      </div>`;
    $("#kmake").addEventListener("click", async () => {
      const x = await api("POST", "/keys", { label: $("#klabel").value.trim() || null });
      if (!x.ok) return fail(x, "No key made");
      shownOnce("Your new API key", "Copy it now and keep it somewhere safe. keldrin won't show it again.", x.data.key, keys);
    });
    $$("[data-rev]").forEach((b) => b.addEventListener("click", async () => {
      if (!confirm("Cancel this key? Code using it stops working at once.")) return;
      const x = await api("DELETE", `/keys/${b.dataset.rev}`);
      x.ok ? (say("Key cancelled."), keys()) : fail(x, "Not cancelled");
    }));
  }

  function shownOnce(title, text, secret, after) {
    const m = document.createElement("div");
    m.className = "modal-bg";
    m.innerHTML = `<div class="card modal"><h2>${esc(title)}</h2><p class="muted">${esc(text)}</p><div class="copy"><code>${esc(secret)}</code><button class="btn small" id="cp">Copy</button></div><div class="row" style="margin-top:16px;justify-content:flex-end"><button class="btn primary" id="done">I've saved it</button></div></div>`;
    document.body.appendChild(m);
    $("#cp", m).addEventListener("click", () => navigator.clipboard.writeText(secret).then(() => say("Copied.")));
    $("#done", m).addEventListener("click", () => { m.remove(); after(); });
  }

  // ---- credits ----
  const eth = () => window.ethereum;
  const hex = (s) => "0x" + [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, "0")).join("");
  async function credits() {
    shell(loading("Credits", "Your team's prepaid credit."));
    const [c, w] = await Promise.all([api("GET", "/guard/credits"), api("GET", "/guard/wallets")]);
    if (state.page !== "credits") return;
    const d = c.data ?? {}, wallets = Array.isArray(w.data) ? w.data : [];
    const lines = Array.isArray(d.lines) ? d.lines.slice(0, 12) : [];
    $("#main").innerHTML = `<div class="crumbs">guard / credits</div><h1>Credits</h1><p class="sub">Prepaid credit for Guard, paid in USDC on Base.</p>${creditBanner(d.usage)}
      <div class="grid2">
        <div>
          <div class="card"><h3>Balance</h3><div style="font-size:32px;font-weight:650">${usd(d.balance_usd ?? 0)}</div>
            <div class="dim">${usd(d.gift_usd ?? 0)} from keldrin · ${usd(d.paid_usd ?? 0)} paid</div>
            ${(d.gifts_expiring ?? []).length ? `<div class="notice">${d.gifts_expiring.map((g) => `${usd(g.usd)} of credit from keldrin expires ${esc(day(g.expires_at))}`).join("<br>")}</div>` : ""}
            <p class="help">${esc(cap(d.rules ?? ""))}.</p></div>
          ${d.usage ? `<div class="card"><h3>Usage</h3>
            ${Number(d.usage.per_day_usd) > 0
              ? `<div style="font-size:20px;font-weight:600">${esc(perStock(d.usage.per_day_usd))} a day</div>
                 <div class="dim">${d.usage.stocks_watched} stock${d.usage.stocks_watched === 1 ? "" : "s"} watched × ${esc(perStock(d.usage.per_stock_per_day_usd))} per stock a day${d.usage.days_left !== null ? ` · about ${d.usage.days_left} day${d.usage.days_left === 1 ? "" : "s"} left` : ""}</div>`
              : `<div style="font-size:20px;font-weight:600">No daily charge yet</div><div class="dim">${d.usage.stocks_watched} stock${d.usage.stocks_watched === 1 ? "" : "s"} watched. The daily amount per stock will show here before it starts.</div>`}
            <p class="help">Credits are used per stock watched, once a day. Alerts are included; test alerts are never charged. Watch fewer stocks to use less.</p></div>` : ""}
          <div class="card"><h3>History</h3><div class="list">${lines.length ? lines.map((l) => `<div class="item"><div class="grow"><div>${esc(l.reason ?? l.kind)}</div><div class="dim">${esc(when(l.at))}</div></div><b style="color:${Number(l.usd) < 0 ? "var(--text-secondary)" : "var(--ok)"}">${Number(l.usd) < 0 ? "−" + usd(-l.usd) : "+" + usd(l.usd)}</b></div>`).join("") : `<div class="empty">Nothing yet.</div>`}</div></div>
        </div>
        <div>
          <div class="card"><div class="head"><h2 class="grow">Add credit</h2></div>
            <h3>1. Your wallet</h3>
            ${wallets.length ? `<div class="list">${wallets.map((x) => `<div class="item"><div class="grow mono">${esc(x.address)}</div><span class="pill ok">Connected</span><button class="btn small danger" data-unlink="${esc(x.address)}">Remove</button></div>`).join("")}</div>`
              : `<p class="muted" style="margin-top:0">Connect the wallet you'll pay from. You sign a short message; it's free and moves no money.</p>`}
            <button class="btn${wallets.length ? "" : " primary"}" id="connect">${wallets.length ? "Connect another wallet" : "Connect wallet"}</button>
            <h3 style="margin-top:20px">2. Amount</h3>
            <div class="chips">${[10, 25, 50, 100].map((v) => `<button class="chip" data-amt="${v}">$${v}</button>`).join("")}<input class="input" id="amt" inputmode="decimal" placeholder="Other" style="width:110px"></div>
            <p class="help">From $5 to $1,000 per payment, in USDC on Base.</p>
            <h3 style="margin-top:20px">3. Pay</h3>
            <button class="btn primary wide" id="pay"${wallets.length ? "" : " disabled"}>Pay with my wallet</button>
            <div id="paymsg"></div>
            <details style="margin-top:16px"><summary class="muted" style="cursor:pointer">I already sent USDC from a connected wallet</summary>
              <label class="f">Transaction hash</label><div class="row"><input class="input mono" id="tx" placeholder="0x…" style="flex:1;min-width:200px"><button class="btn" id="claim">Add it</button></div>
              <p class="help">Send USDC on Base to <span class="mono">${TREASURY}</span> from a connected wallet, then paste the hash here.</p></details>
            <details style="margin-top:10px"><summary class="muted" style="cursor:pointer">Pay with an x402 link instead</summary>
              <p class="help">For agents and x402 wallets. A one-time link for $10, $50 or $200, valid 30 minutes.</p>
              <div class="chips">${[10, 50, 200].map((v) => `<button class="chip" data-pack="${v}">$${v} link</button>`).join("")}</div><div id="linkmsg"></div></details>
          </div>
        </div>
      </div>`;
    let amount = null;
    $$("[data-amt]").forEach((b) => b.addEventListener("click", () => { amount = Number(b.dataset.amt); $("#amt").value = ""; $$("[data-amt]").forEach((x) => x.classList.toggle("on", x === b)); }));
    $("#amt").addEventListener("input", (e) => { amount = Number(e.target.value.replace(/[$,\s]/g, "")) || null; $$("[data-amt]").forEach((x) => x.classList.remove("on")); });
    $("#connect").addEventListener("click", connectWallet);
    $$("[data-unlink]").forEach((b) => b.addEventListener("click", async () => {
      if (!confirm("Remove this wallet? Payments from it can't be added after that.")) return;
      const x = await api("DELETE", `/guard/wallets/${b.dataset.unlink}`);
      x.ok ? credits() : fail(x, "Not removed");
    }));
    $("#pay").addEventListener("click", () => payWithWallet(amount, wallets.map((x) => x.address.toLowerCase())));
    $("#claim").addEventListener("click", () => claim($("#tx").value.trim(), $("#paymsg")));
    $$("[data-pack]").forEach((b) => b.addEventListener("click", async () => {
      const x = await api("POST", "/guard/credits/topup", { pack: Number(b.dataset.pack) });
      if (!x.ok) return fail(x, "No link");
      $("#linkmsg").innerHTML = `<div class="box" style="margin-top:10px"><div class="copy"><code>${esc(x.data.pay_url)}</code><button class="btn small" id="cplink">Copy</button></div><p class="help">Works once, until ${esc(when(x.data.expires_at))}. Your balance goes up when the payment settles.</p></div>`;
      $("#cplink").addEventListener("click", () => navigator.clipboard.writeText(x.data.pay_url).then(() => say("Copied.")));
    }));
  }
  async function connectWallet() {
    if (!eth()) return say("No browser wallet found. Open this page in a browser with Rabby, MetaMask or Coinbase Wallet.", true);
    try {
      const [address] = await eth().request({ method: "eth_requestAccounts" });
      const ch = await api("POST", "/guard/wallets/challenge", { address });
      if (!ch.ok) return fail(ch, "Wallet");
      const signature = await eth().request({ method: "personal_sign", params: [hex(ch.data.message), address] });
      const x = await api("POST", "/guard/wallets", { address, message: ch.data.message, signature });
      x.ok ? (say("Wallet connected."), credits()) : fail(x, "Wallet");
    } catch (e) { if (e?.code !== 4001) say("The wallet didn't finish. Try again.", true); }
  }
  async function payWithWallet(amount, connected) {
    const msg = $("#paymsg");
    if (!amount || amount < 5 || amount > 1000) return say("Pick an amount from $5 to $1,000.", true);
    if (!eth()) return say("No browser wallet found.", true);
    try {
      const [from] = await eth().request({ method: "eth_requestAccounts" });
      if (!connected.includes(from.toLowerCase())) return say("Your wallet is on an account that isn't connected here. Switch account or connect it first.", true);
      const chain = await eth().request({ method: "eth_chainId" });
      if (chain !== "0x2105") await eth().request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x2105" }] });
      if ((await eth().request({ method: "eth_chainId" })) !== "0x2105") return say("Switch your wallet to the Base network, then press Pay again. Nothing was sent.", true);
      const cents = Math.round(amount * 100); amount = cents / 100;
      const micros = BigInt(cents) * 10000n;
      const data = "0xa9059cbb" + TREASURY.slice(2).toLowerCase().padStart(64, "0") + micros.toString(16).padStart(64, "0");
      msg.innerHTML = `<div class="notice">Confirm the ${usd(amount)} USDC payment in your wallet.</div>`;
      const tx = await eth().request({ method: "eth_sendTransaction", params: [{ from, to: USDC, data, value: "0x0", chainId: "0x2105" }] });
      await claim(tx, msg, true);
    } catch (e) {
      msg.innerHTML = e?.code === 4001 ? "" : `<div class="notice bad">The payment didn't go through in your wallet. Nothing was sent.</div>`;
    }
  }
  async function claim(tx, msg, waiting = false) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(tx)) return say("Paste the transaction hash (0x + 64 characters).", true);
    for (let i = 0; i < 16; i++) {
      msg.innerHTML = `<div class="notice">Payment sent. Waiting for Base to confirm it (usually about a minute)… <span class="mono">${esc(tx.slice(0, 10))}…</span></div>`;
      const x = await api("POST", "/guard/credits/claim", { tx });
      if (x.ok) { msg.innerHTML = `<div class="notice ok">Added ${usd(x.data?.credited_usd ?? x.data?.usd ?? "")} to your credit.</div>`; setTimeout(credits, 1800); return; }
      const code = x.error?.code;
      if (!["TOO_NEW", "NOT_FOUND", "UNAVAILABLE"].includes(code) || (!waiting && code !== "TOO_NEW")) { msg.innerHTML = `<div class="notice bad">${esc(x.error?.message ?? "Couldn't add it")}</div>`; return; }
      await new Promise((r) => setTimeout(r, 15000));
    }
    msg.innerHTML = `<div class="notice">Base hasn't confirmed it yet. Your payment is safe: paste the hash under "I already sent USDC" in a few minutes.<br><span class="mono">${esc(tx)}</span></div>`;
  }

  async function account() {
    const me = state.me;
    shell(`<div class="crumbs">guard / account</div><h1>Account</h1><p class="sub">Your sign-in and your team.</p>
      <div class="grid2">
        <div class="card"><div class="head"><div class="avatar" style="width:56px;height:56px;font-size:20px">${esc((me.label ?? me.name ?? "?").replace(/^@/, "").slice(0, 1).toUpperCase())}</div><div class="grow"><h2>${esc(me.label ?? "Signed in")}</h2><div class="dim">Signed in with ${esc(String(me.label ?? "").startsWith("@") ? "X" : "Google")}</div></div></div>
          <hr class="sep"><p class="help">Your name and email are managed by your X or Google account. keldrin stores your sign-in ID and this label, nothing else from them.</p>
          <button class="btn danger" id="out2">Sign out</button></div>
        <div class="card"><h3>Team</h3><div class="list">
          <div class="item"><div class="grow muted">Team</div><b>${esc(me.name ?? "")}</b></div>
          <div class="item"><div class="grow muted">Plan</div><b>${esc(cap(me.plan ?? ""))}</b></div>
          <div class="item"><div class="grow muted">Team ID</div><span class="mono">${esc(me.account ?? "")}</span></div></div>
          <p class="help">To add teammates or change plan, <a href="${FEEDBACK}">contact keldrin</a>.</p></div>
      </div>`);
    $("#out2").addEventListener("click", signOut);
  }

  const PAGE_FN = { overview, stocks, alerts, events, keys, credits, account };
  function render() {
    if (state.me === undefined) { root.innerHTML = `<div class="boot">Loading…</div>`; return; }
    if (!state.me) return signInScreen();
    if (!state.me.member) return codeScreen();
    PAGE_FN[state.page]();
  }

  (async () => {
    state.page = fromHash();
    const q = new URLSearchParams(location.search);
    if (q.get("privy_oauth_code") && q.get("privy_oauth_state")) { state.me = null; root.innerHTML = `<div class="boot">Signing you in…</div>`; if (await finishSignIn(q)) return render(); }
    const r = await api("GET", "/me");
    state.me = r.ok ? r.data : null;
    if (r.status === 403) say(r.error?.message ?? "This sign-in is switched off.", true);
    render();
  })();
})();

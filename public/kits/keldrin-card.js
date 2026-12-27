// keldrin check card: a copy-paste preview card for launchpads and apps (keldrin Launch Kit, 2026-12-26).
// No dependencies, no key. Copy this file into your app (please self-host it rather than loading it from
// usekeldrin.co). Usage:
//   import { renderKeldrinCard } from "./keldrin-card.js";
//   renderKeldrinCard(document.getElementById("kc"), "NVDAc", { client: "your-app-name" });
//
// Honest by design: it shows "Not enough information" and "Check failed" as clearly as a pass, and if keldrin
// cannot be reached it says so instead of showing a pass. It never says "safe": keldrin reports facts with
// sources, never a trading signal. MIT licence.

const API = "https://usekeldrin.co";
const STATUS = {
  all_checks_passed: ["All checks passed", "ok"],
  review_required: ["Needs review", "review"],
  insufficient_information: ["Not enough information", "unknown"],
  verification_failed: ["Check failed", "fail"],
};
const LABEL = {
  identity: "Real issued token", issuance: "Issued supply", nav_feed: "Official price feed", nav_freshness: "Price freshness",
  market_session: "Market session", dex_price: "DEX price", nav_dex_gap: "DEX vs official price", liquidity: "Liquidity",
  corporate_action: "Dividends and splits", multiplier: "Multiplier",
};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const ago = (t) => { if (!Number.isFinite(Date.parse(t))) return "time unknown"; const s = Math.max(0, (Date.now() - Date.parse(t)) / 1000); return s < 90 ? "just now" : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 172800 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`; };

const CSS = `.kc{font:14px/1.45 Inter,system-ui,sans-serif;color:#0A0A0A;border:1px solid #0A0A0A;background:#fff;max-width:420px}
.kc-h{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid #E3E6EC}
.kc-sym{font-weight:700;font-size:16px}.kc-by{font:11px/1 'JetBrains Mono',monospace;color:#6B6B76;letter-spacing:.06em;text-transform:uppercase}
.kc-s{display:inline-block;font:11px/1 'JetBrains Mono',monospace;letter-spacing:.06em;text-transform:uppercase;padding:5px 7px;border:1px solid currentColor}
.kc-s.ok{color:#0A7A3D}.kc-s.review{color:#9A5B00}.kc-s.unknown{color:#6B6B76}.kc-s.fail{color:#C0182B}
.kc ul{list-style:none;margin:0;padding:6px 14px}.kc li{display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-bottom:1px solid #F0F2F5}.kc li:last-child{border-bottom:0}
.kc li span:last-child{font:12px/1.4 'JetBrains Mono',monospace;text-align:right}.kc .r-pass{color:#0A7A3D}.kc .r-review{color:#9A5B00}.kc .r-fail{color:#C0182B}.kc .r-unknown,.kc .r-info{color:#6B6B76}
.kc-f{display:flex;justify-content:space-between;gap:10px;padding:10px 14px;border-top:1px solid #E3E6EC;font-size:12px;color:#6B6B76}.kc-f a{color:#0000FF}
.kc-err{padding:14px;color:#6B6B76}`;

function styles() {
  if (typeof document === "undefined" || document.getElementById("kc-css")) return;
  const s = document.createElement("style"); s.id = "kc-css"; s.textContent = CSS; document.head.appendChild(s);
}

/** Fetch keldrin's Asset Check for a token (ticker like NVDAc, or a contract). Resolves to the check; to
 * { not_tracked: true } when keldrin does not track that token as a tokenized stock (404 UNKNOWN_ASSET or an
 * unknown ticker); or to null when keldrin could not answer (network, timeout, server error). */
export async function fetchKeldrinCheck(token, { client = "", timeoutMs = 8000 } = {}) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const q = client ? `?client=${encodeURIComponent(client)}` : "";
    const r = await fetch(`${API}/v1/assets/${encodeURIComponent(token)}/check${q}`, { signal: ctl.signal });
    if (r.status === 404 || r.status === 400) { const e = (await r.json().catch(() => ({}))).error?.code; if (e === "UNKNOWN_ASSET" || e === "BAD_ADDRESS") return { not_tracked: true }; }
    if (!r.ok) return null;
    return (await r.json()).data ?? null;
  } catch { return null; } finally { clearTimeout(t); }
}

/** Render the card into an element. Returns the check (or null). Never shows a pass when keldrin could not answer. */
export async function renderKeldrinCard(el, token, opts = {}) {
  styles();
  el.innerHTML = `<div class="kc"><div class="kc-err">Checking ${esc(token)} with keldrin…</div></div>`;
  const d = await fetchKeldrinCheck(token, opts);
  if (d?.not_tracked) { el.innerHTML = `<div class="kc"><div class="kc-err"><b>${esc(token)}</b> is not a tokenized stock keldrin tracks. If it uses a stock's name or ticker, it is not the issued token.</div></div>`; return d; }
  if (!d || !d.status) { el.innerHTML = `<div class="kc"><div class="kc-err">keldrin check unavailable right now. Not checked: treat as unverified.</div></div>`; return null; }
  const [label, cls] = STATUS[d.status] ?? ["Not enough information", "unknown"];
  const keys = opts.checks ?? ["identity", "nav_freshness", "market_session", "liquidity", "corporate_action"];
  // always show any check that is not a pass or information, so a red or grey badge is never unexplained
  const rows = (d.checks ?? []).filter((c) => keys.includes(c.id) || (c.result !== "pass" && c.result !== "info")).map((c) =>
    `<li><span>${esc(LABEL[c.id] ?? c.id)}</span><span class="r-${esc(c.result)}" title="${esc(c.detail)}">${esc(c.result === "pass" ? (c.id === "dex_price" && c.evidence?.corroborated === false ? "pass · one pool" : "pass") : c.result === "info" ? info(c) : c.result)}</span></li>`).join("");
  const n = d.counts ?? {};
  el.innerHTML = `<div class="kc" data-status="${esc(d.status)}">
  <div class="kc-h"><div><div class="kc-sym">${esc(d.symbol ?? token)}</div><div class="kc-by">checked by keldrin</div></div><span class="kc-s ${cls}">${esc(label)}</span></div>
  <ul>${rows}</ul>
  <div class="kc-f"><span>${Number(n.pass) || 0} passed · ${Number(n.review) || 0} to review · ${Number(n.fail) || 0} failed · ${Number(n.unknown) || 0} unknown · ${esc(ago(d.checked_at))}</span><a href="${API}/explorer?token=${encodeURIComponent(d.token)}" target="_blank" rel="noopener">Full check ↗</a></div>
</div>`;
  return d;
}
function info(c) {
  const e = c.evidence ?? {};
  if (c.id === "liquidity" && Number.isFinite(Number(e.depth_2pct_usd))) return `~$${Math.round(Number(e.depth_2pct_usd)).toLocaleString("en-US")} to move price 2% (${e.single_pool === true ? "only pool" : "main pool"})${e.depth_capped_by_balance ? ", capped by pool balance" : ""}`;
  if (c.id === "multiplier" && e.shares_per_token != null) return `${e.shares_per_token} share per token`;
  return short(c.detail);
}
function short(s) { s = String(s ?? ""); return s.length > 34 ? s.slice(0, 32) + "…" : s; }

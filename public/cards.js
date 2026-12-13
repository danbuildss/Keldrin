// keldrin share cards (founder-approved 2026-12-13): three locked templates drawn only from live /v1 data.
// There is no free-text input anywhere: titles, labels and the footer are fixed here, every value comes from the
// API response, and the flags (NAV stale/unavailable, no DEX price, thin market, outside regular hours) cannot be turned off.
// The pure functions below (rows, labels, source lines) are unit-tested in test/cards.test.ts; drawing needs a canvas.

export const W = 1600, H = 900;
export const COLORS = { ink: "#111111", blue: "#0000FF", white: "#FFFFFF", mute: "#6B6B73", line: "#E3E6EC", tint: "#EEF0FF", warn: "#B45309" };
export const FOOTER_TAIL = "facts, not advice";
export const TEMPLATES = {
  gap: { title: "DEX price vs official NAV", kicker: "TOKENIZED STOCKS ON BASE", source: "usekeldrin.co/v1/overview", live: "usekeldrin.co/gaps" },
  week: { title: "Dividends and splits expected in the next 7 days", kicker: "WEEK AHEAD · TOKENIZED STOCKS ON BASE", source: "usekeldrin.co/v1/events?within_days=7", live: "usekeldrin.co/cards" },
  stock: { title: "Verified snapshot", kicker: "TOKENIZED STOCK ON BASE", source: "usekeldrin.co/v1/overview", live: "usekeldrin.co/gaps" },
};

const num = (v) => (v === null || v === undefined || v === "" || !isFinite(Number(v)) ? null : Number(v));
export const usd = (v, d = 2) => { const n = num(v); return n === null ? "—" : "$" + n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }); };
export const usd0 = (v) => { const n = num(v); return n === null ? "—" : "$" + Math.round(n).toLocaleString("en-US"); };
export const signedPct = (v) => { const n = num(v); return n === null ? null : (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n).toFixed(2) + "%"; };

/** "13 Dec 2026, 18:32 UTC" from an ISO time; "unknown time" if missing. */
export function asOfLabel(iso) {
  const t = new Date(iso ?? "");
  if (isNaN(t)) return "unknown time";
  const M = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const p = (n) => String(n).padStart(2, "0");
  return `${t.getUTCDate()} ${M[t.getUTCMonth()]} ${t.getUTCFullYear()}, ${p(t.getUTCHours())}:${p(t.getUTCMinutes())} UTC`;
}
/** The locked footer printed on every card. */
export const footerLine = (kind, asOf) => `source: ${TEMPLATES[kind].source} · as of ${asOfLabel(asOf)} · ${FOOTER_TAIL}`;
/** The citation line people paste under the image ("Copy source"). */
export const sourceReply = (kind, asOf, symbol) =>
  `Source: ${TEMPLATES[kind].source}${symbol ? ` (${symbol})` : ""} · as of ${asOfLabel(asOf)} · live: ${TEMPLATES[kind].live} · ${FOOTER_TAIL}`;

/** One row of the gap table. The gap is withheld whenever the NAV is stale or missing, even if a value was sent. */
export const OFF_HOURS = "outside regular hours";
export function gapRow(s) {
  // Fail closed like the API: a gap is only shown against a NAV whose freshness is "fresh" or "expected_closed".
  const navMissing = !s?.nav?.nav || !!s?.nav_unavailable_reason;
  const state = s?.staleness?.state;
  const navOk = !navMissing && (state === "fresh" || state === "expected_closed");
  const dexPrice = num(s?.dex?.price_usd);
  const flags = [];
  if (navMissing) flags.push("NAV unavailable");
  else if (state === "unexpectedly_stale") flags.push("NAV stale");
  else if (!navOk) flags.push("NAV freshness unknown");
  if (dexPrice === null) flags.push("no DEX price");
  if (s?.dex?.thin_market === true) flags.push("thin market");
  if (navOk && dexPrice !== null && s?.dex?.gap_reflects_market_closure === true) flags.push(OFF_HOURS);
  const gap = !navOk || dexPrice === null ? null : signedPct(s?.dex?.nav_premium_pct);
  return {
    symbol: String(s?.symbol ?? "?"),
    nav: navOk ? usd(s.nav.nav) : "—",
    dex: dexPrice === null ? "—" : usd(dexPrice),
    gap: gap ?? (!navOk && dexPrice !== null ? "withheld" : "—"),
    depth: dexPrice === null ? "—" : usd0(s?.dex?.depth_2pct_usd),
    flags,
  };
}
export const gapRows = (overview) => (overview?.data?.stocks ?? []).map(gapRow);

/** Plain words for the US session label from /v1/overview data.market. */
export function sessionLabel(market) {
  const s = market?.session;
  const words = { open: "US market open", pre: "US pre-market", after: "US after-hours", closed: "US market closed", weekend: "US market closed (weekend)", holiday: "US market closed (holiday)" };
  return words[s] ?? (s ? `US session: ${s}` : "US session unknown");
}

/** One row of the week-ahead table. */
export function weekRow(e) {
  const type = String(e?.event_type ?? "action");
  const per = num(e?.per_share);
  const r = {
    symbol: String(e?.ticker ?? "?"),
    action: type.charAt(0).toUpperCase() + type.slice(1),
    perShare: per === null ? "—" : "$" + String(per) + " per share",
    date: String(e?.expected_adjustment_date ?? "—"),
    status: e?.adjusted_at ? "applied onchain" : "not yet applied",
    filingUrl: typeof e?.sec_filing_url === "string" && e.sec_filing_url.startsWith("https://www.sec.gov/") ? e.sec_filing_url : null,
  };
  r.filing = r.filingUrl ? "SEC filing" : "no filing linked";
  return r;
}
export const weekRows = (events) =>
  (events?.data ?? []).map(weekRow).sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol));

/** The single-stock card's fields; null if the symbol is not in the overview. */
export function stockCard(overview, symbol) {
  const s = (overview?.data?.stocks ?? []).find((x) => x.symbol === symbol);
  if (!s) return null;
  const r = gapRow(s);
  return { ...r, session: sessionLabel(overview?.data?.market), navUpdated: s?.nav?.updated_at ?? null, block: s?.dex?.block ?? null };
}

/** Only known template names and known symbols are accepted from the URL; anything else is ignored. */
export function parseQuery(search, symbols) {
  const q = new URLSearchParams(search || "");
  const card = Object.hasOwn(TEMPLATES, q.get("card") ?? "") ? q.get("card") : "gap";
  const stock = symbols.includes(q.get("stock") ?? "") ? q.get("stock") : symbols[0] ?? null;
  return { card, stock };
}

// ---------------------------------------------------------------- drawing (browser only)

const LOGO = "M3 4h26l-5 24H8L3 4zm11 6v12h4V10h-4z";
function brand(ctx, x, y) {
  ctx.save();
  ctx.fillStyle = COLORS.blue; roundRect(ctx, x, y, 52, 52, 13); ctx.fill();
  ctx.translate(x + 10, y + 10); ctx.scale(1, 1);
  ctx.fillStyle = COLORS.white; ctx.fill(new Path2D(LOGO), "evenodd");
  ctx.restore();
  ctx.fillStyle = COLORS.ink; ctx.font = "700 34px Inter, system-ui, sans-serif"; ctx.textBaseline = "middle";
  ctx.fillText("keldrin", x + 66, y + 27);
}
function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
function fit(ctx, text, max) { let t = String(text); while (t.length > 1 && ctx.measureText(t).width > max) t = t.slice(0, -2) + "…"; return t; }

function frame(ctx, kind, asOf, extra) {
  const t = TEMPLATES[kind];
  ctx.fillStyle = COLORS.white; ctx.fillRect(0, 0, W, H);
  // faint watermark
  ctx.save(); ctx.translate(W / 2, H / 2 + 30); ctx.rotate(-0.18); ctx.fillStyle = "rgba(0,0,255,0.035)";
  ctx.font = "800 150px Inter, system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("usekeldrin.co", 0, 0); ctx.restore();
  brand(ctx, 64, 50);
  ctx.textAlign = "right"; ctx.textBaseline = "middle"; ctx.fillStyle = COLORS.blue; ctx.font = "500 20px 'JetBrains Mono', ui-monospace, monospace";
  ctx.fillText(t.kicker, W - 64, 76); ctx.textAlign = "left";
  ctx.fillStyle = COLORS.ink; ctx.font = "700 46px Inter, system-ui, sans-serif"; ctx.textBaseline = "alphabetic";
  ctx.fillText(extra?.title ?? t.title, 64, 168);
  // locked footer
  ctx.fillStyle = COLORS.line; ctx.fillRect(64, H - 84, W - 128, 2);
  ctx.fillStyle = COLORS.mute; ctx.font = "500 19px 'JetBrains Mono', ui-monospace, monospace"; ctx.textBaseline = "middle";
  { const line = footerLine(kind, asOf), room = W - 128 - (extra?.right ? 420 : 0);
    let px = 20; while (px > 12 && ctx.measureText(line).width > room) { px -= 1; ctx.font = ctx.font.replace(/\d+px/, px + "px"); }
    ctx.fillText(line, 64, H - 46); }
  if (extra?.right) { ctx.textAlign = "right"; ctx.fillText(fit(ctx, extra.right, 400), W - 64, H - 46); ctx.textAlign = "left"; }
}

function table(ctx, cols, rows, top, rowH) {
  ctx.textBaseline = "middle";
  ctx.font = "600 17px 'JetBrains Mono', ui-monospace, monospace"; ctx.fillStyle = COLORS.mute;
  for (const c of cols) { ctx.textAlign = c.align ?? "left"; ctx.fillText(c.label.toUpperCase(), c.x, top); }
  ctx.fillStyle = COLORS.line; ctx.fillRect(64, top + 20, W - 128, 2);
  rows.forEach((r, i) => {
    const y = top + 22 + rowH * (i + 0.5);
    if (i % 2 === 1) { ctx.fillStyle = "rgba(238,240,255,0.55)"; ctx.fillRect(64, y - rowH / 2, W - 128, rowH); }
    for (const c of cols) {
      ctx.textAlign = c.align ?? "left";
      const v = c.get(r);
      ctx.fillStyle = c.color ? c.color(r) : COLORS.ink;
      ctx.font = c.font ?? "500 24px Inter, system-ui, sans-serif";
      ctx.fillText(fit(ctx, v, c.max ?? 400), c.x, y);
    }
  });
  ctx.textAlign = "left";
}

const flagColor = (r) => (r.flags.some((f) => f !== OFF_HOURS) ? COLORS.warn : COLORS.mute);

export function drawGap(ctx, overview) {
  const rows = gapRows(overview);
  frame(ctx, "gap", overview?.meta?.as_of, { right: sessionLabel(overview?.data?.market) });
  const rowH = Math.min(46, (H - 84 - 232 - 22) / Math.max(rows.length, 1));
  table(ctx, [
    { label: "stock", x: 64, get: (r) => r.symbol, font: "700 24px Inter, system-ui, sans-serif", max: 200 },
    { label: "official NAV", x: 470, align: "right", get: (r) => r.nav },
    { label: "main DEX price", x: 720, align: "right", get: (r) => r.dex },
    { label: "gap vs NAV", x: 930, align: "right", get: (r) => r.gap, font: "700 24px Inter, system-ui, sans-serif", color: (r) => (r.gap === "withheld" ? COLORS.warn : COLORS.blue) },
    { label: "2% depth", x: 1130, align: "right", get: (r) => r.depth },
    { label: "flags", x: 1180, get: (r) => r.flags.join(" · ") || "—", font: "500 20px Inter, system-ui, sans-serif", color: flagColor, max: 356 },
  ], rows, 220, rowH);
}

export function drawWeek(ctx, events) {
  const rows = weekRows(events);
  frame(ctx, "week", events?.meta?.as_of);
  if (!rows.length) {
    ctx.fillStyle = COLORS.mute; ctx.font = "500 32px Inter, system-ui, sans-serif"; ctx.textBaseline = "middle";
    ctx.fillText("No dividends or splits are due in the next 7 days.", 64, 420);
    return;
  }
  const shown = rows.slice(0, 11);
  table(ctx, [
    { label: "stock", x: 64, get: (r) => r.symbol, font: "700 26px Inter, system-ui, sans-serif", max: 220 },
    { label: "action", x: 320, get: (r) => r.action },
    { label: "amount", x: 560, get: (r) => r.perShare, max: 300 },
    { label: "expected onchain", x: 900, get: (r) => r.date },
    { label: "status", x: 1140, get: (r) => r.status, font: "500 20px Inter, system-ui, sans-serif", color: () => COLORS.mute, max: 220 },
    { label: "source", x: 1536, align: "right", get: (r) => r.filing, font: "500 20px Inter, system-ui, sans-serif", color: () => COLORS.blue, max: 160 },
  ], shown, 220, Math.min(52, (H - 84 - 232 - 22) / shown.length));
  if (rows.length > shown.length) { ctx.fillStyle = COLORS.mute; ctx.font = "500 20px Inter, system-ui, sans-serif"; ctx.fillText(`+ ${rows.length - shown.length} more at usekeldrin.co/v1/events`, 64, H - 110); }
}

export function drawStock(ctx, overview, symbol) {
  const c = stockCard(overview, symbol);
  frame(ctx, "stock", overview?.meta?.as_of, { title: `${c ? c.symbol : "Unknown stock"}: verified snapshot`, right: c ? c.session : "" });
  if (!c) return;
  const tiles = [["official NAV", c.nav], ["main DEX price", c.dex], ["gap vs NAV", c.gap], ["2% depth", c.depth]];
  tiles.forEach(([label, v], i) => {
    const x = 64 + i * 374, y = 230, w = 350, h = 250;
    ctx.fillStyle = i === 2 ? COLORS.blue : COLORS.tint; roundRect(ctx, x, y, w, h, 22); ctx.fill();
    ctx.fillStyle = i === 2 ? COLORS.white : COLORS.mute; ctx.font = "600 19px 'JetBrains Mono', ui-monospace, monospace"; ctx.textBaseline = "alphabetic";
    ctx.fillText(label.toUpperCase(), x + 30, y + 56);
    ctx.fillStyle = i === 2 ? COLORS.white : COLORS.ink; ctx.font = "800 58px Inter, system-ui, sans-serif";
    ctx.fillText(fit(ctx, v, w - 60), x + 30, y + 170);
  });
  ctx.fillStyle = flagColor(c); ctx.font = "600 28px Inter, system-ui, sans-serif"; ctx.textBaseline = "middle";
  ctx.fillText(c.flags.length ? "Flags: " + c.flags.join(" · ") : "Flags: none", 64, 560);
  ctx.fillStyle = COLORS.mute; ctx.font = "500 22px Inter, system-ui, sans-serif";
  ctx.fillText(`NAV round updated ${asOfLabel(c.navUpdated)}${c.block ? ` · DEX read at Base block ${c.block}` : ""}`, 64, 620);
  ctx.fillText("NAV is the last official total-return reference, not a live equity price.", 64, 662);
}

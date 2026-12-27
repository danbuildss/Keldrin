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
// Content Desk cards (founder-approved 2026-12-18): same locked rules, drawn in /admin from the Desk's live data.
// Kept apart from TEMPLATES so the public /cards page accepts only its own three.
export const DESK_TEMPLATES = {
  rank: { title: "Deepest onchain liquidity: top 5", kicker: "CHART OF THE WEEK · TOKENIZED STOCKS ON BASE", source: "usekeldrin.co/v1/overview", live: "usekeldrin.co/gaps" },
  issuance: { title: "New on Base", kicker: "VERIFIED · TOKENIZED STOCKS ON BASE", source: "usekeldrin.co/v1/issuance/events", live: "usekeldrin.co/explorer" },
  compare: { title: "Sources compared every 15 minutes", kicker: "HOW KELDRIN WORKS", source: "usekeldrin.co/v1/comparisons", live: "usekeldrin.co/v1/comparisons" },
};
const tpl = (kind) => TEMPLATES[kind] ?? DESK_TEMPLATES[kind];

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
export const footerLine = (kind, asOf) => `source: ${tpl(kind).source} · as of ${asOfLabel(asOf)} · ${FOOTER_TAIL}`;
/** The citation line people paste under the image ("Copy source"). */
export const sourceReply = (kind, asOf, symbol) =>
  `Source: ${tpl(kind).source}${symbol ? ` (${symbol})` : ""} · as of ${asOfLabel(asOf)} · live: ${tpl(kind).live} · ${FOOTER_TAIL}`;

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

/** Content Desk rows (pure, tested). Values come only from the Desk's live data; nothing is typed in. */
export const rankRows = (d) => (d?.rows ?? []).slice(0, 5).map((r, i) => ({ rank: String(i + 1), symbol: String(r?.symbol ?? "?"), depth: usd0(r?.depth_usd), dex: usd(r?.dex_price_usd) }));
export const issuanceRows = (d) => (d?.rows ?? []).slice(0, 8).map((r) => ({ symbol: String(r?.symbol ?? "?"), what: String(r?.what ?? ""), when: asOfLabel(r?.detected_at),
  // an identity that is not "verified" is printed on the card; an old row without the field prints nothing extra
  flag: r?.identity && r.identity !== "verified" ? "identity " + String(r.identity).replace(/_/g, " ") : null,
  supplied: /supply onchain/.test(String(r?.what ?? "")) }));
/** "New on Base: last 24 hours" when the draft says its window; the plain title otherwise. */
export const issuanceTitle = (d) => (d?.hours === 24 || d?.hours === 48 ? `New on Base: last ${d.hours} hours` : DESK_TEMPLATES.issuance.title);
export function compareTiles(d) {
  const n = (v) => (v === null || v === undefined || !isFinite(Number(v)) ? "—" : Number(v).toLocaleString("en-US"));
  return [["disagreements, 7 days", n(d?.episodes)], ["lasting over 1 hour", n(d?.lasting)], ["open now", n(d?.open_now)], ["tokens per run", n(d?.tokens)]];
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
  const t = tpl(kind);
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
  // both sides shrink together until they fit on one line, so neither is cut off
  { const line = footerLine(kind, asOf), right = extra?.right ?? "";
    let px = 20; const room = () => W - 128 - (right ? ctx.measureText(right).width + 40 : 0);
    while (px > 12 && ctx.measureText(line).width > room()) { px -= 1; ctx.font = ctx.font.replace(/\d+px/, px + "px"); }
    ctx.fillText(line, 64, H - 46);
    if (right) { ctx.textAlign = "right"; ctx.fillText(fit(ctx, right, Math.max(200, W - 128 - ctx.measureText(line).width - 40)), W - 64, H - 46); ctx.textAlign = "left"; } }
}

/** A table; `scale` (from rowScale) enlarges the type when there are only a few rows, so a short table fills the card. */
const scaled = (font, k) => (k === 1 ? font : font.replace(/(\d+)px/, (_, n) => Math.round(Number(n) * k) + "px"));
export const rowScale = (rowH, base) => Math.max(1, Math.min(1.45, rowH / base));
function table(ctx, cols, rows, top, rowH, scale = 1) {
  ctx.textBaseline = "middle";
  ctx.font = scaled("600 17px 'JetBrains Mono', ui-monospace, monospace", Math.min(scale, 1.2)); ctx.fillStyle = COLORS.mute;
  for (const c of cols) { ctx.textAlign = c.align ?? "left"; ctx.fillText(c.label.toUpperCase(), c.x, top); }
  ctx.fillStyle = COLORS.line; ctx.fillRect(64, top + 20, W - 128, 2);
  rows.forEach((r, i) => {
    const y = top + 22 + rowH * (i + 0.5);
    if (i % 2 === 1) { ctx.fillStyle = "rgba(238,240,255,0.55)"; ctx.fillRect(64, y - rowH / 2, W - 128, rowH); }
    for (const c of cols) {
      ctx.textAlign = c.align ?? "left";
      const v = c.get(r);
      ctx.fillStyle = c.color ? c.color(r) : COLORS.ink;
      ctx.font = scaled(c.font ?? "500 24px Inter, system-ui, sans-serif", scale);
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
    { label: "main-pool 2% depth", x: 1130, align: "right", get: (r) => r.depth },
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
  if (rows.length <= 3) {
    // one to three actions: a tile each, filling the card
    const gap = 24, top = 226, h = H - 84 - 48 - top, w = (W - 128 - gap * (rows.length - 1)) / rows.length;
    rows.forEach((r, i) => {
      const x = 64 + i * (w + gap), lead = i === 0;
      ctx.fillStyle = lead ? COLORS.blue : COLORS.tint; ctx.fillRect(x, top, w, h);
      const fg = lead ? COLORS.white : COLORS.ink, sub = lead ? "rgba(255,255,255,0.82)" : COLORS.mute;
      ctx.textBaseline = "alphabetic"; ctx.textAlign = "left";
      ctx.fillStyle = sub; ctx.font = "600 20px 'JetBrains Mono', ui-monospace, monospace";
      ctx.fillText(fit(ctx, `${r.action} · expected ${r.date}`.toUpperCase(), w - 72), x + 36, top + 62);
      ctx.fillStyle = fg; ctx.font = `800 ${rows.length === 1 ? 150 : rows.length === 2 ? 120 : 96}px Inter, system-ui, sans-serif`;
      ctx.fillText(fit(ctx, r.symbol, w - 72), x + 36, top + h * 0.56);
      ctx.font = `500 ${rows.length === 3 ? 26 : 30}px Inter, system-ui, sans-serif`;
      ctx.fillText(fit(ctx, r.perShare, w - 72), x + 36, top + h - 110);
      ctx.fillStyle = sub; ctx.font = "500 21px 'JetBrains Mono', ui-monospace, monospace";
      ctx.fillText(fit(ctx, `${r.status} · ${r.filing}`, w - 72), x + 36, top + h - 48);
    });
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
  ], shown, 220, Math.min(52 * 1.45, (H - 84 - 232 - 22) / shown.length), rowScale(Math.min(52 * 1.45, (H - 84 - 232 - 22) / shown.length), 52));
  if (rows.length > shown.length) { ctx.fillStyle = COLORS.mute; ctx.font = "500 20px Inter, system-ui, sans-serif"; ctx.fillText(`+ ${rows.length - shown.length} more at usekeldrin.co/v1/events`, 64, H - 110); }
}

export function drawStock(ctx, overview, symbol) {
  const c = stockCard(overview, symbol);
  frame(ctx, "stock", overview?.meta?.as_of, { title: `${c ? c.symbol : "Unknown stock"}: verified snapshot`, right: c ? c.session : "" });
  if (!c) return;
  const tiles = [["official NAV", c.nav], ["main DEX price", c.dex], ["gap vs NAV", c.gap], ["main-pool 2% depth", c.depth]];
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

export function drawRank(ctx, card) {
  const rows = rankRows(card?.data);
  frame(ctx, "rank", card?.as_of, { right: "money to move the main DEX price 2%" });
  table(ctx, [
    { label: "#", x: 64, get: (r) => r.rank, font: "700 26px Inter, system-ui, sans-serif", color: () => COLORS.blue, max: 60 },
    { label: "stock", x: 140, get: (r) => r.symbol, font: "700 30px Inter, system-ui, sans-serif", max: 300 },
    { label: "main-pool 2% depth", x: 900, align: "right", get: (r) => r.depth, font: "700 30px Inter, system-ui, sans-serif", color: () => COLORS.blue },
    { label: "main DEX price", x: 1300, align: "right", get: (r) => r.dex },
  ], rows, 230, 92);
}

export function drawIssuance(ctx, card) {
  const rows = issuanceRows(card?.data);
  frame(ctx, "issuance", card?.as_of, { title: issuanceTitle(card?.data), right: "identity checked: Coinbase's list + chain" });
  if (!rows.length) { ctx.fillStyle = COLORS.mute; ctx.font = "500 40px Inter, system-ui, sans-serif"; ctx.textBaseline = "middle"; ctx.fillText("Nothing new in this window.", 64, 460); return; }
  if (rows.length <= 3) {
    // one to three listings: a tile each, filling the card. Blue = supply onchain now; tint = on Coinbase's list, not issued yet.
    const gap = 24, top = 226, h = H - 84 - 48 - top, w = (W - 128 - gap * (rows.length - 1)) / rows.length;
    rows.forEach((r, i) => {
      const x = 64 + i * (w + gap), fg = r.supplied ? COLORS.white : COLORS.ink, sub = r.supplied ? "rgba(255,255,255,0.82)" : COLORS.mute;
      ctx.fillStyle = r.supplied ? COLORS.blue : COLORS.tint; ctx.fillRect(x, top, w, h);
      ctx.textBaseline = "alphabetic"; ctx.textAlign = "left";
      ctx.fillStyle = sub; ctx.font = "600 20px 'JetBrains Mono', ui-monospace, monospace";
      ctx.fillText(fit(ctx, (r.supplied ? "supply onchain" : "on Coinbase's list").toUpperCase(), w - 72), x + 36, top + 62);
      ctx.fillStyle = fg; ctx.font = `800 ${rows.length === 1 ? 150 : rows.length === 2 ? 120 : 96}px Inter, system-ui, sans-serif`;
      ctx.fillText(fit(ctx, r.symbol, w - 72), x + 36, top + h * 0.56);
      ctx.font = `500 ${rows.length === 3 ? 26 : 30}px Inter, system-ui, sans-serif`;
      ctx.fillText(fit(ctx, r.supplied ? r.what : "not issued yet", w - 72), x + 36, top + h - 110);
      ctx.fillStyle = r.flag ? (r.supplied ? COLORS.white : COLORS.warn) : sub; ctx.font = "500 21px 'JetBrains Mono', ui-monospace, monospace";
      ctx.fillText(fit(ctx, r.flag ? `${r.flag} · ${r.when}` : `seen ${r.when}`, w - 72), x + 36, top + h - 48);
    });
    return;
  }
  const rowH = Math.min(96, (H - 84 - 48 - 250) / rows.length), k = rowScale(rowH, 66);
  table(ctx, [
    { label: "token", x: 64, get: (r) => r.symbol, font: "700 30px Inter, system-ui, sans-serif", max: 320, color: (r) => (r.supplied ? COLORS.blue : COLORS.ink) },
    { label: "what happened", x: 420, get: (r) => (r.flag ? `${r.what} · ${r.flag}` : r.what), max: 640, color: (r) => (r.flag ? COLORS.warn : COLORS.ink) },
    { label: "seen by keldrin", x: 1536, align: "right", get: (r) => r.when, font: "500 22px 'JetBrains Mono', ui-monospace, monospace", color: () => COLORS.mute, max: 440 },
  ], rows, 230, rowH, k);
}

export function drawCompare(ctx, card) {
  frame(ctx, "compare", card?.as_of, { right: "Coinbase · Base chain · Chainlink · keldrin" });
  compareTiles(card?.data).forEach(([label, v], i) => {
    const x = 64 + i * 374, y = 236, w = 350, h = 360;
    ctx.fillStyle = i === 0 ? COLORS.blue : COLORS.tint; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = i === 0 ? COLORS.white : COLORS.mute; ctx.font = "600 19px 'JetBrains Mono', ui-monospace, monospace"; ctx.textBaseline = "alphabetic";
    ctx.fillText(label.toUpperCase(), x + 30, y + 56);
    ctx.fillStyle = i === 0 ? COLORS.white : COLORS.ink; ctx.font = "800 96px Inter, system-ui, sans-serif";
    ctx.fillText(fit(ctx, v, w - 60), x + 30, y + h - 60);
  });
  ctx.fillStyle = COLORS.mute; ctx.font = "500 28px Inter, system-ui, sans-serif"; ctx.textBaseline = "middle";
  ctx.fillText("A disagreement is a fact about the sources, not a verdict on either one.", 64, 680);
}

/** Draw any Desk card by its template name; returns false for an unknown one. */
export function drawDeskCard(ctx, card) {
  if (card?.template === "week") { drawWeek(ctx, { data: card.data?.events ?? [], meta: { as_of: card.as_of } }); return true; }
  const f = { rank: drawRank, issuance: drawIssuance, compare: drawCompare }[card?.template];
  if (!f) return false;
  f(ctx, card); return true;
}

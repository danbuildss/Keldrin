// "This Week in the Record": the two weekly graphics, built as SVG from one small weekly JSON file.
//   cover  1500 × 600  (X Article cover): light, dot grid, title + dates, keldrin logo, fanned builder cards.
//   stats  1080 × 1080: dark, one hero number with a week-over-week chip, 6 tiles, 5-week bar chart, builder logos.
// Rendering to PNG lives in scripts/weekly-graphics.ts. This module is pure (no network, no files) so it can be tested.
// Rules enforced here: no token price, volume or % change, and no word "free" anywhere on either image.

export type Metric = { value: number | null; prev?: number | null; note?: string };
export type Builder = { name: string; logo?: string | null; since?: string | null }; // logo = data: URI
export type WeekData = {
  week_start: string; // YYYY-MM-DD, a Monday (UTC)
  week_end: string; // YYYY-MM-DD, the Sunday
  as_of?: string | null; // YYYY-MM-DD; when before week_end the images say "week in progress"
  requests_weeks: { start: string; value: number }[]; // weekly external requests, oldest first; the last is this week
  addresses: Metric;
  mcp_calls: Metric;
  stock_ids: Metric;
  new_integrations: Metric;
  followers: Metric;
  prs_merged: Metric;
  builders: Builder[]; // featured on the cover and in the stats card's bottom row
};

export const C = { blue: "#0000FF", ink: "#111111", paper: "#FFFFFF", soft: "#F8F8F8", line: "#DDE3E9", mute: "#787878", tint: "#D1D7FF" };
const D = { bg: "#0B0B12", tile: "#15151F", edge: "#272738", text: "#FFFFFF", mute: "#9A9AAE", up: "#AEB6FF", down: "#FF9C9C", bar: "#3434D6" };
const MARK = "M3 4h26l-5 24H8L3 4zm11 6v12h4V10h-4z"; // keldrin mark, 32 × 32 (same path as the site header)
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// ---------- checks ----------
const BANNED: [RegExp, string][] = [
  [/\bfree\b/i, 'the word "free"'],
  [/\$?KELD\b/i, "the token"],
  [/\bvolume\b/i, "trading volume"],
  [/\bprices?\b/i, "price"],
  [/\b(ath|pump|moon)\b/i, "price language"],
];
export function bannedIn(text: string): string | null {
  for (const [re, why] of BANNED) if (re.test(text)) return why;
  return null;
}
const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));
const day = (s: string) => new Date(s + "T00:00:00Z");

/** Throws with a plain list of problems; returns the data unchanged when it is usable. */
export function validate(d: WeekData): WeekData {
  const p: string[] = [];
  if (!isDate(d.week_start) || day(d.week_start).getUTCDay() !== 1) p.push("week_start must be a Monday, YYYY-MM-DD");
  if (!isDate(d.week_end) || (isDate(d.week_start) && (day(d.week_end).getTime() - day(d.week_start).getTime()) / 864e5 !== 6)) p.push("week_end must be the Sunday after week_start");
  if (d.as_of != null && !isDate(d.as_of)) p.push("as_of must be YYYY-MM-DD");
  const w = d.requests_weeks;
  if (!Array.isArray(w) || w.length < 2) p.push("requests_weeks needs at least 2 weeks (last week and this week)");
  else {
    if (w.some((x) => !isDate(x.start) || !Number.isFinite(x.value) || x.value < 0)) p.push("each requests_weeks entry needs start (YYYY-MM-DD) and a value ≥ 0");
    if (w[w.length - 1].start !== d.week_start) p.push("the last requests_weeks entry must be this week (start = week_start)");
    for (let i = 1; i < w.length; i++) if (w[i].start <= w[i - 1].start) p.push("requests_weeks must be oldest first");
  }
  for (const k of ["addresses", "mcp_calls", "stock_ids", "new_integrations", "followers", "prs_merged"] as const) {
    const m = d[k];
    if (!m || typeof m !== "object") { p.push(`${k} is missing (use {"value": null} if not known yet)`); continue; }
    for (const f of ["value", "prev"] as const) if (m[f] != null && (!Number.isFinite(m[f]) || (m[f] as number) < 0)) p.push(`${k}.${f} must be a number ≥ 0 or null`);
  }
  if (!Array.isArray(d.builders) || d.builders.length < 1 || d.builders.length > 6) p.push("builders needs 1 to 6 entries");
  else for (const b of d.builders) if (!b || typeof b.name !== "string" || !b.name.trim() || b.name.length > 24) p.push("each builder needs a name (1–24 characters)");
  for (const s of strings(d)) { const why = bannedIn(s); if (why) p.push(`"${s}" mentions ${why}; not allowed on these images`); }
  if (p.length) throw new Error("weekly graphics data is not usable:\n- " + p.join("\n- "));
  return d;
}
function strings(d: WeekData): string[] {
  const out: string[] = [];
  for (const b of d.builders ?? []) out.push(b?.name ?? "");
  for (const k of ["addresses", "mcp_calls", "stock_ids", "new_integrations", "followers", "prs_merged"] as const) if (d[k]?.note) out.push(d[k].note!);
  return out;
}

// ---------- formatting ----------
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const num = (n: number) => Math.round(n).toLocaleString("en-US");
const compact = (n: number) => (n >= 1000 ? (n / 1000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, "") + "k" : String(Math.round(n)));
const dm = (s: string) => { const t = day(s); return `${t.getUTCDate()} ${MON[t.getUTCMonth()]}`; };
/** "21–27 Dec 2026", or "28 Dec 2026 – 3 Jan 2027" across months/years. */
export function weekRange(a: string, b: string): string {
  const x = day(a), y = day(b);
  if (x.getUTCFullYear() !== y.getUTCFullYear()) return `${dm(a)} ${x.getUTCFullYear()} – ${dm(b)} ${y.getUTCFullYear()}`;
  if (x.getUTCMonth() !== y.getUTCMonth()) return `${dm(a)} – ${dm(b)} ${y.getUTCFullYear()}`;
  return `${x.getUTCDate()}–${y.getUTCDate()} ${MON[y.getUTCMonth()]} ${y.getUTCFullYear()}`;
}
export const inProgress = (d: WeekData) => !!d.as_of && d.as_of < d.week_end;
/** Week-over-week change in percent, or null when it can't be computed. */
export function pct(cur: number | null | undefined, prev: number | null | undefined): number | null {
  if (cur == null || prev == null || prev <= 0) return null;
  return ((cur - prev) / prev) * 100;
}
const monoW = (s: string, size: number) => s.length * size * 0.6; // JetBrains Mono advance is 600/1000 em

// ---------- cover 1500 × 600 ----------
export type Placed = { i: number; x: number; y: number; rot: number; scale: number };
/** Fan positions for n cards around (cx, cy); returned in drawing order (outermost first, so the middle sits on top). */
export function fan(n: number, cx = 750, cy = 372): Placed[] {
  const mid = (n - 1) / 2;
  const step = n > 1 ? Math.min(205, 1120 / (n - 1)) : 0;
  const out: Placed[] = [];
  for (let i = 0; i < n; i++) {
    const o = i - mid, dist = Math.abs(o);
    out.push({ i, x: cx + o * step, y: cy + dist * dist * 7, rot: o * 5.5, scale: Math.max(0.62, 1 - 0.13 * dist) });
  }
  return out.sort((a, b) => b.scale - a.scale === 0 ? a.i - b.i : a.scale - b.scale);
}

function card(b: Builder, p: Placed): string {
  const W = 260, H = 320, x = -W / 2, y = -H / 2;
  const sub = b.since && isDate(b.since) ? `since ${dm(b.since)}` : "built with keldrin";
  const logo = b.logo
    ? `<image href="${b.logo}" x="-64" y="${y + 52}" width="128" height="128" preserveAspectRatio="xMidYMid meet"/>`
    : `<rect x="-64" y="${y + 52}" width="128" height="128" fill="${C.blue}"/><text x="0" y="${y + 138}" text-anchor="middle" font-family="Inter" font-weight="700" font-size="56" fill="#fff">${esc(b.name.trim().slice(0, 2).toUpperCase())}</text>`;
  return `<g transform="translate(${p.x.toFixed(1)} ${p.y.toFixed(1)}) rotate(${p.rot.toFixed(2)}) scale(${p.scale.toFixed(3)})">
<rect x="${x}" y="${y}" width="${W}" height="${H}" fill="#fff" stroke="${C.line}" filter="url(#sh)"/>
<rect x="${x}" y="${y}" width="${W}" height="6" fill="${C.blue}"/>
${logo}
<text x="0" y="${y + 232}" text-anchor="middle" font-family="Inter" font-weight="700" font-size="28" letter-spacing="-0.6" fill="${C.ink}">${esc(b.name.trim())}</text>
<text x="0" y="${y + 266}" text-anchor="middle" font-family="JetBrains Mono" font-size="15" fill="${C.mute}">${esc(sub)}</text>
</g>`;
}

export function coverSvg(d: WeekData): string {
  validate(d);
  const W = 1500, H = 600;
  let dots = "";
  for (let y = 14; y < H; y += 28) for (let x = 14; x < W; x += 28) dots += `<circle cx="${x}" cy="${y}" r="1.4"/>`;
  const cards = fan(d.builders.length).map((p) => card(d.builders[p.i], p)).join("\n");
  const dates = weekRange(d.week_start, d.week_end) + (inProgress(d) ? `  ·  as of ${dm(d.as_of!)}` : "");
  // logo top right: mark (40 px) + wordmark; Inter Bold "keldrin" at 34 px is about 128 px wide
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs><filter id="sh" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#0B0B40" flood-opacity="0.13"/></filter></defs>
<rect width="${W}" height="${H}" fill="${C.soft}"/>
<g fill="${C.blue}" fill-opacity="0.12">${dots}</g>
<rect x="72" y="74" width="12" height="12" fill="${C.blue}"/>
<text x="96" y="86" font-family="JetBrains Mono" font-size="16" letter-spacing="1.5" fill="${C.mute}">KELDRIN WEEKLY</text>
<text x="72" y="140" font-family="Inter" font-weight="700" font-size="46" letter-spacing="-1.6" fill="${C.ink}">This Week in the Record</text>
<text x="72" y="178" font-family="JetBrains Mono" font-size="21" fill="${C.blue}">${esc(dates)}</text>
<path transform="translate(1266 66) scale(1.3)" fill="${C.blue}" fill-rule="evenodd" d="${MARK}"/>
<text x="1428" y="99" text-anchor="end" font-family="Inter" font-weight="700" font-size="34" letter-spacing="-1" fill="${C.ink}">keldrin</text>
${cards}
</svg>`;
}

// ---------- stats 1080 × 1080 ----------
function arrow(cur: number | null, prev: number | null | undefined, x: number, y: number): string {
  if (cur == null || prev == null) return `<text x="${x}" y="${y}" font-family="JetBrains Mono" font-size="17" fill="${D.mute}">no prior week</text>`;
  const delta = cur - prev;
  if (delta === 0) return `<text x="${x}" y="${y}" font-family="JetBrains Mono" font-size="17" fill="${D.mute}">= same as last week</text>`;
  const up = delta > 0, col = up ? D.up : D.down;
  const tri = up ? `M${x} ${y - 2}l7 -12l7 12z` : `M${x} ${y - 14}l7 12l7 -12z`;
  return `<path d="${tri}" fill="${col}"/><text x="${x + 22}" y="${y}" font-family="JetBrains Mono" font-size="17" fill="${col}">${up ? "+" : "−"}${num(Math.abs(delta))} vs last week</text>`;
}

function tile(label: string, m: Metric, x: number, y: number, w: number, h: number): string {
  const v = m.value == null ? "—" : num(m.value);
  const note = m.note ? `<text x="${x + w - 20}" y="${y + 36}" text-anchor="end" font-family="JetBrains Mono" font-size="13" fill="${D.mute}">${esc(m.note)}</text>` : "";
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${D.tile}" stroke="${D.edge}"/>
<text x="${x + 22}" y="${y + 38}" font-family="JetBrains Mono" font-size="14" letter-spacing="1" fill="${D.mute}">${esc(label.toUpperCase())}</text>${note}
<text x="${x + 22}" y="${y + 100}" font-family="Inter" font-weight="700" font-size="50" letter-spacing="-1.5" fill="${D.text}">${v}</text>
${m.value == null ? `<text x="${x + 22}" y="${y + h - 22}" font-family="JetBrains Mono" font-size="17" fill="${D.mute}">not counted yet</text>` : arrow(m.value, m.prev, x + 22, y + h - 22)}`;
}

function bars(weeks: { start: string; value: number }[], partial: boolean, x: number, y: number, w: number, h: number): string {
  const last5 = weeks.slice(-5), max = Math.max(1, ...last5.map((b) => b.value));
  const n = last5.length, gap = 14, bw = (w - gap * (n - 1)) / n, top = y + 34, base = y + h - 30, room = base - top - 24;
  let out = `<text x="${x}" y="${y + 12}" font-family="JetBrains Mono" font-size="14" letter-spacing="1" fill="${D.mute}">WEEKLY API REQUESTS</text>`;
  last5.forEach((b, i) => {
    const bh = Math.max(3, (b.value / max) * room), bx = x + i * (bw + gap), cur = i === n - 1;
    out += `<rect x="${bx.toFixed(1)}" y="${(base - bh).toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" fill="${cur ? D.up : D.bar}"/>`;
    out += `<text x="${(bx + bw / 2).toFixed(1)}" y="${(base - bh - 8).toFixed(1)}" text-anchor="middle" font-family="JetBrains Mono" font-size="14" fill="${cur ? D.text : D.mute}">${compact(b.value)}</text>`;
    out += `<text x="${(bx + bw / 2).toFixed(1)}" y="${base + 22}" text-anchor="middle" font-family="JetBrains Mono" font-size="13" fill="${D.mute}">${cur && partial ? "so far" : dm(b.start)}</text>`;
  });
  return out + `<line x1="${x}" y1="${base}" x2="${x + w}" y2="${base}" stroke="${D.edge}"/>`;
}

function logoRow(builders: Builder[], x: number, y: number, w: number): string {
  const n = builders.length, size = 76, slot = Math.min(150, w / n);
  return builders.map((b, i) => {
    const cx = x + slot * i + slot / 2;
    const img = b.logo
      ? `<rect x="${cx - size / 2}" y="${y}" width="${size}" height="${size}" fill="#fff"/><image href="${b.logo}" x="${cx - size / 2 + 8}" y="${y + 8}" width="${size - 16}" height="${size - 16}" preserveAspectRatio="xMidYMid meet"/>`
      : `<rect x="${cx - size / 2}" y="${y}" width="${size}" height="${size}" fill="${C.blue}"/><text x="${cx}" y="${y + 50}" text-anchor="middle" font-family="Inter" font-weight="700" font-size="30" fill="#fff">${esc(b.name.trim().slice(0, 2).toUpperCase())}</text>`;
    return `${img}<text x="${cx}" y="${y + size + 26}" text-anchor="middle" font-family="Inter" font-weight="600" font-size="16" fill="${D.text}">${esc(b.name.trim())}</text>`;
  }).join("\n");
}

export function statsSvg(d: WeekData): string {
  validate(d);
  const S = 1080, P = 64, partial = inProgress(d);
  const w = d.requests_weeks, cur = w[w.length - 1].value, prev = w[w.length - 2].value, ch = pct(cur, prev);
  const chipTxt = ch == null ? "first week counted" : `${ch >= 0 ? "+" : "−"}${Math.abs(ch).toFixed(1)}% vs last week`;
  const chipW = monoW(chipTxt, 20) + 32;
  const span = partial ? `${dm(d.week_start)} – ${dm(d.as_of!)} · week in progress` : `${weekRange(d.week_start, d.week_end)} · full week`;
  const tw = (S - 2 * P - 2 * 16) / 3, th = 158, gy = 452;
  const tiles: [string, Metric][] = [
    ["Addresses", d.addresses], ["MCP tool calls", d.mcp_calls], ["Stock IDs made", d.stock_ids],
    ["New integrations", d.new_integrations], ["@usekeldrin followers", d.followers], ["Pull requests merged", d.prs_merged],
  ];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">
<rect width="${S}" height="${S}" fill="${D.bg}"/>
<path transform="translate(${P} 58) scale(1.05)" fill="#fff" fill-rule="evenodd" d="${MARK}"/>
<text x="${P + 46}" y="86" font-family="Inter" font-weight="600" font-size="26" letter-spacing="-0.5" fill="${D.text}">keldrin · the record</text>
<text x="${S - P}" y="78" text-anchor="end" font-family="JetBrains Mono" font-size="19" fill="${D.text}">week of ${esc(dm(d.week_start))} ${day(d.week_start).getUTCFullYear()}</text>
<text x="${S - P}" y="102" text-anchor="end" font-family="JetBrains Mono" font-size="14" fill="${D.mute}">as of ${esc(dm(d.as_of ?? d.week_end))}</text>
<line x1="${P}" y1="128" x2="${S - P}" y2="128" stroke="${D.edge}"/>
<text x="${P}" y="270" font-family="Inter" font-weight="700" font-size="124" letter-spacing="-5" fill="${D.text}">${num(cur)}</text>
<text x="${P}" y="318" font-family="Inter" font-size="28" fill="${D.text}">external API requests</text>
<rect x="${P}" y="342" width="${chipW}" height="40" fill="${C.blue}"/>
<text x="${P + 16}" y="369" font-family="JetBrains Mono" font-size="20" fill="#fff">${esc(chipTxt)}</text>
<text x="${P}" y="412" font-family="JetBrains Mono" font-size="14" fill="${D.mute}">${esc(span)}</text>
${bars(w, partial, 640, 160, S - P - 640, 240)}
${tiles.map(([l, m], i) => tile(l, m, P + (i % 3) * (tw + 16), gy + Math.floor(i / 3) * (th + 16), tw, th)).join("\n")}
<text x="${P}" y="830" font-family="JetBrains Mono" font-size="14" letter-spacing="1" fill="${D.mute}">BUILT WITH KELDRIN THIS WEEK</text>
${logoRow(d.builders, P - 10, 850, S - 2 * P + 20)}
<line x1="${P}" y1="1000" x2="${S - P}" y2="1000" stroke="${D.edge}"/>
<text x="${P}" y="1036" font-family="JetBrains Mono" font-size="17" fill="${D.mute}">the verified record for tokenized stocks on Base · usekeldrin.co</text>
</svg>`;
}

/** All visible text in an SVG (for the banned-words test). */
export const svgText = (svg: string) => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]).join(" | ");

// ---------- "keldrin weekly" thumbnail cover 1500 × 600 ----------
// Like a video thumbnail: one giant hook (max 3 words), a small tag + date in one corner, the logo in the opposite
// corner, and the week's team logos faded and blurred behind as texture. Nothing else.
export type ThumbData = { week_start: string; week_end: string; hook: string; builders: Builder[] };

export function validateThumb(d: ThumbData): ThumbData {
  const p: string[] = [];
  if (!isDate(d.week_start) || day(d.week_start).getUTCDay() !== 1) p.push("week_start must be a Monday, YYYY-MM-DD");
  if (!isDate(d.week_end) || (isDate(d.week_start) && (day(d.week_end).getTime() - day(d.week_start).getTime()) / 864e5 !== 6)) p.push("week_end must be the Sunday after week_start");
  const h = typeof d.hook === "string" ? d.hook.trim() : "";
  if (!h) p.push('hook is missing (e.g. "62K", "#1", "8 teams")');
  else {
    if (h.split(/\s+/).length > 3) p.push("hook must be 3 words at most");
    if (h.length > 14) p.push("hook must be 14 characters at most, so it stays giant");
    if (/%/.test(h)) p.push("hook must not be a % change");
    const why = bannedIn(h); if (why) p.push(`hook mentions ${why}; not allowed`);
  }
  if (!Array.isArray(d.builders) || d.builders.length < 1 || d.builders.length > 12) p.push("builders needs 1 to 12 entries (logos for the background)");
  else for (const b of d.builders) { if (!b || typeof b.name !== "string" || !b.name.trim()) p.push("each builder needs a name"); else { const why = bannedIn(b.name); if (why) p.push(`"${b.name}" mentions ${why}; not allowed`); } }
  if (p.length) throw new Error("keldrin weekly cover data is not usable:\n- " + p.join("\n- "));
  return d;
}

/** Hook font size that keeps the text inside ~1180 px (Inter Bold averages about 0.62 em per character). */
export const hookSize = (h: string) => Math.floor(Math.min(300, 1180 / (Math.max(1, h.length) * 0.62)));

export function thumbSvg(d: ThumbData): string {
  validateThumb(d);
  const W = 1500, H = 600, hook = d.hook.trim(), fs = hookSize(hook);
  // logo texture: a staggered grid of the week's logos, cycled, tilted, greyed, blurred and faded
  const size = 150, gapX = 230, gapY = 210;
  const withLogo = d.builders.filter((b) => b.logo), pool = withLogo.length ? withLogo : d.builders; // letters only when no logos at all
  let tex = "", k = 0;
  for (let r = -1; r * gapY < H + gapY; r++) for (let c = -1; c * gapX < W + gapX; c++) {
    const b = pool[k++ % pool.length], x = c * gapX + (r % 2 ? gapX / 2 : 0), y = r * gapY + 20;
    tex += b.logo
      ? `<image href="${b.logo}" x="${x}" y="${y}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid meet"/>`
      : `<text x="${x + size / 2}" y="${y + size * 0.68}" text-anchor="middle" font-family="Inter" font-weight="700" font-size="${size * 0.55}" fill="#fff">${esc(b.name.trim().slice(0, 2).toUpperCase())}</text>`;
  }
  const date = weekRange(d.week_start, d.week_end);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
<filter id="tex" x="-5%" y="-5%" width="110%" height="110%"><feColorMatrix type="saturate" values="0"/><feGaussianBlur stdDeviation="3.5"/></filter>
<radialGradient id="vig" cx="50%" cy="50%" r="60%"><stop offset="0" stop-color="${C.blue}" stop-opacity="0.92"/><stop offset="0.55" stop-color="${C.blue}" stop-opacity="0.55"/><stop offset="1" stop-color="${C.blue}" stop-opacity="0.15"/></radialGradient>
</defs>
<rect width="${W}" height="${H}" fill="${C.blue}"/>
<g transform="rotate(-8 ${W / 2} ${H / 2})" filter="url(#tex)" opacity="0.22">${tex}</g>
<rect width="${W}" height="${H}" fill="url(#vig)"/>
<text x="${W / 2}" y="${(H / 2 + fs * 0.36).toFixed(0)}" text-anchor="middle" font-family="Inter" font-weight="700" font-size="${fs}" letter-spacing="${(-fs * 0.045).toFixed(1)}" fill="#fff">${esc(hook)}</text>
<rect x="64" y="58" width="12" height="12" fill="#fff"/>
<text x="88" y="70" font-family="JetBrains Mono" font-size="20" letter-spacing="1" fill="#fff">keldrin weekly</text>
<text x="64" y="100" font-family="JetBrains Mono" font-size="18" fill="#fff" fill-opacity="0.75">${esc(date)}</text>
<path transform="translate(1284 504) scale(1.15)" fill="#fff" fill-rule="evenodd" d="${MARK}"/>
<text x="1436" y="536" text-anchor="end" font-family="Inter" font-weight="700" font-size="32" letter-spacing="-1" fill="#fff">keldrin</text>
</svg>`;
}

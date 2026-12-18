// Content Desk: "Copy for Grok" and "Check Grok's version" (founder-approved 2026-12-18). Grok may improve the tone
// of a draft; it must not change a fact. The check reads every number (with its sign and K/M/B/x unit), date, ticker,
// link and @handle from Grok's version and keldrin's draft and requires the SAME facts in the SAME order, so a value
// moved to another stock or a reversed ratio fails. It also flags words keldrin never uses. Facts without a number
// (up/down, "ever") cannot be checked: the founder still reads the wording. Pure functions, tested in
// test/content-desk.test.ts. No Grok key, no API call: the founder copies and pastes.

export const GROK_INSTRUCTION = "Improve the tone of this post for X. Keep every number, date, ticker, link and @handle exactly as written and in the same order, and keep the meaning. Do not shorten numbers (no K or M). Do not add facts, numbers, predictions or advice. Write keldrin in lowercase. Reply with the post only.";
export const grokPrompt = (text) => `${GROK_INSTRUCTION}\n\n---\n${String(text ?? "")}`;

const MON = "Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec";
const TIME = "(?:,?\\s*(?:at\\s+)?(\\d{2}:\\d{2})\\s*UTC)?";
// order matters: links first (they contain numbers), then dates, then numbers, then tickers
const PATTERNS = [
  ["link", /\bhttps?:\/\/[^\s)"'<>]+|\b(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s)"'<>]*)?/gi, (m) => m.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/.,;:!?]+$/, "")],
  ["handle", /@[A-Za-z0-9_]{1,15}\b/g, (m) => m.toLowerCase()],
  ["date", new RegExp(`\\b(\\d{1,2}) (${MON})\\b${TIME}|\\b(${MON}) (\\d{1,2})\\b${TIME}`, "g"), (m, d1, m1, t1, m2, d2, t2) => `${d1 ?? d2} ${m1 ?? m2}${(t1 ?? t2) ? " " + (t1 ?? t2) : ""}`],
  ["number", /[+\-−]?[$]?\d[\d,]*(?:\.\d+)?(?:%|[KMBkmb]\b|x\b)?/g, (m) => m.replace(/−/g, "-").replace(/[.,]+$/, "")],
  ["ticker", /\b[A-Z][A-Z0-9]{1,6}c\b/g, (m) => m],
];

/** Every fact-bearing token in a text, in order of appearance, normalised so harmless edits (https://, a trailing
 *  slash, "Dec 18" for "18 Dec", @Base for @base) do not count as changes. List markers are layout, not facts. */
export function facts(text) {
  const src = String(text ?? "").replace(/^\s*(?:\d{1,2}[.)]|·|-|\*)\s+/gm, "");
  const found = [];
  let rest = src;
  for (const [kind, re, norm] of PATTERNS) {
    rest = rest.replace(re, (...a) => {
      const m = a[0], at = a[a.length - 2];
      const v = norm(...a);
      if (v && !(kind === "number" && !/\d/.test(v))) found.push({ at, v: `${kind}:${v}` });
      return " ".repeat(m.length); // keep positions so the order of facts is the order in the text
    });
  }
  return found.sort((x, y) => x.at - y.at).map((f) => f.v);
}

export const BANNED = [/\bsafe to (?:trade|buy)\b/i, /\bsafe bet\b/i, /\brisk[- ]free\b/i, /\bbuy (?:now|this|signal)\b/i, /\bsell (?:now|signal)\b/i,
  /\bguarantee/i, /\bpartner(?:s|ship)?\b/i, /\bsponsor/i, /\b100% free\b/i, /\bnever gated\b/i, /\bto the moon\b/i, /\bpump\b/i,
  /\bfinancial advice\b/i, /\bKeldrin\b/, /\bKELDRIN\b/];

/** { ok, empty, missing[], added[], order, banned[] }: ok only when Grok kept the same facts in the same order,
 *  added none and used no banned word. */
export function checkGrok(original, candidate) {
  const a = facts(original), b = facts(candidate);
  const count = (arr) => arr.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map());
  const ca = count(a), cb = count(b), strip = (k) => k.replace(/^[a-z]+:/, "");
  const missing = [], added = [];
  for (const [k, n] of ca) for (let i = cb.get(k) ?? 0; i < n; i++) missing.push(strip(k));
  for (const [k, n] of cb) for (let i = ca.get(k) ?? 0; i < n; i++) added.push(strip(k));
  // same facts but in another order: a value may now sit next to the wrong stock
  const order = !missing.length && !added.length && a.join("\n") !== b.join("\n");
  const text = String(candidate ?? "");
  const banned = BANNED.filter((re) => re.test(text) && !re.test(String(original ?? ""))).map((re) => (text.match(re) ?? [""])[0]);
  const empty = !text.trim();
  return { ok: !empty && !missing.length && !added.length && !order && !banned.length, empty, missing, added, order, banned };
}

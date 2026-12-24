// keldrin Investigations, phase 1 (founder-approved 2026-12-24: "Approve phase 1"). Anyone can ask keldrin to look into
// a tokenized stock or a data issue and follow it by its ID. Principles:
//   - A submission never changes a record. keldrin's existing checks establish the facts; any correction goes through
//     the normal verification and publication rules.
//   - Private until approved: a submission's text is public only after the founder moves it out of "submitted".
//   - Submitted text is untrusted data: it is cleaned, shown escaped, never given to an agent as instructions and never
//     fetched. Links stay plain text unless their host is a known evidence source.
//   - No email, wallet or IP is stored; a salted client hash limits spam (3 a day). An X handle is optional and shown
//     only if the person asks for credit.
import { createHash } from "node:crypto";
import { INVESTIGATION_MODERATE_SQL, INVESTIGATION_SUBMIT_SQL } from "../db/pg.ts";
import { clientHash } from "./trial.ts";

type Out = { status: number; body: unknown };
type J = Record<string, any>;
type Db = { query: <T = J>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>; writeOne?: <T = J>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }> };
const err = (status: number, code: string, message: string): Out => ({ status, body: { error: { code, message } } });
const ts = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

export const CATEGORIES: Record<string, string> = {
  missing_stock: "Missing tokenized stock",
  wrong_asset_info: "Incorrect asset information",
  nav_dex_gap: "Unusual NAV and DEX price difference",
  missing_corporate_action: "Missing dividend or stock split",
  stale_price_feed: "Stale price feed",
  suspected_fake_token: "Suspected fake stock token",
  other_data_issue: "Other data issue or edge case",
};
export const STATUSES: Record<string, string> = {
  submitted: "Submitted",
  under_review: "Under review",
  investigating: "Investigating",
  awaiting_evidence: "Awaiting evidence",
  resolved: "Resolved",
  unable_to_verify: "Unable to verify",
  rejected: "Rejected",
};
const CLOSED = new Set(["resolved", "unable_to_verify", "rejected"]);
/** Hosts whose links are shown clickable once an investigation is public: primary evidence sources only. */
export const EVIDENCE_HOSTS = ["sec.gov", "basescan.org", "coinbase.com", "chain.link", "usekeldrin.co"];
export const ID_RE = /^KI-[0-9]{4,8}$/;

/** Plain text only: no control, zero-width, direction-changing or hidden tag characters; collapsed spaces; length in characters. */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  // "<" and ">" stay (a report may say "NAV < DEX"): every output escapes them. Invisible format characters and the
  // Unicode tag block (used to hide text from people but not from AI agents reading the API) are removed.
  const t = v.normalize("NFKC").replace(/[\p{Cc}\p{Cf}\u{E0000}-\u{E007F}]/gu, (c) => (c === "\n" || c === "\t" || c === "\r" ? " " : "")).replace(/\s+/g, " ").trim();
  return [...t].slice(0, max + 1).join("");
}
const decodeURIComponentSafe = (v: string) => { try { return decodeURIComponent(v); } catch { return v; } };
const EMAIL_RE = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;
const PHONE_RE = /(\+\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b|\+\d{1,3}([\s.-]?\d){7,12}\b/;
/** A link: https, no login part, a real host name (no IP), at most 300 characters. Returns the normalised URL or null. */
export function cleanLink(v: unknown): string | null | false {
  if (v === undefined || v === null || (typeof v === "string" && !v.trim())) return null;
  if (typeof v !== "string" || v.length > 300) return false;
  let u: URL;
  try { u = new URL(v.trim()); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password || !/[a-z]/i.test(u.hostname) || /^[\d.]+$/.test(u.hostname) || u.hostname.includes(":")) return false;
  const s = u.toString();
  return s.length <= 300 && !/\s/.test(s) ? s : false;
}
export const trustedLink = (url: string): boolean => {
  try { const h = new URL(url).hostname.toLowerCase(); return EVIDENCE_HOSTS.some((d) => h === d || h.endsWith("." + d)); } catch { return false; }
};
const sha16 = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

export async function submitInvestigation(db: Db, raw: unknown, client: string): Promise<Out> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return err(400, "BAD_REQUEST", "send a JSON object");
  const b = raw as J;
  if (typeof b.website === "string" && b.website.trim()) return { status: 200, body: { data: { received: true } } }; // bot
  const category = typeof b.category === "string" ? b.category : "";
  if (!CATEGORIES[category]) return err(400, "BAD_CATEGORY", "Please choose what kind of issue it is.");
  const asset = typeof b.asset === "string" ? b.asset.trim() : "";
  let contract = "", ticker = "";
  if (/^0x[0-9a-fA-F]{40}$/.test(asset)) contract = asset.toLowerCase();
  else if (/^\$?[A-Za-z0-9.]{1,12}$/.test(asset)) ticker = asset.replace(/^\$/, "");
  else return err(400, "BAD_ASSET", "Enter a token contract (0x…) or a ticker such as NVDAc.");
  const description = cleanText(b.description, 600);
  const chars = [...description].length; // the database counts characters, not UTF-16 units
  if (chars < 20) return err(400, "TOO_SHORT", "Please describe the issue in at least 20 characters.");
  if (chars > 600) return err(400, "TOO_LONG", "Please keep the description under 600 characters.");
  if (!/[A-Za-z]{3}/.test(description)) return err(400, "TOO_SHORT", "Please describe the issue in words.");
  if (EMAIL_RE.test(description) || PHONE_RE.test(description)) return err(400, "PERSONAL_INFO", "Please remove email addresses and phone numbers. Investigations are public once reviewed.");
  const links = Array.isArray(b.links) ? b.links : [b.link1, b.link2];
  if (links.length > 2) return err(400, "TOO_MANY_LINKS", "Add at most 2 evidence links.");
  const clean = links.map(cleanLink);
  if (clean.some((l) => l === false)) return err(400, "BAD_LINK", "Evidence links must be full https:// addresses.");
  const [link1, link2] = clean.filter((l): l is string => typeof l === "string");
  if ([link1, link2].some((l) => l && EMAIL_RE.test(decodeURIComponentSafe(l)))) return err(400, "PERSONAL_INFO", "Please remove email addresses from the links. Investigations are public once reviewed.");
  const x = typeof b.x === "string" ? b.x.trim().replace(/^@/, "") : "";
  if (x && !/^[A-Za-z0-9_]{1,15}$/.test(x)) return err(400, "BAD_X_HANDLE", "An X handle is up to 15 letters, numbers or underscores.");
  const credit = b.credit === true && !!x;
  // the same stock + the same kind of issue is one investigation: a known ticker resolves to its contract
  if (ticker) {
    try {
      const r = (await db.query<{ c: string }>("SELECT lower(contract_address) AS c FROM assets WHERE chain_id = 8453 AND lower(symbol) = lower($1)", [ticker])).rows;
      if (r.length === 1) contract = r[0].c;
    } catch { /* unknown tickers stay tickers */ }
  }
  const dedupe = `${category}:${contract || "ticker:" + ticker.toUpperCase()}`;
  try {
    const args = [category, contract, contract ? "" : ticker, description, link1 ?? "", link2 ?? "", x, credit, dedupe, sha16(description.toLowerCase()), clientHash(client)];
    const r = db.writeOne ? await db.writeOne<{ result: string }>(INVESTIGATION_SUBMIT_SQL, args) : await db.query<{ result: string }>(INVESTIGATION_SUBMIT_SQL, args);
    const res = String(r.rows[0]?.result ?? "");
    if (res === "rate_limited") return err(429, "RATE_LIMITED", "You've sent 3 today. Please try again tomorrow.");
    if (res === "busy") return err(429, "QUEUE_FULL", "The queue is full for today. Please try again tomorrow.");
    const m = /^(ok|duplicate|repeat):(KI-[0-9]{4,8})$/.exec(res);
    if (!m) return err(503, "INVESTIGATIONS_UNAVAILABLE", "Could not save right now.");
    const kind = m[1] === "ok" ? "new" : m[1] === "duplicate" ? "already_open" : "already_sent";
    const message = kind === "new" ? "Received. It stays private until reviewed." : kind === "already_open" ? "This is already being looked at; your report was added to it." : "You already sent this one.";
    return { status: m[1] === "ok" ? 201 : 200, body: { data: { id: m[2], result: kind, message, url: `/investigations?id=${m[2]}` } } };
  } catch (e) {
    console.warn("investigation not stored:", (e as Error).message);
    return err(503, "INVESTIGATIONS_UNAVAILABLE", "Investigations aren't open yet. Please try again soon.");
  }
}

// ---------------------------------------------------------------- reading
const STATUS_JOIN = `LEFT JOIN LATERAL (SELECT e.status, e.public_text FROM investigation_events e WHERE e.investigation_id = i.id AND e.status IS NOT NULL ORDER BY e.id DESC LIMIT 1) s ON true`;
const APPROVED = `EXISTS (SELECT 1 FROM investigation_events e WHERE e.investigation_id = i.id AND e.kind = 'status' AND e.status NOT IN ('submitted', 'rejected'))`;
const BASE = `
  SELECT i.id, i.public_id, ${ts("i.created_at")} AS created_at, i.category, i.contract_address, i.ticker, i.description, i.link1, i.link2,
         i.x_handle, i.credit, a.symbol, s.status, s.public_text AS status_text,
         (SELECT priority FROM investigation_events e WHERE e.investigation_id = i.id AND e.priority IS NOT NULL ORDER BY e.id DESC LIMIT 1) AS priority,
         ${APPROVED} AS approved,
         (SELECT count(*)::int FROM investigation_events e WHERE e.investigation_id = i.id AND e.kind = 'also_reported') AS also_reported,
         (SELECT ${ts("max(e.created_at)")} FROM investigation_events e WHERE e.investigation_id = i.id AND e.kind IN ('submitted', 'status', 'finding', 'evidence')) AS updated_at
    FROM investigations i
    ${STATUS_JOIN}
    LEFT JOIN assets a ON a.chain_id = 8453 AND lower(a.contract_address) = i.contract_address`;
const visible = (r: J) => r.approved === true && r.status !== "rejected";
const linkOut = (u: string) => ({ url: u, trusted: trustedLink(u) });

function publicItem(r: J): J {
  const base = { id: r.public_id, status: r.status, status_label: STATUSES[r.status] ?? r.status, url: `/investigations?id=${r.public_id}` };
  // private (never reviewed, or rejected): only the ID, the status and a rejection's public reason
  if (!visible(r)) return { ...base, public: false, reason: r.status === "rejected" ? r.status_text ?? null : null };
  return {
    ...base, public: true, category: r.category, category_label: CATEGORIES[r.category], opened_at: r.created_at, updated_at: r.updated_at,
    asset: { contract: r.contract_address ?? null, ticker: r.ticker ?? null, symbol: r.symbol ?? null, keldrin_check: r.contract_address && r.symbol ? `/v1/assets/${r.contract_address}/check` : null },
    description: r.description,
    links: [r.link1, r.link2].filter(Boolean).map(linkOut),
    also_reported: r.also_reported,
    reported_by: r.credit && r.x_handle ? r.x_handle : null,
    resolution: CLOSED.has(r.status) ? r.status_text ?? null : null,
  };
}

const NOTE = "Community reports, reviewed by keldrin. A report is a question, not a fact: keldrin's own checks establish the facts, and an investigation never changes a record by itself. Links marked unchecked were not checked by keldrin.";

export async function listInvestigations(db: Db, q: { status?: string | null; category?: string | null; limit?: string | null }): Promise<Out> {
  if (q.status && !STATUSES[q.status]) return err(400, "BAD_STATUS", `status is one of ${Object.keys(STATUSES).join(", ")}`);
  if (q.category && !CATEGORIES[q.category]) return err(400, "BAD_CATEGORY", `category is one of ${Object.keys(CATEGORIES).join(", ")}`);
  const limit = Math.min(Math.max(Number(q.limit) || 100, 1), 200);
  let rows: J[], byStatus: J[];
  try {
    // only approved, not rejected, filtered in the database; private text is never read for the public list
    rows = (await db.query<J>(`${BASE} WHERE ${APPROVED} AND s.status <> 'rejected' AND ($1::text IS NULL OR s.status = $1) AND ($2::text IS NULL OR i.category = $2) ORDER BY i.id DESC LIMIT $3`, [q.status || null, q.category || null, limit])).rows;
    byStatus = (await db.query<J>(`SELECT s.status, count(*)::int AS n FROM investigations i ${STATUS_JOIN} GROUP BY s.status`)).rows;
  } catch (e) { return /does not exist/i.test(String((e as Error).message)) ? err(503, "NOT_SET_UP", "Investigations are not open yet.") : err(503, "UNAVAILABLE", "Investigations are unavailable right now."); }
  const counts: Record<string, number> = Object.fromEntries(Object.keys(STATUSES).map((k) => [k, 0]));
  for (const r of byStatus) if (r.status) counts[r.status] = Number(r.n);
  const items = rows.map(publicItem);
  return { status: 200, body: { data: items, meta: { as_of: new Date().toISOString(), counts_by_status: counts, total: Object.values(counts).reduce((x, y) => x + y, 0), private_waiting_review: counts.submitted, statuses: STATUSES, categories: CATEGORIES, evidence_hosts: EVIDENCE_HOSTS, note: NOTE } } };
}

export async function getInvestigation(db: Db, id: string): Promise<Out> {
  if (!ID_RE.test(id)) return err(400, "BAD_ID", "an investigation ID looks like KI-0001");
  let r: J | undefined, ev: J[] = [];
  try {
    r = (await db.query<J>(`${BASE} WHERE i.public_id = $1`, [id])).rows[0];
    if (r && visible(r)) ev = (await db.query<J>(`SELECT ${ts("created_at")} AS at, kind, status, public_text, evidence_url FROM investigation_events WHERE investigation_id = $1 AND kind NOT IN ('also_reported', 'priority') ORDER BY id`, [r.id])).rows;
  } catch (e) { return /does not exist/i.test(String((e as Error).message)) ? err(503, "NOT_SET_UP", "Investigations are not open yet.") : err(503, "UNAVAILABLE", "Investigations are unavailable right now."); }
  if (!r) return err(404, "NOT_FOUND", `no investigation ${id}`);
  const item = publicItem(r);
  if (item.public) item.timeline = ev.map((e) => ({ at: e.at, kind: e.kind, status: e.status ?? null, status_label: e.status ? STATUSES[e.status] : null, text: e.public_text ?? null, evidence: e.evidence_url ? linkOut(e.evidence_url) : null }));
  return { status: 200, body: { data: item, meta: { as_of: new Date().toISOString(), note: NOTE } } };
}

// ---------------------------------------------------------------- founder (admin key checked by the server first)
export async function adminInvestigations(db: Db): Promise<Out> {
  try {
    // waiting first (oldest first, so nothing is buried by a flood), then open, then the latest 100 closed
    const rows = [
      ...(await db.query<J>(`${BASE} WHERE s.status = 'submitted' ORDER BY i.id ASC LIMIT 300`)).rows,
      ...(await db.query<J>(`${BASE} WHERE s.status NOT IN ('submitted', 'resolved', 'unable_to_verify', 'rejected') ORDER BY i.id DESC LIMIT 300`)).rows,
      ...(await db.query<J>(`${BASE} WHERE s.status IN ('resolved', 'unable_to_verify', 'rejected') ORDER BY i.id DESC LIMIT 100`)).rows,
    ];
    return { status: 200, body: { data: rows.map((r) => ({
      id: r.public_id, status: r.status, status_label: STATUSES[r.status], priority: r.priority ?? "normal", category: r.category, category_label: CATEGORIES[r.category],
      asset: { contract: r.contract_address ?? null, ticker: r.ticker ?? null, symbol: r.symbol ?? null }, description: r.description,
      links: [r.link1, r.link2].filter(Boolean).map(linkOut), x_handle: r.x_handle ?? null, credit: r.credit, also_reported: r.also_reported,
      public: visible(r), opened_at: r.created_at, updated_at: r.updated_at, last_note: r.status_text ?? null,
    })), meta: { as_of: new Date().toISOString(), statuses: STATUSES } } };
  } catch (e) {
    return /does not exist/i.test(String((e as Error).message)) ? err(503, "NOT_SET_UP", "not set up yet (one database step)") : err(503, "UNAVAILABLE", "unavailable right now");
  }
}

/** The founder's moderation: a status change (with a public note), a priority, a finding or an evidence link. */
export async function moderateInvestigation(db: Db, raw: unknown): Promise<Out> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return err(400, "BAD_REQUEST", "send a JSON object");
  const b = raw as J;
  const id = typeof b.id === "string" ? b.id : "";
  if (!ID_RE.test(id)) return err(400, "BAD_ID", "an investigation ID looks like KI-0001");
  const action = String(b.action ?? "");
  const text = cleanText(b.text, 800);
  if ([...text].length > 800) return err(400, "TOO_LONG", "keep the note under 800 characters");
  const url = cleanLink(b.url);
  if (url === false) return err(400, "BAD_LINK", "evidence links must be full https:// addresses");
  let args: unknown[];
  if (action === "status") {
    const st = String(b.status ?? "");
    if (!STATUSES[st] || st === "submitted") return err(400, "BAD_STATUS", "choose a status after Submitted");
    if (["rejected", "resolved", "unable_to_verify", "awaiting_evidence"].includes(st) && !text) return err(400, "NOTE_REQUIRED", "this status needs a public note saying why");
    if (st === "resolved" && !url) return err(400, "EVIDENCE_REQUIRED", "a resolution links to keldrin's evidence (a check, record or pull request)");
    args = [id, "status", st, "", text, url ?? ""];
  } else if (action === "priority") {
    const pr = String(b.priority ?? "");
    if (!["low", "normal", "high"].includes(pr)) return err(400, "BAD_PRIORITY", "low, normal or high");
    args = [id, "priority", "", pr, "", ""];
  } else if (action === "finding" || action === "evidence") {
    if (!text) return err(400, "NOTE_REQUIRED", "write what was found");
    if (action === "evidence" && !url) return err(400, "EVIDENCE_REQUIRED", "add the evidence link");
    args = [id, action, "", "", text, url ?? ""];
  } else return err(400, "BAD_ACTION", "action is status, priority, finding or evidence");
  try {
    const r = db.writeOne ? await db.writeOne<{ result: string }>(INVESTIGATION_MODERATE_SQL, args) : await db.query<{ result: string }>(INVESTIGATION_MODERATE_SQL, args);
    const res = String(r.rows[0]?.result ?? "");
    if (res === "not_found") return err(404, "NOT_FOUND", `no investigation ${id}`);
    if (res === "rate_limited") return err(429, "RATE_LIMITED", "too many changes today");
    if (res !== "ok") return err(503, "UNAVAILABLE", "could not save");
    return { status: 200, body: { data: { saved: true, id } } };
  } catch (e) {
    console.warn("investigation change not stored:", (e as Error).message);
    return err(503, "UNAVAILABLE", "could not save (is the database step done?)");
  }
}

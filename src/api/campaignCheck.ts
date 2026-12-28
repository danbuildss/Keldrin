import { createHmac, timingSafeEqual } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { multicall, type Rpc } from "./dex.ts";
import { ENTRY_POINT_SELECTOR } from "../pipeline/walletKind.ts";
import { CAMPAIGN_LOG_SQL, CAMPAIGN_REVEAL_SQL } from "../db/pg.ts";

// Stock ID campaign check (founder approved the build 2026-12-13). A partner campaign's API task (GiftedStock's
// "Partner API task", Zealy's format) asks keldrin whether one wallet may enter a "first stock" campaign:
//   POST /v1/stockid/campaign-check   body { userId, accounts.wallet, campaignId, questId, requestId, blockchain, chainId, ... }
// Answer contract (theirs): 200 = done; 400 + { message } = not done (one line shown to the participant, ≤ 200 chars);
// anything else or nothing within 10 s = "your API did not answer, try again". keldrin answers 503 whenever it cannot
// establish a fact, so an unknown never lets a wallet in.
//
// Rules, first_stock_v1 (all must hold):
//   1. the address is a personal wallet: no code (EOA), an EIP-7702 delegated EOA, or an ERC-4337 smart account
//      whose entryPoint() is a canonical EntryPoint (v0.6, v0.7, v0.8). Anything else (apps, Safes, unknown code) is
//      refused: a contract could otherwise report any transaction count it likes;
//   2. it holds no issued Coinbase tokenized stock now (balanceOf, live);
//   3. it never received one: not in holder_index (every Transfer since the first mint, up to its indexed block) and no
//      Transfer to it in the blocks after the index (eth_getLogs, live). The index must be under 2 days old (by time);
//   4. it was active on Base at or before the campaign's active_block: it had sent a transaction (nonce > 0) or its
//      smart wallet was already deployed (code present) — fresh wallets made for the campaign fail;
//   5. it has at least min_tx transactions now: the account nonce for an EOA or EIP-7702 account; for an ERC-4337
//      account, the canonical EntryPoint's own nonce for it (keys 0 and 8453, Coinbase Smart Wallet's cross-chain key).
//      Counts come only from the chain or a canonical EntryPoint, never from the wallet's own code.
// Rules, first_stock_v2 (founder chose "either one", 2026-12-14): rules 1, 4 and 5 must hold, and then EITHER the
// wallet's Stock ID was revealed on usekeldrin.co/stockid while this campaign was open (stockid_campaign_reveals),
// OR rules 2 and 3 hold (never held a tokenized stock). A holder is told to reveal its Stock ID and verify again.
// keldrin moves no money, holds no tokens and signs nothing: it answers yes/no from public chain data and records the
// answer with its evidence so results can later be counted from onchain receipts.

export const RULE_VERSION = "first_stock_v1";
export const RULE_VERSION_V2 = "first_stock_v2";
// "check in for 2027" (founder approved 2026-12-28): rules 1, 4 and 5, AND the wallet ran a keldrin Asset Check on
// usekeldrin.co/newyear while the campaign was open (campaign_asset_checks, run by keldrin's server), AND
//   checked_new_v1:    rules 2 and 3 hold (never held a tokenized stock: the first-timers campaign);
//   checked_holder_v1: rules 2 and 3 do NOT hold (it has held one: the holders campaign).
// A wallet can win in only one of the two: "has held" is read live, so a first-timer who received its box would
// otherwise pass the holders campaign too. campaign_won_elsewhere refuses it (won_other).
export const RULE_CHECKED_NEW = "checked_new_v1";
export const RULE_CHECKED_HOLDER = "checked_holder_v1";
export const CHECKED_RULES = new Set([RULE_CHECKED_NEW, RULE_CHECKED_HOLDER]);
const PREFLIGHT = "preflight";
export const RULES = new Set([RULE_VERSION, RULE_VERSION_V2, RULE_CHECKED_NEW, RULE_CHECKED_HOLDER]);
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const ADDR = /^0x[0-9a-f]{40}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const INDEX_MAX_AGE_S = 2 * 86_400; // the holder index must be under 2 days old (by time: Base block times change)
/** Canonical ERC-4337 EntryPoints (v0.6, v0.7, v0.8); the only contracts whose nonce counts are trusted. */
export const ENTRY_POINTS = new Set(["0x5ff137d4b0fdcd49dca30c7cf57e578a026d2789", "0x0000000071727de22e5e9d8baf0edac6f37da032", "0x4337084d9e255ff0702461cf8895ce9e3b5ff108"]);
const NONCE_KEYS = [0n, 8453n]; // key 8453: Coinbase Smart Wallet's cross-chain (replayable) operations
const GET_NONCE = "0x35567e1a"; // getNonce(address,uint192)
export const REPLAY_WINDOW_S = 300;

export type Campaign = { code: string; provider: string; partner_slug: string; title: string; rule_version: string; active_block: string; active_label: string; min_tx: number; starts_at: string; ends_at: string; status: string };
export type Result = "eligible" | "holds_now" | "held_before" | "not_active_before" | "too_few_tx" | "contract" | "closed" | "wrong_chain" | "unknown" | "no_check" | "never_held" | "won_other";
type Db = { query: PGlite["query"]; writeOne?: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

/** True when the call came from the partner: the saved key, a fresh timestamp and HMAC-SHA256("<ts>.<raw body>").
 *  `raw` must be the body exactly as received. Constant-time comparisons only. */
export function signedByPartner(headers: Record<string, string | string[] | undefined>, raw: string, key: string, nowS = Math.floor(Date.now() / 1000)): boolean {
  if (!key || key.length < 24) return false;
  const h = (n: string) => { const v = headers[n]; return Array.isArray(v) ? v[0] : v; };
  const apiKey = h("x-api-key"), ts = h("x-giftedstock-timestamp"), sig = h("x-giftedstock-signature");
  if (!apiKey || !ts || !sig || !/^\d{9,11}$/.test(ts) || !/^[0-9a-f]{64}$/i.test(sig)) return false;
  if (Math.abs(nowS - Number(ts)) > REPLAY_WINDOW_S) return false;
  const a = Buffer.from(apiKey), b = Buffer.from(key);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  const want = Buffer.from(createHmac("sha256", key).update(`${ts}.${raw}`).digest("hex"), "hex");
  const got = Buffer.from(sig, "hex");
  return want.length === got.length && timingSafeEqual(want, got);
}

/** The participant-facing line for each answer (one line, plain text, under 200 characters). */
export const REVEAL_HINT = "This wallet has held a tokenized stock. Reveal its Stock ID at usekeldrin.co/stockid, then verify again.";
export const NO_CHECK_HINT = "Run your first check at usekeldrin.co/newyear with this wallet address, then verify again.";
export const HOLDER_HINT = "This wallet has held a tokenized stock. Use the holders campaign linked on usekeldrin.co/newyear.";
export const WON_HINT = "This wallet already got a box in the other check in for 2027 campaign. One box per wallet.";
export const NEW_HINT = "This wallet has never held a tokenized stock. Use the first-timers campaign linked on usekeldrin.co/newyear.";
export function message(r: Result, c?: Pick<Campaign, "active_label" | "min_tx"> & { rule_version?: string } | null): string {
  if (c?.rule_version === RULE_VERSION_V2 && (r === "holds_now" || r === "held_before")) return REVEAL_HINT;
  if (c?.rule_version === RULE_CHECKED_NEW && (r === "holds_now" || r === "held_before")) return HOLDER_HINT;
  switch (r) {
    case "eligible": return "";
    case "holds_now": return "This wallet already holds a tokenized stock. This campaign is for first-time holders.";
    case "held_before": return "This wallet has held a tokenized stock before. This campaign is for first-time holders.";
    case "not_active_before": return `This wallet was not active on Base before ${c?.active_label ?? "the start date"}. The campaign is for existing Base wallets.`;
    case "too_few_tx": return `This wallet needs at least ${c?.min_tx ?? 0} past transactions on Base.`;
    case "contract": return "This address is an app contract. Use a personal wallet.";
    case "closed": return "This campaign is not open right now.";
    case "wrong_chain": return "This campaign runs on Base only.";
    case "unknown": return "";
    case "no_check": return NO_CHECK_HINT;
    case "never_held": return NEW_HINT;
    case "won_other": return WON_HINT;
  }
}

const hex = (n: bigint) => "0x" + n.toString(16);
const addrWord = (a: string) => "0x" + a.slice(2).padStart(64, "0");

async function nonceOf(rpc: Rpc, a: string, block: string): Promise<bigint> {
  return BigInt(await rpc("eth_getTransactionCount", [a, block]));
}
async function codeAt(rpc: Rpc, a: string, block: string): Promise<boolean> {
  const c = String(await rpc("eth_getCode", [a, block]));
  return c !== "0x" && c !== "";
}
type Kind = { kind: "eoa" | "eip7702" | "erc4337" | "contract"; entryPoint?: string };
/** Classify without trusting self-reported facts beyond "which canonical EntryPoint am I bound to". */
async function kindOf(rpc: Rpc, a: string, block: string): Promise<Kind> {
  const code = String(await rpc("eth_getCode", [a, block])).toLowerCase();
  if (code === "0x" || code === "") return { kind: "eoa" };
  if (code.startsWith("0xef0100")) return { kind: "eip7702" };
  try {
    const r = String(await rpc("eth_call", [{ to: a, data: ENTRY_POINT_SELECTOR }, block])).toLowerCase();
    const ep = /^0x0{24}[0-9a-f]{40}$/.test(r) ? "0x" + r.slice(26) : "";
    if (ENTRY_POINTS.has(ep)) return { kind: "erc4337", entryPoint: ep };
  } catch { /* not an ERC-4337 account */ }
  return { kind: "contract" };
}
/** Operations a canonical EntryPoint has executed for `a` (sequence numbers of the nonce keys used by common wallets). */
async function entryPointCount(rpc: Rpc, ep: string, a: string, block: string): Promise<bigint> {
  let n = 0n;
  for (const key of NONCE_KEYS) {
    const r = String(await rpc("eth_call", [{ to: ep, data: GET_NONCE + addrWord(a).slice(2) + key.toString(16).padStart(64, "0") }, block]));
    if (!/^0x[0-9a-fA-F]{64}$/.test(r)) throw new Error("EntryPoint nonce unreadable");
    n += BigInt(r) & 0xffffffffffffffffn;
  }
  return n;
}

/** Any Transfer of an issued stock to `a` in [from, to]: chunks of 200,000 blocks (one day of Base blocks is about
 *  430,000), each split in half on a provider error down to 500 blocks. Needs an RPC that serves eth_getLogs over wide
 *  ranges (CAMPAIGN_RPC_URL); the public endpoint refuses, which answers 503 (unknown), never a pass. */
async function receivedSince(rpc: Rpc, tokens: string[], a: string, from: bigint, to: bigint): Promise<boolean> {
  const scan = async (x: bigint, z: bigint): Promise<boolean> => {
    try {
      const logs = await rpc("eth_getLogs", [{ address: tokens, topics: [TRANSFER, null, addrWord(a)], fromBlock: hex(x), toBlock: hex(z) }]);
      return Array.isArray(logs) && logs.some((l: { data: string }) => l.data !== "0x" && BigInt(l.data) > 0n);
    } catch (e) {
      if (z - x < 25_000n) throw e; // at most 3 halvings per chunk: a provider that refuses wide ranges answers 503 fast
      const m = (x + z) / 2n;
      return (await scan(x, m)) || (await scan(m + 1n, z));
    }
  };
  const parts: [bigint, bigint][] = [];
  for (let x = from; x <= to; x += 200_000n) parts.push([x, x + 199_999n > to ? to : x + 199_999n]);
  return (await Promise.all(parts.map(([x, z]) => scan(x, z)))).some(Boolean);
}

/** Apply the campaign's rule (first_stock_v1 or first_stock_v2) to one wallet. Throws when a fact cannot be
 *  established (the caller answers 503). */
export async function evaluate(db: Db, rpc: Rpc, c: Campaign, wallet: string): Promise<{ result: Result; evidence: Record<string, unknown> }> {
  const a = wallet.toLowerCase();
  const v2 = c.rule_version === RULE_VERSION_V2;
  const head = BigInt(await rpc("eth_blockNumber", []));
  const ev: Record<string, unknown> = { rule_version: c.rule_version, head_block: head.toString(), active_block: c.active_block, min_tx: c.min_tx };
  const tokens = (await db.query<{ c: string }>("SELECT lower(contract_address) c FROM assets WHERE COALESCE((identity->>'total_supply_raw')::numeric, 0) > 0")).rows.map((r) => r.c);
  if (!tokens.length) throw new Error("no issued tokens in the registry");
  ev.tokens_checked = tokens.length;

  const k = await kindOf(rpc, a, hex(head));
  ev.kind = k.kind;
  if (k.kind === "contract") return { result: "contract", evidence: ev };

  // rules 4 and 5 (anti-bot): an established Base wallet with real history
  const activity = async (): Promise<Result | null> => {
    const cut = hex(BigInt(c.active_block));
    const [nonceThen, codeThen] = await Promise.all([nonceOf(rpc, a, cut), codeAt(rpc, a, cut)]);
    ev.active_then = { nonce: nonceThen.toString(), smart_wallet_deployed: codeThen };
    if (nonceThen === 0n && !codeThen) return "not_active_before";
    const count = k.kind === "erc4337" ? await entryPointCount(rpc, k.entryPoint!, a, hex(head)) : await nonceOf(rpc, a, hex(head));
    ev.tx_count = count.toString();
    return count < BigInt(c.min_tx) ? "too_few_tx" : null;
  };
  // rules 2 and 3: never held an issued tokenized stock
  const firstStock = async (): Promise<Result | null> => {
    const bals = await multicall(rpc, tokens.map((t) => ({ target: t, fn: "balanceOf", args: [a] })), head);
    if (bals.some((b) => b === null)) throw new Error("a balance could not be read");
    if (bals.some((b) => BigInt(b!) > 0n)) return "holds_now";
    const run = (await db.query<{ to_block: string; index_s: number }>("SELECT to_block::text, extract(epoch FROM to_time)::bigint::int index_s FROM holder_index_runs ORDER BY to_block DESC LIMIT 1")).rows[0];
    if (!run) throw new Error("holder index missing");
    const idx = BigInt(run.to_block);
    ev.index_block = idx.toString();
    const headTime = Number(BigInt((await rpc("eth_getBlockByNumber", [hex(head), false])).timestamp));
    if (headTime - Number(run.index_s) > INDEX_MAX_AGE_S) throw new Error("holder index older than 2 days");
    const seen = (await db.query("SELECT 1 FROM holder_index WHERE address = $1", [a])).rows.length > 0;
    if (seen) return "held_before";
    if (idx < head && (await receivedSince(rpc, tokens, a, idx + 1n, head))) { ev.received_after_index = true; return "held_before"; }
    return null;
  };

  // the /newyear page's first step (never a partner answer: not in RULES): anti-bot rules, then which campaign fits
  if (c.rule_version === PREFLIGHT) {
    const act = await activity();
    if (act) return { result: act, evidence: ev };
    const f = await firstStock();
    return { result: "eligible", evidence: { ...ev, first_timer: f === null, held: f } };
  }
  if (CHECKED_RULES.has(c.rule_version)) {
    const act = await activity();
    if (act) return { result: act, evidence: ev };
    const other = (await db.query<{ r: boolean }>("SELECT campaign_won_elsewhere($1, $2) AS r", [c.code, a])).rows[0]?.r === true;
    if (other) return { result: "won_other", evidence: { ...ev, won_other: true } };
    const checked = (await db.query<{ r: boolean }>("SELECT campaign_checked($1, $2) AS r", [c.code, a])).rows[0]?.r === true;
    ev.checked = checked;
    if (!checked) return { result: "no_check", evidence: ev };
    const f = await firstStock();
    if (c.rule_version === RULE_CHECKED_NEW) return f ? { result: f, evidence: ev } : { result: "eligible", evidence: { ...ev, eligible_by: "checked_first_time" } };
    return f ? { result: "eligible", evidence: { ...ev, eligible_by: "checked_holder", held: f } } : { result: "never_held", evidence: ev };
  }
  if (!v2) {
    const f = await firstStock();
    if (f) return { result: f, evidence: ev };
    const act = await activity();
    return { result: act ?? "eligible", evidence: ev };
  }
  const act = await activity();
  if (act) return { result: act, evidence: ev };
  const revealed = (await db.query<{ r: boolean }>("SELECT stockid_campaign_revealed($1, $2) AS r", [c.code, a])).rows[0]?.r === true;
  ev.stockid_revealed = revealed;
  if (revealed) return { result: "eligible", evidence: { ...ev, eligible_by: "stockid_revealed" } };
  const f = await firstStock();
  if (f) return { result: f, evidence: ev };
  return { result: "eligible", evidence: { ...ev, eligible_by: "first_stock" } };
}

type Body = { userId?: unknown; accounts?: { wallet?: unknown }; campaignId?: unknown; questId?: unknown; requestId?: unknown; blockchain?: unknown; chainId?: unknown };

/** The whole request after the signature passed. Returns the HTTP status and body for the partner. */
export async function campaignCheck(db: Db, rpc: Rpc, raw: string, opts: { now?: Date; timeoutMs?: number } = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  let b: Body;
  try { b = JSON.parse(raw) as Body; } catch { return { status: 422, body: { error: "send the partner task JSON" } }; }
  const wallet = typeof b.accounts?.wallet === "string" ? b.accounts.wallet.toLowerCase() : "";
  const code = typeof b.campaignId === "string" ? b.campaignId : "";
  const reqId = typeof b.requestId === "string" ? b.requestId : "";
  if (!ADDR.test(wallet) || !ID.test(code) || !ID.test(reqId)) return { status: 422, body: { error: "missing or malformed wallet, campaignId or requestId" } };
  const isTest = code === "test"; // the partner's test button; a real campaign code is always checked as real

  // the test button sends campaignId "test": answer with the newest draft or live campaign's rules, recorded as a test
  const c = (await db.query<Campaign>(
    `SELECT code, provider, partner_slug, title, rule_version, active_block::text, active_label, min_tx, starts_at::text, ends_at::text, status FROM stockid_campaigns
      WHERE ${isTest ? "status IN ('draft', 'live')" : "code = $1"} ORDER BY created_at DESC LIMIT 1`, isTest ? [] : [code])).rows[0];
  if (!c) return { status: 503, body: { error: "unknown campaign" } };
  // every answer is recorded before it is given; a "done" that could not be recorded is not given (503, try again)
  const log = async (result: Result, evidence: Record<string, unknown>): Promise<boolean> => {
    const args = [isTest ? "test" : c.code, reqId, wallet, result, isTest, JSON.stringify(evidence)];
    let t: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([db.writeOne ? db.writeOne(CAMPAIGN_LOG_SQL, args) : db.query(CAMPAIGN_LOG_SQL, args), new Promise((_, rej) => (t = setTimeout(() => rej(new Error("log timeout")), 1_500)))]);
      return true;
    } catch { return false; } finally { clearTimeout(t); }
  };
  const reply = async (result: Result, evidence: Record<string, unknown>) => {
    const logged = await log(result, evidence);
    if (result === "eligible") return logged ? { status: 200, body: { ok: true } } : { status: 503, body: { error: "could not record the answer; try again" } };
    if (result === "unknown") return { status: 503, body: { error: "could not check this wallet right now" } };
    return { status: 400, body: { message: message(result, c) } };
  };

  if (!RULES.has(c.rule_version)) return { status: 503, body: { error: "unsupported rule version" } };
  if (!(Number(b.chainId) === 8453 && String(b.blockchain).toLowerCase() === "base")) return reply("wrong_chain", { rule_version: c.rule_version, chain: String(b.chainId) });
  const now = (opts.now ?? new Date()).getTime();
  const open = c.status === "live" && now >= Date.parse(c.starts_at) && now < Date.parse(c.ends_at);
  if (!isTest && !open) return reply("closed", { rule_version: c.rule_version, status: c.status });

  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    const out = await Promise.race([
      evaluate(db, rpc, c, wallet),
      new Promise<never>((_, rej) => (t = setTimeout(() => rej(new Error("timeout")), opts.timeoutMs ?? 6_500))),
    ]);
    return reply(out.result, out.evidence);
  } catch (e) {
    return reply("unknown", { rule_version: c.rule_version, reason: String((e as Error).message).slice(0, 120) });
  } finally { clearTimeout(t); }
}

/** The Stock ID page reports a successful reveal. Stored only while a live first_stock_v2 campaign is open (the
 *  database function decides); otherwise nothing is kept. Bounded and never throws: it must not slow the page. */
export async function recordReveal(db: Db, address: string): Promise<void> {
  const a = address.toLowerCase();
  if (!ADDR.test(a)) return;
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([db.writeOne ? db.writeOne(CAMPAIGN_REVEAL_SQL, [a]) : db.query(CAMPAIGN_REVEAL_SQL, [a]), new Promise((r) => (t = setTimeout(r, 1_500)))]);
  } catch { /* a missed reveal only means the wallet is checked under the first-stock rule */ } finally { clearTimeout(t); }
}

export type Preflight = { ok: boolean; reason: Result | null; message: string; first_timer: boolean | null; campaign: string | null };
/** /newyear step 1: may this address take part, and which of the two live campaigns is it for? Fails closed (ok false,
 *  reason "unknown") when a fact cannot be read. Uses the first-timers campaign's anti-bot settings. */
export async function newyearPreflight(db: Db, rpc: Rpc, wallet: string, opts: { timeoutMs?: number } = {}): Promise<Preflight> {
  const a = wallet.toLowerCase();
  const live = (await db.query<Campaign>(`SELECT code, provider, partner_slug, title, rule_version, active_block::text, active_label, min_tx, starts_at::text, ends_at::text, status
      FROM stockid_campaigns WHERE status = 'live' AND rule_version IN ($1, $2) AND now() >= starts_at AND now() < ends_at ORDER BY rule_version DESC`, [RULE_CHECKED_NEW, RULE_CHECKED_HOLDER])).rows;
  const first = live.find((c) => c.rule_version === RULE_CHECKED_NEW) ?? live[0];
  // the stricter anti-bot settings of the two, so the page never lets in a wallet the partner's check would refuse
  const base = first && { ...first, active_block: live.map((c) => BigInt(c.active_block)).reduce((x, y) => (y < x ? y : x)).toString(), min_tx: Math.max(...live.map((c) => c.min_tx)) };
  if (!base) return { ok: false, reason: "closed", message: message("closed"), first_timer: null, campaign: null };
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    const out = await Promise.race([evaluate(db, rpc, { ...base, rule_version: PREFLIGHT }, a), new Promise<never>((_, rej) => (t = setTimeout(() => rej(new Error("timeout")), opts.timeoutMs ?? 6_500)))]);
    if (out.result !== "eligible") return { ok: false, reason: out.result, message: message(out.result, base), first_timer: null, campaign: null };
    const ft = out.evidence.first_timer === true;
    const c = live.find((x) => x.rule_version === (ft ? RULE_CHECKED_NEW : RULE_CHECKED_HOLDER));
    return { ok: true, reason: null, message: "", first_timer: ft, campaign: c?.code ?? null };
  } catch {
    return { ok: false, reason: "unknown", message: "Could not check this wallet right now. Try again in a minute.", first_timer: null, campaign: null };
  } finally { clearTimeout(t); }
}

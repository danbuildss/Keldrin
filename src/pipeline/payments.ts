import type { PGlite } from "@electric-sql/pglite";
import { TOPUP_PACKS_RAW } from "../guard/topup.ts";
import { scanTreasury, TREASURY_FROM_BLOCK } from "../guard/wallet.ts";
import { randomUUID } from "node:crypto";
import { CHAIN_ID } from "../config.ts";
import { decodeBuilderCodes } from "./builderCodes.ts";

// ROADMAP Phase 1.4 (approved 2026-11-28): the research robot counts keldrin's x402 payments onchain (it has an
// Alchemy RPC; Base's public RPC refuses eth_getLogs from the API) and appends them to x402_payments. /v1/stats then
// reads the table instead of scanning the chain at request time. Incremental: each run scans from the last scanned
// block + 1 up to the chain's FINALIZED block, so an append-only row can never come from a block that is later reorged.

export const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const ROUTER = "0x8aee621035d93deb3c0c1177fac252dc2dd501a0";
export const PAYOUT = "0xb98f0de777eea8c481b64e33d3e0066cea38fa91";
export const PRICE_RAW = 50_000n; // $0.05 USDC (6 decimals)
// keldrin's own x402 routes on usekeldrin.co (Agentic Market, approved 2026-12-11): the Coinbase CDP facilitator settles
// each payment as one USDC transferWithAuthorization (EIP-3009) from the payer straight to this address.
export const DIRECT_PAY_TO = "0x0AC6f85C955c1658570e9d3d1CB3b3e72A1A9726";
/** $0.05 (snapshot, report), $0.001 (the other paid routes) and the Guard credit packs $10 / $50 / $200 (top-ups, 2027-01-02). */
export const DIRECT_PRICES_RAW = [50_000n, 1_000n, ...TOPUP_PACKS_RAW];
export const DIRECT_ROUTER = "cdp-direct"; // stored in x402_payments.router for direct payments (no router contract)
const AUTHORIZATION_USED = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5"; // AuthorizationUsed(address,bytes32)
export const PAYMENTS_FROM_BLOCK = 63_080_000n; // keldrin's Bankr endpoints went live after this block (2026-11-27)
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const CHUNK = 10_000n;
const pad = (a: string) => "0x" + a.toLowerCase().replace(/^0x/, "").padStart(64, "0");

export type Rpc = (method: string, params: unknown[]) => Promise<any>;
type Log = { transactionHash: string; blockNumber?: string; topics: string[]; data: string; address?: string; logIndex?: string };
export type Payment = { tx_hash: string; block_number: bigint; payer: string; amount_raw: bigint; router?: string; payout?: string };

/** Payments in [from, to]: forwards router -> payout, then each forward's receipt must hold a 50000 transfer into the router. */
export async function scanPayments(rpc: Rpc, from: bigint, to: bigint): Promise<Payment[]> {
  const forwards: Log[] = [];
  for (let a = from; a <= to; a += CHUNK) {
    const b = a + CHUNK - 1n < to ? a + CHUNK - 1n : to;
    forwards.push(...((await rpc("eth_getLogs", [{ address: USDC, topics: [TRANSFER, pad(ROUTER), pad(PAYOUT)], fromBlock: "0x" + a.toString(16), toBlock: "0x" + b.toString(16) }])) as Log[]));
  }
  const out: Payment[] = [];
  for (const tx of [...new Set(forwards.map((l) => l.transactionHash))]) {
    const rc = (await rpc("eth_getTransactionReceipt", [tx])) as { blockNumber: string; status?: string; logs: Log[] } | null;
    if (!rc) throw new Error(`receipt unavailable for ${tx}`); // fail the run (retried next run) rather than skip a payment
    if (rc.status !== undefined && rc.status !== "0x1") continue;
    // assumes one keldrin payment per transaction (Bankr settles each x402 call in its own tx); a batched tx paying
    // several sellers could be misattributed, so re-check this if Bankr ever batches
    const inbound = rc.logs.find((l) => l.address?.toLowerCase() === USDC.toLowerCase() && l.topics[0] === TRANSFER && l.topics[2]?.toLowerCase() === pad(ROUTER) && BigInt(l.data) === PRICE_RAW);
    if (inbound) out.push({ tx_hash: tx.toLowerCase(), block_number: BigInt(rc.blockNumber), payer: "0x" + inbound.topics[1].slice(26).toLowerCase(), amount_raw: PRICE_RAW });
  }
  return [...out, ...(await scanDirectPayments(rpc, from, to))];
}

/**
 * Direct payments in [from, to]: a USDC transfer of exactly one of DIRECT_PRICES_RAW into DIRECT_PAY_TO made by an EIP-3009
 * authorization (USDC's AuthorizationUsed for the same payer immediately before it), which is how x402 "exact" settles.
 * A plain USDC transfer into the same wallet is not counted. Limit: the facilitator is not identified, so another
 * x402 seller's payment of the same amount to this address would also count; a dedicated payout wallet avoids that.
 */
export async function scanDirectPayments(rpc: Rpc, from: bigint, to: bigint): Promise<Payment[]> {
  const ins: Log[] = [];
  for (let a = from; a <= to; a += CHUNK) {
    const b = a + CHUNK - 1n < to ? a + CHUNK - 1n : to;
    ins.push(...((await rpc("eth_getLogs", [{ address: USDC, topics: [TRANSFER, null, pad(DIRECT_PAY_TO)], fromBlock: "0x" + a.toString(16), toBlock: "0x" + b.toString(16) }])) as Log[]));
  }
  const out: Payment[] = [];
  for (const tx of [...new Set(ins.map((l) => l.transactionHash))]) {
    const rc = (await rpc("eth_getTransactionReceipt", [tx])) as { blockNumber: string; status?: string; logs: Log[] } | null;
    if (!rc) throw new Error(`receipt unavailable for ${tx}`);
    if (rc.status !== undefined && rc.status !== "0x1") continue;
    // USDC's transferWithAuthorization emits AuthorizationUsed(payer, nonce) and then Transfer(payer, to, value):
    // count a transfer only when the log right before it is that payer's AuthorizationUsed
    const logs = rc.logs;
    const isUsdc = (l?: Log) => l?.address?.toLowerCase() === USDC.toLowerCase();
    const i = logs.findIndex((l, k) => isUsdc(l) && l.topics[0] === TRANSFER && l.topics[2]?.toLowerCase() === pad(DIRECT_PAY_TO) && DIRECT_PRICES_RAW.includes(BigInt(l.data))
      && isUsdc(logs[k - 1]) && logs[k - 1].topics[0] === AUTHORIZATION_USED && logs[k - 1].topics[1]?.toLowerCase() === l.topics[1]?.toLowerCase());
    if (i < 0) continue;
    const pay = logs[i];
    const payer = "0x" + pay.topics[1].slice(26).toLowerCase();
    out.push({ tx_hash: tx.toLowerCase(), block_number: BigInt(rc.blockNumber), payer, amount_raw: BigInt(pay.data), router: DIRECT_ROUTER, payout: DIRECT_PAY_TO.toLowerCase() });
  }
  return out;
}

/** One incremental run: scan new blocks, append payments and a scan row. */
export async function indexPayments(db: PGlite, rpc: Rpc, rpcHost: string): Promise<{ from: bigint; to: bigint; found: number; skipped: boolean }> {
  const fin = (await rpc("eth_getBlockByNumber", ["finalized", false])) as { number?: string } | null;
  if (!fin?.number) throw new Error("finalized block unavailable");
  const head = BigInt(fin.number);
  const last = (await db.query<{ to_block: string | null }>("SELECT max(to_block)::text AS to_block FROM x402_payment_scans WHERE chain_id = $1", [CHAIN_ID])).rows[0]?.to_block;
  const from = last ? BigInt(last) + 1n : PAYMENTS_FROM_BLOCK;
  const to = head;
  if (to < from) return { from, to, found: 0, skipped: true };
  const found = await scanPayments(rpc, from, to);
  for (const p of found) {
    await db.query("INSERT INTO x402_payments (chain_id, tx_hash, block_number, payer, amount_raw, router, payout) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING",
      [CHAIN_ID, p.tx_hash, p.block_number.toString(), p.payer, p.amount_raw.toString(), p.router ?? ROUTER, p.payout ?? PAYOUT]);
  }
  await db.query("INSERT INTO x402_payment_scans (scan_id, chain_id, from_block, to_block, payments_found, rpc_host) VALUES ($1,$2,$3,$4,$5,$6)",
    [randomUUID(), CHAIN_ID, from.toString(), to.toString(), found.length, rpcHost]);
  await fillPaymentCodes(db, rpc).catch(() => 0); // builder codes are extra detail: never fail the payment count for them
  // Guard wallet top-ups' independent check: if it fails, wallet credits stay "checking" and turn red after 36 h
  await indexTreasury(db, rpc, to).catch((e) => console.error(`treasury count skipped: ${e instanceof Error ? e.message : e}`));
  return { from, to, found: found.length, skipped: false };
}

/**
 * Guard wallet top-ups (founder approved 2027-01-02): every USDC transfer of $5 or more into the treasury (DIRECT_PAY_TO)
 * up to the finalized block `to`, appended to treasury_transfers. Guard's reconcile matches each wallet credit to it.
 */
export async function indexTreasury(db: PGlite, rpc: Rpc, to: bigint): Promise<number> {
  const last = (await db.query<{ to_block: string | null }>("SELECT max(to_block)::text AS to_block FROM treasury_transfer_scans WHERE chain_id = $1", [CHAIN_ID])).rows[0]?.to_block;
  const from = last ? BigInt(last) + 1n : TREASURY_FROM_BLOCK;
  if (to < from) return 0;
  const found = await scanTreasury(rpc, DIRECT_PAY_TO, from, to, CHUNK);
  for (const t of found) {
    await db.query("INSERT INTO treasury_transfers (chain_id, tx_hash, log_index, block_number, sender, payout, amount_raw) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING",
      [CHAIN_ID, t.tx_hash, t.log_index, t.block_number.toString(), t.sender, DIRECT_PAY_TO.toLowerCase(), t.amount_raw.toString()]);
  }
  await db.query("INSERT INTO treasury_transfer_scans (scan_id, chain_id, from_block, to_block, transfers_found) VALUES ($1,$2,$3,$4,$5)",
    [randomUUID(), CHAIN_ID, from.toString(), to.toString(), found.length]);
  return found.length;
}

/**
 * vAPI integration (founder approved 2027-01-01): reads the builder codes (ERC-8021 suffix) on payments that have no
 * x402_payment_codes row yet, newest first, at most `limit` per run, so earlier payments are filled in over a few runs.
 * A transaction that can't be fetched, or whose suffix can't be decoded, gets no row: it stays "not read yet" (unknown)
 * and is tried again next run, so a decoding gap never becomes a permanent "no channel". Returns rows written.
 */
export async function fillPaymentCodes(db: PGlite, rpc: Rpc, limit = 100): Promise<number> {
  const { parseBuilderCodeSuffixFromCalldata } = await import("@x402/extensions/builder-code");
  const todo = (await db.query<{ tx_hash: string }>(
    "SELECT p.tx_hash FROM x402_payments p LEFT JOIN x402_payment_codes c ON c.chain_id = p.chain_id AND c.tx_hash = p.tx_hash WHERE p.chain_id = $1 AND c.tx_hash IS NULL ORDER BY p.block_number DESC LIMIT $2",
    [CHAIN_ID, limit])).rows;
  let n = 0;
  for (const { tx_hash } of todo) {
    let input: unknown;
    try { input = ((await rpc("eth_getTransactionByHash", [tx_hash])) as { input?: unknown } | null)?.input; } catch { continue; }
    if (typeof input !== "string") continue;
    const c = decodeBuilderCodes(input, parseBuilderCodeSuffixFromCalldata as never);
    if (c === "undecodable") continue;
    await db.query("INSERT INTO x402_payment_codes (chain_id, tx_hash, schema_id, app_code, wallet_code, services) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",
      [CHAIN_ID, tx_hash, c?.schema ?? null, c?.app ?? null, c?.wallet ?? null, c?.services ?? []]);
    n++;
  }
  return n;
}

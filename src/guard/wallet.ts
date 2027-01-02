// Guard wallet top-ups (founder approved 2027-01-02, plans/2027-01-02-guard-wallet-topups-addon.md).
// A team proves a wallet is theirs by signing a message keldrin made for its key; then a USDC transfer from that wallet
// to the treasury can be claimed and is credited at once, after an onchain read. keldrin never holds or asks for keys:
// the team signs in its own wallet.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { GuardConfig } from "./crypto.ts";

export const WALLET_MIN_MICROS = 5_000_000n; // $5 (also in 048)
export const WALLET_MAX_MICROS = 1_000_000_000n; // $1,000 (also in 048)
export const MAX_WALLETS = 3; // per team (also in 048)
export const CHALLENGE_TTL_MS = 15 * 60_000;
export const USDC_BASE = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
/** The robot's treasury count starts here (Base block of 2 Jan 2027, just before wallet top-ups existed). Older transfers
 *  can't be claimed: the robot never counts them, so the check could never match. */
export const TREASURY_FROM_BLOCK = 78_400_000n;

export type Rpc = (method: string, params: unknown[]) => Promise<any>;
export type VerifySig = (address: string, message: string, signature: string) => Promise<boolean>;

const ADDR = /^0x[0-9a-fA-F]{40}$/;
export const isAddress = (a: unknown): a is string => typeof a === "string" && ADDR.test(a);
export const TX_RE = /^0x[0-9a-fA-F]{64}$/;
const pad = (a: string) => "0x" + a.toLowerCase().slice(2).padStart(64, "0");

const mac = (cfg: GuardConfig, keyHash: string, address: string, issued: string) =>
  createHmac("sha256", cfg.pepper).update(`guard-wallet|${keyHash}|${address.toLowerCase()}|${issued}`).digest("hex").slice(0, 20);

/** The exact text the team signs. It names the wallet, the key (prefix only) and when it was made; the code binds it to this key. */
export function challengeText(cfg: GuardConfig, keyHash: string, address: string, issued: string): string {
  return [
    "keldrin Guard: connect this wallet to my team.",
    `Wallet: ${address.toLowerCase()}`,
    `Guard key ID: ${keyHash.slice(0, 8)}`,
    `Issued: ${issued}`,
    `Code: ${mac(cfg, keyHash, address, issued)}`,
    "Signing is free, moves no money and gives keldrin no access to this wallet.",
  ].join("\n");
}

/** Checks a returned message is one keldrin made for this key and wallet in the last 15 minutes. */
export function challengeValid(cfg: GuardConfig, keyHash: string, address: string, message: unknown, now = Date.now()): boolean {
  if (typeof message !== "string" || message.length > 600) return false;
  const issued = /\nIssued: (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)\n/.exec(message)?.[1];
  if (!issued) return false;
  const at = Date.parse(issued);
  if (!Number.isFinite(at) || at > now + 60_000 || now - at > CHALLENGE_TTL_MS) return false;
  const want = Buffer.from(challengeText(cfg, keyHash, address, issued));
  const got = Buffer.from(message.replace(/\r\n/g, "\n"));
  return want.length === got.length && timingSafeEqual(want, got);
}

let verifyImpl: VerifySig | null = null;
let rpcImpl: Rpc | null = null;
/** Tests replace the signature check and the chain reads; production uses viem and the API's Base RPC. */
export function useWalletDeps(d: { verify?: VerifySig | null; rpc?: Rpc | null }) { if ("verify" in d) verifyImpl = d.verify ?? null; if ("rpc" in d) rpcImpl = d.rpc ?? null; }

export async function walletRpc(): Promise<Rpc> {
  if (rpcImpl) return rpcImpl;
  const { publicRpc } = await import("../api/dex.ts");
  return publicRpc;
}

/** EOA signatures, smart wallets (ERC-1271) and not-yet-deployed smart wallets (ERC-6492), via viem. */
export async function verifyWalletSignature(address: string, message: string, signature: string): Promise<boolean> {
  if (verifyImpl) return verifyImpl(address, message, signature);
  if (typeof signature !== "string" || !/^0x[0-9a-fA-F]+$/.test(signature) || signature.length > 20_000) return false;
  const { createPublicClient, http } = await import("viem");
  const { base } = await import("viem/chains");
  const { DEX_RPC_URL } = await import("../api/dex.ts");
  const client = createPublicClient({ chain: base, transport: http(DEX_RPC_URL, { timeout: 8000 }) });
  try { return await client.verifyMessage({ address: address as `0x${string}`, message, signature: signature as `0x${string}` }); } catch { return false; }
}

export type TreasuryRead =
  | { ok: true; block: bigint; senders: { sender: string; micros: bigint }[] }
  | { ok: false; code: "NOT_FOUND" | "FAILED" | "TOO_NEW" | "TOO_OLD" | "NO_TRANSFER" | "UNAVAILABLE"; detail: string };

/**
 * Reads one transaction: successful, in a block at or below Base's "safe" block (its data is posted to Ethereum, so it
 * is very unlikely to be reorganised; usually a minute or two behind the newest block), not older than the robot's start
 * block, and the USDC sent to the treasury per sender. Every transfer log counts, as in the robot's count, so the two
 * always add up the same.
 */
export async function readTreasuryTransfer(rpc: Rpc, tx: string, treasury: string): Promise<TreasuryRead> {
  let rc: { blockNumber?: string; status?: string; logs?: { address?: string; topics?: string[]; data?: string }[] } | null;
  let safe: { number?: string } | null;
  try {
    [rc, safe] = await Promise.all([rpc("eth_getTransactionReceipt", [tx]), rpc("eth_getBlockByNumber", ["safe", false])]);
  } catch { return { ok: false, code: "UNAVAILABLE", detail: "Base could not be read right now; nothing was credited. Try again in a minute." }; }
  if (!rc || !rc.blockNumber) return { ok: false, code: "NOT_FOUND", detail: "this transaction is not on Base (yet); if you just sent it, try again in a minute" };
  if (rc.status !== "0x1") return { ok: false, code: "FAILED", detail: "this transaction failed onchain, so no USDC moved" };
  const block = BigInt(rc.blockNumber);
  if (!safe?.number) return { ok: false, code: "UNAVAILABLE", detail: "Base could not be read right now; nothing was credited. Try again in a minute." };
  if (block > BigInt(safe.number)) return { ok: false, code: "TOO_NEW", detail: "this transaction is too new to credit safely; try again in a couple of minutes" };
  if (block < TREASURY_FROM_BLOCK) return { ok: false, code: "TOO_OLD", detail: "this transfer was made before wallet top-ups started, so it can't be credited here; contact keldrin about it" };
  const to = pad(treasury);
  const by = new Map<string, bigint>();
  for (const l of rc.logs ?? []) {
    if (l.address?.toLowerCase() !== USDC_BASE || l.topics?.[0] !== TRANSFER_TOPIC || l.topics?.[2]?.toLowerCase() !== to || !l.topics?.[1] || !l.data) continue;
    const sender = "0x" + l.topics[1].slice(26).toLowerCase();
    by.set(sender, (by.get(sender) ?? 0n) + BigInt(l.data));
  }
  if (!by.size) return { ok: false, code: "NO_TRANSFER", detail: "this transaction sent no USDC (Base) to keldrin's treasury" };
  return { ok: true, block, senders: [...by].map(([sender, micros]) => ({ sender, micros })) };
}

/** The robot's count: every USDC transfer into the treasury in [from, to] (finalized blocks only), small ones too, so a
 *  claim made of several parts adds up the same here as in readTreasuryTransfer. */
export async function scanTreasury(rpc: Rpc, treasury: string, from: bigint, to: bigint, chunk = 2000n) {
  const out: { tx_hash: string; log_index: number; block_number: bigint; sender: string; amount_raw: bigint }[] = [];
  for (let a = from; a <= to; a += chunk) {
    const b = a + chunk - 1n < to ? a + chunk - 1n : to;
    const logs = (await rpc("eth_getLogs", [{ address: USDC_BASE, topics: [TRANSFER_TOPIC, null, pad(treasury)], fromBlock: "0x" + a.toString(16), toBlock: "0x" + b.toString(16) }])) as { transactionHash: string; logIndex: string; blockNumber: string; topics: string[]; data: string }[];
    for (const l of logs) {
      const amt = BigInt(l.data);
      out.push({ tx_hash: l.transactionHash.toLowerCase(), log_index: Number(BigInt(l.logIndex)), block_number: BigInt(l.blockNumber), sender: "0x" + l.topics[1].slice(26).toLowerCase(), amount_raw: amt });
    }
  }
  return out;
}

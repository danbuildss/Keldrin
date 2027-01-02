// Guard USDC top-ups (founder approved 2027-01-02, plans/2027-01-02-guard-usdc-topups-plan.md). Packs in USDC base units
// (6 decimals, the same as micro-dollars). The database checks the same three amounts (047); a test keeps them equal.
import { randomBytes } from "node:crypto";

export const TOPUP_PACKS = { 10: 10_000_000, 50: 50_000_000, 200: 200_000_000 } as const;
export type TopupPack = keyof typeof TOPUP_PACKS;
export const TOPUP_PACKS_RAW: readonly bigint[] = Object.values(TOPUP_PACKS).map((v) => BigInt(v));
/** One paid path per pack, so the price is fixed by the path (x402 routes have static prices). */
export const TOPUP_PATHS: Readonly<Record<string, number>> = Object.fromEntries(Object.entries(TOPUP_PACKS).map(([usd, micros]) => [`/x402/guard/topup/${usd}`, micros]));
export const isTopupPath = (p: string) => Object.prototype.hasOwnProperty.call(TOPUP_PATHS, p);
export const TOPUP_TOKEN = /^gtu_[0-9a-z]{32}$/;
const ALPHA = "0123456789abcdefghijklmnopqrstuvwxyz";
/** A one-time payment-link token (160+ bits). Only its keyed hash is stored. */
export function newTopupToken(): string {
  const b = randomBytes(32);
  let s = "";
  for (let i = 0; i < 32; i++) s += ALPHA[b[i] % 36];
  return "gtu_" + s;
}
export const packOf = (v: unknown): TopupPack | null => (v === 10 || v === 50 || v === 200 || v === "10" || v === "50" || v === "200" ? (Number(v) as TopupPack) : null);

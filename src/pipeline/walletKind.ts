// Who is a wallet? Stock ID ranks people, so smart wallets count as wallets (Base App / Coinbase Smart Wallet users
// hold through contracts). Rule, in order:
//   1. no code                                  → wallet (externally owned account)
//   2. code starts with 0xef0100 (EIP-7702)      → wallet (an EOA delegating to smart-account code)
//   3. answers entryPoint() with an address      → wallet (ERC-4337 smart account, e.g. Coinbase Smart Wallet)
//   4. answers getThreshold() with 1 or more     → wallet (Safe multisig)
//   5. anything else                             → contract (apps, vaults, routers, pools, exchanges)
type Rpc = (method: string, params: unknown[]) => Promise<any>;
export const ENTRY_POINT_SELECTOR = "0xb0d691fe"; // entryPoint()
export const SAFE_THRESHOLD_SELECTOR = "0xe75235b8"; // getThreshold()

export function kindFromCode(code: string): "wallet" | "contract" | "check" {
  if (!code || code === "0x") return "wallet";
  if (code.toLowerCase().startsWith("0xef0100")) return "wallet";
  return "check";
}
export async function walletKind(rpc: Rpc, address: string, blockTag = "latest"): Promise<"wallet" | "contract"> {
  const k = kindFromCode(String(await rpc("eth_getCode", [address, blockTag])));
  if (k !== "check") return k;
  try {
    const r = String(await rpc("eth_call", [{ to: address, data: ENTRY_POINT_SELECTOR }, blockTag]));
    if (/^0x0{24}[0-9a-fA-F]{40}$/.test(r) && !/^0x0+$/.test(r)) return "wallet";
  } catch { /* not a 4337 account */ }
  try {
    const t = String(await rpc("eth_call", [{ to: address, data: SAFE_THRESHOLD_SELECTOR }, blockTag]));
    if (/^0x[0-9a-fA-F]{64}$/.test(t) && BigInt(t) >= 1n && BigInt(t) <= 100n) return "wallet";
  } catch { /* not a Safe */ }
  return "contract";
}

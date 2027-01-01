// Builder codes on x402 settlements (vAPI integration, founder approved 2027-01-01). The Coinbase CDP facilitator appends
// an ERC-8021 data suffix to each settlement transaction: keldrin's app code ("a"), the facilitator's wallet code ("w")
// and the paying client's service codes ("s"). vAPI's client always sends the service code "vapi", so a keldrin payment
// made through vAPI carries it onchain. Decoding is done from the public transaction input only; nothing is inferred.

/** ERC-8021 marker: the last 16 bytes of the calldata. */
const MARKER = "80218021802180218021802180218021";

export type BuilderCodes = { schema: number; app: string | null; wallet: string | null; services: string[] };

/** Known service codes -> the channel name keldrin reports. Add a network here when its client sends a code. */
export const CHANNEL_BY_CODE: Record<string, string> = { vapi: "vapi" };

const CODE = /^[A-Za-z0-9_.-]{1,32}$/;

/** Schema 2 parser: the official one from @x402/extensions (the same package that encodes the suffix). */
export type Schema2Parser = (calldata: `0x${string}`) => { a?: unknown; w?: unknown; s?: unknown } | undefined;

/**
 * The builder codes in a transaction's input (hex).
 * - null: no ERC-8021 marker, so the transaction carries no builder codes.
 * - "undecodable": the marker is there but the suffix could not be read. The caller writes nothing, so the payment is
 *   shown as not read yet (unknown) and read again later, never guessed as "no channel".
 * Schema 2 (CBOR, what the Coinbase CDP facilitator writes) is read by the official parser, which also accepts the
 * settlement metadata map "m"; schema 0 (a plain comma list of codes) is read here, every code as a service code.
 */
export function decodeBuilderCodes(inputHex: string, parse2: Schema2Parser): BuilderCodes | null | "undecodable" {
  const hex = inputHex.toLowerCase().replace(/^0x/, "");
  if (hex.length % 2 || !/^[0-9a-f]*$/.test(hex) || !hex.endsWith(MARKER)) return null;
  if (hex.length < MARKER.length + 4) return "undecodable";
  const b = Uint8Array.from(Buffer.from(hex.slice(0, -MARKER.length), "hex"));
  const schema = b[b.length - 1];
  const keep = (v: unknown) => (typeof v === "string" && CODE.test(v) ? v : null);
  if (schema === 0) {
    const len = b[b.length - 2];
    if (len === 0) return { schema, app: null, wallet: null, services: [] };
    if (len > b.length - 2) return "undecodable";
    const codes = Buffer.from(b.slice(b.length - 2 - len, b.length - 2)).toString("latin1").split(",");
    if (!codes.every((c) => CODE.test(c))) return "undecodable";
    return { schema, app: null, wallet: null, services: codes.slice(0, 8) };
  }
  if (schema === 2) {
    let d: ReturnType<Schema2Parser>;
    try { d = parse2(("0x" + hex) as `0x${string}`); } catch { return "undecodable"; }
    if (!d) return "undecodable";
    const s = Array.isArray(d.s) ? d.s : [];
    return { schema, app: keep(d.a), wallet: keep(d.w), services: s.filter((c): c is string => typeof c === "string" && CODE.test(c)).slice(0, 8) };
  }
  return "undecodable";
}

/** The channel a payment came through, from its service codes (first known code wins); null when none is known. */
export function channelOf(services: readonly string[] | null | undefined): string | null {
  for (const c of services ?? []) { const ch = CHANNEL_BY_CODE[c.toLowerCase()]; if (ch) return ch; }
  return null;
}

/**
 * The channel a paid request declares in its x402 payment header (PAYMENT-SIGNATURE, base64 JSON): the service codes in
 * extensions["builder-code"].info.s. Self-declared by the client until the settlement confirms it onchain. Never throws.
 */
export function paymentHeaderChannel(header: unknown): string | null {
  if (typeof header !== "string" || !header || header.length > 16_384) return null;
  try {
    const p = JSON.parse(Buffer.from(header, "base64").toString("utf8")) as { extensions?: Record<string, { info?: { s?: unknown } }> };
    const s = p?.extensions?.["builder-code"]?.info?.s;
    return channelOf((Array.isArray(s) ? s : typeof s === "string" ? [s] : []).filter((c): c is string => typeof c === "string"));
  } catch {
    return null;
  }
}

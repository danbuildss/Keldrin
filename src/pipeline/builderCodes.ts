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

/** Minimal CBOR reader for the one shape ERC-8021 schema 2 uses: a map of text keys to text or arrays of text. */
function cborMap(b: Uint8Array): Record<string, string | string[]> | null {
  let i = 0;
  const head = (): { major: number; len: number } | null => {
    if (i >= b.length) return null;
    const x = b[i++], major = x >> 5, info = x & 31;
    if (info < 24) return { major, len: info };
    if (info === 24 && i + 1 <= b.length) return { major, len: b[i++] };
    if (info === 25 && i + 2 <= b.length) { const len = (b[i] << 8) | b[i + 1]; i += 2; return { major, len }; }
    return null;
  };
  const text = (): string | null => {
    const h = head();
    if (!h || h.major !== 3 || i + h.len > b.length) return null;
    const t = new TextDecoder("utf-8", { fatal: true }).decode(b.slice(i, i + h.len));
    i += h.len;
    return t;
  };
  try {
    const m = head();
    if (!m || m.major !== 5 || m.len > 16) return null;
    const out: Record<string, string | string[]> = {};
    for (let k = 0; k < m.len; k++) {
      const key = text();
      if (key === null) return null;
      const save = i, peek = head();
      if (!peek) return null;
      if (peek.major === 4) {
        if (peek.len > 16) return null;
        const arr: string[] = [];
        for (let j = 0; j < peek.len; j++) { const t = text(); if (t === null) return null; arr.push(t); }
        out[key] = arr;
      } else { i = save; const t = text(); if (t === null) return null; out[key] = t; }
    }
    return i === b.length ? out : null;
  } catch {
    return null;
  }
}

/** The builder codes in a transaction's input (hex), or null when it has no well-formed ERC-8021 suffix. */
export function decodeBuilderCodes(inputHex: string): BuilderCodes | null {
  const hex = inputHex.toLowerCase().replace(/^0x/, "");
  if (hex.length < 36 || hex.length % 2 || !hex.endsWith(MARKER)) return null;
  const b = Uint8Array.from(Buffer.from(hex.slice(0, -MARKER.length), "hex"));
  const schema = b[b.length - 1];
  const keep = (v: unknown) => (typeof v === "string" && CODE.test(v) ? v : null);
  if (schema === 0) {
    const len = b[b.length - 2];
    if (len === undefined || len > b.length - 2) return null;
    const codes = Buffer.from(b.slice(b.length - 2 - len, b.length - 2)).toString("latin1").split(",").filter((c) => CODE.test(c));
    return { schema, app: codes[0] ?? null, wallet: null, services: codes.slice(1) };
  }
  if (schema === 2) {
    if (b.length < 3) return null;
    const len = (b[b.length - 3] << 8) | b[b.length - 2];
    if (len > b.length - 3) return null;
    const m = cborMap(b.slice(b.length - 3 - len, b.length - 3));
    if (!m) return null;
    const s = m.s;
    return { schema, app: keep(m.a), wallet: keep(m.w), services: (Array.isArray(s) ? s : typeof s === "string" ? [s] : []).filter((c) => CODE.test(c)).slice(0, 8) };
  }
  return null;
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

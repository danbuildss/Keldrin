// Webhook address safety (G1 design §3 C): Guard only sends to public https addresses on port 443. Checked when an
// endpoint is added (shape) and again at every send (DNS answer), so a name that later points inside a network is
// refused. No redirects are followed (the sender sets redirect: "manual").
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** Shape check: https, default port, a host name (no raw IPs, no credentials), at most 500 characters. */
export function webhookUrlProblem(raw: string): string | null {
  if (typeof raw !== "string" || raw.length > 500) return "the URL must be at most 500 characters";
  let u: URL;
  try { u = new URL(raw); } catch { return "not a valid URL"; }
  if (u.protocol !== "https:") return "the URL must start with https://";
  if (u.port && u.port !== "443") return "only the default https port (443) is allowed";
  if (u.username || u.password) return "the URL must not contain a user name or password";
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) return "use a host name, not an IP address";
  if (!host.includes(".") || /\.(local|localhost|internal|lan|home|corp|invalid|test|example)$/i.test(host) || /^localhost$/i.test(host)) return "the host must be a public domain name";
  return null;
}

/** true when an address is private, loopback, link-local, CGNAT, multicast, reserved or a cloud metadata address. */
export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224 ||
      ip === "168.63.129.16"; // Azure's host address, reachable from GitHub-hosted runners (G2 review 2026-12-29)
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s === "::" || s === "::1") return true;
    const m = s.match(/^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/); // IPv4-mapped and IPv4-compatible
    if (m) return isPrivateAddress(m[1]);
    // IPv4-compatible written in hex (::7f00:1) and the 6to4 range (2002::/16) can carry any IPv4 address: refuse them all,
    // like site-local fec0::/10 (G2 review 2026-12-29)
    if (/^::[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(s) || s.startsWith("2002:")) return true;
    return /^(fc|fd|fe8|fe9|fea|feb|fec|fed|fee|fef|ff)/.test(s) || s.startsWith("64:ff9b:") || s.startsWith("2001:db8");
  }
  return true; // not an IP: refuse
}

/** Resolve the host now; refuse if any answer is private (a mixed answer could be used to reach inside). */
export async function resolvesPublic(host: string, resolve = (h: string) => lookup(h, { all: true })): Promise<{ ok: true; address: string } | { ok: false; reason: string }> {
  try {
    const answers = await resolve(host);
    if (!answers.length) return { ok: false, reason: "the host did not resolve" };
    const bad = answers.find((a) => isPrivateAddress(a.address));
    if (bad) return { ok: false, reason: "the host resolves to a private or reserved address" };
    return { ok: true, address: answers[0].address };
  } catch {
    return { ok: false, reason: "the host did not resolve" };
  }
}

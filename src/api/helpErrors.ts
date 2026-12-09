import type { PGlite } from "@electric-sql/pglite";
import { CHAIN_ID } from "../config.ts";

// Helpful errors (founder, 2026-12-04: "error breakdown ... I don't want us to have any issues"). Seven days of
// external traffic showed most client errors were callers using a ticker where an address goes, sending a docs
// template literally ({contract}), or guessing an MCP path (/sse, /api/mcp, /mcp/v1). Each now says what to send
// instead. Nothing here changes a correct request, and nothing from the request is echoed beyond a short, filtered
// value.

type Json = Record<string, unknown>;
const ADDR = /^0x[0-9a-fA-F]{40}$/;
const SYMBOL = /^[A-Za-z][A-Za-z0-9.]{0,11}$/;
const PLACEHOLDER = /^(%7B|\{).*(%7D|\})$/i;
export const MCP_ENDPOINT = "POST https://usekeldrin.co/mcp";

/** A path that looks like someone looking for an MCP server somewhere other than POST /mcp. */
export function isMcpGuess(p: string): boolean {
  // exact guesses only (seen in the log: /sse, /api/mcp, /mcp/v1, /mcp/sse, /mcp/v1/message:send, /mcp/a2a); page and
  // file routes (/stocks/…, /mcp-demo.mjs, /.well-known/…) are never caught
  if (p === "/mcp") return false;
  return /^\/(api\/|v1\/)?(mcp|sse|a2a)(\/|:|$)/i.test(p) || /^\/messages?$/i.test(p);
}

export function mcpWrongPath(): Json {
  return {
    error: {
      code: "WRONG_MCP_PATH",
      message: "keldrin's MCP server has one endpoint: POST /mcp (Streamable HTTP, stateless JSON responses; no SSE stream)",
      hint: `${MCP_ENDPOINT} with one JSON-RPC message, e.g. {"jsonrpc":"2.0","id":1,"method":"tools/list"}. Claude Code: claude mcp add --transport http keldrin https://usekeldrin.co/mcp. Local stdio: npx -y keldrin mcp`,
      endpoint: "https://usekeldrin.co/mcp",
    },
  };
}

/** 400 body for a value that is not a contract address: a ticker gets the canonical address, a docs placeholder gets
 *  told to fill it in. `path` is the request path, used only to build the corrected URL. */
export async function badAddress(db: PGlite, value: string, path: string): Promise<Json> {
  const base = { code: "BAD_ADDRESS", message: "contract must be a 0x-prefixed 20-byte address" };
  let v = value;
  try { v = decodeURIComponent(value); } catch { /* keep the raw value */ }
  if (PLACEHOLDER.test(value) || PLACEHOLDER.test(v)) {
    return { error: { ...base, message: "{contract} is a placeholder from the docs: replace it with a token's contract address", hint: "GET /v1/assets lists every tracked token with its contract address" } };
  }
  if (SYMBOL.test(v)) {
    const m = await findBySymbol(db, v);
    if (m && m !== "ambiguous") {
      // the corrected URL only when the ticker is the address segment of /v1/assets/<x>/… (never for a query parameter)
      const parts = path.split("/");
      const fixed = parts[1] === "v1" && parts[2] === "assets" && parts[3] === value ? [...parts.slice(0, 3), m.contract, ...parts.slice(4)].join("/") : null;
      return {
        error: {
          ...base,
          message: `"${m.given}" is a ticker; this route takes the token's contract address`,
          hint: fixed ? `GET ${fixed}` : `use contract=${m.contract}`,
          did_you_mean: { symbol: m.symbol, contract: m.contract, ...(fixed ? { url: fixed } : {}) },
        },
      };
    }
    const why = m === null ? "no tracked token has that ticker" : "more than one tracked token has that ticker";
    return { error: { ...base, message: `"${v}" is not a contract address, and ${why}`, hint: "GET /v1/assets lists every tracked token with its contract address" } };
  }
  return { error: { ...base, hint: "GET /v1/assets lists every tracked token with its contract address" } };
}

/** Ticker lookup (founder, 2026-12-09: "let NVDA or NVDAc work anywhere a contract address works"). A ticker is
 *  accepted only when it names exactly one identity-verified token; anything else (unknown, ambiguous, malformed)
 *  returns null or "ambiguous" and the caller must send an address. Fail closed: never a guess. */
export async function lookupTicker(db: PGlite, value: string, decoded = false): Promise<{ symbol: string; contract: string; given: string } | "ambiguous" | null> {
  let v = value;
  if (!decoded) try { v = decodeURIComponent(value); } catch { return null; }
  if (!SYMBOL.test(v)) return null;
  return findBySymbol(db, v);
}

/** A verified token by ticker, tolerant of case and of a missing trailing "c" (NVDA → NVDAc). */
async function findBySymbol(db: PGlite, s: string): Promise<{ symbol: string; contract: string; given: string } | "ambiguous" | null> {
  try {
    const rows = (await db.query<{ symbol: string; contract_address: string }>(
      "SELECT symbol, contract_address FROM assets WHERE chain_id=$1 AND identity_state='verified' AND (lower(symbol)=lower($2) OR lower(symbol)=lower($2)||'c') ORDER BY (lower(symbol)=lower($2)) DESC, symbol LIMIT 2",
      [CHAIN_ID, s],
    )).rows;
    if (!rows.length) return null;
    // two different tokens for one ticker would be ambiguous: point to the list instead of guessing
    if (rows.length > 1 && rows[0].symbol.toLowerCase() === rows[1].symbol.toLowerCase()) return "ambiguous";
    return { symbol: rows[0].symbol, contract: rows[0].contract_address, given: s };
  } catch {
    return null;
  }
}

export function isAddress(v: string): boolean {
  return ADDR.test(v);
}

const V1_WORDS = new Set(["assets", "asset", "actions", "events", "changes", "calendar", "pairs", "adoption", "market", "overview", "stats", "snapshot", "report", "stockid", "tokens", "token", "stocks", "stock", "prices", "price", "quote", "quotes", "nav", "dex", "risk", "earnings", "check", "search", "docs", "health", "mcp", "openapi", "symbols", "dividends", "splits", "corporate-actions", "corporate_actions", "news", "history"]);

/** Kind of an unknown path for the private request log: never the path itself, only a coarse, filtered label. */
export function notFoundKind(path: string): string {
  if (isMcpGuess(path)) return "(not found: MCP path)";
  if (/\.(php|env|git|asp|aspx|cgi|bak|sql|ini|yml|yaml)\b|wp-|wordpress|xmlrpc|phpmyadmin|(^|\/)(admin|login|cgi-bin|\.git|\.env)(\/|$)/i.test(path)) return "(not found: scanner probe)";
  if (/%7B|\{/i.test(path)) return "(not found: docs placeholder)";
  // a /v1 word is kept only from a fixed list (real resources and common guesses), never free text
  const v1 = path.match(/^\/v1\/([^/]+)/);
  if (v1) return V1_WORDS.has(v1[1].toLowerCase()) ? `(not found: /v1/${v1[1].toLowerCase()})` : "(not found: /v1/?)";
  return "(not found: other)";
}

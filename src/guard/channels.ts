// Telegram and Discord alerts (founder, 2 Jan 2027: "Add both now"). They ride the same delivery queue as webhooks
// (retries, 72-hour switch-off), but the message is a short plain-text summary instead of the signed JSON event.
//  - Discord: POST {content} to the team's channel webhook URL (no @mentions are allowed through).
//  - Telegram: POST {chat_id, text} to keldrin's bot (TELEGRAM_BOT_TOKEN, set by the founder in Vercel / GitHub secrets).
// The text is built only from keldrin's own event fields; nothing a customer typed goes into it.
import type { SendResult, Sender } from "./deliver.ts";

const TYPE_TEXT: Record<string, string> = {
  "corporate_action.upcoming": "Corporate action coming up",
  "corporate_action.applied": "Corporate action applied",
  "nav.stale": "NAV update is late",
  "nav.recovered": "NAV updates are back",
  "price.gap_over": "DEX price is far from NAV",
  "price.gap_back": "DEX price is back near NAV",
  "liquidity.changed": "Liquidity changed",
  "issuance.changed": "Issuance changed",
  "source.degraded": "A data source is having problems",
  "source.restored": "The data source is back",
  "guard.test": "Test alert",
  "guard.credits": "Credits",
};

/** The alert kinds a team can switch on or off per channel (the app's "Alert me when" list). */
export const ALERT_KINDS = Object.keys(TYPE_TEXT).filter((t) => t !== "guard.test" && t !== "guard.credits");

const clean = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u001f\u007f<>@`*_~|[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

/** Plain text for one event (at most about 700 characters). */
export function alertText(body: string): string {
  let e: Record<string, any> = {};
  try { e = JSON.parse(body); } catch { /* keep empty */ }
  const title = TYPE_TEXT[e.type] ?? clean(e.type, 60);
  const sym = e.asset && typeof e.asset === "object" ? clean(e.asset.symbol, 20) : "";
  const lines = [
    `keldrin Guard: ${title}${sym ? ` (${sym})` : ""}`,
    clean(e.reason, 400),
    e.detected_at ? `Seen ${clean(e.detected_at, 30).replace("T", " ").replace(/\.\d+Z$|Z$/, " UTC")}` : "",
    e.event_id ? `Event ${clean(e.event_id, 40)}` : "",
    e.type === "guard.credits" ? "" : "Facts from keldrin's records. Not advice or a trading signal.",
  ];
  return lines.filter(Boolean).join("\n");
}

export const TELEGRAM_API = "https://api.telegram.org";
export const telegramToken = (env: Record<string, string | undefined> = process.env) =>
  env.TELEGRAM_BOT_TOKEN && /^[0-9]{5,15}:[A-Za-z0-9_-]{30,60}$/.test(env.TELEGRAM_BOT_TOKEN) ? env.TELEGRAM_BOT_TOKEN : null;
export const telegramBot = (env: Record<string, string | undefined> = process.env) =>
  env.TELEGRAM_BOT_USERNAME && /^[A-Za-z0-9_]{5,32}$/.test(env.TELEGRAM_BOT_USERNAME) ? env.TELEGRAM_BOT_USERNAME : null;

/** Send one event to a Discord or Telegram endpoint with the normal sender (https, public address, 10 s). */
export async function sendChannel(kind: string, url: string, chatId: string | null, body: string, send: Sender, env = process.env): Promise<SendResult> {
  const text = alertText(body);
  const h = { "content-type": "application/json", "user-agent": "keldrin-guard/1" };
  if (kind === "discord") return send(url, h, JSON.stringify({ content: text, allowed_mentions: { parse: [] } }));
  if (kind === "telegram") {
    const token = telegramToken(env);
    if (!token) return { ok: false, status: null, error: "Telegram alerts are not set up on keldrin's side yet", ms: 0 };
    if (!chatId) return { ok: false, status: null, error: "no Telegram chat linked", ms: 0 };
    const r = await send(`${TELEGRAM_API}/bot${token}/sendMessage`, h, JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }));
    // never keep anything that could echo the bot token
    return { ...r, error: r.error ? r.error.split(token).join("[bot]").slice(0, 200) : null };
  }
  return { ok: false, status: null, error: `unknown channel ${clean(kind, 20)}`, ms: 0 };
}

/** Telegram's answer to "/start <token>" from a chat, sent with the bot (best effort, never throws). */
export async function telegramReply(chatId: string, text: string, send: Sender, env = process.env): Promise<void> {
  const token = telegramToken(env);
  if (!token) return;
  try { await send(`${TELEGRAM_API}/bot${token}/sendMessage`, { "content-type": "application/json", "user-agent": "keldrin-guard/1" }, JSON.stringify({ chat_id: chatId, text })); } catch { /* ignore */ }
}

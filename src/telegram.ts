import type { Env } from "./env";

const TIMEOUT_MS = 10_000;

/** Returns true if Telegram accepted the call; never throws. */
async function call(env: Env, method: string, body: object): Promise<boolean> {
  try {
    const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (r.ok) return true;
    const detail = await r.text();
    // Pressing "refresh" when nothing changed is not a failure.
    if (detail.includes("message is not modified")) return true;
    console.error("telegram", method, r.status, detail);
  } catch (e) {
    // The error may carry the request URL, which contains the bot token: log only its name.
    console.error("telegram", method, e instanceof Error ? e.name : "error");
  }
  return false;
}

/** All text is HTML (parse_mode). Escape user content with escapeHtml. */
export const send = (env: Env, text: string, replyMarkup?: object) =>
  call(env, "sendMessage", { chat_id: env.OWNER_CHAT_ID, text, parse_mode: "HTML", ...(replyMarkup && { reply_markup: replyMarkup }) });

export const answerCallback = (env: Env, id: string, text?: string) =>
  call(env, "answerCallbackQuery", { callback_query_id: id, ...(text && { text }) });

export const editMessage = (env: Env, messageId: number, text: string, replyMarkup?: object) =>
  call(env, "editMessageText", { chat_id: env.OWNER_CHAT_ID, message_id: messageId, text, parse_mode: "HTML", ...(replyMarkup && { reply_markup: replyMarkup }) });

export const typing = (env: Env) => call(env, "sendChatAction", { chat_id: env.OWNER_CHAT_ID, action: "typing" });

/**
 * Downloads a file Telegram holds for the bot (e.g. a voice note). Null on any failure or if it is bigger than `maxBytes`.
 * The download URL contains the bot token, so it is never logged.
 */
export async function downloadFile(env: Env, fileId: string, maxBytes: number): Promise<Uint8Array | null> {
  try {
    const meta = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/getFile`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ file_id: fileId }), signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!meta.ok) { console.error("telegram getFile", meta.status); return null; }
    const result = ((await meta.json()) as any)?.result;
    if (typeof result?.file_size === "number" && result.file_size > maxBytes) return null;
    const path = result?.file_path;
    if (typeof path !== "string") return null;
    const r = await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS * 2) });
    if (!r.ok) { console.error("telegram download", r.status); return null; }
    const len = Number(r.headers.get("content-length"));
    if (Number.isFinite(len) && len > maxBytes) return null;
    const bytes = new Uint8Array(await r.arrayBuffer());
    return bytes.length > 0 && bytes.length <= maxBytes ? bytes : null;
  } catch (e) {
    console.error("telegram download", e instanceof Error ? e.name : "error");
    return null;
  }
}

/** Deletes up to 100 messages by id in one call; ids that no longer exist (or are older than 48h) are skipped by Telegram. */
export const deleteMessages = (env: Env, ids: number[]) =>
  call(env, "deleteMessages", { chat_id: env.OWNER_CHAT_ID, message_ids: ids });

/** Points Telegram's webhook at `url`, signed with the shared secret. */
export const setWebhook = (env: Env, url: string) =>
  call(env, "setWebhook", { url, secret_token: env.WEBHOOK_SECRET, allowed_updates: ["message", "callback_query"] });

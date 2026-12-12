import type { Env } from "./env";
import { handleCommand, handleText, handleVoice, handleEditReply, handleDraftReply, handleNoteReply } from "./commands";
import { handleCallback } from "./callbacks";
import { runCron } from "./cron";
import { setWebhook } from "./telegram";

export type { Env };

export async function handleUpdate(env: Env, update: any, now: number) {
  const chatId = update.message?.chat?.id ?? update.callback_query?.message?.chat?.id;
  if (String(chatId) !== env.OWNER_CHAT_ID) return;
  const fromId = update.message?.from?.id ?? update.callback_query?.from?.id;
  if (env.OWNER_USER_ID && String(fromId) !== env.OWNER_USER_ID) return;
  const text: string | undefined = update.message?.text ?? update.message?.caption;
  const isPrivate = update.message?.chat?.type === "private";
  if (text?.startsWith("/")) return handleCommand(env, text.trim(), now, update.message.message_id, isPrivate);
  const asked = update.message?.reply_to_message;
  const target = text && asked?.from?.is_bot && typeof asked.text === "string" ? asked.text.match(/^Sửa (việc|lịch) #(\d+)/) : null;
  const draft = text && asked?.from?.is_bot && typeof asked.text === "string" ? asked.text.match(/^Sửa bản nháp #(\d+)/) : null;
  const noteTarget = text && asked?.from?.is_bot && typeof asked.text === "string" ? asked.text.match(/^Ghi chú việc #(\d+)/) : null;
  if (draft) return handleDraftReply(env, Number(draft[1]), text!.trim(), now);
  if (target) return handleEditReply(env, target[1], Number(target[2]), text!.trim(), now);
  if (noteTarget) return handleNoteReply(env, Number(noteTarget[1]), text!.trim());
  const voice = update.message?.voice ?? (String(update.message?.audio?.mime_type).startsWith("audio/") ? update.message.audio : undefined);
  if (voice && update.message?.chat?.type === "private") return handleVoice(env, voice, now);
  if (text && update.message?.chat?.type === "private") return handleText(env, text.trim(), now);
  if (update.callback_query) return handleCallback(env, update.callback_query, now);
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== "POST") return new Response("ok");
    if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) return new Response("forbidden", { status: 403 });
    // POST /setup with the secret header: register this Worker's own address as the webhook (e.g. after the workers.dev subdomain changes).
    if (url.pathname === "/setup") {
      const ok = await setWebhook(env, `${url.origin}/webhook`);
      return new Response(ok ? `webhook set: ${url.origin}/webhook` : "setWebhook failed", { status: ok ? 200 : 502 });
    }
    try {
      const work = handleUpdate(env, await request.json(), Date.now()).catch((e) => console.error(e));
      if (ctx) ctx.waitUntil(work);
      else await work;
    } catch (e) {
      console.error(e);
    }
    return new Response("ok");
  },
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runCron(env, event.scheduledTime));
  },
};

import type { Env } from "./env";
import * as tg from "./telegram";
import { listView } from "./views";

const CLEAR_DEFAULT = 100, CLEAR_MAX = 500;

/**
 * Telegram rejects a whole batch if any message in it cannot be deleted (e.g. older than 48h), so on failure the batch is split
 * to salvage the deletable part. Older messages have lower ids, so after a failed batch nothing further back can be deleted.
 */
async function deleteRange(env: Env, ids: number[], budget: { calls: number }): Promise<boolean> {
  if (!ids.length || budget.calls <= 0) return true;
  budget.calls--;
  if (await tg.deleteMessages(env, ids)) return true;
  if (ids.length > 1) {
    const mid = Math.ceil(ids.length / 2);
    // Newer half first; if it hits an undeletable (older than 48h) message, everything in the older half will fail too.
    if (await deleteRange(env, ids.slice(0, mid), budget)) await deleteRange(env, ids.slice(mid), budget);
  }
  return false;
}

/** Deletes the most recent messages (the bot does not store ids: it walks back from the /clear message). */
export async function clearChat(env: Env, arg: string, messageId: number | undefined, now: number) {
  if (!messageId) return;
  const n = Math.min(Math.max(Number(arg.match(/\d+/)?.[0]) || CLEAR_DEFAULT, 1), CLEAR_MAX);
  const budget = { calls: 40 };
  for (let top = messageId, left = n; left > 0 && top > 0; ) {
    const size = Math.min(100, left, top);
    const ok = await deleteRange(env, Array.from({ length: size }, (_, i) => top - i), budget);
    if (!ok) break;
    top -= size; left -= size;
  }
  const v = await listView(env, now);
  return tg.send(env, "🧹 Đã dọn\n\n" + v.text, v.keyboard);
}

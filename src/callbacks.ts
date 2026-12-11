import type { Env } from "./env";
import * as db from "./db";
import * as tg from "./telegram";
import { savedLine, shortLabel, escapeHtml, eventFull, titleHtml, clip, type Keyboard } from "./format";
import { renderDraft } from "./taskview";
import { weekStart, dayStart } from "./events";
import { formatVN, DAY } from "./time";
import type { Item, EventDraft } from "./gemini";

type Draft = { kind?: string; items: Item[]; skip: number[]; heard?: string };
import { draftOcc, editKeyboard, undoKeyboard, restoreKeyboard, listView, summaryView, doneView, trashView, todayView, weekView, detailView } from "./views";

async function handleEventCallback(env: Env, q: any, action: string, parts: string[], now: number) {
  const msgId: number = q.message.message_id;
  const id = Number(parts[0]);
  switch (action) {
    case "eo": case "en": {
      if (action === "en" && id === 0) { await tg.editMessage(env, msgId, "Đã giữ lại"); break; }
      const p = await db.takePending<any>(env.DB, id);
      if (!p || p.kind !== "event") return tg.answerCallback(env, q.id, "Bản nháp đã xử lý hoặc hết hạn");
      if (action === "en") { await tg.editMessage(env, msgId, "❌ Đã huỷ"); break; }
      const out: string[] = [];
      const ids: number[] = [];
      for (const d of p.events as EventDraft[]) { const id = await db.addEvent(env.DB, d, now); ids.push(id); out.push(eventFull(draftOcc(d), id)); }
      await tg.editMessage(env, msgId, clip(`✅ <b>Đã lưu</b>\n\n${out.join("\n")}`), ids.length === 1 ? editKeyboard("e", ids[0]) : undefined);
      break;
    }
    case "es": {
      const e = await db.getEvent(env.DB, id);
      await db.removeEvent(env.DB, id);
      await tg.editMessage(env, msgId, e ? `🗑 Đã xoá chuỗi <b>${escapeHtml(e.title)}</b>` : "Đã xoá");
      break;
    }
    case "ex": { // delete one occurrence (one-off: the whole event)
      const e = await db.getEvent(env.DB, id);
      if (!e) return tg.answerCallback(env, q.id, "Không tìm thấy sự kiện");
      const occ = Number(parts[1]);
      if (e.rrule) await db.addException(env.DB, id, occ);
      else await db.removeEvent(env.DB, id);
      const w = await weekView(env, weekStart(occ), now);
      await tg.editMessage(env, msgId, w.text, w.keyboard);
      return tg.answerCallback(env, q.id, `🗑 Đã xoá ${e.title}`);
    }
    case "wk": {
      const w = await weekView(env, weekStart(id), now);
      await tg.editMessage(env, msgId, w.text, w.keyboard);
      break;
    }
  }
  return tg.answerCallback(env, q.id);
}

const backToList: Keyboard = { inline_keyboard: [[{ text: "Việc", callback_data: "nv:list" }]] };

/** Moves the due date one day on (or one day from now if it is already past). Returns the new due, or null if there is no due date. */
/** Removes a notification once handled; if Telegram refuses (older than 48h) it is edited to a short result instead. */
async function dismiss(env: Env, msgId: number, fallback: string) {
  if (!(await tg.deleteMessages(env, [msgId]))) await tg.editMessage(env, msgId, fallback, backToList);
}

async function snoozeOneDay(env: Env, d: db.Deadline, now: number): Promise<number | null> {
  if (d.due_at === null) return null;
  const next = d.due_at + DAY > now ? d.due_at + DAY : now + DAY;
  await db.snooze(env.DB, d.id, next, now);
  return next;
}

const doneToast = (id: number, next: { due: number } | null) => `👍 Đã xong #${id}${next ? ` · 🔁 lần tới ${formatVN(next.due)}` : ""}`;

/** Moves every overdue task to tomorrow, keeping its time of day; each gets a fresh 80% window. */
async function moveOverdueToTomorrow(env: Env, now: number): Promise<number> {
  const tomorrow = dayStart(now) + DAY;
  const tasks = (await db.listOverdue(env.DB, now)).slice(0, 30);
  for (const d of tasks) await db.snooze(env.DB, d.id, tomorrow + (d.due_at! - dayStart(d.due_at!)), now);
  return tasks.length;
}

async function handleDraftCallback(env: Env, q: any, action: string, raw: string, more: string[], now: number) {
  const msgId: number = q.message.message_id;
  const pid = Number(raw);
  const gone = () => tg.answerCallback(env, q.id, "Bản nháp đã xử lý hoặc hết hạn");

  if (action === "dr") { // "Sửa" on a preview: ask what to change; the reply is handled by handleDraftReply
    const p = await db.getPending<any>(env.DB, pid);
    if (!p) return gone();
    await db.setPending(env.DB, pid, { ...p, mid: msgId });
    await tg.send(env, `Sửa bản nháp #${pid}\nTrả lời tin này, ví dụ: đổi hạn sang thứ 6 · bỏ việc thứ 2 · đổi tên thành …`, { force_reply: true, selective: true, input_field_placeholder: "đổi hạn sang thứ 6" });
    return tg.answerCallback(env, q.id);
  }

  if (action === "tg") { // switch one task of the draft on/off
    const p = await db.getPending<Draft>(env.DB, pid);
    const k = Number(more[0]);
    if (!p || !Array.isArray(p.items) || !(k >= 0 && k < p.items.length)) return gone();
    p.skip = p.skip.includes(k) ? p.skip.filter((x) => x !== k) : [...p.skip, k];
    await db.setPending(env.DB, pid, p);
    const v = renderDraft(p.items, p.skip, pid, now, p.heard);
    await tg.editMessage(env, msgId, v.text, v.keyboard);
    return tg.answerCallback(env, q.id);
  }

  const p = await db.takePending<Draft | Item[]>(env.DB, pid); // drafts saved by older versions are a bare array
  if (!p) return gone();
  const draft: Draft = Array.isArray(p) ? { items: p, skip: [] } : p;
  if (draft.kind === "event" || !Array.isArray(draft.items)) return gone();
  const items = draft.items.filter((_, k) => !draft.skip.includes(k));
  if (action === "no" || !items.length) {
    await tg.editMessage(env, msgId, "❌ Đã huỷ");
    return tg.answerCallback(env, q.id);
  }
  const ids: number[] = [];
  for (const i of items) ids.push(await db.addDeadline(env.DB, i.title, now, i.due, { note: i.note, label: i.label, priority: i.priority, repeat: i.repeat }));
  const lines = items.map((i, k) => savedLine(ids[k], i.title, i.due)).join("\n");
  await tg.editMessage(env, msgId, clip(items.length > 1 ? `✅ <b>Đã lưu ${items.length} việc</b>\n\n${lines}` : lines), items.length > 1 ? undoKeyboard(ids) : editKeyboard("t", ids[0]));
  return tg.answerCallback(env, q.id);
}

export async function handleCallback(env: Env, q: any, now: number) {
  const [action, raw = "", ...more] = String(q.data ?? "").split(":");
  if (["eo", "en", "es", "ex", "wk"].includes(action)) return handleEventCallback(env, q, action, [raw, ...more], now);
  if (["ok", "no", "tg", "dr"].includes(action)) return handleDraftCallback(env, q, action, raw, more, now);
  const msgId: number = q.message.message_id;

  if (action === "ed") { // "Sửa": ask what to change; the user's reply to this question is handled by handleEditReply
    const id = Number(more[0]);
    const isEvent = raw === "e";
    const cur = isEvent ? await db.getEvent(env.DB, id) : await db.getById(env.DB, id);
    if (!cur) return tg.answerCallback(env, q.id, "Không tìm thấy");
    await tg.send(env, `Sửa ${isEvent ? "lịch" : "việc"} #${id}: ${shortLabel(cur.title, 80)}\nTrả lời tin này, ví dụ: dời sang thứ 6 5h chiều · đổi tên thành … · xoá`, { force_reply: true, selective: true, input_field_placeholder: "dời sang thứ 6 5h chiều" });
    return tg.answerCallback(env, q.id);
  }

  if (action === "nv") {
    const v = raw === "today" ? await todayView(env, now) : raw === "week" ? await weekView(env, weekStart(now), now) : raw === "done" ? await doneView(env, now) : await listView(env, now);
    await tg.editMessage(env, msgId, v.text, v.keyboard);
    return tg.answerCallback(env, q.id);
  }

  if (action === "nl") { // page / filter of the task list
    const v = await listView(env, now, more.join(":") || undefined, Math.max(0, Number(raw) || 0));
    await tg.editMessage(env, msgId, v.text, v.keyboard);
    return tg.answerCallback(env, q.id);
  }

  if (action === "nd") { // page of the done tab
    const v = await doneView(env, now, Math.max(0, Number(raw) || 0));
    await tg.editMessage(env, msgId, v.text, v.keyboard);
    return tg.answerCallback(env, q.id);
  }

  if (action === "un") {
    for (const id of raw.split(",").map(Number)) await db.discard(env.DB, id);
    await tg.editMessage(env, msgId, "↩️ Đã hoàn tác");
    return tg.answerCallback(env, q.id);
  }

  if (action === "rs" || action === "rt") { // restore from the trash: after a delete (rs, comma list) or from the trash list (rt)
    const n = await db.restore(env.DB, raw.split(",").map(Number));
    if (!n) return tg.answerCallback(env, q.id, "Không còn trong thùng rác");
    if (action === "rt") { const v = await trashView(env, now); await tg.editMessage(env, msgId, v.text, v.keyboard); }
    else await tg.editMessage(env, msgId, `↩️ Đã khôi phục ${n} việc`, backToList);
    return tg.answerCallback(env, q.id, `↩️ Đã khôi phục ${n} việc`);
  }

  if (action === "od") { // evening summary: move overdue tasks to tomorrow
    const n = await moveOverdueToTomorrow(env, now);
    if (!n) return tg.answerCallback(env, q.id, "Không có việc quá hạn nào");
    await tg.editMessage(env, msgId, `⏳ Đã dời ${n} việc quá hạn sang ngày mai`, backToList);
    return tg.answerCallback(env, q.id, `⏳ Đã dời ${n} việc sang mai`);
  }

  const id = Number(raw);
  const d = await db.getById(env.DB, id);
  if (!d) return tg.answerCallback(env, q.id, `Không tìm thấy #${id}`);
  const name = `<code>#${id}</code> <b>${titleHtml(d.title)}</b>`;
  const showDetail = async (toast?: string) => {
    const v = await detailView(env, id, now);
    if (v) await tg.editMessage(env, msgId, v.text, v.keyboard);
    return tg.answerCallback(env, q.id, toast);
  };
  switch (action) {
    case "ld": { // ✅ in a list: mark done, refresh the list (keeping page & filter) in place
      const r = await db.completeTask(env.DB, id, now);
      const v = await listView(env, now, more.slice(1).join(":") || undefined, Math.max(0, Number(more[0]) || 0));
      await tg.editMessage(env, msgId, v.text, v.keyboard);
      return tg.answerCallback(env, q.id, doneToast(id, r.next));
    }
    case "md": { // ✅ in the morning summary: mark done, keep greeting and today's agenda
      const r = await db.completeTask(env.DB, id, now);
      const v = await summaryView(env, now);
      await tg.editMessage(env, msgId, v.text, v.keyboard);
      return tg.answerCallback(env, q.id, doneToast(id, r.next));
    }
    case "rl": { // ↩️ in the done tab: reopen, refresh the same page
      await db.reopen(env.DB, id);
      const v = await doneView(env, now, Math.max(0, Number(more[0]) || 0));
      await tg.editMessage(env, msgId, v.text, v.keyboard);
      return tg.answerCallback(env, q.id, `↩️ Đã mở lại #${id}`);
    }
    case "dt": return showDetail();
    case "st": await db.setDoing(env.DB, id, !d.doing); return showDetail();
    case "dd": return showDetail(doneToast(id, (await db.completeTask(env.DB, id, now)).next));
    case "pr": await db.togglePriority(env.DB, id); return showDetail();
    case "ro": await db.reopen(env.DB, id); return showDetail(`↩️ Đã mở lại #${id}`);
    case "sd": return (await snoozeOneDay(env, d, now)) === null ? tg.answerCallback(env, q.id, "Việc này chưa có hạn") : showDetail("⏳ Đã dời 1 ngày");
    case "wd": { // from a warning / overdue question: the message is no longer needed, so remove it
      const r = await db.completeTask(env.DB, id, now);
      await dismiss(env, msgId, `👍 Đã xong ${name}${r.next ? `\n🔁 Lần tới: ${formatVN(r.next.due)}` : ""}`);
      return tg.answerCallback(env, q.id, doneToast(id, r.next));
    }
    case "sn": {
      const next = await snoozeOneDay(env, d, now);
      if (next === null) return tg.answerCallback(env, q.id, "Việc này chưa có hạn");
      await dismiss(env, msgId, `⏳ Đã dời ${name} sang ${formatVN(next)}`);
      return tg.answerCallback(env, q.id, `⏳ Đã dời #${id} sang ${formatVN(next)}`);
    }
    case "rm":
      await db.remove(env.DB, id, now);
      await tg.editMessage(env, msgId, `🗑 Đã xoá ${name}`, restoreKeyboard([id]));
      return tg.answerCallback(env, q.id);
  }
  return tg.answerCallback(env, q.id);
}

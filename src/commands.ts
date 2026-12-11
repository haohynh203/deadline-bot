import type { Env } from "./env";
import * as db from "./db";
import * as tg from "./telegram";
import { USAGE, escapeHtml, draftLine, dueText, shortLabel, eventFull, eventLine, reminderNote, renderFree, clip } from "./format";
import { renderDraft, renderReport, reportRange, heardLine } from "./taskview";
import { clearChat } from "./clear";
import { expand, overlaps, dayStart, weekStart, freeSlots } from "./events";
import { parseAddArgs, formatVN, HOUR, DAY } from "./time";
import { extract, extractVoice, extractEvent, extractEventEdit, extractDeadlineEdit, type Failure, type Extracted, type EventDraft, type Item } from "./gemini";
import { draftOcc, editKeyboard, restoreKeyboard, occurrencesIn, listView, doneView, trashView, todayView, weekView, detailView } from "./views";

const MAX_INPUT = 500;
/** Pasted meeting notes can be long. */
const MAX_NOTES_INPUT = 2000;
const MAX_NOTE_TOTAL = 1500;
const LIMITS: Record<string, number> = { "/dl": MAX_NOTES_INPUT, "/add": MAX_INPUT, "/todo": MAX_INPUT, "/note": MAX_INPUT, "/event": MAX_INPUT, "/edit": MAX_INPUT, "/editdl": MAX_INPUT };
const tooLong = (env: Env, max: number) => tg.send(env, `Tin nhắn quá dài (tối đa ${max} ký tự) ✂️`);
const idsOf = (arg: string) => [...new Set((arg.match(/\d+/g) ?? []).map(Number).filter((n) => n > 0))].slice(0, 20);
const notFound = (ids: number[]) => ids.length ? `Không tìm thấy ${ids.map((i) => `#${i}`).join(", ")}` : "";

/** Plain text sent in a private chat is treated like /dl. */
export async function handleText(env: Env, text: string, now: number) {
  if (text.length > MAX_NOTES_INPUT) return tooLong(env, MAX_NOTES_INPUT);
  await tg.typing(env);
  return handleNatural(env, text, now);
}

export async function handleCommand(env: Env, text: string, now: number, messageId?: number) {
  const [cmd, ...rest] = text.split(/\s+/);
  const arg = rest.join(" ");
  const [rawName, target] = cmd.split("@");
  // In a group with several bots, ignore commands addressed to another bot.
  if (target && env.BOT_USERNAME && target.toLowerCase() !== env.BOT_USERNAME.toLowerCase()) return;
  const name = rawName.toLowerCase();
  if (LIMITS[name] && arg.length > LIMITS[name]) return tooLong(env, LIMITS[name]);
  const card = name.match(/^\/t(\d+)$/); // the /t12 link at the end of each task in a list
  if (card) {
    const v = await detailView(env, Number(card[1]), now);
    return v ? tg.send(env, v.text, v.keyboard) : tg.send(env, notFound([Number(card[1])]));
  }
  switch (name) {
    case "/report": {
      const range = reportRange(arg, now);
      if (!range) return tg.send(env, "Dùng: <code>/report</code> (tuần này), <code>/report tuần trước</code>, <code>/report tháng</code>, <code>/report tháng trước</code>");
      const [done, open, overdue] = await Promise.all([db.listDoneBetween(env.DB, range.from, range.to), db.listOpen(env.DB), db.listOverdue(env.DB, now)]);
      const doing = open.filter((d) => d.doing);
      return tg.send(env, renderReport({ ...range, done, doing, overdue: overdue.filter((d) => !d.doing) }, now));
    }
    case "/clear": return clearChat(env, arg, messageId, now);
    case "/start": case "/help": return tg.send(env, USAGE);
    case "/add": {
      const p = parseAddArgs(arg, now);
      if (!p) return tg.send(env, USAGE);
      return saveOneTask(env, { title: p.title, due: p.due, note: null, label: null, priority: 0, repeat: null }, now);
    }
    case "/list": {
      const v = await listView(env, now, arg.trim() || undefined);
      return tg.send(env, v.text, v.keyboard);
    }
    case "/history": return sendDone(env, now);
    case "/done": case "/del": {
      if (name === "/done" && !arg.trim()) return sendDone(env, now);
      const ids = idsOf(arg);
      if (!ids.length) return tg.send(env, `Cú pháp: <code>${name} 3</code> (nhiều việc: <code>${name} 3 4 5</code>)`);
      const ok: number[] = [], missing: number[] = [], nexts: string[] = [];
      for (const id of ids) {
        if (name === "/done") {
          const r = await db.completeTask(env.DB, id, now);
          (r.ok ? ok : missing).push(id);
          if (r.next) nexts.push(`🔁 Việc lặp lại: lần tới ${formatVN(r.next.due)} (<code>#${r.next.id}</code>)`);
        } else ((await db.remove(env.DB, id, now)) ? ok : missing).push(id);
      }
      const list = ok.map((i) => `#${i}`).join(", ");
      const text = [ok.length ? (name === "/done" ? `👍 Đã xong ${list}` : `🗑 Đã xoá ${list}`) : "", ...nexts, notFound(missing)].filter(Boolean).join("\n");
      return tg.send(env, text, name === "/del" && ok.length ? restoreKeyboard(ok) : undefined);
    }
    case "/hot": {
      const id = idsOf(arg)[0];
      if (!id) return tg.send(env, "Cú pháp: <code>/hot 3</code> (bấm lần nữa để bỏ ưu tiên)");
      const d = await db.getById(env.DB, id);
      if (!d || !(await db.togglePriority(env.DB, id))) return tg.send(env, notFound([id]));
      return tg.send(env, d.priority ? `Đã bỏ ưu tiên <code>#${id}</code> <b>${escapeHtml(d.title)}</b>` : `🔥 Ưu tiên <code>#${id}</code> <b>${escapeHtml(d.title)}</b>`);
    }
    case "/trash": {
      const v = await trashView(env, now);
      return tg.send(env, v.text, v.keyboard);
    }
    case "/todo": {
      const bar = arg.indexOf("|");
      const title = (bar < 0 ? arg : arg.slice(0, bar)).trim();
      const note = bar < 0 ? "" : arg.slice(bar + 1).trim();
      if (!title) return tg.send(env, "Cú pháp: <code>/todo Gọi khách | ghi chú (không bắt buộc)</code>");
      return saveOneTask(env, { title, due: null, note: note || null, label: null, priority: 0, repeat: null }, now);
    }
    case "/doing": {
      const id = idsOf(arg)[0];
      const d = id ? await db.getById(env.DB, id) : null;
      if (!id) return tg.send(env, "Cú pháp: <code>/doing 3</code> (gõ lại để bỏ đang làm)");
      if (!d || !(await db.setDoing(env.DB, id, !d.doing))) return tg.send(env, notFound([id]));
      return tg.send(env, d.doing ? `⏸ Đã bỏ đang làm <code>#${id}</code> <b>${escapeHtml(d.title)}</b>` : `🔵 Đang làm <code>#${id}</code> <b>${escapeHtml(d.title)}</b>`);
    }
    case "/note": {
      const m = arg.match(/^(\d+)(?:\s+([\s\S]+))?$/);
      if (!m) return tg.send(env, "Cú pháp: <code>/note 3 nội dung</code> (thêm), <code>/note 3 -</code> (xoá), <code>/note 3</code> (xem)");
      const id = Number(m[1]);
      const d = await db.getById(env.DB, id);
      if (!d) return tg.send(env, notFound([id]));
      const text = m[2]?.trim();
      if (!text) return tg.send(env, d.note ? `📝 <b>${escapeHtml(d.title)}</b>\n${escapeHtml(d.note)}` : `Chưa có ghi chú. Thêm: <code>/note ${id} nội dung</code>`);
      if (text === "-") { await db.setNote(env.DB, id, null); return tg.send(env, `🗑 Đã xoá ghi chú <code>#${id}</code>`); }
      if ((d.note?.length ?? 0) + text.length + 1 > MAX_NOTE_TOTAL) return tg.send(env, `Ghi chú quá dài (tối đa ${MAX_NOTE_TOTAL} ký tự mỗi việc) ✂️`);
      await db.appendNote(env.DB, id, text);
      return tg.send(env, `📝 Đã thêm ghi chú vào <code>#${id}</code> <b>${escapeHtml(d.title)}</b>`);
    }
    case "/dl":
      if (!arg) return tg.send(env, USAGE);
      await tg.typing(env);
      return handleNatural(env, arg, now);
    case "/event":
      if (!arg) return tg.send(env, USAGE);
      await tg.typing(env);
      return handleEvent(env, arg, now);
    case "/today": {
      const v = await todayView(env, now);
      return tg.send(env, v.text, v.keyboard);
    }
    case "/week": {
      const v = await weekView(env, weekStart(now), now);
      return tg.send(env, v.text, v.keyboard);
    }
    case "/free": {
      const h = arg ? Number(arg.replace(",", ".")) : 1;
      if (!Number.isFinite(h) || h <= 0 || h > 14) return tg.send(env, "Cú pháp: <code>/free 2</code> (khoảng trống ít nhất 2 giờ)");
      const to = dayStart(now) + 7 * DAY;
      const slots = freeSlots(await occurrencesIn(env, now, to), now, to, h * HOUR);
      return tg.send(env, renderFree(slots, await db.listOpen(env.DB), h));
    }
    case "/editdl": {
      const m = arg.match(/^(\d+)\s+(.+)$/s);
      if (!m) return tg.send(env, "Cú pháp: <code>/editdl 3 dời sang thứ 6 5h chiều</code>");
      const id = Number(m[1]);
      const d = await db.getById(env.DB, id);
      if (!d || d.done) return tg.send(env, `Không tìm thấy deadline #${id}`);
      await tg.typing(env);
      const r = await extractDeadlineEdit(env, { title: d.title, due: d.due_at }, m[2], now);
      if (!r || typeof r === "string" || "ask" in r) return replyExtractFail(env, r, `/editdl ${id} dời sang 05/12 17:00`);
      await db.updateDeadline(env.DB, id, r.title, r.due, now);
      return tg.send(env, `✏️ Đã sửa <code>#${id}</code> <b>${escapeHtml(r.title)}</b> · ${r.due === null ? "chưa có hạn" : formatVN(r.due)}`);
    }
    case "/edit": {
      const m = arg.match(/^(\d+)\s+(.+)$/s);
      if (!m) return tg.send(env, "Cú pháp: <code>/edit 3 nội dung mới</code>");
      const id = Number(m[1]);
      if (!(await db.getEvent(env.DB, id))) return tg.send(env, `Không tìm thấy sự kiện #${id}`);
      await tg.typing(env);
      const r = await extractEvent(env, m[2], now);
      if (!r || typeof r === "string" || "ask" in r) return replyExtractFail(env, r, `/edit ${id} đi chơi 29/11 18h`);
      await db.updateEvent(env.DB, id, r.events[0]);
      return tg.send(env, `✏️ Đã sửa\n${eventFull(draftOcc(r.events[0], id), id)}`);
    }
    case "/delevent": {
      const id = Number(arg);
      const e = Number.isInteger(id) && id > 0 ? await db.getEvent(env.DB, id) : null;
      if (!e) return tg.send(env, arg ? `Không tìm thấy sự kiện #${arg}` : "Cú pháp: <code>/delevent 3</code>");
      if (e.rrule) {
        const next = expand([e], now, now + 400 * DAY, await db.exceptionKeys(env.DB)).find((o) => o.start >= now);
        const row = [{ text: "🗑 Cả chuỗi", callback_data: `es:${id}` }, { text: "❌ Thôi", callback_data: "en:0" }];
        if (next) row.unshift({ text: `Chỉ lần tới (${formatVN(next.start)})`, callback_data: `ex:${id}:${next.start}` });
        return tg.send(env, `Xoá sự kiện lặp <b>${escapeHtml(e.title)}</b>?`, { inline_keyboard: [row] });
      }
      await db.removeEvent(env.DB, id);
      return tg.send(env, `🗑 Đã xoá sự kiện #${id} <b>${escapeHtml(e.title)}</b>`);
    }
    default: return; // unknown command: probably for another bot
  }
}

async function sendDone(env: Env, now: number) {
  const v = await doneView(env, now);
  return tg.send(env, v.text, v.keyboard);
}

/** Plain text: Gemini decides task or appointment; a preview (Lưu / Sửa / Huỷ) comes before anything is saved. */
async function sendExtracted(env: Env, r: Extracted | Failure, now: number, src?: string) {
  if (r && typeof r === "object" && "items" in r && r.event) {
    const e = await extractEvent(env, r.heard ?? src ?? "", now);
    if (e && typeof e === "object" && "events" in e) return sendEventDraft(env, e.events, now, r.heard ?? src ?? "", r.heard);
  }
  return sendDraft(env, r, now, src);
}

async function handleNatural(env: Env, text: string, now: number) {
  return sendExtracted(env, await extract(env, text, now), now, text);
}

/** Preview of extracted tasks, or an explanation of why there are none. `src` is the text it came from, kept so "Sửa" can re-read it. */
async function sendDraft(env: Env, r: Extracted | Failure, now: number, src?: string) {
  if (!r || typeof r === "string" || "ask" in r) return replyExtractFail(env, r, "/add 05/12 17:00 Nộp báo cáo</code> hoặc <code>/todo Gọi khách");
  const id = await db.addPending(env.DB, { kind: "tasks", items: r.items, skip: [], heard: r.heard, src: r.heard ?? src }, now);
  const v = renderDraft(r.items, [], id, now, r.heard);
  return tg.send(env, v.text, v.keyboard);
}

/** The user replied to a "Sửa bản nháp #id" question: read the original text again together with the correction. */
export async function handleDraftReply(env: Env, pid: number, text: string, now: number) {
  if (text.length > MAX_INPUT) return tooLong(env, MAX_INPUT);
  const p = await db.getPending<any>(env.DB, pid);
  if (!p || typeof p.src !== "string") return tg.send(env, "Bản nháp đã xử lý hoặc hết hạn. Gửi lại nội dung nhé");
  await tg.typing(env);
  const combined = `${p.src.slice(0, MAX_NOTES_INPUT)}\n\nChỉnh lại theo yêu cầu: ${text}`;
  const finish = async () => {
    if (!(await db.takePending(env.DB, pid))) return false;
    if (typeof p.mid === "number") await tg.editMessage(env, p.mid, "↪ Đã chỉnh, xem bản mới bên dưới");
    return true;
  };
  if (p.kind === "event") {
    const r = await extractEvent(env, combined, now);
    if (!r || typeof r === "string" || "ask" in r) return replyExtractFail(env, r, "/event đi chơi 29/11 18h");
    if (!(await finish())) return tg.send(env, "Bản nháp đã xử lý hoặc hết hạn. Gửi lại nội dung nhé");
    return sendEventDraft(env, r.events, now, combined);
  }
  const r = await extract(env, combined, now);
  if (!r || typeof r === "string" || "ask" in r) return replyExtractFail(env, r, "/add 05/12 17:00 Nộp báo cáo</code> hoặc <code>/todo Gọi khách");
  if (!(await finish())) return tg.send(env, "Bản nháp đã xử lý hoặc hết hạn. Gửi lại nội dung nhé");
  return sendExtracted(env, r, now, combined);
}

async function saveOneTask(env: Env, i: Item, now: number) {
  const id = await db.addDeadline(env.DB, i.title, now, i.due, { note: i.note, label: i.label, priority: i.priority, repeat: i.repeat });
  return tg.send(env, `✅ <b>Đã lưu</b> · <code>#${id}</code>\n${draftLine(i.title, i.due, now, i.priority, i.repeat)}${i.note ? `\n   ✎ ${escapeHtml(shortLabel(i.note, 120))}` : ""}`, editKeyboard("t", id));
}

const DELETE_WORDS = /^(xo[áaá]|xóa|xoá|xoa|hu[ỷủy]|huỷ|hủy|bỏ|delete)$/i;

/** The user replied to a "Sửa việc/lịch #id" question: apply the instruction (or delete). */
export async function handleEditReply(env: Env, kind: string, id: number, text: string, now: number) {
  const word = text.trim().normalize("NFC");
  const isDelete = DELETE_WORDS.test(word);
  if (word.length > MAX_INPUT) return tooLong(env, MAX_INPUT);
  if (kind === "lịch") {
    const e = await db.getEvent(env.DB, id);
    if (!e) return tg.send(env, `Không tìm thấy lịch #${id}`);
    if (isDelete) { await db.removeEvent(env.DB, id); return tg.send(env, `🗑 Đã xoá lịch <b>${escapeHtml(e.title)}</b>`); }
    await tg.typing(env);
    const r = await extractEventEdit(env, e, word, now);
    if (!r || typeof r === "string" || "ask" in r) return replyExtractFail(env, r, "dời sang thứ 6 5h chiều");
    await db.updateEvent(env.DB, id, r.events[0]);
    return tg.send(env, `✅ <b>Đã sửa</b>\n${eventFull(draftOcc(r.events[0]), id)}`, editKeyboard("e", id));
  }
  const d = await db.getById(env.DB, id);
  if (!d) return tg.send(env, `Không tìm thấy việc #${id}`);
  if (isDelete) { await db.remove(env.DB, id, now); return tg.send(env, `🗑 Đã xoá <b>${escapeHtml(d.title)}</b>`, restoreKeyboard([id])); }
  await tg.typing(env);
  const r = await extractDeadlineEdit(env, { title: d.title, due: d.due_at }, word, now);
  if (!r || typeof r === "string" || "ask" in r) return replyExtractFail(env, r, "dời sang thứ 6 5h chiều");
  await db.updateDeadline(env.DB, id, r.title, r.due, now);
  return tg.send(env, `✅ <b>Đã sửa</b> · <code>#${id}</code>\n${draftLine(r.title, r.due, now, d.priority, d.repeat)}`, editKeyboard("t", id));
}

const MAX_VOICE_SEC = 180;
const MAX_VOICE_BYTES = 4_000_000;

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** A voice note in the private chat: download it, let Gemini listen, then the usual preview. */
export async function handleVoice(env: Env, voice: { file_id: string; duration?: number; file_size?: number; mime_type?: string }, now: number) {
  if ((voice.duration ?? 0) > MAX_VOICE_SEC || (voice.file_size ?? 0) > MAX_VOICE_BYTES) return tg.send(env, "Tin nhắn thoại dài quá 🎙 Gửi đoạn ngắn hơn (tối đa 3 phút), hoặc gõ chữ.");
  await tg.typing(env);
  const bytes = await tg.downloadFile(env, voice.file_id, MAX_VOICE_BYTES);
  if (!bytes) return tg.send(env, "Không tải được tin nhắn thoại 🎙 Thử gửi lại, hoặc gõ chữ.");
  return sendExtracted(env, await extractVoice(env, toBase64(bytes), voice.mime_type ?? "audio/ogg", now), now);
}

async function handleEvent(env: Env, text: string, now: number) {
  const r = await extractEvent(env, text, now);
  if (!r || typeof r === "string" || "ask" in r) return replyExtractFail(env, r, "/event đi chơi 29/11 18h");
  return sendEventDraft(env, r.events, now, text);
}

async function sendEventDraft(env: Env, events: EventDraft[], now: number, src: string, heard?: string) {
  const lines: string[] = [];
  for (const d of events) {
    lines.push(eventFull(draftOcc(d)));
    const note = reminderNote(d, d.remind_capped);
    if (note) lines.push(note);
    const day = dayStart(d.start_at);
    const clash = overlaps(await occurrencesIn(env, day, day + DAY), d.start_at, d.end_at);
    if (clash.length) lines.push(`   ⚠️ trùng với: ${clash.map(eventLine).join("; ")}`);
  }
  const id = await db.addPending(env.DB, { kind: "event", events, src }, now);
  return tg.send(env, `<b>Xem trước</b>\n\n${heardLine(heard)}${clip(lines.join("\n"), 3900)}\n\nLưu ${events.length > 1 ? "các sự kiện này" : "sự kiện này"}?`, {
    inline_keyboard: [[{ text: "✅ Lưu", callback_data: `eo:${id}` }, { text: "Sửa", callback_data: `dr:${id}` }, { text: "❌ Huỷ", callback_data: `en:${id}` }]],
  });
}

function replyExtractFail(env: Env, r: { ask: string } | Failure, example: string) {
  if (r && typeof r === "object") return tg.send(env, escapeHtml(r.ask));
  const reason = r === "busy" ? "Gemini đang quá tải 😵 Thử lại sau ít phút"
    : r === "error" ? "Không kết nối được tới Gemini 🔌 Thử lại sau"
    : "Mình chưa hiểu câu này 😅 Thử viết rõ ngày giờ";
  return tg.send(env, `${reason}, hoặc gõ: <code>${example}</code>`);
}

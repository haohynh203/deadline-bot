import type { Deadline } from "./db";
import type { Item } from "./gemini";
import { escapeHtml, titleHtml, dueText, draftLine, navRow, grid, shortLabel, clip, hm, dm, weekday, status, type Keyboard } from "./format";
import { repeatLabel } from "./repeat";
import { weekStart } from "./events";
import { VN_OFFSET, DAY } from "./time";

export type View = { text: string; keyboard: Keyboard };

const btn = (text: string, callback_data: string) => ({ text, callback_data });

const statusText = (d: Deadline) => (d.done ? "✅ Đã xong" : d.doing ? "Đang làm" : "Cần làm");

/** "T4 25/11 14:30"; the year is added only when it differs from the current one. */
function whenDone(ms: number, now: number): string {
  const year = (x: number) => new Date(x + VN_OFFSET).getUTCFullYear();
  return `${weekday(ms)} ${dm(ms)}${year(ms) === year(now) ? "" : `/${year(ms)}`} ${hm(ms)}`;
}

/** One task in full, with the actions that make sense for its status. */
export function renderDetail(d: Deadline, now: number): View {
  const lines = [`${d.priority ? "🔥 " : ""}<b>${titleHtml(d.title)}</b>`, `${statusText(d)}${d.done && d.done_at ? ` · ${whenDone(d.done_at, now)}` : ""} · <code>#${d.id}</code>`];
  lines.push(`${d.due_at === null ? "Chưa có hạn" : dueText(d.due_at, now)}`);
  if (d.repeat) lines.push(`↻ ${repeatLabel(d.repeat)}`);
  if (d.label) lines.push(`<i>${escapeHtml(d.label)}</i>`);
  lines.push(d.note ? `\n${escapeHtml(shortLabel(d.note, 1500))}` : `\n<i>Thêm ghi chú: /note ${d.id} nội dung</i>`);

  const rows = [];
  if (d.done) rows.push([btn("↩️ Mở lại", `ro:${d.id}`)]);
  else rows.push([btn("✅ Xong", `dd:${d.id}`), btn(d.doing ? "⏸ Bỏ đang làm" : "▶ Bắt đầu", `st:${d.id}`)]);
  const row2 = [];
  if (!d.done) row2.push(btn(d.priority ? "🔥 Bỏ ưu tiên" : "🔥 Ưu tiên", `pr:${d.id}`));
  if (!d.done && d.due_at !== null) row2.push(btn("⏳ Dời 1 ngày", `sd:${d.id}`));
  row2.push(btn("🗑 Xoá", `rm:${d.id}`));
  rows.push(row2, [btn("◀ Danh sách", "nv:list")]);
  return { text: lines.join("\n"), keyboard: { inline_keyboard: rows } };
}

export const DONE_PAGE = 8;

/** Finished tasks, newest first, one page at a time; each has a button to reopen it. `offset` is the page start. */
export function renderDone(items: Deadline[], now: number, offset = 0, hasMore = false): View {
  const header = "✅ <b>Đã xong</b> · mới nhất trước";
  if (!items.length) return { text: `${header}\n\nChưa có việc nào hoàn thành.`, keyboard: { inline_keyboard: [navRow("done")] } };
  const line = (d: Deadline, i: number) => `${i + 1}. <s>${escapeHtml(shortLabel(d.title, 100))}</s>\n   ${d.done_at === null ? `xong (không rõ ngày) · tạo ${dm(d.created_at)}` : `xong ${whenDone(d.done_at, now)}`} · /t${d.id}`;
  const text = clip(`${header}${offset ? ` · từ việc thứ ${offset + 1}` : ""}\n\n${items.map(line).join("\n")}`);
  const rows = grid(items.map((d, i) => btn(`↩️${i + 1}`, offset ? `rl:${d.id}:${offset}` : `rl:${d.id}`)));
  const pager = [
    ...(offset > 0 ? [btn("◀ Mới hơn", `nd:${Math.max(0, offset - DONE_PAGE)}`)] : []),
    ...(hasMore ? [btn("Cũ hơn ▶", `nd:${offset + DONE_PAGE}`)] : []),
  ];
  return { text, keyboard: { inline_keyboard: [...rows, ...(pager.length ? [pager] : []), navRow("done")] } };
}

const marks = (i: Item) => `${i.priority ? "🔥 " : ""}`;
const repeatMark = (i: Item) => (i.repeat ? ` ↻ ${repeatLabel(i.repeat)}` : "");
export const heardLine = (heard?: string) => (heard ? `🎙 <i>Nghe được: “${escapeHtml(shortLabel(heard, 300))}”</i>\n\n` : "");

const draftItem = (i: Item, n: number, off: boolean, now: number) => {
  const title = off ? `<s>${escapeHtml(i.title)}</s>` : `${marks(i)}<b>${escapeHtml(i.title)}</b>`;
  const extra = [dueText(i.due, now) + repeatMark(i), i.note ? `✎ ${escapeHtml(shortLabel(i.note, 60))}` : ""].filter(Boolean).join(" · ");
  return `${off ? "☐" : "☑"} ${n}. ${title}\n      ${extra}`;
};

/** Preview of tasks about to be saved. With several tasks, each can be switched off before saving. */
export function renderDraft(items: Item[], skip: number[], pendingId: number, now: number, heard?: string): View {
  if (items.length === 1) {
    return {
      text: `<b>Xem trước</b>\n\n${heardLine(heard)}${draftLine(items[0].title, items[0].due, now, items[0].priority, items[0].repeat)}${items[0].note ? `\n   📝 ${escapeHtml(shortLabel(items[0].note, 120))}` : ""}\n\nLưu việc này?`,
      keyboard: { inline_keyboard: [[btn("✅ Lưu", `ok:${pendingId}`), btn("Sửa", `dr:${pendingId}`), btn("❌ Huỷ", `no:${pendingId}`)]] },
    };
  }
  const keep = items.length - skip.length;
  const label = items.find((i) => i.label)?.label;
  const body = items.map((i, k) => draftItem(i, k + 1, skip.includes(k), now)).join("\n");
  const text = clip(`<b>Xem trước</b> · ${items.length} việc${label ? ` · <i>${escapeHtml(label)}</i>` : ""}\n\n${heardLine(heard)}${body}\n\n<i>Bấm số để bỏ hoặc chọn lại từng việc.</i>`, 3900);
  const toggles = items.map((_, k) => btn(`${skip.includes(k) ? "☐" : "☑"} ${k + 1}`, `tg:${pendingId}:${k}`));
  const rows: Keyboard["inline_keyboard"] = [];
  for (let k = 0; k < toggles.length; k += 6) rows.push(toggles.slice(k, k + 6));
  rows.push(keep > 0 ? [btn(`✅ Lưu ${keep} việc`, `ok:${pendingId}`), btn("Sửa", `dr:${pendingId}`), btn("❌ Huỷ", `no:${pendingId}`)] : [btn("❌ Huỷ", `no:${pendingId}`)]);
  return { text, keyboard: { inline_keyboard: rows } };
}

// ---- trash, overdue question, evening summary, weekly stats ----
export const TRASH_DAYS = 7;

export function renderTrash(items: Deadline[], now: number): View {
  const back = [btn("Việc", "nv:list")];
  if (!items.length) return { text: "<b>Thùng rác</b>\n\nThùng rác trống.", keyboard: { inline_keyboard: [back] } };
  const line = (d: Deadline, i: number) => `${i + 1}. ${escapeHtml(shortLabel(d.title, 100))}\n   xoá ${whenDone(d.deleted_at ?? now, now)}`;
  const text = clip(`<b>Thùng rác</b> · tự xoá hẳn sau ${TRASH_DAYS} ngày\n\n${items.map(line).join("\n")}`);
  return { text, keyboard: { inline_keyboard: [...grid(items.map((d, i) => btn(`↩️${i + 1}`, `rt:${d.id}`))), back] } };
}

/** Sent once, shortly after a task passes its due time. */
export const renderOverdue = (d: Deadline, now: number): View => ({
  text: `🔴 <b>Đã quá hạn</b>\n\n${d.priority ? "🔥 " : ""}<b>${titleHtml(d.title)}</b>\n${dueText(d.due_at, now)} · <code>#${d.id}</code>\n\nCòn làm không?`,
  keyboard: { inline_keyboard: [[btn("✅ Xong", `wd:${d.id}`), btn("⏳ Dời 1 ngày", `sn:${d.id}`)]] },
});

const bullets = (items: Deadline[], note: (d: Deadline) => string, max = 5) => {
  const rows = items.slice(0, max).map((d) => `   • ${escapeHtml(shortLabel(d.title, 60))}${note(d)}`);
  if (items.length > max) rows.push(`   … và ${items.length - max} việc nữa`);
  return rows.join("\n");
};

export type EveningData = { done: Deadline[]; overdue: Deadline[]; tomorrow: Deadline[] };

/** Null when there is nothing to report. The button moves every overdue task to tomorrow. */
export function renderEvening(e: EveningData, now: number): { text: string; keyboard?: Keyboard } | null {
  if (!e.done.length && !e.overdue.length && !e.tomorrow.length) return null;
  const parts = ["<b>Tổng kết hôm nay</b>"];
  if (e.done.length) parts.push(`✅ Xong hôm nay: ${e.done.length} việc\n${bullets(e.done, () => "")}`);
  if (e.overdue.length) parts.push(`🔴 Quá hạn: ${e.overdue.length} việc\n${bullets(e.overdue, (d) => ` · ${status(d.due_at!, now)}`)}`);
  if (e.tomorrow.length) parts.push(`Ngày mai: ${e.tomorrow.length} việc\n${bullets(e.tomorrow, (d) => ` · ${hm(d.due_at!)}`)}`);
  const keyboard = e.overdue.length ? { inline_keyboard: [[btn("⏳ Dời việc quá hạn sang mai", "od:0")]] } : undefined;
  return { text: clip(parts.join("\n\n")), keyboard };
}

export type WeeklyData = { from: number; to: number; done: Deadline[]; created: number; overdue: number; open: number };

export function renderWeekly(w: WeeklyData, _now: number): { text: string } | null {
  if (!w.done.length && !w.created && !w.overdue && !w.open) return null;
  const dated = w.done.filter((d) => d.due_at !== null);
  const onTime = dated.filter((d) => (d.done_at ?? 0) <= d.due_at!).length;
  const lines = [`<b>Tuần này</b> · ${dm(w.from)} – ${dm(w.to)}`, "", `✅ Xong: ${w.done.length} việc`];
  if (dated.length) lines.push(`   ⏱ Đúng hạn: ${onTime}/${dated.length} việc có hạn`);
  lines.push(`Thêm mới: ${w.created} việc`, `🔴 Quá hạn: ${w.overdue} việc`, `Còn mở: ${w.open} việc`);
  return { text: lines.join("\n") };
}

/** Report period from the words after /report; null if not understood. Weeks start on Monday, all in VN time. */
export function reportRange(arg: string, now: number): { from: number; to: number } | null {
  const w = arg.toLowerCase().replace(/\s+/g, " ").trim();
  if (w === "" || w === "tuần" || w === "tuần này") return { from: weekStart(now), to: weekStart(now) + 7 * DAY };
  if (w === "tuần trước") return { from: weekStart(now) - 7 * DAY, to: weekStart(now) };
  const m = w === "tháng" || w === "tháng này" ? 0 : w === "tháng trước" ? -1 : null;
  if (m === null) return null;
  const vn = new Date(now + VN_OFFSET);
  const at = (k: number) => Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth() + k, 1) - VN_OFFSET;
  return { from: at(m), to: at(m + 1) };
}

export type ReportData = { from: number; to: number; done: Deadline[]; doing: Deadline[]; overdue: Deadline[] };

/** Plain text in one <pre> block (Telegram lets you tap it to copy), ready to paste into a work report. */
export function renderReport(r: ReportData, now: number): string {
  const last = Math.min(r.to - 1, now); // an unfinished period ends today
  const year = new Date(last + VN_OFFSET).getUTCFullYear();
  const row = (d: Deadline, when: string) => `- ${when}${escapeHtml(shortLabel(d.title, 120))}${d.label ? ` (${escapeHtml(d.label)})` : ""}`;
  const out = [`BÁO CÁO CÔNG VIỆC ${dm(r.from)} – ${dm(last)}/${year}`, "", r.done.length ? `Đã hoàn thành (${r.done.length}):` : "Chưa có việc nào hoàn thành trong kỳ này."];
  for (const d of r.done) out.push(row(d, `${dm(d.done_at!)}  `));
  if (r.doing.length) out.push("", "Đang làm:", ...r.doing.map((d) => row(d, "")));
  if (r.overdue.length) out.push("", "Quá hạn, chưa xong:", ...r.overdue.map((d) => row(d, `${dm(d.due_at!)}  `)));
  return `<b>Báo cáo công việc</b> · chạm vào khung để sao chép\n\n<pre>${clip(out.join("\n"), 3900, "… (còn nữa)")}</pre>`;
}

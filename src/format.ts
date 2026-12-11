import type { Deadline } from "./db";
import { formatVN, VN_OFFSET, MINUTE, HOUR, DAY } from "./time";
import { busyEnd, dayStart, freeSlots, WINDOW_END_H, type Occurrence } from "./events";
import { repeatLabel } from "./repeat";

export type Keyboard = { inline_keyboard: { text: string; callback_data: string }[][] };

export const USAGE = [
  "👋 <b>DEADLINE Tới chơi</b>: ghi việc, nhắc hạn, xem lịch",
  "",
  "✍️ <b>GHI VIỆC</b>",
  "• Cứ nhắn thẳng hoặc gửi voice/forward (chat riêng), không cần lệnh; việc hay lịch bot tự phân biệt rồi hiện bản xem trước: bấm Lưu, Sửa (trả lời để chỉnh) hoặc Huỷ. Trong nhóm thêm <code>/dl</code> ở đầu",
  "   <i>mai gọi khách, gấp · tối thứ 7 đi chơi 18h · mỗi thứ 6 nộp báo cáo</i>",
  "• <code>/todo Gọi khách</code> · <code>/add 05/12 17:00 Nộp báo cáo</code>",
  "",
  "📋 <b>XEM VÀ SỬA</b>",
  "• <code>/list</code> · <code>/done</code> (đã xong) · <code>/today</code> · <code>/week</code> · <code>/trash</code>",
  "• Bấm ✅1 ✅2… để xong; bấm <code>/t3</code> cuối mỗi việc để mở chi tiết",
  "• <code>/done 3 4</code> · <code>/doing 3</code> · <code>/hot 3</code> · <code>/note 3 …</code> · <code>/del 3</code>",
  "",
  "📅 <b>LỊCH</b>: <code>/free 2</code> · <code>/edit</code> · <code>/delevent</code>",
  "🔔 <b>TỰ ĐỘNG</b>: 7h tóm tắt · cảnh báo ở 80% hạn · hỏi khi quá hạn · 21h tổng kết · tối Chủ nhật thống kê",
].join("\n");

type Button = { text: string; callback_data: string };
/** Buttons laid out `perRow` to a row. */
export const grid = (buttons: Button[], perRow = 6): Button[][] => {
  const rows: Button[][] = [];
  for (let i = 0; i < buttons.length; i += perRow) rows.push(buttons.slice(i, i + perRow));
  return rows;
};

export type Screen = "list" | "done" | "today" | "week";
const SCREEN_LABELS: Record<Screen, string> = { list: "Việc", done: "Đã xong", today: "Hôm nay", week: "Tuần" };

/** Buttons to the other three screens. */
export const navRow = (current: Screen) =>
  (["list", "done", "today", "week"] as const).filter((s) => s !== current).map((s) => ({ text: SCREEN_LABELS[s], callback_data: `nv:${s}` }));

/** Plain-text button label, cut by code point so emoji are never split. */
export function shortLabel(s: string, max = 30): string {
  const chars = Array.from(s);
  return chars.length <= max ? s : `${chars.slice(0, max - 1).join("")}…`;
}

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const pad = (n: number) => String(n).padStart(2, "0");
const DAYS = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
export const weekday = (ms: number) => DAYS[new Date(ms + VN_OFFSET).getUTCDay()];
const vnDay = (ms: number) => Math.floor((ms + VN_OFFSET) / DAY);

function span(ms: number): string {
  const h = Math.floor(ms / HOUR);
  if (h >= 24) return `${Math.floor(h / 24)} ngày`;
  if (h >= 1) return `${h} giờ`;
  return `${Math.max(1, Math.floor(ms / MINUTE))} phút`;
}
export const remaining = (ms: number) => `còn ${span(ms)}`;
/** "còn 3 giờ" before the due time, "trễ 1 ngày" after it. */
export const status = (due: number, now: number) => (due <= now ? `trễ ${span(now - due)}` : remaining(due - now));

type Group = "doing" | "overdue" | "today" | "week" | "later" | "none";
const GROUP_ORDER: Group[] = ["doing", "overdue", "today", "week", "later", "none"];
const GROUP_TITLES: Record<Group, string> = {
  doing: "ĐANG LÀM", overdue: "🔴 QUÁ HẠN", today: "HÔM NAY", week: "TUẦN NÀY", later: "SAU ĐÓ", none: "CHƯA CÓ HẠN",
};

function groupOf(d: Deadline, now: number): Group {
  if (d.doing) return "doing";
  if (d.due_at === null) return "none";
  if (d.due_at <= now) return "overdue";
  if (vnDay(d.due_at) === vnDay(now)) return "today";
  return d.due_at - now < 7 * DAY ? "week" : "later";
}

/** "05/12 17:00 · còn 2 ngày", or "chưa có hạn". Today's tasks show only the time, this week's the weekday too. */
export function dueText(due: number | null, now: number, group?: Group): string {
  if (due === null) return "chưa có hạn";
  const date = group === "today" ? hm(due) : group === "week" ? `${weekday(due)} ${formatVN(due)}` : formatVN(due);
  return `${date} · ${status(due, now)}`;
}

const MAX_LIST_ITEMS = 30;
const MAX_LIST_CHARS = 3800;
const MAX_SHOWN_TITLE = 100;

/** `n` is the task's number in this message; `/t<id>` at the end is a link Telegram lets you tap to open the task's card. */
function line(d: Deadline, now: number, g: Group, n: number): string {
  const meta = [d.due_at === null ? "" : dueText(d.due_at, now, g), d.label ? `<i>${escapeHtml(d.label)}</i>` : "", `/t${d.id}`].filter(Boolean).join(" · ");
  return `${n}. ${d.priority ? "🔥 " : ""}<b>${escapeHtml(shortLabel(d.title, MAX_SHOWN_TITLE))}</b>${d.repeat ? " ↻" : ""}${d.note ? " ✎" : ""}\n   ${meta}`;
}

/** Escaped title, bounded so that a single-item message always fits (rows saved before input limits). */
export const titleHtml = (s: string) => escapeHtml(shortLabel(s, 500));

const fitKw = (base: string, kw?: string) => kw && new TextEncoder().encode(`${base}:${kw}`).length <= 64 ? `${base}:${kw}` : base;

/** Grouped, numbered list; one grid of ✅1 ✅2 … buttons marks a task done. */
export function renderList(
  items: Deadline[], now: number, header = `<b>Việc cần làm</b>${items.length ? ` · ${items.length} việc` : ""}`,
  urgentOnly = false, offset = 0, kw?: string, doneAction = "ld",
): { text: string; keyboard: Keyboard } {
  if (!items.length) return { text: `${header}\n\nKhông có việc nào 🎉`, keyboard: { inline_keyboard: [navRow("list")] } };
  const groups: Record<Group, Deadline[]> = { doing: [], overdue: [], today: [], week: [], later: [], none: [] };
  for (const d of items) groups[groupOf(d, now)].push(d);
  const hidden = urgentOnly ? [...groups.week, ...groups.later, ...groups.none] : [];
  const ordered: { g: Group; d: Deadline }[] = [];
  for (const g of urgentOnly ? GROUP_ORDER.slice(0, 3) : GROUP_ORDER) for (const d of groups[g]) ordered.push({ g, d });
  let text = header + (offset ? ` · từ #${offset + 1}` : "");
  const shown: Deadline[] = [];
  let lastG: Group | null = null;
  for (const { g, d } of ordered.slice(offset)) {
    const head = g === lastG ? "" : `\n\n<b>${GROUP_TITLES[g]}</b>`;
    const add = `${head}\n${line(d, now, g, shown.length + 1)}`;
    if (shown.length >= MAX_LIST_ITEMS || text.length + add.length > MAX_LIST_CHARS) break;
    text += add;
    lastG = g;
    shown.push(d);
  }
  const rest = ordered.length - offset - shown.length;
  if (hidden.length) text += `\n\n➕ <i>${hidden.length} việc khác (tuần này, sau đó, chưa có hạn) · /list</i>`;
  if (rest > 0) text += `\n\n… <i>còn ${rest} việc nữa</i>`;
  const doneCb = (id: number) => doneAction !== "ld" ? `${doneAction}:${id}` : offset || kw ? fitKw(`ld:${id}:${offset}`, kw) : `ld:${id}`;
  const pager = !urgentOnly ? [
    ...(offset > 0 ? [{ text: "◀ Trước", callback_data: fitKw(`nl:${Math.max(0, offset - MAX_LIST_ITEMS)}`, kw) }] : []),
    ...(rest > 0 ? [{ text: "Tiếp ▶", callback_data: fitKw(`nl:${offset + shown.length}`, kw) }] : []),
  ] : [];
  return { text, keyboard: { inline_keyboard: [...grid(shown.map((d, i) => ({ text: `✅${i + 1}`, callback_data: doneCb(d.id) }))), ...(pager.length ? [pager] : []), navRow("list")] } };
}

/** One morning message: urgent tasks, then (if given) today's schedule. */
export function renderSummary(items: Deadline[], now: number, agenda = "") {
  const r = renderList(items, now, items.length ? `<b>Chào buổi sáng!</b> Bạn có ${items.length} việc` : "<b>Chào buổi sáng!</b>", true, 0, undefined, "md");
  return agenda ? { ...r, text: clip(`${r.text}\n\n${agenda}`, 4000) } : r;
}

export const renderWarning = (d: Deadline, now: number): { text: string; keyboard: Keyboard } => ({
  text: `<b>Sắp hết hạn</b>\n\n<b>${titleHtml(d.title)}</b>\n${dueText(d.due_at, now)} · <code>#${d.id}</code>`,
  keyboard: { inline_keyboard: [[
    { text: "✅ Xong", callback_data: `wd:${d.id}` },
    { text: "⏳ Dời 1 ngày", callback_data: `sn:${d.id}` },
  ]] },
});

export const draftLine = (title: string, due: number | null, now: number, priority = 0, repeat: string | null = null) =>
  `${priority ? "🔥 " : ""}<b>${escapeHtml(title)}</b>\n   ${dueText(due, now)}${repeat ? ` · ↻ ${repeatLabel(repeat)}` : ""}`;

export const savedLine = (id: number, title: string, due: number | null) =>
  `✅ Đã lưu <b>${escapeHtml(title)}</b>\n   ${due === null ? "chưa có hạn" : formatVN(due)} · /t${id}`;

// ---- events ----
export const hm = (ms: number) => { const t = new Date(ms + VN_OFFSET); return `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`; };
export const dm = (ms: number) => { const t = new Date(ms + VN_OFFSET); return `${pad(t.getUTCDate())}/${pad(t.getUTCMonth() + 1)}`; };

const allDayText = (o: Occurrence) => {
  const last = (o.end ?? o.start) - 1;
  return last >= o.start + DAY ? `Cả ngày (đến ${dm(last)})` : "Cả ngày";
};

/** Time range part: "18:00–22:00", "18:00", or "Cả ngày". */
export const eventTime = (o: Occurrence) => o.ev.all_day ? allDayText(o) : o.end === null ? hm(o.start) : `${hm(o.start)}–${hm(o.end)}`;

export const eventLine = (o: Occurrence) =>
  `${eventTime(o)} <b>${escapeHtml(o.ev.title)}</b>${o.ev.note ? ` · 📍${escapeHtml(o.ev.note)}` : ""}`;

/** Preview/saved line with date, repeat and id. */
export const eventFull = (o: Occurrence, id?: number) =>
  `${id ? `<code>#${id}</code> ` : ""}📅 ${dayLabel(o.start)} · ${eventLine(o)}${o.ev.rrule ? ` 🔁 ${repeatLabel(o.ev.rrule)}` : ""}`;

const dayLabel = (ms: number) => `${weekday(ms)} ${dm(ms)}`;
const slotText = (s: { start: number; end: number }) => `${hm(s.start)}–${s.end - dayStart(s.end) === 0 ? "24:00" : hm(s.end)}`;

/** One VN day: events, deadlines due that day, then free time from max(day, now). */
export function renderDay(occs: Occurrence[], deadlines: Deadline[], day: number, now: number): string {
  const mine = occs.filter((o) => o.start < day + DAY && busyEnd(o) > day);
  const dls = deadlines.filter((d) => d.due_at !== null && d.due_at >= day && d.due_at < day + DAY).sort((a, b) => a.due_at! - b.due_at!);
  const lines = [`<b>${dayLabel(day)}</b>`];
  for (const o of mine) lines.push(` • <code>#${o.ev.id}</code> ${eventLine(o)}`);
  for (const d of dls) lines.push(` ⏰ ${hm(d.due_at!)} ${escapeHtml(d.title)}`);
  if (day + WINDOW_END_H * HOUR <= now) return lines.join("\n");
  if (!mine.length) lines.push(" ✅ trống cả ngày");
  else {
    const free = freeSlots(mine, Math.max(day, now), day + DAY, 30 * MINUTE);
    lines.push(free.length ? ` ➜ trống: ${free.map(slotText).join(", ")}` : " ➜ kín lịch");
  }
  return lines.join("\n");
}

export function renderWeek(occs: Occurrence[], deadlines: Deadline[], ws: number, now: number): { text: string; keyboard: Keyboard } {
  const days = Array.from({ length: 7 }, (_, i) => ws + i * DAY);
  const text = [`📅 <b>Tuần ${dm(ws)} – ${dm(ws + 6 * DAY)}</b>`, ...days.map((d) => renderDay(occs, deadlines, d, now))].join("\n\n");
  const dels = grid(occs.filter((o) => busyEnd(o) > now).slice(0, 30)
    .map((o) => ({ text: shortLabel(`🗑 ${dayLabel(o.start)} ${o.ev.title}`, 30), callback_data: `ex:${o.ev.id}:${o.start}` })), 2);
  const rows: Keyboard["inline_keyboard"] = [...dels, [{ text: "◀ Tuần trước", callback_data: `wk:${ws - 7 * DAY}` }, { text: "Tuần sau ▶", callback_data: `wk:${ws + 7 * DAY}` }], navRow("week")];
  return { text: clip(text, 4000, "… <i>(lịch dài quá, xem từng ngày bằng /today)</i>"), keyboard: { inline_keyboard: rows } };
}

/** Free slots grouped by day; a slot is marked with the first open deadline due within 3 days after it starts. */
export function renderFree(slots: { start: number; end: number }[], deadlines: Deadline[], minH: number): string {
  return clip(renderFreeRaw(slots, deadlines, minH), 4000, "… <i>(còn nhiều khoảng trống, thử /free với số giờ lớn hơn)</i>");
}
function renderFreeRaw(slots: { start: number; end: number }[], deadlines: Deadline[], minH: number): string {
  if (!slots.length) return `Không còn khoảng trống ≥ ${minH} giờ trong 7 ngày tới 😵`;
  const lines = [`🕒 <b>Khoảng trống ≥ ${minH} giờ (7 ngày tới)</b>`];
  let cur = -1;
  for (const s of slots) {
    const d = dayStart(s.start);
    if (d !== cur) { lines.push(`\n<b>${dayLabel(d)}</b>`); cur = d; }
    const dl = deadlines.filter((x) => x.due_at !== null && x.due_at >= s.start && x.due_at - s.start <= 3 * DAY).sort((a, b) => a.due_at! - b.due_at!)[0];
    const hours = Math.round(((s.end - s.start) / HOUR) * 10) / 10;
    lines.push(` • ${slotText(s)} <i>(${hours}h)</i>${dl ? ` · trước ⏰ ${escapeHtml(dl.title)} ${formatVN(dl.due_at!)}` : ""}`);
  }
  return lines.join("\n");
}

export const leadText = (min: number) =>
  min % 1440 === 0 ? `${min / 1440} ngày` : min % 60 === 0 ? `${min / 60} giờ` : `${min} phút`;

/** Reminder line shown in the draft preview, or "" when the event gets none. */
export const reminderNote = (e: { all_day: number; remind_min: number }, capped?: boolean) =>
  e.all_day || e.remind_min <= 0 ? "" : `   🔔 nhắc trước ${leadText(e.remind_min)}${capped ? " <i>(tối đa 30 ngày)</i>" : ""}`;

export const renderReminder = (o: Occurrence, now: number) =>
  `🔔 <b>${escapeHtml(o.ev.title)}</b> lúc ${hm(o.start)}${dayStart(o.start) === dayStart(now) ? "" : ` ngày ${dm(o.start)}`}${o.ev.note ? `\n📍${escapeHtml(o.ev.note)}` : ""}`;

/** Keeps a message under Telegram's 4096-char limit, cutting at a line break (lines hold balanced tags). */
export function clip(text: string, max = 4000, hint = "… <i>(còn nữa)</i>"): string {
  if (text.length <= max) return text;
  const cut = text.lastIndexOf("\n", max - 40);
  return `${text.slice(0, cut > 0 ? cut : max - 40)}\n${hint}`;
}

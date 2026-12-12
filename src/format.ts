import type { Deadline } from "./db";
import { formatVN, VN_OFFSET, MINUTE, HOUR, DAY } from "./time";
import { busyEnd, dayStart, type Occurrence } from "./events";
import { repeatLabel } from "./repeat";

export type Keyboard = { inline_keyboard: { text: string; callback_data: string }[][] };

export const USAGE = [
  "👋 <b>DEADLINE BOT</b> · ghi lịch, ghi chú & tracking việc theo tuần",
  "",
  "✍️ <b>GHI LỊCH & VIỆC</b>",
  "• Nhắn thẳng, gửi voice hoặc forward (chat riêng) để bot tách lịch hẹn, việc cần làm và ghi chú họp; trong nhóm thêm <code>/dl</code> ở đầu",
  "• <code>/todo Gọi khách | ghi chú</code> · <code>/add 05/12 15:00 Nộp báo cáo</code> · <code>/event Họp team 14h</code>",
  "",
  "📋 <b>THEO DÕI & BÁO CÁO</b>",
  "• <code>/list</code> (việc đang mở) · <code>/find từ khoá</code> (tìm cả việc đã xong) · <code>/week</code> (lịch & task theo tuần) · <code>/today</code> · <code>/report</code> (copy báo cáo công ty)",
  "• Bấm ✅1 ✅2… để xong; bấm <code>/t3</code> để mở chi tiết · <code>/done 3 4</code> · <code>/doing 3</code> · <code>/note 3 …</code> · <code>/editdl 3 …</code> · <code>/del 3</code> · <code>/clear</code>",
  "",
  "🔔 <b>TỰ ĐỘNG</b>: nhắc trước lịch hẹn · nhắc đúng giờ task · 7h tóm tắt sáng · tối Chủ nhật gửi báo cáo tuần",
].join("\n");

type Button = { text: string; callback_data: string };
/** Buttons laid out `perRow` to a row. */
export const grid = (buttons: Button[], perRow = 6): Button[][] => {
  const rows: Button[][] = [];
  for (let i = 0; i < buttons.length; i += perRow) rows.push(buttons.slice(i, i + perRow));
  return rows;
};

export type Screen = "list" | "week" | "today" | "report";
const SCREEN_LABELS: Record<Screen, string> = { list: "Việc", week: "Theo tuần", today: "Hôm nay", report: "Báo cáo" };

/** Buttons to the other three screens. */
export const navRow = (current: Screen) =>
  (["list", "week", "today", "report"] as const).filter((s) => s !== current).map((s) => ({ text: SCREEN_LABELS[s], callback_data: `nv:${s}` }));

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
  return `${n}. <b>${escapeHtml(shortLabel(d.title, MAX_SHOWN_TITLE))}</b>${d.repeat ? " ↻" : ""}${d.note ? " ✎" : ""}\n   ${meta}`;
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

export const renderTaskReminder = (d: Deadline, now: number): { text: string; keyboard: Keyboard } => ({
  text: `🔔 <b>Nhắc việc</b>\n\n<b>${titleHtml(d.title)}</b>\n${dueText(d.due_at, now)} · <code>#${d.id}</code>${d.note ? `\n📝 ${escapeHtml(shortLabel(d.note, 200))}` : ""}`,
  keyboard: { inline_keyboard: [[
    { text: "✅ Xong", callback_data: `wd:${d.id}` },
    { text: "⏰ +1 giờ", callback_data: `sh:${d.id}` },
    { text: "⏳ Dời 1 ngày", callback_data: `sn:${d.id}` },
  ]] },
});

export const draftLine = (title: string, due: number | null, now: number, repeat: string | null = null) =>
  `<b>${escapeHtml(title)}</b>\n   ${dueText(due, now)}${repeat ? ` · ↻ ${repeatLabel(repeat)}` : ""}`;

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

export const dayLabel = (ms: number) => `${weekday(ms)} ${dm(ms)}`;

/** One VN day: events and deadlines due that day. */
export function renderDay(occs: Occurrence[], deadlines: Deadline[], day: number): string {
  const mine = occs.filter((o) => o.start < day + DAY && busyEnd(o) > day);
  const dls = deadlines.filter((d) => d.due_at !== null && d.due_at >= day && d.due_at < day + DAY).sort((a, b) => a.due_at! - b.due_at!);
  const lines = [`<b>${dayLabel(day)}</b>`];
  for (const o of mine) lines.push(` • <code>#${o.ev.id}</code> ${eventLine(o)}`);
  for (const d of dls) lines.push(` ⏰ ${hm(d.due_at!)} ${escapeHtml(d.title)} · /t${d.id}`);
  if (!mine.length && !dls.length) lines.push(" Không có lịch hay hạn nào.");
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

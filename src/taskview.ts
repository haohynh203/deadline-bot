import type { Deadline } from "./db";
import type { Item } from "./gemini";
import { escapeHtml, titleHtml, dueText, draftLine, navRow, shortLabel, clip, hm, dm, weekday, dayLabel, eventLine, type Keyboard } from "./format";
import { repeatLabel } from "./repeat";
import { weekStart, type Occurrence } from "./events";
import { VN_OFFSET, DAY, formatVN } from "./time";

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
  const lines = [`<b>${titleHtml(d.title)}</b>`, `${statusText(d)}${d.done && d.done_at ? ` · ${whenDone(d.done_at, now)}` : ""} · <code>#${d.id}</code>`];
  lines.push(`${d.due_at === null ? "Chưa có hạn" : dueText(d.due_at, now)}`);
  if (d.repeat) lines.push(`↻ ${repeatLabel(d.repeat)}`);
  if (d.label) lines.push(`<i>${escapeHtml(d.label)}</i>`);
  lines.push(d.note ? `\n${escapeHtml(shortLabel(d.note, 1500))}` : `\n<i>Thêm ghi chú: /note ${d.id} nội dung</i>`);

  const rows = [];
  if (d.done) rows.push([btn("↩️ Mở lại", `ro:${d.id}`)]);
  else rows.push([btn("✅ Xong", `dd:${d.id}`), btn(d.doing ? "⏸ Bỏ đang làm" : "▶ Bắt đầu", `st:${d.id}`)]);
  const row2 = [];
  if (!d.done && d.due_at !== null) row2.push(btn("⏳ Dời 1 ngày", `sd:${d.id}`));
  row2.push(btn("📝 Ghi chú", `nt:${d.id}`), btn("🗑 Xoá", `rm:${d.id}`));
  rows.push(row2, [btn("◀ Việc", "nv:list"), btn("🗓 Theo tuần", "nv:week")]);
  return { text: lines.join("\n"), keyboard: { inline_keyboard: rows } };
}

const repeatMark = (i: Item) => (i.repeat ? ` ↻ ${repeatLabel(i.repeat)}` : "");
export const heardLine = (heard?: string) => (heard ? `🎙 <i>Nghe được: “${escapeHtml(shortLabel(heard, 300))}”</i>\n\n` : "");

const draftItem = (i: Item, n: number, off: boolean, now: number) => {
  const title = off ? `<s>${escapeHtml(i.title)}</s>` : `<b>${escapeHtml(i.title)}</b>`;
  const extra = [dueText(i.due, now) + repeatMark(i), i.note ? `✎ ${escapeHtml(shortLabel(i.note, 60))}` : ""].filter(Boolean).join(" · ");
  return `${off ? "☐" : "☑"} ${n}. ${title}\n      ${extra}`;
};

/** Preview of tasks about to be saved. With several tasks, each can be switched off before saving. */
export function renderDraft(items: Item[], skip: number[], pendingId: number, now: number, heard?: string): View {
  if (items.length === 1) {
    return {
      text: `<b>Xem trước</b>\n\n${heardLine(heard)}${draftLine(items[0].title, items[0].due, now, items[0].repeat)}${items[0].note ? `\n   📝 ${escapeHtml(shortLabel(items[0].note, 120))}` : ""}\n\nLưu việc này?`,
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

export function partitionOpenForPeriod(open: Deadline[], from: number, to: number, includeCarry: boolean) {
  const ref = (d: Deadline) => d.due_at ?? d.created_at;
  const inPeriod = open.filter((d) => ref(d) >= from && ref(d) < to);
  const carry = includeCarry ? open.filter((d) => ref(d) < from) : [];
  return { inPeriod, carry };
}

export type WeekTrackData = { ws: number; occs: Occurrence[]; done: Deadline[]; inPeriod: Deadline[]; carry: Deadline[] };

export function renderWeekTracking(w: WeekTrackData, now: number): View {
  const curWs = weekStart(now);
  const openCount = w.inPeriod.length + w.carry.length;
  const parts = [`🗓 <b>Tuần ${dm(w.ws)} – ${dm(w.ws + 6 * DAY)}</b> · ${w.done.length} xong · ${openCount} mở`];
  if (w.occs.length) {
    const rows = w.occs.map((o) => ` • ${dayLabel(o.start)} · <code>#${o.ev.id}</code> ${eventLine(o)}`);
    parts.push(`📅 <b>LỊCH TRONG TUẦN (${w.occs.length})</b>\n${rows.join("\n")}`);
  }
  if (w.done.length) {
    const rows = w.done.map((d) => ` • ${dm(d.done_at ?? d.created_at)} <b>${escapeHtml(shortLabel(d.title, 90))}</b>${d.label ? ` · <i>${escapeHtml(d.label)}</i>` : ""}${d.note ? " ✎" : ""} · /t${d.id}`);
    parts.push(`✅ <b>ĐÃ XONG (${w.done.length})</b>\n${rows.join("\n")}`);
  }
  const openLine = (d: Deadline) => ` • ${d.doing ? "🔵" : "⬜"} <b>${escapeHtml(shortLabel(d.title, 90))}</b>${d.due_at !== null ? ` · ${formatVN(d.due_at)}` : ""}${d.label ? ` · <i>${escapeHtml(d.label)}</i>` : ""}${d.note ? " ✎" : ""} · /t${d.id}`;
  if (w.inPeriod.length) parts.push(`📋 <b>VIỆC TRONG TUẦN (${w.inPeriod.length})</b>\n${w.inPeriod.map(openLine).join("\n")}`);
  if (w.carry.length) parts.push(`📌 <b>TỒN TỪ TRƯỚC (${w.carry.length})</b>\n${w.carry.map(openLine).join("\n")}`);
  if (parts.length === 1) parts.push("Chưa có lịch hay công việc nào trong tuần này.");
  const navWeek = [
    btn("◀ Tuần trước", `wk:${w.ws - 7 * DAY}`),
    ...(w.ws !== curWs ? [btn("Tuần này", `wk:${curWs}`)] : []),
    btn("Tuần sau ▶", `wk:${w.ws + 7 * DAY}`),
  ];
  return {
    text: clip(parts.join("\n\n"), 4000),
    keyboard: { inline_keyboard: [[btn("📋 Copy báo cáo tuần", `rp:${w.ws}`)], navWeek, navRow("week")] },
  };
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

export type ReportData = { from: number; to: number; done: Deadline[]; inPeriod: Deadline[]; carry: Deadline[]; weekly?: boolean; kw?: string };

/** Plain text in one <pre> block (Telegram lets you tap it to copy), ready to paste into a work report. */
export function renderReport(r: ReportData, now: number): View {
  const endMs = now >= r.from && now < r.to ? now : r.to - 1;
  const year = new Date(endMs + VN_OFFSET).getUTCFullYear();
  const notePart = (n: string | null) => (n ? ` — ${escapeHtml(shortLabel(n.replace(/\s+/g, " ").trim(), 60))}` : "");
  const row = (d: Deadline, prefix: string, extra = "") => `- ${prefix}${escapeHtml(shortLabel(d.title, 100))}${extra}${d.label ? ` (${escapeHtml(d.label)})` : ""}${notePart(d.note)}`;
  const out = [`BÁO CÁO CÔNG VIỆC ${dm(r.from)} – ${dm(endMs)}/${year}${r.kw ? ` · ${escapeHtml(r.kw)}` : ""}`, "", r.done.length ? `Đã hoàn thành (${r.done.length}):` : "Chưa có việc nào hoàn thành trong kỳ này."];
  for (const d of r.done) out.push(row(d, `${dm(d.done_at ?? d.created_at)}  `));
  if (r.inPeriod.length) out.push("", `Đang thực hiện (${r.inPeriod.length}):`, ...r.inPeriod.map((d) => row(d, d.doing ? "[Đang làm] " : "", d.due_at !== null ? ` (hạn ${dm(d.due_at)})` : "")));
  if (r.carry.length) out.push("", `Tồn từ trước (${r.carry.length}):`, ...r.carry.map((d) => row(d, d.doing ? "[Đang làm] " : "", d.due_at !== null ? ` (hạn ${dm(d.due_at)})` : "")));
  const curWs = weekStart(now);
  const rows: Keyboard["inline_keyboard"] = [];
  if (r.weekly && !r.kw) {
    rows.push([
      btn("◀ Tuần trước", `rp:${r.from - 7 * DAY}`),
      ...(r.from !== curWs ? [btn("Tuần này", `rp:${curWs}`)] : []),
      btn("Tuần sau ▶", `rp:${r.from + 7 * DAY}`),
    ], [btn("🗓 Xem chi tiết tuần", `wk:${r.from}`)]);
  }
  rows.push(navRow("report"));
  return {
    text: `<b>Báo cáo công việc</b> · chạm vào khung để sao chép\n\n<pre>${clip(out.join("\n"), 3900, "… (còn nữa)")}</pre>`,
    keyboard: { inline_keyboard: rows },
  };
}

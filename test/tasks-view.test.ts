import { it, expect } from "vitest";
import { renderList } from "../src/format";
import { renderDetail, renderDone, renderDraft, renderTrash, renderOverdue, renderEvening, renderWeekly } from "../src/taskview";
import type { Deadline } from "../src/db";
import type { Item } from "../src/gemini";

const H = 3600_000, DAY = 24 * H;
const NOW = Date.UTC(2026, 11, 3, 3, 0); // Thứ Năm 03/12 10:00 VN
const t = (id: number, title: string, o: Partial<Deadline> = {}): Deadline =>
  ({ id, title, created_at: NOW - 5 * DAY, due_at: null, warned: 0, done: 0, doing: 0, note: null, label: null, done_at: null, deleted_at: null, priority: 0, repeat: null, next_id: null, overdue_asked: 0, ...o });
const data = (kb: { inline_keyboard: { callback_data: string }[][] }) => kb.inline_keyboard.map((r) => r.map((b) => b.callback_data));
const pos = (text: string, ...needles: string[]) => needles.map((n) => text.indexOf(n));
const ascending = (a: number[]) => a.every((v, i) => v >= 0 && (i === 0 || v > a[i - 1]));

it("list groups: doing, overdue, today, week, later, no due", () => {
  const { text } = renderList([
    t(1, "dang", { doing: 1, due_at: NOW + 3 * DAY }),
    t(2, "tre", { due_at: NOW - H }),
    t(3, "nay", { due_at: NOW + 5 * H }),
    t(4, "tuan", { due_at: NOW + 3 * DAY }),
    t(5, "sau", { due_at: NOW + 20 * DAY }),
    t(6, "khong-han"),
  ], NOW);
  expect(ascending(pos(text, "ĐANG LÀM", "dang", "QUÁ HẠN", "tre", "HÔM NAY", "nay", "TUẦN NÀY", "tuan", "SAU ĐÓ", "sau", "CHƯA CÓ HẠN", "khong-han"))).toBe(true);
});

it("a task without a due date shows no date, but shows its label and a note marker", () => {
  const { text } = renderList([t(7, "Gọi khách", { label: "họp 03/12", note: "số 0901" })], NOW);
  expect(text).toContain("họp 03/12");
  expect(text).toContain("✎");
  expect(text).not.toMatch(/\d\d\/\d\d \d\d:\d\d/);
});

it("the list has one compact grid of numbered ✅ buttons (6 per row), then navigation", () => {
  const { keyboard } = renderList([t(1, "A"), t(2, "B")], NOW);
  expect(data(keyboard)).toEqual([["ld:1", "ld:2"], ["nv:done", "nv:today", "nv:week"]]);
});

it("empty list says so, and still offers navigation", () => {
  const r = renderList([], NOW);
  expect(r.text).toContain("Không có việc nào");
  expect(data(r.keyboard)).toEqual([["nv:done", "nv:today", "nv:week"]]);
});

it("detail: todo task offers start/done/snooze/delete/back", () => {
  const r = renderDetail(t(3, "Nộp <b>", { due_at: NOW + 2 * DAY, label: "họp 03/12", note: "xem file" }), NOW);
  expect(r.text).toContain("Nộp &lt;b&gt;");
  expect(r.text).toContain("Cần làm");
  expect(r.text).toContain("còn 2 ngày");
  expect(r.text).toContain("xem file");
  expect(data(r.keyboard)).toEqual([["dd:3", "st:3"], ["pr:3", "sd:3", "rm:3"], ["nv:list"]]);
});

it("detail: doing task offers to stop; undated task has no snooze and hints how to add a note", () => {
  const r = renderDetail(t(4, "A", { doing: 1 }), NOW);
  expect(r.text).toContain("Đang làm");
  expect(r.text).toContain("Chưa có hạn");
  expect(r.text).toContain("/note 4");
  expect(r.keyboard.inline_keyboard[0][1].text).toContain("Bỏ");
  expect(data(r.keyboard)).toEqual([["dd:4", "st:4"], ["pr:4", "rm:4"], ["nv:list"]]);
});

it("detail: done task can be reopened, not started", () => {
  const r = renderDetail(t(5, "A", { done: 1, done_at: NOW - H }), NOW);
  expect(r.text).toContain("Đã xong");
  expect(data(r.keyboard)).toEqual([["ro:5"], ["rm:5"], ["nv:list"]]);
});

it("done tab: strikes titles, offers reopen buttons, handles empty", () => {
  const r = renderDone([t(1, "Xong rồi", { done: 1, done_at: NOW - H })], NOW);
  expect(r.text).toContain("<s>Xong rồi</s>");
  expect(data(r.keyboard)).toEqual([["rl:1"], ["nv:list", "nv:today", "nv:week"]]);
  expect(renderDone([], NOW).text).toContain("Chưa có việc nào");
});

it("done tab shows the completion date and time, with the year only when it is not this year", () => {
  const same = renderDone([t(1, "A", { done: 1, done_at: NOW - H })], NOW).text;
  expect(same).toContain("xong T5 03/12 09:00");
  expect(same).not.toContain("hôm nay");
  const earlier = renderDone([t(2, "B", { done: 1, done_at: Date.UTC(2025, 11, 30, 10, 0) })], NOW).text;
  expect(earlier).toContain("xong T3 30/12/2025 17:00");
});

it("done tab: a task finished before the upgrade says so instead of showing a made-up time", () => {
  expect(renderDone([t(2, "Việc cũ", { done: 1, done_at: null })], NOW).text).toContain("không rõ ngày");
});

it("done tab pages: older/newer buttons only where they lead somewhere", () => {
  const one = [t(1, "A", { done: 1, done_at: NOW })];
  expect(data(renderDone(one, NOW, 0, true).keyboard).flat()).toContain("nd:8");
  expect(data(renderDone(one, NOW, 0, true).keyboard).flat()).not.toContain("nd:0");
  const mid = data(renderDone(one, NOW, 8, true).keyboard).flat();
  expect(mid).toContain("nd:0");
  expect(mid).toContain("nd:16");
  const last = data(renderDone(one, NOW, 8, false).keyboard).flat();
  expect(last).toContain("nd:0");
  expect(last).not.toContain("nd:16");
});

const item = (title: string, due: number | null = null, o: Partial<Item> = {}): Item => ({ title, due, note: null, label: null, priority: 0, repeat: null, ...o });

it("draft with one task: plain preview, save/cancel only", () => {
  const r = renderDraft([item("A", NOW + DAY)], [], 9, NOW);
  expect(data(r.keyboard)).toEqual([["ok:9", "dr:9", "no:9"]]);
  expect(r.text).toContain("Xem trước");
});

it("draft with several tasks: numbered toggles, count on the save button, label shown", () => {
  const r = renderDraft([item("A", null, { label: "họp 03/12" }), item("B"), item("C")], [1], 9, NOW);
  expect(r.text).toContain("họp 03/12");
  expect(r.text).toContain("☐");
  expect(r.text).toContain("<s>B</s>");
  expect(data(r.keyboard)).toEqual([["tg:9:0", "tg:9:1", "tg:9:2"], ["ok:9", "dr:9", "no:9"]]);
  expect(r.keyboard.inline_keyboard[1][0].text).toContain("2");
});

it("draft with everything switched off can only be cancelled", () => {
  const r = renderDraft([item("A"), item("B")], [0, 1], 9, NOW);
  expect(data(r.keyboard)).toEqual([["tg:9:0", "tg:9:1"], ["no:9"]]);
});

it("list rows mark priority 🔥 and repeating 🔁", () => {
  const { text } = renderList([t(1, "Gấp", { priority: 1, due_at: NOW + DAY }), t(2, "Báo cáo tuần", { repeat: "weekly:5", due_at: NOW + 2 * DAY })], NOW);
  expect(text).toContain("🔥 <b>Gấp</b>");
  expect(text).toMatch(/<b>Báo cáo tuần<\/b> ↻/);
});

it("detail shows priority and the repeat rule, and the priority button says what it will do", () => {
  const r = renderDetail(t(3, "A", { priority: 1, repeat: "weekly:5", due_at: NOW + DAY }), NOW);
  expect(r.text).toContain("🔥");
  expect(r.text).toContain("T6 hằng tuần");
  expect(r.keyboard.inline_keyboard[1][0].text).toContain("Bỏ ưu tiên");
  expect(renderDetail(t(3, "A"), NOW).keyboard.inline_keyboard[1][0].text).toContain("Ưu tiên");
});

it("trash lists what can still be restored, and says when it is empty", () => {
  const r = renderTrash([t(1, "Lỡ tay", { deleted_at: NOW - H })], NOW);
  expect(r.text).toContain("Lỡ tay");
  expect(r.text).toContain("7 ngày");
  expect(data(r.keyboard)).toEqual([["rt:1"], ["nv:list"]]);
  expect(renderTrash([], NOW).text).toContain("trống");
});

it("overdue question offers done and snooze", () => {
  const r = renderOverdue(t(4, "Nộp", { due_at: NOW - 2 * H }), NOW);
  expect(r.text).toContain("quá hạn");
  expect(r.text).toContain("trễ 2 giờ");
  expect(data(r.keyboard)).toEqual([["wd:4", "sn:4"]]);
});

it("evening summary: done today, overdue with a move-to-tomorrow button, tomorrow's tasks; nothing to say → null", () => {
  const r = renderEvening({ done: [t(1, "Xong A", { done: 1 })], overdue: [t(2, "Trễ B", { due_at: NOW - DAY })], tomorrow: [t(3, "Mai C", { due_at: NOW + DAY })] }, NOW)!;
  expect(r.text).toContain("Xong A");
  expect(r.text).toContain("Trễ B");
  expect(r.text).toContain("Mai C");
  expect(data(r.keyboard!)).toEqual([["od:0"]]);
  const quiet = renderEvening({ done: [t(1, "Xong A", { done: 1 })], overdue: [], tomorrow: [] }, NOW)!;
  expect(quiet.keyboard).toBeUndefined();
  expect(renderEvening({ done: [], overdue: [], tomorrow: [] }, NOW)).toBeNull();
});

it("weekly stats: counts, on-time ratio only among tasks that had a due date", () => {
  const done = [
    t(1, "đúng hạn", { done: 1, due_at: NOW, done_at: NOW - H }),
    t(2, "trễ", { done: 1, due_at: NOW - DAY, done_at: NOW }),
    t(3, "không hạn", { done: 1, done_at: NOW }),
  ];
  const r = renderWeekly({ from: NOW - 6 * DAY, to: NOW, done, created: 5, overdue: 2, open: 7 }, NOW)!;
  expect(r.text).toContain("Xong: 3");
  expect(r.text).toContain("1/2");
  expect(r.text).toContain("Thêm mới: 5");
  expect(r.text).toContain("Quá hạn: 2");
  expect(renderWeekly({ from: NOW, to: NOW, done: [], created: 0, overdue: 0, open: 0 }, NOW)).toBeNull();
});

it("draft shows 🔥, 🔁 and what the voice note said", () => {
  const r = renderDraft([item("A", NOW + DAY, { priority: 1, repeat: "daily" }), item("B")], [], 9, NOW, "mai gọi khách");
  expect(r.text).toContain("🔥");
  expect(r.text).toContain("↻");
  expect(r.text).toContain("Nghe được");
  expect(r.text).toContain("mai gọi khách");
});

it("list is numbered in display order, links each task with a tappable /t<id>, and wraps the buttons 6 to a row", () => {
  const items = Array.from({ length: 8 }, (_, i) => t(i + 10, `Việc ${i + 1}`, { due_at: NOW + (i + 1) * DAY }));
  const { text, keyboard } = renderList(items, NOW);
  expect(text).toMatch(/1\. <b>Việc 1<\/b>/);
  expect(text).toMatch(/8\. <b>Việc 8<\/b>/);
  expect(text).toContain(" /t10");
  expect(text).not.toContain("<code>#");
  expect(keyboard.inline_keyboard.map((r) => r.length)).toEqual([6, 2, 3]);
  expect(keyboard.inline_keyboard[1].map((b) => b.text)).toEqual(["✅7", "✅8"]);
  expect(keyboard.inline_keyboard[1].map((b) => b.callback_data)).toEqual(["ld:16", "ld:17"]);
});

it("the number on a button is the task's number in the text, even across groups", () => {
  const { text, keyboard } = renderList([t(5, "tre", { due_at: NOW - H }), t(6, "dang", { doing: 1 }), t(7, "khong")], NOW);
  // display order: doing, overdue, no-due
  expect(text.indexOf("1. <b>dang")).toBeGreaterThan(-1);
  expect(text.indexOf("2. <b>tre")).toBeGreaterThan(-1);
  expect(text.indexOf("3. <b>khong")).toBeGreaterThan(-1);
  expect(keyboard.inline_keyboard[0].map((b) => b.callback_data)).toEqual(["ld:6", "ld:5", "ld:7"]);
});

it("done tab and trash use the same numbered grid, and only the done tab links to the card", () => {
  const done = renderDone([t(1, "A", { done: 1, done_at: NOW }), t(2, "B", { done: 1, done_at: NOW })], NOW);
  expect(done.keyboard.inline_keyboard[0].map((b) => b.text)).toEqual(["↩️1", "↩️2"]);
  expect(done.text).toContain("1. <s>A</s>");
  expect(done.text).toContain("/t1");
  const trash = renderTrash([t(3, "C", { deleted_at: NOW }), t(4, "D", { deleted_at: NOW })], NOW);
  expect(trash.keyboard.inline_keyboard[0].map((b) => b.text)).toEqual(["↩️1", "↩️2"]);
  expect(trash.keyboard.inline_keyboard[0].map((b) => b.callback_data)).toEqual(["rt:3", "rt:4"]);
  expect(trash.text).not.toContain("/t3"); // a deleted task has no card to open
});

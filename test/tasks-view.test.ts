import { it, expect } from "vitest";
import { renderList, renderTaskReminder } from "../src/format";
import { renderDetail, renderDraft, renderWeekTracking, renderReport, partitionOpenForPeriod } from "../src/taskview";
import { weekStart } from "../src/events";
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
  expect(data(keyboard)).toEqual([["ld:1", "ld:2"], ["nv:week", "nv:today", "nv:report"]]);
});

it("empty list says so, and still offers navigation", () => {
  const r = renderList([], NOW);
  expect(r.text).toContain("Không có việc nào");
  expect(data(r.keyboard)).toEqual([["nv:week", "nv:today", "nv:report"]]);
});

it("detail: todo task offers start/done/snooze/delete/back", () => {
  const r = renderDetail(t(3, "Nộp <b>", { due_at: NOW + 2 * DAY, label: "họp 03/12", note: "xem file" }), NOW);
  expect(r.text).toContain("Nộp &lt;b&gt;");
  expect(r.text).toContain("Cần làm");
  expect(r.text).toContain("còn 2 ngày");
  expect(r.text).toContain("xem file");
  expect(data(r.keyboard)).toEqual([["dd:3", "st:3"], ["sd:3", "nt:3", "rm:3"], ["nv:list", "nv:week"]]);
});

it("detail: doing task offers to stop; undated task has no snooze and hints how to add a note", () => {
  const r = renderDetail(t(4, "A", { doing: 1 }), NOW);
  expect(r.text).toContain("Đang làm");
  expect(r.text).toContain("Chưa có hạn");
  expect(r.text).toContain("/note 4");
  expect(r.keyboard.inline_keyboard[0][1].text).toContain("Bỏ");
  expect(data(r.keyboard)).toEqual([["dd:4", "st:4"], ["nt:4", "rm:4"], ["nv:list", "nv:week"]]);
});

it("detail: done task can be reopened, not started", () => {
  const r = renderDetail(t(5, "A", { done: 1, done_at: NOW - H }), NOW);
  expect(r.text).toContain("Đã xong");
  expect(data(r.keyboard)).toEqual([["ro:5"], ["nt:5", "rm:5"], ["nv:list", "nv:week"]]);
});

const item = (title: string, due: number | null = null, o: Partial<Item> = {}): Item => ({ title, due, note: null, label: null, repeat: null, ...o });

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

it("list rows mark repeating ↻", () => {
  const { text } = renderList([t(2, "Báo cáo tuần", { repeat: "weekly:5", due_at: NOW + 2 * DAY })], NOW);
  expect(text).toMatch(/<b>Báo cáo tuần<\/b> ↻/);
});

it("detail shows the repeat rule", () => {
  const r = renderDetail(t(3, "A", { repeat: "weekly:5", due_at: NOW + DAY }), NOW);
  expect(r.text).toContain("T6 hằng tuần");
});

it("task reminder includes note and done/snooze buttons", () => {
  const r = renderTaskReminder(t(4, "Nộp", { due_at: NOW, note: "gửi sếp" }), NOW);
  expect(r.text).toContain("Nhắc việc");
  expect(r.text).toContain("gửi sếp");
  expect(data(r.keyboard)).toEqual([["wd:4", "sh:4", "sn:4"]]);
});

it("partitionOpenForPeriod separates current week and carry-over", () => {
  const ws = weekStart(NOW);
  const { inPeriod, carry } = partitionOpenForPeriod([
    t(1, "tồn", { created_at: ws - DAY, due_at: null }),
    t(2, "tuần này", { created_at: ws + DAY, due_at: null }),
    t(3, "tuần sau", { due_at: ws + 8 * DAY }),
  ], ws, ws + 7 * DAY, true);
  expect(inPeriod.map((d) => d.id)).toEqual([2]);
  expect(carry.map((d) => d.id)).toEqual([1]);
});

it("renderWeekTracking & renderReport show weekly summary, notes, and navigation", () => {
  const ws = weekStart(NOW);
  const w = renderWeekTracking({ ws, occs: [], done: [t(1, "Xong", { done: 1, done_at: NOW - H })], inPeriod: [t(2, "Mở", { note: "chi tiết" })], carry: [] }, NOW);
  expect(w.text).toContain("ĐÃ XONG (1)");
  expect(w.text).toContain("VIỆC TRONG TUẦN (1)");
  expect(data(w.keyboard)[0]).toEqual([`rp:${ws}`]);
  const r = renderReport({ from: ws, to: ws + 7 * DAY, done: [t(1, "Xong", { done: 1, done_at: NOW - H, note: "ghi chú A" })], inPeriod: [], carry: [], weekly: true }, NOW);
  expect(r.text).toContain("ghi chú A");
  expect(data(r.keyboard!)[0]).toContain(`rp:${ws - 7 * DAY}`);
  expect(data(r.keyboard!)[1]).toEqual([`wk:${ws}`]);
});

it("draft shows ↻ and what the voice note said", () => {
  const r = renderDraft([item("A", NOW + DAY, { repeat: "daily" }), item("B")], [], 9, NOW, "mai gọi khách");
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

it("renderWeekTracking links each task with /t<id>", () => {
  const ws = weekStart(NOW);
  const w = renderWeekTracking({ ws, occs: [], done: [t(1, "A", { done: 1, done_at: NOW })], inPeriod: [t(2, "B", { due_at: NOW + DAY })], carry: [] }, NOW);
  expect(w.text).toContain("/t1");
  expect(w.text).toContain("/t2");
});

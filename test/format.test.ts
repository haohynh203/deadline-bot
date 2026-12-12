import { it, expect } from "vitest";
import { renderList, escapeHtml, shortLabel } from "../src/format";
import type { Deadline } from "../src/db";

const NOW = Date.UTC(2026, 10, 25, 0, 0); // 25/11 07:00 VN (Thứ Tư)
const H = 3600_000;
const d = (id: number, title: string, due: number): Deadline => ({ id, title, created_at: NOW - 100 * H, due_at: due, warned: 0, done: 0, doing: 0, note: null, label: null, done_at: null, deleted_at: null, priority: 0, repeat: null, next_id: null, overdue_asked: 0 });

it("groups into overdue / today / week / later", () => {
  const { text, keyboard } = renderList([
    d(3, "Lab", NOW - H), d(2, "Họp", NOW + 13 * H), d(5, "Thi", NOW + 3 * 24 * H), d(6, "Đồ án", NOW + 20 * 24 * H),
  ], NOW);
  const order = ["QUÁ HẠN", "Lab", "HÔM NAY", "Họp", "TUẦN NÀY", "Thi", "SAU ĐÓ", "Đồ án"].map((s) => text.indexOf(s));
  expect(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1]))).toBe(true);
  expect(text).toContain("còn 13 giờ");
  expect(text).toContain("T7 28/11"); // weekday shown in week group
  expect(keyboard!.inline_keyboard.map((r) => r.map((b) => b.callback_data))).toEqual([["ld:3", "ld:2", "ld:5", "ld:6"], ["nv:week", "nv:today", "nv:report"]]);
  expect(keyboard!.inline_keyboard[0].map((b) => b.text)).toEqual(["✅1", "✅2", "✅3", "✅4"]);
  expect(text).toContain("1. <b>Lab</b>\n   25/11 06:00 · trễ 1 giờ · /t3");
});

it("empty list still has navigation", () => {
  const r = renderList([], NOW);
  expect(r.text).toContain("Không có việc nào 🎉");
  expect(r.keyboard!.inline_keyboard.flat().map((b) => b.callback_data)).toEqual(["nv:week", "nv:today", "nv:report"]);
});

it("escapes HTML in titles", () => {
  expect(escapeHtml("<b>&")).toBe("&lt;b&gt;&amp;");
  expect(renderList([d(1, "<script>", NOW + H)], NOW).text).toContain("&lt;script&gt;");
});

const shownIds = (text: string) => [...text.matchAll(/ \/t(\d+)(?=\n|$)/g)].map((m) => m[1]);

it("long list stays under limit and only buttons shown items", () => {
  const items = Array.from({ length: 80 }, (_, i) => d(i + 1, "Nộp báo cáo môn học số " + i, NOW + (i + 1) * 24 * H));
  const r = renderList(items, NOW);
  expect(r.text.length).toBeLessThan(4096);
  expect(r.text).toMatch(/còn \d+ việc nữa/);
  const ids = r.keyboard!.inline_keyboard.flat().map((b) => b.callback_data).filter((x) => x.startsWith("ld:")).map((x) => x.slice(3));
  expect(ids).toEqual(shownIds(r.text));
});

it("huge titles that need escaping never break tags or the limit", () => {
  const r = renderList(Array.from({ length: 30 }, (_, i) => d(i + 1, "<&".repeat(250), NOW + H)), NOW);
  expect(r.text.length).toBeLessThan(4096);
  expect(r.text.split("<b>").length).toBe(r.text.split("</b>").length);
});

it("shortLabel never splits an emoji", () => {
  const s = shortLabel("a".repeat(29) + "🎉🎉");
  expect(s).not.toMatch(/\p{Surrogate}/u);
  expect(Array.from(s)).toHaveLength(30);
});

import { it, expect, beforeEach, afterEach, vi } from "vitest";
import worker from "../src/index";
import { runCron } from "../src/cron";
import * as db from "../src/db";
import { makeEnv, mockFetch, msg, req } from "./helpers";
import { vnToUtc } from "../src/time";
import type { Env } from "../src/env";

const t = (d: number, mo: number, h = 0, mi = 0) => vnToUtc(2026, mo, d, h, mi)!;
const NOW = t(25, 11, 7); // Wed 25/11 07:00 VN
let env: Env; let tg: { method: string; body: any }[];
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); env = makeEnv(); tg = mockFetch().tg; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const sent = () => tg.filter((c) => c.method === "sendMessage");
const last = () => sent().at(-1)!.body;
const send = (text: string) => worker.fetch(req(msg(text)), env);
const cb = (data: string) => worker.fetch(req({ update_id: 2, callback_query: { id: "q", data, message: { message_id: 9, chat: { id: 42 } } } }), env);
const ev: db.NewEvent = { title: "Đi chơi", note: null, start_at: t(29, 11, 18), end_at: t(29, 11, 22), all_day: 0, rrule: null, until_at: null, remind_min: 30 };

it("/week lists event on Sunday 29/11 and a deadline", async () => {
  await db.addEvent(env.DB, ev, NOW);
  await db.addDeadline(env.DB, "Nộp báo cáo", NOW, t(27, 11, 17));
  await send("/week");
  const m = last();
  expect(m.text).toContain("23/11 – 29/11");
  expect(m.text).toMatch(/CN 29\/11[\s\S]*18:00–22:00 <b>Đi chơi<\/b>[\s\S]*trống: 08:00–18:00/);
  expect(m.text).toMatch(/T6 27\/11[\s\S]*⏰ 17:00 Nộp báo cáo/);
  const data = m.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data);
  expect(data).toContain(`ex:1:${t(29, 11, 18)}`);
  expect(data).toContain(`wk:${t(30, 11)}`);
});

it("wk: navigates to next week in place", async () => {
  await cb(`wk:${t(30, 11)}`);
  const e = tg.find((c) => c.method === "editMessageText")!.body;
  expect(e.text).toContain("30/11 – 06/12");
});

it("ex from /week then re-render hides occurrence", async () => {
  const id = await db.addEvent(env.DB, { ...ev, start_at: t(26, 11, 9), end_at: t(26, 11, 10), rrule: "daily" }, NOW);
  await cb(`ex:${id}:${t(27, 11, 9)}`);
  await send("/week");
  expect(last().text).toMatch(/T5 26\/11[\s\S]*09:00–10:00/);
  expect(last().text).toMatch(/T6 27\/11<\/b>\n ✅ trống cả ngày/);
});

it("/today empty → trống cả ngày (from now)", async () => {
  await send("/today");
  expect(last().text).toContain("✅ trống cả ngày");
});

it("/free 2 excludes a 1h gap; /free abc → usage", async () => {
  vi.setSystemTime(t(29, 11, 8));
  await db.addEvent(env.DB, { ...ev, start_at: t(29, 11, 8), end_at: t(29, 11, 17) }, NOW);
  await db.addEvent(env.DB, { ...ev, start_at: t(29, 11, 18), end_at: t(29, 11, 22) }, NOW);
  await send("/free 2");
  expect(last().text).not.toContain("17:00–18:00");
  expect(last().text).toContain("30/11");
  await send("/free abc");
  expect(last().text).toContain("/free");
});

it("free slot before deadline is annotated", async () => {
  await db.addDeadline(env.DB, "Nộp báo cáo", NOW, t(25, 11, 23, 59));
  await send("/free");
  expect(last().text).toContain("trước ⏰ Nộp báo cáo");
});

it("cron: reminder at start-30min, idempotent; none for all-day", async () => {
  await db.addEvent(env.DB, ev, NOW);
  await db.addEvent(env.DB, { ...ev, title: "Cả ngày", start_at: t(29, 11), end_at: t(30, 11), all_day: 1 }, NOW);
  await runCron(env, t(29, 11, 17, 29));
  expect(sent()).toHaveLength(0);
  await runCron(env, t(29, 11, 17, 30));
  await runCron(env, t(29, 11, 17, 31));
  expect(sent()).toHaveLength(1);
  expect(sent()[0].body.text).toContain("🔔 <b>Đi chơi</b> lúc 18:00");
});

it("07:00 summary contains today's events", async () => {
  await db.addEvent(env.DB, { ...ev, start_at: t(25, 11, 9), end_at: null }, NOW);
  await runCron(env, NOW);
  expect(sent().map((c) => c.body.text).join("\n")).toContain("09:00 <b>Đi chơi</b>");
});

it("fix: in-progress recurring occurrence is busy for /free", async () => {
  vi.setSystemTime(t(26, 11, 14));
  await db.addEvent(env.DB, { ...ev, start_at: t(25, 11, 13), end_at: t(25, 11, 17), rrule: "daily" }, NOW);
  await send("/free");
  expect(last().text).not.toContain("14:00–");
  expect(last().text).toContain("17:00–22:00");
});

it("fix: failed reminder is retried next minute", async () => {
  await db.addEvent(env.DB, ev, NOW);
  const okFetch = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn(async () => new Response("err", { status: 502 })));
  await runCron(env, t(29, 11, 17, 30));
  vi.stubGlobal("fetch", okFetch);
  await runCron(env, t(29, 11, 17, 31));
  expect(sent().filter((c) => c.body.text.includes("🔔"))).toHaveLength(1);
});

it("fix: 07:00 summary with many events stays under 4096; long /week clipped under 4096", async () => {
  for (let i = 0; i < 60; i++) await db.addEvent(env.DB, { ...ev, title: "Sự kiện rất dài ".repeat(5) + i, start_at: t(26, 11, 9), end_at: t(26, 11, 10) }, NOW);
  await runCron(env, NOW);
  expect(sent().length).toBeGreaterThanOrEqual(1);
  for (const c of sent()) expect(c.body.text.length).toBeLessThan(4096);
  await send("/week");
  expect(last().text.length).toBeLessThan(4096);
});

it("fix: /delevent on series offers next occurrence only", async () => {
  const id = await db.addEvent(env.DB, { ...ev, start_at: t(24, 11, 9), end_at: null, rrule: "daily" }, NOW);
  await send(`/delevent ${id}`);
  const data = last().reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data);
  expect(data).toContain(`ex:${id}:${t(25, 11, 9)}`);
});

it("day lines show event id", async () => {
  const id = await db.addEvent(env.DB, ev, NOW);
  await send("/week");
  expect(last().text).toContain(`<code>#${id}</code> 18:00–22:00`);
});

it("one-week reminder is sent on time, once, with the date", async () => {
  await db.addEvent(env.DB, { ...ev, start_at: t(10, 12, 18), end_at: null, remind_min: 10080 }, NOW);
  await runCron(env, t(3, 12, 18));
  await runCron(env, t(3, 12, 18, 1));
  const r = sent().filter((c) => c.body.text.includes("🔔"));
  expect(r).toHaveLength(1);
  expect(r[0].body.text).toContain("10/12");
});

it("/today after 22:00 VN does not say kín lịch", async () => {
  await db.addEvent(env.DB, { ...ev, start_at: t(25, 11, 9), end_at: t(25, 11, 10) }, NOW);
  vi.setSystemTime(t(25, 11, 22, 30));
  await send("/today");
  expect(last().text).not.toContain("kín lịch");
});

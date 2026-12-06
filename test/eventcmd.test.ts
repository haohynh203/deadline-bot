import { it, expect, beforeEach, afterEach, vi } from "vitest";
import worker from "../src/index";
import { extractEvent } from "../src/gemini";
import * as db from "../src/db";
import { makeEnv, mockFetch, msg, req } from "./helpers";
import { vnToUtc } from "../src/time";
import type { Env } from "../src/env";

const NOW = Date.UTC(2026, 10, 25, 0, 0);
const t = (d: number, mo: number, h = 0, mi = 0) => vnToUtc(2026, mo, d, h, mi)!;
let env: Env; let reply: unknown; let tg: { method: string; body: any }[];
const gem = (obj: unknown) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] });
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); env = makeEnv(); tg = mockFetch(() => reply).tg; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const sent = () => tg.filter((c) => c.method === "sendMessage");
const edits = () => tg.filter((c) => c.method === "editMessageText");
const cb = (data: string) => worker.fetch(req({ update_id: 2, callback_query: { id: "q", data, message: { message_id: 9, chat: { id: 42 } } } }), env);
const send = (text: string) => worker.fetch(req(msg(text)), env);
const outing = { title: "Đi chơi", start: "2026-11-29T18:00:00+07:00", end: null, all_day: false, repeat: null, until: null, note: "quán X", remind_min: null };
const base: db.NewEvent = { title: "Học", note: null, start_at: t(29, 11, 17), end_at: t(29, 11, 19), all_day: 0, rrule: null, until_at: null, remind_min: 30 };

it("extractEvent parses timed event with null end", async () => {
  reply = gem({ events: [outing] });
  const r: any = await extractEvent(env, "x", NOW);
  expect(r.events[0]).toMatchObject({ title: "Đi chơi", start_at: t(29, 11, 18), end_at: null, all_day: 0, remind_min: 30, note: "quán X" });
});

it("extractEvent all-day", async () => {
  reply = gem({ events: [{ ...outing, start: "2026-11-29T00:00:00+07:00", all_day: true }] });
  const r: any = await extractEvent(env, "x", NOW);
  expect(r.events[0]).toMatchObject({ all_day: 1, start_at: t(29, 11), end_at: t(30, 11) });
});

it("/event shows a preview (Lưu / Sửa / Huỷ), saves on eo and then offers Sửa", async () => {
  reply = gem({ events: [outing] });
  await send("/event đi chơi 29/11 18h ở quán X");
  const m = sent()[0].body;
  expect(m.text).toContain("Xem trước");
  expect(m.text).toContain("Đi chơi");
  expect(m.text).toContain("18:00");
  expect(m.reply_markup.inline_keyboard[0].map((b: any) => b.callback_data)).toEqual(["eo:1", "dr:1", "en:1"]);
  expect(await db.getEvent(env.DB, 1)).toBeNull();
  await cb("eo:1");
  expect(edits().at(-1)!.body.reply_markup.inline_keyboard[0][0].callback_data).toBe("ed:e:1");
  expect((await db.eventsInRange(env.DB, t(29, 11), t(30, 11))).map((e) => e.title)).toEqual(["Đi chơi"]);
});

it("en cancels; eo on a deadline draft is refused", async () => {
  const eid = await db.addPending(env.DB, { kind: "event", events: [base] }, NOW);
  await cb(`en:${eid}`);
  expect(await db.getEvent(env.DB, 1)).toBeNull();
  const pid = await db.addPending(env.DB, [{ title: "dl", due: 1 }], NOW);
  await cb(`eo:${pid}`);
  expect(await db.getEvent(env.DB, 1)).toBeNull();
});

it("/event warns overlap", async () => {
  await db.addEvent(env.DB, base, NOW);
  reply = gem({ events: [outing] });
  await send("/event đi chơi");
  expect(sent()[0].body.text).toContain("trùng với");
  expect(sent()[0].body.text).toContain("Học");
});

it("/event ask and busy", async () => {
  reply = gem({ events: [], ask: "Ngày nào?" });
  await send("/event đi chơi");
  expect(sent()[0].body.text).toBe("Ngày nào?");
});

it("/edit updates title", async () => {
  const id = await db.addEvent(env.DB, base, NOW);
  reply = gem({ events: [{ ...outing, title: "Học bù" }] });
  await send(`/edit ${id} học bù 29/11 18h`);
  expect((await db.getEvent(env.DB, id))!.title).toBe("Học bù");
  await send("/edit 99 x");
  expect(sent().at(-1)!.body.text).toContain("Không tìm thấy");
});

it("exception hides one occurrence (ex callback)", async () => {
  const id = await db.addEvent(env.DB, { ...base, rrule: "daily" }, NOW);
  await cb(`ex:${id}:${t(30, 11, 17)}`);
  expect(await db.exceptionKeys(env.DB)).toEqual(new Set([`${id}:${t(30, 11, 17)}`]));
  expect(await db.getEvent(env.DB, id)).not.toBeNull();
});

it("/delevent one-off removes; series asks then es deletes", async () => {
  const a = await db.addEvent(env.DB, base, NOW);
  await send(`/delevent ${a}`);
  expect(await db.getEvent(env.DB, a)).toBeNull();
  const b = await db.addEvent(env.DB, { ...base, rrule: "daily" }, NOW);
  await send(`/delevent ${b}`);
  expect(sent().at(-1)!.body.reply_markup.inline_keyboard[0].map((x: any) => x.callback_data)).toContain(`es:${b}`);
  await cb(`es:${b}`);
  expect(await db.getEvent(env.DB, b)).toBeNull();
});

const trip = { title: "Du lịch", start: "2026-12-01T00:00:00+07:00", end: "2026-12-03T00:00:00+07:00", all_day: true };

it("multi-day all-day event keeps its last day", async () => {
  reply = gem({ events: [trip] });
  expect(((await extractEvent(env, "x", NOW)) as any).events[0].end_at).toBe(t(4, 12));
  await send("/event du lịch");
  expect(sent().at(-1)!.body.text).toContain("đến 03/12");
});

it("all-day with missing or earlier end is one day", async () => {
  for (const end of [null, "2026-11-20T00:00:00+07:00"]) {
    reply = gem({ events: [{ ...trip, end }] });
    expect(((await extractEvent(env, "x", NOW)) as any).events[0].end_at).toBe(t(2, 12));
  }
});

it("reminder is capped at 30 days and the preview says so", async () => {
  reply = gem({ events: [{ ...outing, remind_min: 100000 }] });
  expect(((await extractEvent(env, "x", NOW)) as any).events[0].remind_min).toBe(43200);
  await send("/event x");
  expect(sent().at(-1)!.body.text).toContain("tối đa 30 ngày");
});

it("preview shows the reminder lead time", async () => {
  reply = gem({ events: [outing] });
  await send("/event x");
  expect(sent().at(-1)!.body.text).toContain("🔔 nhắc trước 30 phút");
});

const plain = (text: string) => worker.fetch(req({ update_id: 1, message: { message_id: 5, chat: { id: 42, type: "private" }, text } }), env);

it("plain text about an appointment gets a calendar preview, no /event needed", async () => {
  reply = gem({ items: [{ title: "Đi chơi", due: "2026-11-29T18:00:00+07:00", event: true }], events: [outing] });
  await plain("tối 29/11 đi chơi ở quán X");
  expect(sent().at(-1)!.body.reply_markup.inline_keyboard[0][0].callback_data).toBe("eo:1");
  await cb("eo:1");
  expect(await db.getEvent(env.DB, 1)).toMatchObject({ title: "Đi chơi" });
});

it("plain text with a mix of tasks and appointments is saved as tasks", async () => {
  reply = gem({ items: [{ title: "Đi chơi", due: null, event: true }, { title: "Nộp báo cáo", due: null, event: false }], events: [outing] });
  await plain("mai đi chơi, nhớ nộp báo cáo");
  expect(sent().at(-1)!.body.reply_markup.inline_keyboard[0][0].callback_data).toBe("tg:1:0");
});

it("if the calendar extraction fails, the text is still saved as a task", async () => {
  reply = gem({ items: [{ title: "Đi chơi", due: null, event: true }] }); // no "events" in the reply
  await plain("đi chơi");
  expect(sent().at(-1)!.body.text).toContain("Đi chơi");
  expect(sent().at(-1)!.body.reply_markup.inline_keyboard[0][0].callback_data).toBe("ok:1");
});

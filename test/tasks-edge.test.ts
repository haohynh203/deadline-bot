import { it, expect, beforeEach, afterEach, vi } from "vitest";
import worker from "../src/index";
import { runCron } from "../src/cron";
import * as db from "../src/db";
import { makeEnv, mockFetch, msg, req } from "./helpers";
import type { Env } from "../src/env";

const H = 3600_000, DAY = 24 * H;
const SEVEN = Date.UTC(2026, 11, 3, 0, 0); // 07:00 VN, Thứ Năm 03/12
let env: Env, tg: { method: string; body: any }[], reply: unknown;
const gem = (obj: unknown) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] });
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(SEVEN); env = makeEnv(); reply = gem({}); tg = mockFetch(() => reply).tg; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const send = (text: string) => worker.fetch(req(msg(text)), env);
const sent = () => tg.filter((c) => c.method === "sendMessage").map((c) => c.body);

it("morning summary counts tasks without a due date in one line, and they are never warned", async () => {
  await db.addDeadline(env.DB, "Gọi khách", SEVEN - 30 * DAY, null);
  await runCron(env, SEVEN);
  const texts = sent().map((b) => b.text as string);
  expect(texts.some((t) => t.startsWith("<b>Chào buổi sáng") && t.includes("1 việc khác"))).toBe(true);
  expect(texts.some((t) => t.includes("Sắp hết hạn"))).toBe(false);
});

it("/today and /week cope with tasks that have no due date", async () => {
  await db.addDeadline(env.DB, "Gọi khách", SEVEN, null);
  await db.addDeadline(env.DB, "Nộp", SEVEN, SEVEN + 6 * H);
  await send("/today"); await send("/week"); await send("/free 1");
  const texts = sent().map((b) => b.text as string);
  expect(texts).toHaveLength(3);
  expect(texts[0]).toContain("Nộp");
});

it("/editdl gives an undated task its first due date, and the 80% clock starts then", async () => {
  await db.addDeadline(env.DB, "Gọi khách", SEVEN - 9 * DAY, null);
  reply = gem({ title: "Gọi khách", due: "2026-12-05T17:00:00+07:00", ask: null });
  await send("/editdl 1 hạn thứ 7 5h chiều");
  const r = (await db.getById(env.DB, 1))!;
  expect(r.due_at).toBe(Date.UTC(2026, 11, 5, 10, 0));
  expect(r.created_at).toBe(SEVEN); // measured from now, not from 9 days ago
  expect(r.warned).toBe(0);
});

it("a draft saved by the previous version (bare array) can still be confirmed", async () => {
  const id = await db.addPending(env.DB, [{ title: "Cũ", due: SEVEN + DAY }], SEVEN);
  await worker.fetch(req({ update_id: 2, callback_query: { id: "q", data: `ok:${id}`, message: { message_id: 9, chat: { id: 42 } } } }), env);
  expect(await db.getById(env.DB, 1)).toMatchObject({ title: "Cũ", due_at: SEVEN + DAY, label: null });
});

it("/list keyword is escaped in the header", async () => {
  await send("/list <b>&");
  expect(sent()[0].text).toContain("&lt;b&gt;&amp;");
});

it("a task finished before the upgrade (no done_at) still shows in the done tab", async () => {
  const id = await db.addDeadline(env.DB, "Rất cũ", SEVEN - 30 * DAY, null);
  await env.DB.prepare("UPDATE deadlines SET done = 1 WHERE id = ?").bind(id).run();
  await send("/done");
  expect(sent()[0].text).toContain("Rất cũ");
  expect(sent()[0].text).toContain("không rõ ngày");
});

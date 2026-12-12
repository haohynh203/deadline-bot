import { it, expect, beforeEach, afterEach, vi } from "vitest";
import worker from "../src/index";
import { runCron } from "../src/cron";
import { addDeadline } from "../src/db";
import { makeEnv, mockFetch, msg, req } from "./helpers";
import type { Env } from "../src/env";

const NOW = Date.UTC(2026, 10, 25, 0, 0);
const H = 3600_000, DAY = 24 * H;
let env: Env, tg: { method: string; body: any }[];
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); env = makeEnv(); tg = mockFetch().tg; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const cb = (data: string) => worker.fetch(req({ update_id: 2, callback_query: { id: "q", data, message: { message_id: 9, chat: { id: 42 } } } }), env);
const row = async (id: number) => (await env.DB.prepare("SELECT * FROM deadlines WHERE id=?").bind(id).first()) as any;
const buttons = (c: { body: any }) => c.body.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data);

it("messages use HTML parse mode", async () => {
  await worker.fetch(req(msg("/list")), env);
  expect(tg[0].body.parse_mode).toBe("HTML");
});

it("/list has done buttons; tapping one marks done and refreshes the same message", async () => {
  await addDeadline(env.DB, "A", NOW, NOW + DAY);
  await addDeadline(env.DB, "B", NOW, NOW + 2 * DAY);
  await worker.fetch(req(msg("/list")), env);
  expect(buttons(tg[0])).toEqual(["ld:1", "ld:2", "nv:week", "nv:today", "nv:report"]);
  tg.length = 0;
  await cb("ld:1");
  expect((await row(1)).done).toBe(1);
  const edit = tg.find((c) => c.method === "editMessageText")!;
  expect(edit.body.message_id).toBe(9);
  expect(edit.body.text).not.toContain("#1 ");
  expect(buttons(edit)).toEqual(["ld:2", "nv:week", "nv:today", "nv:report"]);
});

it("task reminder has done and snooze buttons", async () => {
  await addDeadline(env.DB, "A", NOW, NOW + 10 * H);
  await runCron(env, NOW + 10 * H);
  expect(buttons(tg[0])).toEqual(["wd:1", "sh:1", "sn:1"]);
});

it("warning ✅ marks done", async () => {
  await addDeadline(env.DB, "A", NOW, NOW + 10 * H);
  await cb("wd:1");
  expect((await row(1)).done).toBe(1);
  expect(tg.find((c) => c.method === "deleteMessages")!.body.message_ids).toEqual([9]);
  expect(tg.find((c) => c.method === "answerCallbackQuery")!.body.text).toContain("Đã xong");
});

it("snooze pushes due by 1 day and re-arms the warning", async () => {
  await addDeadline(env.DB, "A", NOW, NOW + 10 * H);
  await env.DB.prepare("UPDATE deadlines SET warned=1").run();
  await cb("sn:1");
  const r = await row(1);
  expect(r.due_at).toBe(NOW + 10 * H + DAY);
  expect(r.warned).toBe(0);
});

it("delete button removes the task", async () => {
  await addDeadline(env.DB, "A", NOW, NOW + 10 * H);
  await cb("rm:1");
  expect(await row(1)).toBeNull();
});

it("/add confirmation has only a Sửa button; an old undo button still deletes", async () => {
  await worker.fetch(req(msg("/add 05/12 17:00 X")), env);
  expect(buttons(tg[0])).toEqual(["ed:t:1"]);
  await cb("un:1");
  expect(await row(1)).toBeNull();
  expect(tg.find((c) => c.method === "editMessageText")!.body.text).toContain("Đã hoàn tác");
});

it("button on missing deadline answers gracefully", async () => {
  await cb("wd:99");
  expect(tg.find((c) => c.method === "answerCallbackQuery")!.body.text).toContain("Không tìm thấy");
});

it("snooze does not immediately warn again", async () => {
  await addDeadline(env.DB, "A", NOW - 9 * DAY, NOW + DAY);
  await cb("sn:1");
  tg.length = 0;
  await runCron(env, NOW + 60_000);
  expect(tg.filter((c) => c.body.text?.includes("Sắp hết hạn"))).toHaveLength(0);
});

it("snoozing a long-overdue deadline lands in the future", async () => {
  await addDeadline(env.DB, "A", NOW - 9 * DAY, NOW - 3 * DAY);
  await cb("sn:1");
  expect((await row(1)).due_at).toBe(NOW + DAY);
});

it("navigation buttons switch screens in place", async () => {
  for (const [data, expected] of [["nv:today", "Hôm nay"], ["nv:week", "Tuần"], ["nv:report", "BÁO CÁO"], ["nv:list", "Việc cần làm"]]) {
    tg.length = 0;
    await cb(data);
    expect(tg.find((c) => c.method === "editMessageText")!.body.text).toContain(expected);
    expect(tg.some((c) => c.method === "answerCallbackQuery")).toBe(true);
  }
});

it("another week's view links to the weeks before and after it, not to the current one", async () => {
  const next = Date.UTC(2026, 10, 29, 17); // Mon 30/11 00:00 VN
  await cb(`wk:${next}`);
  const b = buttons(tg.find((c) => c.method === "editMessageText")!);
  expect(b).toContain(`wk:${next - 7 * 24 * 3600_000}`);
  expect(b).toContain(`wk:${next + 7 * 24 * 3600_000}`);
});

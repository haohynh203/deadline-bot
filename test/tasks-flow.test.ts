import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import worker from "../src/index";
import * as db from "../src/db";
import { makeEnv, mockFetch, msg, req } from "./helpers";
import type { Env } from "../src/env";

const H = 3600_000, DAY = 24 * H;
const NOW = Date.UTC(2026, 11, 3, 3, 0); // Thứ Năm 03/12 10:00 VN
let env: Env, tg: { method: string; body: any }[], reply: unknown;
const gem = (obj: unknown) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] });
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); env = makeEnv(); reply = gem({}); tg = mockFetch(() => reply).tg; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const send = (text: string) => worker.fetch(req(msg(text)), env);
const cb = (data: string, messageId = 9) => worker.fetch(req({ update_id: 2, callback_query: { id: "q", data, message: { message_id: messageId, chat: { id: 42 } } } }), env);
const row = (id: number) => db.getById(env.DB, id);
const lastEdit = () => [...tg].reverse().find((c) => c.method === "editMessageText")!.body;
const lastSend = () => [...tg].reverse().find((c) => c.method === "sendMessage")!.body;
const kb = (b: any) => b.reply_markup.inline_keyboard.flat().map((x: any) => x.callback_data);
const count = async () => ((await env.DB.prepare("SELECT COUNT(*) c FROM deadlines").first()) as any).c;
const add = (title: string, due: number | null = null, extra = {}) => db.addDeadline(env.DB, title, NOW, due, extra);

describe("quick capture", () => {
  it("/todo saves a task with no due date, with an optional note after |", async () => {
    await send("/todo Gọi khách | số 0901");
    expect(await row(1)).toMatchObject({ title: "Gọi khách", due_at: null, note: "số 0901" });
    expect(lastSend().text).toContain("chưa có hạn");
    expect(kb(lastSend())).toEqual(["ed:t:1"]);
  });
  it("/todo without text shows usage", async () => { await send("/todo"); expect(lastSend().text).toContain("/todo"); expect(await count()).toBe(0); });
  it("private chat: plain text is treated as /dl, group chat: ignored", async () => {
    reply = gem({ items: [{ title: "A", due: null }] });
    await worker.fetch(req({ update_id: 1, message: { message_id: 1, chat: { id: 42, type: "private" }, text: "mai gọi khách" } }), env);
    expect(lastSend().text).toContain("Xem trước");
    await cb("ok:1");
    expect(await row(1)).toMatchObject({ title: "A" });
    tg.length = 0;
    await send("mai gọi khách");
    expect(tg).toHaveLength(0);
  });
});

describe("meeting notes → several tasks", () => {
  const meeting = () => { reply = gem({ label: "họp 03/12", items: [
    { title: "Nộp báo cáo", due: "2026-12-05T17:00:00+07:00", note: null },
    { title: "Gọi khách", due: null, note: "số 0901" },
    { title: "Đặt phòng", due: null, note: null },
  ] }); };

  it("accepts long pasted notes on /dl but still limits /add", async () => {
    meeting();
    await send(`/dl ${"x".repeat(1900)}`);
    expect(lastSend().text).toContain("Xem trước");
    tg.length = 0;
    await send(`/dl ${"x".repeat(2100)}`);
    expect(lastSend().text).toContain("quá dài");
    await send(`/add 05/12 ${"x".repeat(600)}`);
    expect(lastSend().text).toContain("quá dài");
  });

  const L = "họp 03/12";
  const seedDraft = () => db.addPending(env.DB, { kind: "tasks", skip: [], items: [
    { title: "Nộp báo cáo", due: Date.UTC(2026, 11, 5, 10, 0), note: null, label: L, priority: 0, repeat: null },
    { title: "Gọi khách", due: null, note: "số 0901", label: L, priority: 0, repeat: null },
    { title: "Đặt phòng", due: null, note: null, label: L, priority: 0, repeat: null },
  ] }, NOW);

  it("meeting notes: preview first; saving gives label and note, and a list of /t links", async () => {
    meeting();
    await send("/dl họp xong: ...");
    expect(await count()).toBe(0);
    expect(kb(lastSend())).toEqual(["tg:1:0", "tg:1:1", "tg:1:2", "ok:1", "dr:1", "no:1"]);
    await cb("ok:1");
    expect(await count()).toBe(3);
    expect(await row(2)).toMatchObject({ title: "Gọi khách", label: "họp 03/12", note: "số 0901", due_at: null });
    expect(lastEdit().text).toContain("Đã lưu 3 việc");
  });

  it("an old preview's toggles still work; saving keeps only the switched-on ones, with label and note", async () => {
    await seedDraft();
    await cb("tg:1:0"); await cb("tg:1:0");
    await cb("tg:1:2");                    // switch #3 off
    expect(lastEdit().text).toContain("<s>Đặt phòng</s>");
    expect(kb(lastEdit())).toContain("ok:1");
    await cb("ok:1");
    expect(await count()).toBe(2);
    expect(await row(1)).toMatchObject({ title: "Nộp báo cáo", label: "họp 03/12", due_at: Date.UTC(2026, 11, 5, 10, 0) });
    expect(await row(2)).toMatchObject({ title: "Gọi khách", label: "họp 03/12", note: "số 0901", due_at: null });
    expect(lastEdit().text).toContain("2 việc");
  });

  it("toggling twice switches it back on; saving twice does not duplicate", async () => {
    await seedDraft();
    await cb("tg:1:0"); await cb("tg:1:0");
    await cb("ok:1"); await cb("ok:1");
    expect(await count()).toBe(3);
  });

  it("undo removes everything that was just saved", async () => {
    await seedDraft(); await cb("ok:1");
    expect(kb(lastEdit())).toEqual(["un:1,2,3"]);
    await cb("un:1,2,3");
    expect(await count()).toBe(0);
  });

  it("toggling an expired draft answers gracefully", async () => {
    await cb("tg:99:0");
    expect(tg.find((c) => c.method === "answerCallbackQuery")!.body.text).toContain("hết hạn");
  });
});

describe("status and notes", () => {
  it("/doing toggles a task in and out of progress", async () => {
    await add("A");
    await send("/doing 1");
    expect((await row(1))!.doing).toBe(1);
    await send("/doing 1");
    expect((await row(1))!.doing).toBe(0);
    await send("/doing 99");
    expect(lastSend().text).toContain("Không tìm thấy");
  });

  it("/note appends, shows, and clears with -", async () => {
    await add("A");
    await send("/note 1 dòng một"); await send("/note 1 dòng hai");
    expect((await row(1))!.note).toBe("dòng một\ndòng hai");
    await send("/note 1");
    expect(lastSend().text).toContain("dòng hai");
    await send("/note 1 -");
    expect((await row(1))!.note).toBeNull();
    await send("/note 99 x");
    expect(lastSend().text).toContain("Không tìm thấy");
  });

  it("/done accepts several ids and reports the missing ones; /del too", async () => {
    await add("A"); await add("B"); await add("C");
    await send("/done 1 2 99");
    expect((await row(1))!.done).toBe(1);
    expect((await row(2))!.done).toBe(1);
    expect(lastSend().text).toContain("#1");
    expect(lastSend().text).toContain("#99");
    await send("/del 3");
    expect(await row(3)).toBeNull();
  });

  it("/done with no id (and /history) shows recently finished tasks", async () => {
    const a = await add("Xong rồi"); await db.markDone(env.DB, a, NOW - H);
    await add("Còn mở");
    await send("/done");
    expect(lastSend().text).toContain("Xong rồi");
    expect(lastSend().text).not.toContain("Còn mở");
    tg.length = 0;
    await send("/history");
    expect(lastSend().text).toContain("Xong rồi");
  });

  it("/list <từ khoá> filters by title, label or note; says so when nothing matches", async () => {
    await add("Nộp báo cáo", null, { label: "họp 03/12" });
    await add("Mua cà phê");
    await send("/list họp");
    expect(lastSend().text).toContain("Nộp báo cáo");
    expect(lastSend().text).not.toContain("Mua cà phê");
    await send("/list zzz");
    expect(lastSend().text).toContain("Không có việc nào");
  });
});

describe("/t<id> (the link at the end of each task)", () => {
  it("opens the card of that task as a new message, also with the @bot suffix used in groups", async () => {
    await add("A", NOW + DAY, { note: "ghi chú" });
    await send("/t1");
    expect(lastSend().text).toContain("ghi chú");
    expect(kb(lastSend())).toContain("dd:1");
    tg.length = 0;
    await send("/t1@deadline_toi_choi_bot");
    expect(lastSend().text).toContain("ghi chú");
  });
  it("says so for an unknown id, and ignores another bot's /t1", async () => {
    await send("/t99");
    expect(lastSend().text).toContain("Không tìm thấy");
    tg.length = 0;
    await send("/t1@other_bot");
    expect(tg).toHaveLength(0);
  });
});

describe("buttons", () => {
  it("⋯ opens the detail card in place", async () => {
    await add("A", NOW + DAY, { note: "ghi chú" });
    await cb("dt:1");
    expect(lastEdit().message_id).toBe(9);
    expect(lastEdit().text).toContain("ghi chú");
    expect(kb(lastEdit())).toEqual(["dd:1", "st:1", "pr:1", "sd:1", "rm:1", "nv:list"]);
  });

  it("start / stop / done / reopen walk through the statuses and re-render the card", async () => {
    await add("A", NOW + DAY);
    await cb("st:1");
    expect((await row(1))!.doing).toBe(1);
    expect(lastEdit().text).toContain("Đang làm");
    await cb("st:1");
    expect((await row(1))!.doing).toBe(0);
    await cb("dd:1");
    expect(await row(1)).toMatchObject({ done: 1, done_at: NOW });
    expect(kb(lastEdit())).toContain("ro:1");
    await cb("ro:1");
    expect((await row(1))!.done).toBe(0);
    expect(lastEdit().text).toContain("Cần làm");
  });

  it("snooze from the card moves the due date and keeps the card", async () => {
    await add("A", NOW + 2 * H);
    await cb("sd:1");
    expect((await row(1))!.due_at).toBe(NOW + 2 * H + DAY);
    expect(lastEdit().text).toContain("A");
    expect(kb(lastEdit())).toContain("sd:1");
  });

  it("✅ in the list marks done and refreshes the list; the task shows up in the done tab", async () => {
    await add("A"); await add("B");
    await cb("ld:1");
    expect((await row(1))!.done).toBe(1);
    expect(lastEdit().text).not.toContain("A</b>");
    await cb("nv:done");
    expect(lastEdit().text).toContain("<s>A</s>");
  });

  it("the done tab pages through more than one screen of finished tasks", async () => {
    for (let i = 1; i <= 10; i++) { const id = await add(`Việc ${i}`); await db.markDone(env.DB, id, NOW - (11 - i) * H); }
    await send("/done");
    expect(lastSend().text).toContain("Việc 10");
    expect(lastSend().text).not.toContain("Việc 1<");
    expect(kb(lastSend())).toContain("nd:8");
    await cb("nd:8");
    expect(lastEdit().text).toContain("Việc 1");
    expect(lastEdit().text).not.toContain("Việc 10");
    expect(kb(lastEdit())).toContain("nd:0");
  });

  it("↩️ in the done tab reopens and refreshes that tab", async () => {
    const a = await add("A"); await db.markDone(env.DB, a, NOW);
    await cb("rl:1");
    expect((await row(1))!.done).toBe(0);
    expect(lastEdit().text).toContain("Chưa có việc nào");
  });

  it("buttons for a task that no longer exists answer gracefully, for every action", async () => {
    for (const a of ["dt", "st", "dd", "ro", "sd", "rl", "ld", "wd", "rm"]) {
      tg.length = 0;
      await cb(`${a}:99`);
      expect(tg.find((c) => c.method === "answerCallbackQuery")!.body.text, a).toContain("Không tìm thấy");
    }
  });

  it("list pagination, keyword filter preservation, done page reopen, and multi-save /t links", async () => {
    for (let i = 1; i <= 32; i++) await add(`Việc ${i}`);
    await send("/list");
    expect(kb(lastSend())).toContain("nl:30");
    await cb("nl:30");
    expect(lastEdit().text).toContain("Việc 31");
    expect(kb(lastEdit())).toContain("nl:0");

    await add("Họp khách", null, { label: "họp" });
    await send("/list họp");
    expect(kb(lastSend())).toContain("ld:33:0:họp");

    for (let i = 1; i <= 10; i++) await db.markDone(env.DB, i, NOW + i);
    await cb("nd:8");
    await cb("rl:2:8");
    expect(kb(lastEdit())).toContain("nd:0");

    await db.addPending(env.DB, { kind: "tasks", skip: [], items: [
      { title: "X1", due: null, note: null, label: null, priority: 0, repeat: null },
      { title: "X2", due: null, note: null, label: null, priority: 0, repeat: null },
    ] }, NOW);
    await cb("ok:1");
    expect(lastEdit().text).toContain("/t34");
  });
});

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import worker from "../src/index";
import { runCron } from "../src/cron";
import * as db from "../src/db";
import { makeEnv, mockFetch, msg, req } from "./helpers";
import type { Env } from "../src/env";

const H = 3600_000, DAY = 24 * H;
const NOW = Date.UTC(2026, 11, 3, 3, 0); // Thu 03/12 10:00 VN
let env: Env, tg: { method: string; body: any }[], reply: unknown, file: () => Response;
const gem = (obj: unknown) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] });
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); env = makeEnv(); reply = gem({}); file = () => new Response(new Uint8Array([1, 2, 3])); tg = mockFetch(() => reply, () => file()).tg; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const send = (text: string) => worker.fetch(req(msg(text)), env);
const cb = (data: string, messageId = 9) => worker.fetch(req({ update_id: 2, callback_query: { id: "q", data, message: { message_id: messageId, chat: { id: 42 } } } }), env);
const row = (id: number) => db.getById(env.DB, id);
const lastEdit = () => [...tg].reverse().find((c) => c.method === "editMessageText")!.body;
const lastSend = () => [...tg].reverse().find((c) => c.method === "sendMessage")!.body;
const sentTexts = () => tg.filter((c) => c.method === "sendMessage").map((c) => c.body.text as string);
const kb = (b: any) => b.reply_markup.inline_keyboard.flat().map((x: any) => x.callback_data);
const add = (title: string, due: number | null = null, extra = {}) => db.addDeadline(env.DB, title, NOW - DAY, due, extra);
const count = async (t: string) => ((await env.DB.prepare(`SELECT COUNT(*) c FROM ${t}`).first()) as any).c;
const toast = () => [...tg].reverse().find((c) => c.method === "answerCallbackQuery")!.body.text as string;

describe("trash", () => {
  it("/del moves to the trash with a restore button; restore brings it back", async () => {
    await add("A"); await add("B");
    await send("/del 1 2");
    expect(await row(1)).toBeNull();
    expect(kb(lastSend())).toEqual(["rs:1,2"]);
    await cb("rs:1,2");
    expect((await row(1))!.title).toBe("A");
    expect(lastEdit().text).toContain("khôi phục");
  });

  it("the 🗑 button on a card also offers restore, and restoring twice is harmless", async () => {
    await add("A");
    await cb("rm:1");
    expect(kb(lastEdit())).toContain("rs:1");
    await cb("rs:1"); await cb("rs:1");
    expect(toast()).toContain("Không còn");
    expect(await row(1)).not.toBeNull();
  });

  it("/trash lists deleted tasks; ↩️ there restores and refreshes the list; old trash is gone", async () => {
    await add("Lỡ tay"); await add("Quá cũ");
    await db.remove(env.DB, 1, NOW - H); await db.remove(env.DB, 2, NOW - 9 * DAY);
    await send("/trash");
    expect(lastSend().text).toContain("Lỡ tay");
    expect(lastSend().text).not.toContain("Quá cũ");
    await cb("rt:1");
    expect(await row(1)).not.toBeNull();
    expect(lastEdit().text).toContain("trống");
  });

  it("undo right after saving really deletes (nothing lands in the trash)", async () => {
    await send("/todo A");
    await cb("un:1");
    expect(await db.listTrash(env.DB, 0)).toHaveLength(0);
    expect(await row(1)).toBeNull();
  });

  it("cron empties trash older than 7 days", async () => {
    await add("old"); await db.remove(env.DB, 1, NOW - 8 * DAY);
    await runCron(env, NOW);
    expect(((await env.DB.prepare("SELECT COUNT(*) c FROM deadlines").first()) as any).c).toBe(0);
  });
});

describe("priority", () => {
  it("/hot toggles, the card button toggles, and unknown ids are reported", async () => {
    await add("A", NOW + DAY);
    await send("/hot 1");
    expect((await row(1))!.priority).toBe(1);
    expect(lastSend().text).toContain("🔥");
    await cb("pr:1");
    expect((await row(1))!.priority).toBe(0);
    expect(lastEdit().text).toContain("A");
    await send("/hot 99");
    expect(lastSend().text).toContain("Không tìm thấy");
  });

  it("today's view keeps deadlines in time order even when a later one is a priority", async () => {
    const day = Date.UTC(2026, 11, 3, 17, 0); // 00:00 VN of 04/12 is 17:00 UTC; use 03/12 times
    void day;
    await add("sau", Date.UTC(2026, 11, 3, 10, 0), { priority: 1 }); // 17:00 VN, priority
    await add("truoc", Date.UTC(2026, 11, 3, 5, 0));                  // 12:00 VN
    await send("/today");
    const t = lastSend().text as string;
    expect(t.indexOf("truoc")).toBeGreaterThan(-1);
    expect(t.indexOf("truoc")).toBeLessThan(t.indexOf("sau"));
  });
});

describe("repeating tasks", () => {
  it("done via /done, the list button and the card all create the next occurrence and say so", async () => {
    await add("Báo cáo tuần", NOW + 2 * H, { repeat: "weekly:4" });
    await send("/done 1");
    expect(lastSend().text).toContain("🔁");
    expect((await row(2))!.due_at).toBe(NOW + 2 * H + 7 * DAY);
    await cb("ld:2");
    expect(toast()).toContain("🔁");
    expect(await row(3)).not.toBeNull();
    await cb("dd:3");
    expect(await row(4)).not.toBeNull();
  });

  it("reopening from the done tab removes the auto-created copy", async () => {
    await add("R", NOW + 2 * H, { repeat: "daily" });
    await send("/done 1");
    await cb("rl:1");
    expect(await row(2)).toBeNull();
    expect((await row(1))!.done).toBe(0);
  });

  it("/dl keeps priority and repeat from the extraction", async () => {
    reply = gem({ items: [{ title: "Nộp báo cáo", due: "2026-12-04T17:00:00+07:00", urgent: true, repeat: "weekly:5" }] });
    await send("/dl gấp, mỗi thứ 6 nộp báo cáo 5h chiều");
    await cb("ok:1");
    expect(await row(1)).toMatchObject({ priority: 1, repeat: "weekly:5" });
  });
});

describe("overdue question", () => {
  it("asks once, shortly after the due time, with done/snooze buttons", async () => {
    await add("Nộp", NOW - 10 * 60_000);
    await runCron(env, NOW);
    const q = sentTexts().filter((t) => t.includes("quá hạn"));
    expect(q).toHaveLength(1);
    const asked = tg.filter((c) => c.method === "sendMessage" && String(c.body.text).includes("quá hạn"))[0].body;
    expect(kb(asked)).toEqual(["wd:1", "sn:1"]);
    tg.length = 0;
    await runCron(env, NOW + 60_000);
    expect(sentTexts().filter((t) => t.includes("quá hạn"))).toHaveLength(0);
  });

  it("does not dig up old overdue tasks, and retries if Telegram failed", async () => {
    await add("cũ", NOW - 3 * DAY);
    await runCron(env, NOW);
    expect(sentTexts().filter((t) => t.includes("Đã quá hạn"))).toHaveLength(0);

    await add("mới", NOW - H);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 502 })));
    await runCron(env, NOW);
    tg = mockFetch().tg;
    await runCron(env, NOW + 60_000);
    expect(sentTexts().some((t) => t.includes("Đã quá hạn") && t.includes("mới"))).toBe(true);
  });
});

describe("evening summary (21:00 VN)", () => {
  const nine = Date.UTC(2026, 11, 3, 14, 0); // 21:00 VN
  it("lists done today, overdue and tomorrow; sent once a day; moving overdue to tomorrow keeps the time of day", async () => {
    const doneId = await add("Xong A"); await db.markDone(env.DB, doneId, nine - 2 * H);
    await add("Trễ B", Date.UTC(2026, 11, 3, 2, 30)); // 09:30 VN today, overdue
    await add("Mai C", Date.UTC(2026, 11, 4, 3, 0));  // tomorrow 10:00 VN
    await db.setOverdueAsked(env.DB, 2);
    await runCron(env, nine);
    const evening = tg.find((c) => c.method === "sendMessage" && String(c.body.text).includes("Tổng kết"))!.body;
    expect(evening.text).toContain("Xong A");
    expect(evening.text).toContain("Trễ B");
    expect(evening.text).toContain("Mai C");
    expect(kb(evening)).toEqual(["od:0"]);
    tg.length = 0;
    await runCron(env, nine + 60_000);
    expect(sentTexts().filter((t) => t.includes("Tổng kết"))).toHaveLength(0);

    await cb("od:0");
    expect((await row(2))!.due_at).toBe(Date.UTC(2026, 11, 4, 2, 30)); // 09:30 VN tomorrow
    expect(toast()).toContain("1");
    await cb("od:0");
    expect(toast()).toContain("Không có");
  });

  it("stays quiet when there is nothing to report, and not before 21:00", async () => {
    await runCron(env, nine);
    expect(sentTexts().filter((t) => t.includes("Tổng kết"))).toHaveLength(0);
    const id = await add("Xong"); await db.markDone(env.DB, id, NOW);
    await runCron(env, Date.UTC(2026, 11, 3, 13, 59)); // 20:59 VN
    expect(sentTexts().filter((t) => t.includes("Tổng kết"))).toHaveLength(0);
  });
});

describe("weekly stats (Sunday 20:00 VN)", () => {
  const sunday8pm = Date.UTC(2026, 11, 6, 13, 0); // Sun 06/12 20:00 VN
  it("sent once, only on Sunday evening, with the week's numbers", async () => {
    const a = await db.addDeadline(env.DB, "A", Date.UTC(2026, 11, 1), Date.UTC(2026, 11, 5), {}); await db.markDone(env.DB, a, Date.UTC(2026, 11, 4));
    await db.addDeadline(env.DB, "B", Date.UTC(2026, 11, 2), null);
    await runCron(env, sunday8pm);
    const w = sentTexts().find((t) => t.includes("Tuần này"))!;
    expect(w).toContain("Xong: 1");
    expect(w).toContain("1/1");
    expect(w).toContain("Thêm mới: 2");
    tg.length = 0;
    await runCron(env, sunday8pm + 60_000);
    expect(sentTexts().filter((t) => t.includes("Tuần này"))).toHaveLength(0);
    await runCron(env, Date.UTC(2026, 11, 5, 13, 0)); // Saturday 20:00
    expect(sentTexts().filter((t) => t.includes("Tuần này"))).toHaveLength(0);
  });
});

describe("voice notes", () => {
  const voice = (extra = {}, type = "private") => worker.fetch(req({ update_id: 3, message: { message_id: 8, chat: { id: 42, type }, voice: { file_id: "F", duration: 20, file_size: 30_000, mime_type: "audio/ogg", ...extra } } }), env);

  it("downloads the note, has Gemini listen, and shows a preview with what was heard", async () => {
    let body: any;
    const f = mockFetch(() => reply, () => file());
    tg = f.tg;
    reply = gem({ heard: "mai gọi khách", items: [{ title: "Gọi khách", due: null }] });
    await voice();
    const g = f.fn.mock.calls.find((c) => String(c[0]).includes("generativelanguage"))!;
    body = JSON.parse(String((g[1] as RequestInit).body));
    expect(body.contents[0].parts[0].inlineData).toEqual({ mimeType: "audio/ogg", data: "AQID" });
    expect(lastSend().text).toContain("Xem trước");
    expect(lastSend().text).toContain("mai gọi khách");
    await cb("ok:1");
    expect((await row(1))!.title).toBe("Gọi khách");
  });

  it("refuses notes that are too long, before downloading anything", async () => {
    await voice({ duration: 400 });
    expect(lastSend().text).toContain("3 phút");
    expect(tg.some((c) => c.method === "getFile")).toBe(false);
  });

  it("tells the user when the download fails, and never leaks the bot token", async () => {
    file = () => new Response("nope", { status: 500 });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await voice();
    expect(lastSend().text).toContain("tải");
    expect(JSON.stringify(errors.mock.calls)).not.toContain("T/");
    errors.mockRestore();
  });

  it("ignores voice notes in a group", async () => {
    await voice({}, "group");
    expect(tg).toHaveLength(0);
  });
});

describe("Telegram limits", () => {
  it("the restore button never exceeds Telegram's 64-byte callback limit, however many tasks were deleted", async () => {
    for (let i = 0; i < 20; i++) await add(`T${i}`);
    await env.DB.prepare("UPDATE deadlines SET id = id + 90000").run();
    const ids = Array.from({ length: 20 }, (_, i) => 90001 + i);
    await send(`/del ${ids.join(" ")}`);
    const data = lastSend().reply_markup.inline_keyboard[0][0].callback_data as string;
    expect(new TextEncoder().encode(data).length).toBeLessThanOrEqual(64);
    expect(lastSend().text).toContain("#90001");
  });
});

describe("/report", () => {
  const done = async (title: string, at: number, extra = {}) => { const id = await add(title, null, extra); await db.markDone(env.DB, id, at); return id; };
  it("lists this week's finished tasks by day, in one copyable block, with open work after", async () => {
    await done("Gửi báo giá", NOW - DAY, { label: "họp 25/11" }); // Wed 02/12
    await done("Việc tuần trước", NOW - 6 * DAY); // Fri 27/11
    const d = await add("Đang soạn"); await db.setDoing(env.DB, d, true);
    await send("/report");
    const t = lastSend().text as string;
    expect(t).toContain("<pre>");
    expect(t).toContain("30/11 – 03/12");
    expect(t).toContain("02/12");
    expect(t).toContain("Gửi báo giá");
    expect(t).toContain("họp 25/11");
    expect(t).not.toContain("Việc tuần trước");
    expect(t).toContain("Đang làm");
    expect(t).toContain("Đang soạn");
  });
  it("covers last week and the month; says so when nothing was finished", async () => {
    await done("Việc tuần trước", NOW - 6 * DAY);
    await send("/report tuần trước");
    expect(lastSend().text).toContain("Việc tuần trước");
    await send("/report tháng");
    expect(lastSend().text).toContain("01/12");
    expect(lastSend().text).not.toContain("Việc tuần trước"); // 27/11 is November
    await send("/report tháng trước");
    expect(lastSend().text).toContain("Việc tuần trước");
  });
  it("escapes HTML in titles and rejects unknown periods", async () => {
    await done("A <b> & B", NOW - H);
    await send("/report");
    expect(lastSend().text).toContain("A &lt;b&gt; &amp; B");
    await send("/report năm");
    expect(lastSend().text).toContain("/report");
  });
});

describe("Sửa (edit by replying)", () => {
  const replyTo = (text: string, promptText: string) => worker.fetch(req({ update_id: 3, message: { message_id: 20, chat: { id: 42, type: "private" }, text, reply_to_message: { message_id: 19, from: { is_bot: true }, text: promptText } } }), env);

  it("the Sửa button asks what to change with a forced reply", async () => {
    await add("Gửi báo giá", NOW + DAY);
    await cb("ed:t:1");
    const m = lastSend();
    expect(m.text).toMatch(/^Sửa việc #1: Gửi báo giá/);
    expect(m.reply_markup.force_reply).toBe(true);
  });

  it("replying to that question edits the task", async () => {
    await add("Gửi báo giá", NOW + DAY);
    reply = gem({ title: "Gửi báo giá", due: "2026-12-06T17:00:00+07:00" });
    await replyTo("dời sang chủ nhật 5h chiều", "Sửa việc #1: Gửi báo giá\nTrả lời tin này");
    expect((await row(1))!.due_at).toBe(Date.UTC(2026, 11, 6, 10, 0));
    expect(lastSend().text).toContain("Đã sửa");
    expect(kb(lastSend())).toEqual(["ed:t:1"]);
  });

  it("replying 'xoá' moves the task to the trash, with a restore button", async () => {
    await add("Gửi báo giá", NOW + DAY);
    await replyTo("xoá", "Sửa việc #1: Gửi báo giá");
    expect(await row(1)).toBeNull();
    expect(kb(lastSend())).toEqual(["rs:1"]);
  });

  it("works for calendar events too", async () => {
    const id = await db.addEvent(env.DB, { title: "Đi chơi", note: null, start_at: NOW + DAY, end_at: null, all_day: 0, rrule: null, until_at: null, remind_min: 30 }, NOW);
    reply = gem({ events: [{ title: "Đi chơi", start: "2026-12-05T18:00:00+07:00", end: null, all_day: false, repeat: null, until: null, note: null, remind_min: null }] });
    await replyTo("dời sang thứ 6 6h tối", `Sửa lịch #${id}: Đi chơi`);
    expect((await db.getEvent(env.DB, id))!.start_at).toBe(Date.UTC(2026, 11, 5, 11, 0));
    await replyTo("xoá", `Sửa lịch #${id}: Đi chơi`);
    expect(await db.getEvent(env.DB, id)).toBeNull();
  });

  it("a reply to any other bot message is treated as a normal message", async () => {
    reply = gem({ items: [{ title: "Gọi khách", due: null }] });
    await replyTo("mai gọi khách", "📋 Việc cần làm");
    expect(lastSend().text).toContain("Xem trước");
  });
});

describe("Sửa on a preview", () => {
  const replyTo = (text: string, promptText: string) => worker.fetch(req({ update_id: 3, message: { message_id: 20, chat: { id: 42, type: "private" }, text, reply_to_message: { message_id: 19, from: { is_bot: true }, text: promptText } } }), env);
  const plain = (text: string) => worker.fetch(req({ update_id: 1, message: { message_id: 5, chat: { id: 42, type: "private" }, text } }), env);

  it("Sửa asks what to change; the reply re-reads the original text with the correction and replaces the draft", async () => {
    reply = gem({ items: [{ title: "Gửi báo giá", due: "2026-12-05T17:00:00+07:00" }] });
    await plain("thứ 6 gửi báo giá 5h chiều");
    await cb("dr:1", 33);
    expect(lastSend().text).toMatch(/^Sửa bản nháp #1/);
    expect(lastSend().reply_markup.force_reply).toBe(true);
    reply = gem({ items: [{ title: "Gửi báo giá", due: "2026-12-06T09:00:00+07:00" }] });
    tg.length = 0;
    await replyTo("không, chủ nhật 9h sáng", "Sửa bản nháp #1\nTrả lời tin này");
    const g = (globalThis.fetch as any).mock.calls.filter((c: any[]) => String(c[0]).includes("generativelanguage")).at(-1);
    const sentToGemini = JSON.parse(String(g[1].body)).contents[0].parts[0].text as string;
    expect(sentToGemini).toContain("thứ 6 gửi báo giá 5h chiều");
    expect(sentToGemini).toContain("chủ nhật 9h sáng");
    expect(lastEdit().message_id).toBe(33); // old preview is marked as replaced
    expect(lastSend().text).toContain("06/12 09:00");
    expect(await count("deadlines")).toBe(0);
    await cb("ok:2");
    expect((await row(1))!.due_at).toBe(Date.UTC(2026, 11, 6, 2, 0));
  });

  it("an expired preview says so", async () => {
    await replyTo("đổi hạn", "Sửa bản nháp #77");
    expect(lastSend().text).toContain("hết hạn");
  });

  it("draft reply keeps the pending draft if Gemini is busy or asks", async () => {
    reply = gem({ items: [{ title: "Gửi báo giá", due: "2026-12-05T17:00:00+07:00" }] });
    await plain("thứ 6 gửi báo giá");
    await cb("dr:1", 33);
    reply = gem({ items: [], ask: "Ngày nào?" });
    await replyTo("đổi hạn", "Sửa bản nháp #1");
    expect(lastSend().text).toBe("Ngày nào?");
    await cb("ok:1");
    expect((await row(1))!.title).toBe("Gửi báo giá");
  });
});

describe("regression fixes", () => {
  it("long /report keeps balanced <pre> tags", async () => {
    for (let i = 0; i < 90; i++) {
      const id = await add(`Công việc rất dài số ${i} ${"x".repeat(40)}`);
      await db.markDone(env.DB, id, NOW - H);
    }
    await send("/report");
    const t = lastSend().text as string;
    expect(t.length).toBeLessThan(4096);
    expect(t).toContain("<pre>");
    expect(t).toContain("</pre>");
  });

  it("editing a calendar event preserves note, monthly rrule, and remind_min", async () => {
    const id = await db.addEvent(env.DB, { title: "Họp", note: "Phòng A", start_at: NOW + DAY, end_at: null, all_day: 0, rrule: "monthly", until_at: null, remind_min: 60 }, NOW);
    await db.markReminded(env.DB, id, NOW + DAY);
    reply = gem({ events: [{ title: "Họp", start: "2026-12-05T15:00:00+07:00", end: null, all_day: false, repeat: "monthly", until: null, note: "Phòng A", remind_min: null }] });
    await worker.fetch(req({ update_id: 3, message: { message_id: 20, chat: { id: 42, type: "private" }, text: "dời sang 15h", reply_to_message: { message_id: 19, from: { is_bot: true }, text: `Sửa lịch #${id}: Họp` } } }), env);
    const ev = (await db.getEvent(env.DB, id))!;
    expect(ev).toMatchObject({ note: "Phòng A", rrule: "monthly", remind_min: 60 });
  });

  it("voice event preview shows Nghe được; photo caption in private chat creates draft", async () => {
    reply = gem({ heard: "tối mai đi ăn", items: [{ title: "Đi ăn", due: null, event: true }], events: [{ title: "Đi ăn", start: "2026-12-04T19:00:00+07:00", end: null, all_day: false, repeat: null, until: null, note: null, remind_min: null }] });
    await worker.fetch(req({ update_id: 3, message: { message_id: 8, chat: { id: 42, type: "private" }, voice: { file_id: "F", duration: 10, file_size: 1000, mime_type: "audio/ogg" } } }), env);
    expect(lastSend().text).toContain("Nghe được");
    expect(kb(lastSend())).toContain("eo:1");

    reply = gem({ items: [{ title: "Xem ảnh", due: null }] });
    await worker.fetch(req({ update_id: 4, message: { message_id: 9, chat: { id: 42, type: "private" }, caption: "nhớ xem ảnh này" } }), env);
    expect(lastSend().text).toContain("Xem ảnh");
  });
});

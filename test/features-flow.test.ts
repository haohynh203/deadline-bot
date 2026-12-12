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

describe("weekly tracking & report", () => {
  const sunday8pm = Date.UTC(2026, 11, 6, 13, 0); // Sun 06/12 20:00 VN
  it("Sunday 20:00 VN sends weekly report once, with tap-to-copy <pre> block", async () => {
    const a = await db.addDeadline(env.DB, "A", Date.UTC(2026, 11, 1), Date.UTC(2026, 11, 5), { note: "xong phần API" });
    await db.markDone(env.DB, a, Date.UTC(2026, 11, 4));
    await db.addDeadline(env.DB, "B", Date.UTC(2026, 11, 2), null);
    await runCron(env, sunday8pm);
    const w = sentTexts().find((t) => t.includes("BÁO CÁO CÔNG VIỆC"))!;
    expect(w).toContain("Đã hoàn thành (1)");
    expect(w).toContain("xong phần API");
    expect(w).toContain("Đang thực hiện (1)");
    tg.length = 0;
    await runCron(env, sunday8pm + 60_000);
    expect(sentTexts().filter((t) => t.includes("BÁO CÁO CÔNG VIỆC"))).toHaveLength(0);
    await runCron(env, Date.UTC(2026, 11, 5, 13, 0)); // Saturday 20:00
    expect(sentTexts().filter((t) => t.includes("BÁO CÁO CÔNG VIỆC"))).toHaveLength(0);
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

  it("reopening from the card removes the auto-created copy", async () => {
    await add("R", NOW + 2 * H, { repeat: "daily" });
    await send("/done 1");
    await cb("ro:1");
    expect(await row(2)).toBeNull();
    expect((await row(1))!.done).toBe(0);
  });

  it("/dl keeps repeat from the extraction", async () => {
    reply = gem({ items: [{ title: "Nộp báo cáo", due: "2026-12-04T17:00:00+07:00", repeat: "weekly:5" }] });
    await send("/dl mỗi thứ 6 nộp báo cáo 5h chiều");
    await cb("ok:1");
    expect(await row(1)).toMatchObject({ repeat: "weekly:5" });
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
  it("long /del confirmation stays under 4096", async () => {
    for (let i = 0; i < 20; i++) await add(`T${i}`);
    const ids = Array.from({ length: 20 }, (_, i) => i + 1);
    await send(`/del ${ids.join(" ")}`);
    expect(lastSend().text).toContain("#1");
    expect(lastSend().text.length).toBeLessThan(4096);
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
    expect(t).toContain("Đang thực hiện");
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

  it("replying 'xoá' deletes the task", async () => {
    await add("Gửi báo giá", NOW + DAY);
    await replyTo("xoá", "Sửa việc #1: Gửi báo giá");
    expect(await row(1)).toBeNull();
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

  it("sh:<id> snoozes task by 1 hour and resets warned", async () => {
    const id = await add("Gọi khách", NOW);
    await db.setWarned(env.DB, id);
    await cb(`sh:${id}`);
    const d = (await row(id))!;
    expect(d.due_at).toBe(NOW + H);
    expect(d.warned).toBe(0);
  });

  it("/report filters by keyword with | and /find searches open + done tasks", async () => {
    const a = await add("Viết API", NOW + DAY, { label: "dự án X" });
    const b = await add("Mua cà phê", NOW + DAY);
    await db.markDone(env.DB, a, NOW - H);
    await db.markDone(env.DB, b, NOW - H);
    const c = await add("Test API", NOW + DAY, { label: "dự án X" });

    await send("/report | dự án X");
    const rep = lastSend().text as string;
    expect(rep).toContain("Viết API");
    expect(rep).toContain("Test API");
    expect(rep).not.toContain("Mua cà phê");

    await send("/find API");
    const found = lastSend().text as string;
    expect(found).toContain("Viết API");
    expect(found).toContain("Test API");
    expect(found).toContain(`/t${a}`);
    expect(found).toContain(`/t${c}`);
    expect(found).not.toContain("Mua cà phê");
  });

  it("nt:<id> prompts for note reply and saves/deletes note; unknown cmd replies only in private", async () => {
    const id = await add("Việc A", NOW + DAY);
    await cb(`nt:${id}`);
    expect(lastSend().text).toContain(`Ghi chú việc #${id}`);
    const replyNote = (text: string) => worker.fetch(req({ update_id: 4, message: { message_id: 9, chat: { id: 42, type: "private" }, text, reply_to_message: { message_id: 8, from: { is_bot: true }, text: `Ghi chú việc #${id}: Việc A` } } }), env);
    await replyNote("gọi anh Nam");
    expect((await row(id))!.note).toBe("gọi anh Nam");
    await replyNote("-");
    expect((await row(id))!.note).toBeNull();

    tg.length = 0;
    await worker.fetch(req({ update_id: 5, message: { message_id: 10, chat: { id: 42, type: "group" }, text: "/unknown" } }), env);
    expect(tg).toHaveLength(0);
    await worker.fetch(req({ update_id: 6, message: { message_id: 11, chat: { id: 42, type: "private" }, text: "/unknown" } }), env);
    expect(lastSend().text).toContain("Không rõ lệnh");
  });
});

import { it, expect, beforeEach, afterEach, vi } from "vitest";
import { runCron } from "../src/cron";
import { addDeadline } from "../src/db";
import { makeEnv, mockFetch } from "./helpers";
import type { Env } from "../src/env";

let env: Env, tg: { method: string; body: any }[];
const H = 3600_000;
const T0 = Date.UTC(2026, 10, 25, 3, 0); // 10:00 VN
beforeEach(() => { env = makeEnv(); tg = mockFetch().tg; });
afterEach(() => vi.unstubAllGlobals());

it("reminds once at due_at", async () => {
  await addDeadline(env.DB, "A", T0, T0 + 10 * H);
  await runCron(env, T0 + 9.9 * H);
  expect(tg).toHaveLength(0);
  await runCron(env, T0 + 10 * H);
  expect(tg).toHaveLength(1);
  expect(tg[0].body.text).toContain("Nhắc việc");
  await runCron(env, T0 + 11 * H);
  expect(tg).toHaveLength(1);
});

it("already past due on creation → reminds once within 6h, ignores stale", async () => {
  await addDeadline(env.DB, "A", T0, T0 - H);
  await addDeadline(env.DB, "Stale", T0, T0 - 8 * H);
  await runCron(env, T0 + 60_000);
  const reminders = tg.filter((c) => c.body.text.includes("Nhắc việc"));
  expect(reminders).toHaveLength(1);
  expect(reminders[0].body.text).toContain("A");
});

it("done items not warned", async () => {
  const id = await addDeadline(env.DB, "A", T0, T0 + H);
  await env.DB.prepare("UPDATE deadlines SET done=1 WHERE id=?").bind(id).run();
  await runCron(env, T0 + 2 * H);
  expect(tg).toHaveLength(0);
});

it("summary at 07:00 VN with overdue marked", async () => {
  const seven = Date.UTC(2026, 10, 26, 0, 0);
  await addDeadline(env.DB, "Old", seven - 100 * H, seven - H); // overdue, will also warn
  await addDeadline(env.DB, "New", seven, seven + 5 * H);
  await addDeadline(env.DB, "Later", seven, seven + 100 * H);
  await runCron(env, seven);
  const summaries = tg.filter((c) => c.body.text.startsWith("<b>Chào buổi sáng"));
  expect(summaries).toHaveLength(1);
  const text = summaries[0].body.text;
  expect(text).toContain("Old");
  expect(text).toContain("QUÁ HẠN");
  expect(text).toContain("New");
  expect(text).not.toContain("Later"); // not urgent: only counted
  expect(text).toContain("1 việc khác");
  expect(text).toContain("⏰ 12:00 New"); // today's schedule is in the same message
  expect(tg.filter((c) => c.method === "sendMessage" && c.body.text.startsWith("📅"))).toHaveLength(0);
});

it("empty summary", async () => {
  await runCron(env, Date.UTC(2026, 10, 26, 0, 0, 30));
  expect(tg[0].body.text).toContain("Không có việc nào 🎉");
});

it("retries reminder if Telegram send fails", async () => {
  await addDeadline(env.DB, "A", T0, T0 + 10 * H);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 502 })));
  await runCron(env, T0 + 10 * H);
  tg = mockFetch().tg;
  await runCron(env, T0 + 10 * H + 60_000);
  expect(tg).toHaveLength(1);
  expect(tg[0].body.text).toContain("Nhắc việc");
});

it("purges drafts older than 24h", async () => {
  const { addPending } = await import("../src/db");
  await addPending(env.DB, [], T0 - 25 * H);
  await addPending(env.DB, [], T0 - 1 * H);
  await runCron(env, T0);
  const c = ((await env.DB.prepare("SELECT COUNT(*) c FROM pending").first()) as any).c;
  expect(c).toBe(1);
});

const vn = (h: number, m = 0) => Date.UTC(2026, 10, 26, h - 7, m);
const texts = () => tg.map((c) => c.body.text as string);

it("missed summary is caught up once", async () => {
  await runCron(env, vn(7, 1));
  expect(texts().filter((x) => x.startsWith("<b>Chào buổi sáng"))).toHaveLength(1);
  tg.length = 0;
  await runCron(env, vn(7, 2));
  expect(tg).toHaveLength(0);
});

it("no catch-up from noon", async () => {
  await runCron(env, vn(12));
  expect(tg).toHaveLength(0);
});

it("a failed summary is resent next minute, once", async () => {
  const sent: string[] = [];
  let fail = true;
  vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => {
    if (fail) return new Response("down", { status: 502 });
    sent.push(JSON.parse(String(init.body)).text.slice(0, 2));
    return Response.json({ ok: true });
  }));
  vi.spyOn(console, "error").mockImplementation(() => {});
  await runCron(env, vn(7));
  fail = false;
  await runCron(env, vn(7, 1));
  await runCron(env, vn(7, 2));
  expect(sent).toEqual(["<b"]);
});

it("a network exception does not crash cron or lose reminders", async () => {
  const { addEvent } = await import("../src/db");
  await addDeadline(env.DB, "A", T0, T0 + 10 * H);
  await addEvent(env.DB, { title: "Ev", note: null, start_at: T0 + 10 * H + 20 * 60_000, end_at: null, all_day: 0, rrule: null, until_at: null, remind_min: 30 }, T0);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("net"); }));
  await expect(runCron(env, T0 + 10 * H)).resolves.toBeUndefined();
  tg = mockFetch().tg;
  await runCron(env, T0 + 10 * H + 60_000);
  expect(texts().some((x) => x.includes("Nhắc việc"))).toBe(true);
  expect(texts().some((x) => x.includes("🔔"))).toBe(true);
  vi.restoreAllMocks();
});

it("morning summary md: button keeps today's schedule; cleanUp skips non-zero minutes", async () => {
  const seven = Date.UTC(2026, 10, 26, 0, 0);
  await addDeadline(env.DB, "A", seven, seven + 5 * H);
  await runCron(env, seven);
  const { default: worker } = await import("../src/index");
  const { req } = await import("./helpers");
  await worker.fetch(req({ update_id: 2, callback_query: { id: "q", data: "md:1", message: { message_id: 9, chat: { id: 42 } } } }), env);
  const edit = tg.find((c) => c.method === "editMessageText")!.body;
  expect(edit.text).toContain("Chào buổi sáng");
  expect(edit.text).toContain("Không có lịch hay hạn nào.");

  const { addPending } = await import("../src/db");
  await addPending(env.DB, [], seven - 25 * H);
  await runCron(env, seven + 60_000);
  expect(((await env.DB.prepare("SELECT COUNT(*) c FROM pending").first()) as any).c).toBe(1);
});

import { it, expect, beforeEach, afterEach, vi } from "vitest";
import worker from "../src/index";
import { makeEnv, mockFetch, msg, req } from "./helpers";
import type { Env } from "../src/env";

const NOW = Date.UTC(2026, 10, 25, 0, 0);
let env: Env;
let reply: unknown;
let tg: { method: string; body: any }[];
const gem = (obj: unknown) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] });
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); env = makeEnv(); tg = mockFetch(() => reply).tg; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const edits = () => tg.filter((c) => c.method === "editMessageText");
const sent = () => tg.filter((c) => c.method === "sendMessage");
const count = async (t: string) => ((await env.DB.prepare(`SELECT COUNT(*) c FROM ${t}`).first()) as any).c;
const cb = (data: string) => worker.fetch(req({ update_id: 2, callback_query: { id: "q", data, message: { message_id: 9, chat: { id: 42 } } } }), env);

it("natural text → pending draft; saving offers Sửa", async () => {
  reply = gem({ items: [{ title: "Nộp báo cáo", due: "2026-12-05T17:00:00+07:00" }] });
  await worker.fetch(req(msg("/dl thứ 6 tuần sau nộp báo cáo 5h chiều")), env);
  expect(await count("pending")).toBe(1);
  expect(await count("deadlines")).toBe(0);
  expect(sent()[0].body.text).toContain("05/12 17:00");
  expect(sent()[0].body.reply_markup.inline_keyboard[0].map((b: any) => b.callback_data)).toEqual(["ok:1", "dr:1", "no:1"]);
  await cb("ok:1");
  expect(await count("deadlines")).toBe(1);
  expect(edits().at(-1)!.body.reply_markup.inline_keyboard[0][0].callback_data).toBe("ed:t:1");
});

it("ask when missing info", async () => {
  reply = gem({ items: [], ask: "Hạn là ngày nào?" });
  await worker.fetch(req(msg("/dl nộp báo cáo")), env);
  expect(sent()[0].body.text).toBe("Hạn là ngày nào?");
  expect(await count("pending")).toBe(0);
});

it("garbage → fallback, nothing saved", async () => {
  reply = { candidates: [{ content: { parts: [{ text: "not json" }] } }] };
  await worker.fetch(req(msg("/dl abc")), env);
  expect(sent()[0].body.text).toContain("/add");
  expect(await count("pending")).toBe(0);
});

it("API error → fallback", async () => {
  tg = mockFetch(() => new Response("boom", { status: 500 })).tg;
  await worker.fetch(req(msg("/dl abc")), env);
  expect(sent()[0].body.text).toContain("quá tải");
});

it("ok twice saves once", async () => {
  reply = gem({ items: [{ title: "A", due: "2026-12-05T17:00:00+07:00" }] });
  await worker.fetch(req(msg("/dl a")), env);
  await cb("ok:1"); await cb("ok:1");
  expect(await count("deadlines")).toBe(1);
  expect(tg.some((c) => c.method === "answerCallbackQuery" && c.body.text === "Bản nháp đã xử lý hoặc hết hạn")).toBe(true);
});

it("no discards", async () => {
  reply = gem({ items: [{ title: "A", due: "2026-12-05T17:00:00+07:00" }] });
  const { addPending } = await import("../src/db");
  await addPending(env.DB, { kind: "tasks", items: [{ title: "A", due: 1, note: null, label: null, priority: 0, repeat: null }], skip: [] }, NOW);
  await cb("no:1");
  expect(await count("deadlines")).toBe(0);
  expect(await count("pending")).toBe(0);
});

it("retries 503 then succeeds", async () => {
  let n = 0;
  reply = undefined;
  mockFetch(() => (n++ < 1 ? new Response("busy", { status: 503 }) : gem({ items: [{ title: "A", due: "2026-12-05T17:00:00+07:00" }] })));
  const { extract } = await import("../src/gemini");
  const r = await extract({ ...env, RETRY_DELAY_MS: 0 } as any, "a", NOW);
  expect(r).toMatchObject({ items: [{ title: "A" }] });
});

it("falls back to flash model, reports busy if all fail", async () => {
  const urls: string[] = [];
  const f = mockFetch(() => new Response("busy", { status: 503 }));
  const { extract } = await import("../src/gemini");
  const r = await extract({ ...env, RETRY_DELAY_MS: 0 } as any, "a", NOW);
  for (const c of f.fn.mock.calls) urls.push(String(c[0]));
  expect(r).toBe("busy");
  expect(urls.some((u) => u.includes("models/gemini-flash-latest"))).toBe(true);
});

it("busy → tells user Gemini is overloaded", async () => {
  tg = mockFetch(() => new Response("busy", { status: 503 })).tg;
  (env as any).RETRY_DELAY_MS = 0;
  await worker.fetch(req(msg("/dl a")), env);
  expect(sent()[0].body.text).toContain("quá tải");
});

it("/dl shows typing before calling Gemini", async () => {
  reply = gem({ items: [{ title: "A", due: "2026-12-05T17:00:00+07:00" }] });
  await worker.fetch(req(msg("/dl a")), env);
  expect(tg[0].method).toBe("sendChatAction");
  expect(tg[0].body.action).toBe("typing");
});

it("classifies Gemini failures", async () => {
  const { extract } = await import("../src/gemini");
  vi.spyOn(console, "error").mockImplementation(() => {});
  const run = () => extract({ ...env, RETRY_DELAY_MS: 0 }, "a", NOW);
  for (const status of [502, 504]) {
    let n = 0;
    mockFetch(() => (n++ ? gem({ items: [{ title: "A", due: "2026-12-05T17:00:00+07:00" }] }) : new Response("x", { status })));
    expect(await run()).toMatchObject({ items: [{ title: "A" }] });
  }
  mockFetch(() => new Response("bad", { status: 400 }));
  expect(await run()).toBe("error");
  for (const name of ["TypeError", "TimeoutError"]) {
    const f = vi.fn(async () => { throw Object.assign(new Error("x"), { name }); });
    vi.stubGlobal("fetch", f);
    expect(await run()).toBe("error");
    expect(f).toHaveBeenCalledTimes(1);
  }
  mockFetch(() => ({ candidates: [{ content: { parts: [{ text: "not json" }] } }] }));
  expect(await run()).toBeNull();
  vi.restoreAllMocks();
});

it("tells connection errors apart from not understanding", async () => {
  reply = new Response("no", { status: 400 });
  await worker.fetch(req(msg("/dl abc")), env);
  expect(sent().at(-1)!.body.text).toContain("Không kết nối được");
  reply = { candidates: [{ content: { parts: [{ text: "not json" }] } }] };
  await worker.fetch(req(msg("/event abc")), env);
  expect(sent().at(-1)!.body.text).toContain("chưa hiểu");
  expect(sent().at(-1)!.body.text).toContain("/event");
});

it("a huge draft preview and its saved message stay under the limit", async () => {
  reply = gem({ items: Array.from({ length: 80 }, () => ({ title: "x".repeat(100), due: "2026-12-05T17:00:00+07:00" })) });
  await worker.fetch(req(msg("/dl a")), env);
  await cb("ok:1");
  for (const c of tg) if (c.body.text) expect(c.body.text.length).toBeLessThan(4096);
});

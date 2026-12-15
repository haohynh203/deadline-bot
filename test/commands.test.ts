import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import worker from "../src/index";
import { makeEnv, mockFetch, msg, req } from "./helpers";
import type { Env } from "../src/env";

let env: Env, tg: { method: string; body: any }[];
const NOW = Date.UTC(2026, 10, 25, 0, 0);
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); env = makeEnv(); tg = mockFetch().tg; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const send = (text: string, chat = 42) => worker.fetch(req(msg(text, chat)), env);
const rows = async () => (await env.DB.prepare("SELECT * FROM deadlines").all()).results as any[];

describe("webhook", () => {
  it("rejects wrong secret", async () => expect((await worker.fetch(req(msg("/list"), "bad"), env)).status).toBe(403));
  it("ignores other chats", async () => { const r = await send("/list", 7); expect(r.status).toBe(200); expect(tg).toHaveLength(0); });
});

describe("commands", () => {
  it("/add saves", async () => {
    await send("/add 05/12 17:00 X");
    expect(await rows()).toMatchObject([{ title: "X", due_at: Date.UTC(2026, 11, 5, 10, 0), created_at: NOW }]);
    expect(tg[0].body.text).toContain("05/12 17:00");
  });
  it("/add invalid shows usage", async () => {
    await send("/add 31/02 x");
    expect(await rows()).toHaveLength(0);
    expect(tg[0].body.text).toContain("Cú pháp:");
    expect(tg[0].body.text.split("\n").length).toBeLessThanOrEqual(16);
  });
  it("/list", async () => {
    await send("/add 05/12 A"); await send("/add 01/12 B"); tg.length = 0;
    await send("/list");
    const t = tg[0].body.text as string;
    expect(t.indexOf("B")).toBeLessThan(t.indexOf("A"));
  });
  it("/done and /del", async () => {
    await send("/add 05/12 A");
    await send("/done 1");
    expect((await rows())[0].done).toBe(1);
    tg.length = 0;
    await send("/del 99");
    expect(tg[0].body.text).toContain("Không tìm thấy");
    await send("/del 1");
    expect(await rows()).toHaveLength(0);
  });
});

describe("group etiquette", () => {
  it("ignores commands for other bots", async () => { await send("/start@other_bot"); expect(tg).toHaveLength(0); });
  it("accepts commands addressed to this bot", async () => { await send("/list@Deadline_Toi_Choi_Bot"); expect(tg).toHaveLength(1); });
  it("ignores unknown commands", async () => { await send("/weather"); expect(tg).toHaveLength(0); });
  it("ignores plain text", async () => { await send("chào cả nhóm"); expect(tg).toHaveLength(0); });
  it("/dl without text shows usage", async () => { await send("/dl"); expect(tg[0].body.text).toContain("/dl"); });
});

it("/clear deletes recent messages in batches of 100 and then shows the list", async () => {
  const { tg } = mockFetch();
  const env = makeEnv();
  await worker.fetch(req({ update_id: 1, message: { message_id: 250, chat: { id: 42 }, text: "/clear 250" } }), env);
  const del = tg.filter((c) => c.method === "deleteMessages");
  expect(del.map((c) => c.body.message_ids.length)).toEqual([100, 100, 50]);
  expect(del[0].body.message_ids[0]).toBe(250);
  expect(del[2].body.message_ids.at(-1)).toBe(1);
  expect(tg.at(-1)!.method).toBe("sendMessage");
});

it("/clear still deletes the recent messages when older ones in the batch cannot be deleted", async () => {
  const deleted = new Set<number>();
  let delCalls = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (url.endsWith("/deleteMessages")) {
      delCalls++;
      if (body.message_ids.some((i: number) => i <= 230)) return new Response(JSON.stringify({ ok: false, description: "message can't be deleted for everyone" }), { status: 400 });
      body.message_ids.forEach((i: number) => deleted.add(i));
    }
    return Response.json({ ok: true, result: {} });
  }));
  await worker.fetch(req({ update_id: 1, message: { message_id: 250, chat: { id: 42 }, text: "/clear" } }), makeEnv());
  for (let i = 231; i <= 250; i++) expect(deleted.has(i)).toBe(true);
  expect(deleted.has(230)).toBe(false);
  expect(delCalls).toBeLessThan(15);
});

it("fetch uses ctx.waitUntil when ExecutionContext is provided", async () => {
  const waitUntil = vi.fn();
  const res = await worker.fetch(req(msg("/list")), env, { waitUntil } as any);
  expect(res.status).toBe(200);
  expect(waitUntil).toHaveBeenCalledTimes(1);
  await waitUntil.mock.calls[0][0];
  expect(tg).toHaveLength(1);
});

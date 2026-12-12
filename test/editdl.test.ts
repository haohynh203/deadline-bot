import { it, expect, beforeEach, afterEach, vi } from "vitest";
import worker from "../src/index";
import * as db from "../src/db";
import { makeEnv, mockFetch, msg, req } from "./helpers";
import { vnToUtc } from "../src/time";
import type { Env } from "../src/env";

const t = (d: number, mo: number, h = 0, mi = 0) => vnToUtc(2026, mo, d, h, mi)!;
const NOW = t(25, 11, 7);
let env: Env; let reply: unknown; let tg: { method: string; body: any }[]; let prompts: string[];
const gem = (obj: unknown) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); env = makeEnv(); prompts = [];
  const m = mockFetch(() => reply); tg = m.tg;
  m.fn.mockImplementation(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (url.includes("api.telegram.org")) { tg.push({ method: url.split("/").pop()!, body }); return Response.json({ ok: true, result: { message_id: 1 } }); }
    prompts.push(body.contents[0].parts[0].text);
    return Response.json(reply);
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const last = () => tg.filter((c) => c.method === "sendMessage").at(-1)!.body;
const send = (text: string) => worker.fetch(req(msg(text)), env);

it("/editdl changes due, keeps title, re-arms warning; prompt includes current values", async () => {
  const id = await db.addDeadline(env.DB, "Nộp báo cáo", NOW, t(27, 11, 17));
  await env.DB.prepare("UPDATE deadlines SET warned = 1 WHERE id = ?").bind(id).run();
  reply = gem({ title: "Nộp báo cáo", due: "2026-11-28T17:00:00+07:00" });
  await send(`/editdl ${id} dời sang thứ 7 5h chiều`);
  expect(prompts[0]).toContain("Nộp báo cáo");
  expect(prompts[0]).toContain("27/11 17:00");
  const d = (await db.getById(env.DB, id))!;
  expect(d).toMatchObject({ title: "Nộp báo cáo", due_at: t(28, 11, 17), warned: 0 });
  expect(last().text).toContain("28/11 17:00");
});

it("/editdl bad id / unknown / ask / busy", async () => {
  await send("/editdl");
  expect(last().text).toContain("/editdl 3");
  await send("/editdl 99 x");
  expect(last().text).toContain("Không tìm thấy");
  const id = await db.addDeadline(env.DB, "A", NOW, t(27, 11, 17));
  reply = gem({ ask: "Dời sang ngày nào?" });
  await send(`/editdl ${id} dời`);
  expect(last().text).toBe("Dời sang ngày nào?");
  expect((await db.getById(env.DB, id))!.due_at).toBe(t(27, 11, 17));
});

it("/editdl re-arms the reminder only when due changes, without altering created_at", async () => {
  const id = await db.addDeadline(env.DB, "A", NOW - 1000, t(27, 11, 17));
  await env.DB.prepare("UPDATE deadlines SET warned = 1").run();
  reply = gem({ title: "B", due: "2026-11-27T17:00:00+07:00" });
  await send(`/editdl ${id} đổi tên B`);
  expect(await db.getById(env.DB, id)).toMatchObject({ title: "B", created_at: NOW - 1000, warned: 1 });
  reply = gem({ title: "B", due: "2026-11-28T17:00:00+07:00" });
  await send(`/editdl ${id} dời`);
  expect(await db.getById(env.DB, id)).toMatchObject({ created_at: NOW - 1000, warned: 0 });
});

it("/editdl can clear a due date, and renaming an undated task keeps created_at", async () => {
  const dated = await db.addDeadline(env.DB, "A", NOW - 1000, t(27, 11, 17));
  reply = gem({ title: "A", due: null });
  await send(`/editdl ${dated} bỏ hạn`);
  expect(await db.getById(env.DB, dated)).toMatchObject({ due_at: null, created_at: NOW - 1000 });

  const undated = await db.addDeadline(env.DB, "B", NOW - 5000, null);
  reply = gem({ title: "B mới", due: null });
  await send(`/editdl ${undated} đổi tên B mới`);
  expect(await db.getById(env.DB, undated)).toMatchObject({ title: "B mới", due_at: null, created_at: NOW - 5000 });
});

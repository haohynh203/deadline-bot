import { it, expect, beforeEach, afterEach, vi } from "vitest";
import { extract, extractVoice } from "../src/gemini";
import { makeEnv, mockFetch } from "./helpers";
import type { Env } from "../src/env";

const NOW = Date.UTC(2026, 11, 3, 0, 0);
let env: Env; let reply: unknown; let sent: any[];
const gem = (obj: unknown) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] });
beforeEach(() => { env = makeEnv(); sent = []; reply = gem({}); mockFetch(() => reply); const f = globalThis.fetch as any; globalThis.fetch = vi.fn(async (u: any, i: any) => { if (String(u).includes("generativelanguage")) sent.push(JSON.parse(i.body)); return f(u, i); }) as any; });
afterEach(() => vi.unstubAllGlobals());

it("keeps tasks without a due date, with note and the meeting label", async () => {
  reply = gem({ label: "họp 03/12", items: [
    { title: "Nộp báo cáo", due: "2026-12-05T17:00:00+07:00", note: null },
    { title: "Gọi khách", due: null, note: "số 0901" },
  ] });
  const r: any = await extract(env, "họp xong: ...", NOW);
  expect(r.items).toEqual([
    { title: "Nộp báo cáo", due: Date.UTC(2026, 11, 5, 10, 0), note: null, label: "họp 03/12", priority: 0, repeat: null },
    { title: "Gọi khách", due: null, note: "số 0901", label: "họp 03/12", priority: 0, repeat: null },
  ]);
});

it("an unparsable due becomes 'no due date' instead of dropping the task", async () => {
  reply = gem({ items: [{ title: "A", due: "tuần sau" }] });
  expect(((await extract(env, "a", NOW)) as any).items).toEqual([{ title: "A", due: null, note: null, label: null, priority: 0, repeat: null }]);
});

it("drops blank titles and caps the number of tasks", async () => {
  reply = gem({ items: [{ title: "  " }, ...Array.from({ length: 20 }, (_, i) => ({ title: `T${i}`, due: null }))] });
  const r: any = await extract(env, "a", NOW);
  expect(r.items).toHaveLength(12);
  expect(r.items[0].title).toBe("T0");
});

it("no tasks → asks back", async () => {
  reply = gem({ items: [], ask: "Bạn muốn ghi việc gì?" });
  expect(await extract(env, "alo", NOW)).toEqual({ ask: "Bạn muốn ghi việc gì?" });
});

it("note and label are length-bounded", async () => {
  reply = gem({ label: "x".repeat(200), items: [{ title: "A", due: null, note: "y".repeat(2000) }] });
  const it0: any = ((await extract(env, "a", NOW)) as any).items[0];
  expect(it0.note.length).toBeLessThanOrEqual(300);
  expect(it0.label.length).toBeLessThanOrEqual(40);
});

it("prompt tells the model not to invent due dates and to handle meeting notes", async () => {
  await extract(env, "a", NOW);
  const sys = sent[0].systemInstruction.parts[0].text as string;
  expect(sys).toContain("họp");
  expect(sys).toContain("null");
});

it("urgent wording becomes priority; a repeat rule is kept only when valid and the task has a due date", async () => {
  reply = gem({ items: [
    { title: "A", due: "2026-12-04T17:00:00+07:00", urgent: true, repeat: "weekly:5" },
    { title: "B", due: null, repeat: "daily" },
    { title: "C", due: "2026-12-04T17:00:00+07:00", repeat: "every blue moon" },
  ] });
  const r: any = await extract(env, "a", NOW);
  expect(r.items.map((i: any) => [i.priority, i.repeat])).toEqual([[1, "weekly:5"], [0, null], [0, null]]);
});

it("voice: sends the audio inline, asks for a transcript, returns the tasks and what was heard", async () => {
  reply = gem({ heard: "mai gọi khách", items: [{ title: "Gọi khách", due: null }] });
  const r: any = await extractVoice(env, "QUJD", "audio/ogg", NOW);
  const parts = sent[0].contents[0].parts;
  expect(parts[0].inlineData).toEqual({ mimeType: "audio/ogg", data: "QUJD" });
  expect(sent[0].systemInstruction.parts[0].text).toContain("ghi âm");
  expect(r.items[0].title).toBe("Gọi khách");
  expect(r.heard).toBe("mai gọi khách");
});

it("voice: nothing intelligible → asks back", async () => {
  reply = gem({ heard: "", items: [], ask: "Mình nghe không rõ, bạn nói lại nhé?" });
  expect(await extractVoice(env, "QUJD", "audio/ogg", NOW)).toEqual({ ask: "Mình nghe không rõ, bạn nói lại nhé?" });
});

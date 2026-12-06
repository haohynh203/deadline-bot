import { it, expect, beforeEach } from "vitest";
import * as db from "../src/db";
import { makeEnv } from "./helpers";
import type { Env } from "../src/env";

const H = 3600_000, DAY = 24 * H;
const T0 = Date.UTC(2026, 11, 3, 0, 0);
let env: Env;
beforeEach(() => { env = makeEnv(); });

it("stores a task without a due date, with note and label", async () => {
  const id = await db.addDeadline(env.DB, "Gọi khách", T0, null, { note: "số 0901", label: "họp 03/12" });
  expect(await db.getById(env.DB, id)).toMatchObject({ title: "Gọi khách", due_at: null, note: "số 0901", label: "họp 03/12", doing: 0, done: 0 });
});

it("listOpen: dated first by due, undated last", async () => {
  await db.addDeadline(env.DB, "no-due", T0, null);
  await db.addDeadline(env.DB, "later", T0, T0 + 5 * DAY);
  await db.addDeadline(env.DB, "soon", T0, T0 + DAY);
  expect((await db.listOpen(env.DB)).map((d) => d.title)).toEqual(["soon", "later", "no-due"]);
});

it("undated tasks are never due for a warning", async () => {
  await db.addDeadline(env.DB, "no-due", T0, null);
  expect(await db.dueForWarning(env.DB, T0 + 100 * DAY)).toHaveLength(0);
});

it("doing flag toggles; done clears it and stamps done_at", async () => {
  const id = await db.addDeadline(env.DB, "A", T0, null);
  await db.setDoing(env.DB, id, true);
  expect((await db.getById(env.DB, id))!.doing).toBe(1);
  await db.markDone(env.DB, id, T0 + H);
  expect(await db.getById(env.DB, id)).toMatchObject({ done: 1, doing: 0, done_at: T0 + H });
  expect(await db.setDoing(env.DB, id, true)).toBe(false); // a finished task cannot be "doing"
});

it("reopen brings a done task back", async () => {
  const id = await db.addDeadline(env.DB, "A", T0, null);
  await db.markDone(env.DB, id, T0);
  expect(await db.reopen(env.DB, id)).toBe(true);
  expect(await db.getById(env.DB, id)).toMatchObject({ done: 0, done_at: null });
  expect(await db.reopen(env.DB, id)).toBe(false);
});

it("listDone: newest first, includes tasks finished before done_at existed, and pages", async () => {
  const legacy = await db.addDeadline(env.DB, "legacy", T0 - 20 * DAY, null);
  await env.DB.prepare("UPDATE deadlines SET done = 1 WHERE id = ?").bind(legacy).run(); // finished by an older version: no done_at
  const b = await db.addDeadline(env.DB, "first", T0 - 5 * DAY, null);
  const c = await db.addDeadline(env.DB, "second", T0 - 4 * DAY, null);
  await db.markDone(env.DB, b, T0 - 2 * DAY);
  await db.markDone(env.DB, c, T0 - 1 * DAY);
  await db.addDeadline(env.DB, "still open", T0, null);
  expect((await db.listDone(env.DB, 0, 10)).map((d) => d.title)).toEqual(["second", "first", "legacy"]);
  expect((await db.listDone(env.DB, 0, 2)).map((d) => d.title)).toEqual(["second", "first"]);
  expect((await db.listDone(env.DB, 2, 2)).map((d) => d.title)).toEqual(["legacy"]);
});

it("notes append on a new line; null clears", async () => {
  const id = await db.addDeadline(env.DB, "A", T0, null);
  await db.appendNote(env.DB, id, "một");
  await db.appendNote(env.DB, id, "hai");
  expect((await db.getById(env.DB, id))!.note).toBe("một\nhai");
  await db.setNote(env.DB, id, null);
  expect((await db.getById(env.DB, id))!.note).toBeNull();
});

it("pending draft can be read and updated without consuming it", async () => {
  const id = await db.addPending(env.DB, { items: [1], skip: [] }, T0);
  await db.setPending(env.DB, id, { items: [1], skip: [0] });
  expect(await db.getPending(env.DB, id)).toEqual({ items: [1], skip: [0] });
  expect(await db.takePending(env.DB, id)).toEqual({ items: [1], skip: [0] });
  expect(await db.getPending(env.DB, id)).toBeNull();
});

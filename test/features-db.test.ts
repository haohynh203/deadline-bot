import { it, expect, beforeEach } from "vitest";
import * as db from "../src/db";
import { makeEnv } from "./helpers";
import type { Env } from "../src/env";

const H = 3600_000, DAY = 24 * H;
const T0 = Date.UTC(2026, 11, 3, 3, 0); // 03/12 10:00 VN (Thu)
let env: Env;
beforeEach(() => { env = makeEnv(); });
const add = (title: string, due: number | null = null, extra = {}) => db.addDeadline(env.DB, title, T0, due, extra);

it("remove hard-deletes a task", async () => {
  const id = await add("A", T0 + DAY);
  expect(await db.remove(env.DB, id)).toBe(true);
  expect(await db.remove(env.DB, id)).toBe(false);
  expect(await db.getById(env.DB, id)).toBeNull();
  expect(await db.listOpen(env.DB)).toHaveLength(0);
});

it("completing a repeating task creates the next one with the same details; reopening removes it", async () => {
  const id = await add("Báo cáo tuần", T0 + 2 * H, { note: "n", label: "l", repeat: "weekly:4" });
  const r = await db.completeTask(env.DB, id, T0);
  expect(r.ok).toBe(true);
  expect(r.next).toMatchObject({ due: T0 + 2 * H + 7 * DAY });
  expect(await db.getById(env.DB, r.next!.id)).toMatchObject({ title: "Báo cáo tuần", note: "n", label: "l", repeat: "weekly:4", done: 0, created_at: T0, due_at: T0 + 2 * H + 7 * DAY });
  expect(await db.reopen(env.DB, id)).toBe(true);
  expect(await db.getById(env.DB, r.next!.id)).toBeNull();
  expect((await db.getById(env.DB, id))!.next_id).toBeNull();
});

it("reopening keeps the next occurrence if it was already started", async () => {
  const id = await add("R", T0 + H, { repeat: "daily" });
  const r = await db.completeTask(env.DB, id, T0);
  await db.setDoing(env.DB, r.next!.id, true);
  await db.reopen(env.DB, id);
  expect(await db.getById(env.DB, r.next!.id)).not.toBeNull();
});

it("completing a task without a repeat, or a missing/already done one, creates nothing", async () => {
  const id = await add("A", T0 + H);
  expect(await db.completeTask(env.DB, id, T0)).toEqual({ ok: true, next: null });
  expect(await db.completeTask(env.DB, id, T0)).toEqual({ ok: false, next: null });
  expect(await db.completeTask(env.DB, 99, T0)).toEqual({ ok: false, next: null });
});

it("dueForReminder: on-time within 6h, ignores future, stale, undated, and done", async () => {
  const dueNow = await add("dueNow", T0 - 2 * H);
  await add("stale", T0 - 7 * H);
  await add("future", T0 + H);
  await add("undated");
  const done = await add("done", T0 - H); await db.markDone(env.DB, done, T0);
  expect((await db.dueForReminder(env.DB, T0)).map((d) => d.id)).toEqual([dueNow]);
  await db.setWarned(env.DB, dueNow);
  expect(await db.dueForReminder(env.DB, T0)).toHaveLength(0);
});

it("snooze and updateDeadline re-arm warned without overwriting created_at", async () => {
  const id = await add("A", T0 - H);
  await db.setWarned(env.DB, id);
  await db.snooze(env.DB, id, T0 + DAY);
  expect(await db.getById(env.DB, id)).toMatchObject({ warned: 0, created_at: T0, due_at: T0 + DAY });
  await db.setWarned(env.DB, id);
  await db.updateDeadline(env.DB, id, "B", T0 + 2 * DAY);
  expect(await db.getById(env.DB, id)).toMatchObject({ title: "B", warned: 0, created_at: T0, due_at: T0 + 2 * DAY });
});

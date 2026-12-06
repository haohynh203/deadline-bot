import { it, expect, beforeEach } from "vitest";
import * as db from "../src/db";
import { makeEnv } from "./helpers";
import type { Env } from "../src/env";

const H = 3600_000, DAY = 24 * H;
const T0 = Date.UTC(2026, 11, 3, 3, 0); // 03/12 10:00 VN (Thu)
let env: Env;
beforeEach(() => { env = makeEnv(); });
const add = (title: string, due: number | null = null, extra = {}) => db.addDeadline(env.DB, title, T0, due, extra);

it("soft delete hides a task everywhere, and restore brings it back", async () => {
  const id = await add("A", T0 + DAY);
  expect(await db.remove(env.DB, id, T0)).toBe(true);
  expect(await db.remove(env.DB, id, T0)).toBe(false);
  expect(await db.getById(env.DB, id)).toBeNull();
  expect(await db.listOpen(env.DB)).toHaveLength(0);
  expect(await db.dueForWarning(env.DB, T0 + 10 * DAY)).toHaveLength(0);
  expect(await db.markDone(env.DB, id, T0)).toBe(false);
  expect((await db.listTrash(env.DB, T0 - DAY)).map((d) => d.id)).toEqual([id]);
  expect(await db.restore(env.DB, [id])).toBe(1);
  expect(await db.getById(env.DB, id)).not.toBeNull();
  expect(await db.listTrash(env.DB, T0 - DAY)).toHaveLength(0);
});

it("a deleted done task leaves the done tab", async () => {
  const id = await add("A"); await db.markDone(env.DB, id, T0);
  await db.remove(env.DB, id, T0);
  expect(await db.listDone(env.DB, 0, 10)).toHaveLength(0);
});

it("discard really deletes (used by undo); purgeDeleted removes only old trash", async () => {
  const a = await add("fresh-trash"), b = await add("old-trash"), c = await add("mistake");
  await db.remove(env.DB, a, T0 - 1 * DAY);
  await db.remove(env.DB, b, T0 - 9 * DAY);
  await db.discard(env.DB, c);
  await db.purgeDeleted(env.DB, T0 - 7 * DAY);
  const left = (await env.DB.prepare("SELECT title FROM deadlines ORDER BY id").all()).results.map((r: any) => r.title);
  expect(left).toEqual(["fresh-trash"]);
});

it("priority toggles and sorts first within the same due order", async () => {
  await add("later", T0 + 2 * DAY); const hot = await add("hot", T0 + 3 * DAY); await add("sooner", T0 + DAY);
  expect(await db.togglePriority(env.DB, hot)).toBe(true);
  expect((await db.listOpen(env.DB)).map((d) => d.title)).toEqual(["hot", "sooner", "later"]);
  await db.togglePriority(env.DB, hot);
  expect((await db.listOpen(env.DB)).map((d) => d.title)).toEqual(["sooner", "later", "hot"]);
});

it("completing a repeating task creates the next one with the same details; reopening removes it", async () => {
  const id = await add("Báo cáo tuần", T0 + 2 * H, { note: "n", label: "l", repeat: "weekly:4", priority: 1 });
  const r = await db.completeTask(env.DB, id, T0);
  expect(r.ok).toBe(true);
  expect(r.next).toMatchObject({ due: T0 + 2 * H + 7 * DAY });
  expect(await db.getById(env.DB, r.next!.id)).toMatchObject({ title: "Báo cáo tuần", note: "n", label: "l", repeat: "weekly:4", priority: 1, done: 0, created_at: T0, due_at: T0 + 2 * H + 7 * DAY });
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

it("overdueToNudge: only recently overdue, only once, not for undated or finished", async () => {
  const fresh = await add("fresh", T0 - 2 * H);
  await add("stale", T0 - 2 * DAY);
  await add("undated");
  const done = await add("done", T0 - H); await db.markDone(env.DB, done, T0);
  expect((await db.overdueToNudge(env.DB, T0)).map((d) => d.id)).toEqual([fresh]);
  await db.setOverdueAsked(env.DB, fresh);
  expect(await db.overdueToNudge(env.DB, T0)).toHaveLength(0);
});

it("moving the due date re-arms both the 80% warning and the overdue question", async () => {
  const id = await add("A", T0 - H);
  await db.setWarned(env.DB, id); await db.setOverdueAsked(env.DB, id);
  await db.snooze(env.DB, id, T0 + DAY, T0);
  expect(await db.getById(env.DB, id)).toMatchObject({ warned: 0, overdue_asked: 0 });
});

it("stats helpers", async () => {
  const a = await add("on time", T0 + DAY), b = await add("late", T0 - DAY), c = await add("old");
  await db.markDone(env.DB, a, T0 - H); await db.markDone(env.DB, b, T0 - 2 * H);
  expect((await db.listDoneBetween(env.DB, T0 - DAY, T0)).map((d) => d.title).sort()).toEqual(["late", "on time"]);
  expect(await db.countCreatedBetween(env.DB, T0 - H, T0 + H)).toBe(3);
  expect(await db.countCreatedBetween(env.DB, T0 + H, T0 + 2 * H)).toBe(0);
  void c;
});

it("listOverdue returns open dated tasks past their due time", async () => {
  await add("late", T0 - H); await add("future", T0 + H); await add("undated");
  expect((await db.listOverdue(env.DB, T0)).map((d) => d.title)).toEqual(["late"]);
});

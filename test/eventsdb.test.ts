import { describe, it, expect } from "vitest";
import * as db from "../src/db";
import { fakeD1 } from "./helpers";
import { vnToUtc } from "../src/time";

const t = (d: number, mo: number, h = 0) => vnToUtc(2026, mo, d, h, 0)!;
const base: db.NewEvent = { title: "Đi chơi", note: null, start_at: t(29, 11, 18), end_at: null, all_day: 0, rrule: null, until_at: null, remind_min: 30 };

describe("events db", () => {
  it("round-trips nulls", async () => {
    const d = fakeD1();
    const id = await db.addEvent(d, base, 1);
    expect(await db.getEvent(d, id)).toMatchObject({ ...base, id, created_at: 1 });
  });
  it("eventsInRange", async () => {
    const d = fakeD1();
    await db.addEvent(d, base, 1);
    await db.addEvent(d, { ...base, title: "old", start_at: t(1, 11, 8) }, 1);
    await db.addEvent(d, { ...base, title: "series", start_at: t(1, 11, 8), rrule: "daily" }, 1);
    await db.addEvent(d, { ...base, title: "ended", start_at: t(1, 11, 8), rrule: "daily", until_at: t(5, 11) }, 1);
    const r = await db.eventsInRange(d, t(23, 11), t(30, 11));
    expect(r.map((e) => e.title).sort()).toEqual(["series", "Đi chơi"].sort());
  });
  it("update, reminded, remove", async () => {
    const d = fakeD1();
    const id = await db.addEvent(d, base, 1);
    expect(await db.updateEvent(d, id, { ...base, title: "Đi ăn" })).toBe(true);
    expect((await db.getEvent(d, id))!.title).toBe("Đi ăn");
    expect(await db.markReminded(d, id, 5)).toBe(true);
    expect(await db.markReminded(d, id, 5)).toBe(false);
    await db.addException(d, id, 7);
    expect(await db.exceptionKeys(d)).toEqual(new Set([`${id}:7`]));
    expect(await db.removeEvent(d, id)).toBe(true);
    expect(await db.exceptionKeys(d)).toEqual(new Set());
    expect(await db.markReminded(d, id, 5)).toBe(true);
  });
});

import { describe, it, expect } from "vitest";
import { expand, overlaps, weekStart, dayStart, freeSlots, type EventRow } from "../src/events";
import { vnToUtc, VN_OFFSET } from "../src/time";

const t = (d: number, mo: number, h = 0, mi = 0) => vnToUtc(2026, mo, d, h, mi)!;
const H = 3600_000;
let nextId = 1;
const ev = (p: Partial<EventRow>): EventRow => ({
  id: nextId++, title: "x", note: null, start_at: t(29, 11, 18), end_at: t(29, 11, 22), all_day: 0,
  rrule: null, until_at: null, remind_min: 30, created_at: 0, ...p,
});
const vnDow = (ms: number) => new Date(ms + VN_OFFSET).getUTCDay();

describe("expand", () => {
  it("one-off in window / outside excluded", () => {
    const e = ev({});
    expect(expand([e], t(23, 11), t(30, 11), new Set())).toHaveLength(1);
    expect(expand([e], t(30, 11), t(7, 12), new Set())).toHaveLength(0);
  });
  it("daily over 3 days", () => {
    const e = ev({ start_at: t(1, 12, 8), end_at: t(1, 12, 9), rrule: "daily" });
    const o = expand([e], t(1, 12), t(4, 12), new Set());
    expect(o.map((x) => x.start)).toEqual([t(1, 12, 8), t(2, 12, 8), t(3, 12, 8)]);
    expect(o[1].end).toBe(t(2, 12, 9));
  });
  it("weekly:1,3 over two weeks", () => {
    const e = ev({ start_at: t(30, 11, 7), end_at: t(30, 11, 9), rrule: "weekly:1,3" }); // starts Mon 30/11
    const o = expand([e], t(30, 11), t(14, 12), new Set());
    expect(o).toHaveLength(4);
    expect(o.map((x) => vnDow(x.start))).toEqual([1, 3, 1, 3]);
  });
  it("expands weekly on VN weekday for 06:30 VN = previous UTC day", () => {
    const e = ev({ start_at: t(30, 11, 6, 30), end_at: null, rrule: "weekly:1" });
    const o = expand([e], t(30, 11), t(14, 12), new Set());
    expect(o.map((x) => vnDow(x.start))).toEqual([1, 1]);
    expect(o[0].end).toBeNull();
  });
  it("until_at stops series; exception hides occurrence", () => {
    const e = ev({ start_at: t(1, 12, 8), end_at: null, rrule: "daily", until_at: t(2, 12, 23) });
    expect(expand([e], t(1, 12), t(10, 12), new Set())).toHaveLength(2);
    expect(expand([e], t(1, 12), t(10, 12), new Set([`${e.id}:${t(1, 12, 8)}`]))).toHaveLength(1);
  });
  it("series does not occur before its start", () => {
    const e = ev({ start_at: t(10, 12, 8), end_at: null, rrule: "daily" });
    expect(expand([e], t(1, 12), t(11, 12), new Set())).toHaveLength(1);
  });
});

describe("overlaps", () => {
  it("null end counts 1h", () => {
    const occs = expand([ev({ end_at: null })], t(29, 11), t(30, 11), new Set());
    expect(overlaps(occs, t(29, 11, 18, 30), t(29, 11, 19))).toHaveLength(1);
    expect(overlaps(occs, t(29, 11, 19), t(29, 11, 20))).toHaveLength(0);
    expect(overlaps(occs, t(29, 11, 17), null)).toHaveLength(0);
    expect(overlaps(occs, t(29, 11, 17, 30), null)).toHaveLength(1);
  });
});

describe("week/day", () => {
  it("weekStart of Sun 30/11/2026? (Mon 30/11) and Sun 29/11 23:00", () => {
    expect(weekStart(t(29, 11, 23))).toBe(t(23, 11));
    expect(weekStart(t(30, 11, 0))).toBe(t(30, 11));
    expect(dayStart(t(29, 11, 6))).toBe(t(29, 11));
  });
});

describe("freeSlots", () => {
  it("day with 18–22 event", () => {
    const occs = expand([ev({})], t(29, 11), t(30, 11), new Set());
    expect(freeSlots(occs, t(29, 11), t(30, 11), 0)).toEqual([{ start: t(29, 11, 8), end: t(29, 11, 18) }]);
    expect(freeSlots(occs, t(29, 11), t(30, 11), 11 * H)).toEqual([]);
  });
  it("all-day event blocks the day", () => {
    const occs = expand([ev({ start_at: t(29, 11), end_at: t(30, 11), all_day: 1 })], t(29, 11), t(30, 11), new Set());
    expect(freeSlots(occs, t(29, 11), t(30, 11), 0)).toEqual([]);
  });
  it("free slots clip to now", () => {
    expect(freeSlots([], t(29, 11, 10, 15), t(30, 11), 0)).toEqual([{ start: t(29, 11, 10, 15), end: t(29, 11, 22) }]);
  });
});

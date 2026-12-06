import { it, expect } from "vitest";
import { nextDue, repeatLabel } from "../src/repeat";

const vn = (y: number, mo: number, d: number, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h - 7, mi); // VN wall clock → UTC ms

it("daily: next day, same time of day", () => {
  expect(nextDue("daily", vn(2026, 12, 3, 17), vn(2026, 12, 3, 12))).toBe(vn(2026, 12, 4, 17));
});

it("daily: finished late, skips to the first occurrence after now", () => {
  expect(nextDue("daily", vn(2026, 12, 3, 17), vn(2026, 12, 6, 9))).toBe(vn(2026, 12, 6, 17));
  expect(nextDue("daily", vn(2026, 12, 3, 17), vn(2026, 12, 6, 18))).toBe(vn(2026, 12, 7, 17));
});

it("weekly: the next listed weekday (1=Mon … 7=Sun), also across the week boundary", () => {
  // 03/12/2026 is Thursday
  expect(nextDue("weekly:5", vn(2026, 12, 3, 17), vn(2026, 12, 3, 12))).toBe(vn(2026, 12, 4, 17));
  expect(nextDue("weekly:1,4", vn(2026, 12, 3, 17), vn(2026, 12, 3, 12))).toBe(vn(2026, 12, 7, 17));
  expect(nextDue("weekly:7", vn(2026, 12, 3, 8), vn(2026, 12, 3, 9))).toBe(vn(2026, 12, 6, 8));
});

it("monthly: same day next month, clamped to the end of short months and back to 31 afterwards", () => {
  expect(nextDue("monthly", vn(2026, 12, 15, 9), vn(2026, 12, 15, 10))).toBe(vn(2027, 1, 15, 9));
  expect(nextDue("monthly", vn(2027, 1, 31, 9), vn(2027, 1, 31, 10))).toBe(vn(2027, 2, 28, 9));
  expect(nextDue("monthly", vn(2027, 1, 31, 9), vn(2027, 3, 1, 0))).toBe(vn(2027, 3, 31, 9));
});

it("rejects unknown rules", () => {
  expect(nextDue("yearly", 1, 2)).toBeNull();
  expect(nextDue("weekly:9", 1, 2)).toBeNull();
});

it("labels", () => {
  expect(repeatLabel("daily")).toBe("hằng ngày");
  expect(repeatLabel("monthly")).toBe("hằng tháng");
  expect(repeatLabel("weekly:1,5")).toBe("T2, T6 hằng tuần");
  expect(repeatLabel("weekly:7")).toBe("CN hằng tuần");
});

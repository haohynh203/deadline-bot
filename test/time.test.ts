import { describe, it, expect } from "vitest";
import { parseAddArgs, warnAt, formatVN, vnHourMinute } from "../src/time";

const now = Date.UTC(2026, 10, 25, 0, 0); // 25/11 07:00 VN

describe("parseAddArgs", () => {
  it("date+time", () => expect(parseAddArgs("05/12 17:00 Nộp báo cáo", now)).toEqual({ title: "Nộp báo cáo", due: Date.UTC(2026, 11, 5, 10, 0) }));
  it("default 23:59", () => expect(parseAddArgs("05/12 Nộp", now)?.due).toBe(Date.UTC(2026, 11, 5, 16, 59)));
  it("rolls past date to next year", () => expect(parseAddArgs("01/01 x", now)?.due).toBe(Date.UTC(2027, 0, 1, 16, 59)));
  it("explicit year", () => expect(parseAddArgs("05/12/2027 x", now)?.due).toBe(Date.UTC(2027, 11, 5, 16, 59)));
  it("invalid date", () => expect(parseAddArgs("31/02 x", now)).toBeNull());
  it("bad time", () => expect(parseAddArgs("05/12 25:00 x", now)).toBeNull());
  it("no title", () => expect(parseAddArgs("05/12", now)).toBeNull());
  it("garbage", () => expect(parseAddArgs("hello", now)).toBeNull());
});

it("warnAt", () => expect(warnAt(0, 1000)).toBe(800));
it("formatVN", () => expect(formatVN(Date.UTC(2026, 11, 5, 10, 0))).toBe("05/12 17:00"));
it("vnHourMinute", () => expect(vnHourMinute(now)).toEqual({ h: 7, m: 0 }));

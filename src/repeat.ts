import { dayStart } from "./events";
import { DAY, VN_OFFSET } from "./time";

/** Repeat rules: "daily", "monthly" (same day of the month), "weekly:1,4" (1 = Monday … 7 = Sunday). */
export const REPEAT_RE = /^(daily|monthly|weekly:[1-7](,[1-7])*)$/;

const isoDow = (day: number) => new Date(day + VN_OFFSET).getUTCDay() || 7;

/** The first occurrence strictly after `now`, counted from `due` and keeping its time of day. Null for an unknown rule. */
export function nextDue(rule: string, due: number, now: number): number | null {
  if (!REPEAT_RE.test(rule)) return null;
  const tod = due - dayStart(due);
  const dom = new Date(due + VN_OFFSET).getUTCDate();
  const weekdays = rule.startsWith("weekly:") ? new Set(rule.slice(7).split(",").map(Number)) : null;
  let day = dayStart(due);
  for (let i = 0; i < 800; i++) {
    if (rule === "daily") day += DAY;
    else if (weekdays) { do day += DAY; while (!weekdays.has(isoDow(day))); }
    else {
      const t = new Date(day + VN_OFFSET);
      const y = t.getUTCFullYear(), m = t.getUTCMonth() + 1;
      const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      day = Date.UTC(y, m, Math.min(dom, daysInMonth)) - VN_OFFSET;
    }
    if (day + tod > now) return day + tod;
  }
  return null;
}

export function repeatLabel(rule: string): string {
  if (rule === "daily") return "hằng ngày";
  if (rule === "monthly") return "hằng tháng";
  const days = rule.slice(7).split(",").map((d) => (d === "7" ? "CN" : `T${+d + 1}`));
  return `${days.join(", ")} hằng tuần`;
}

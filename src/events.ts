import { VN_OFFSET, HOUR, DAY } from "./time";

export type EventRow = {
  id: number; title: string; note: string | null; start_at: number; end_at: number | null;
  all_day: number; rrule: string | null; until_at: number | null; remind_min: number; created_at: number;
};
/** One concrete occurrence; end null = no end given. */
export type Occurrence = { ev: EventRow; start: number; end: number | null };

/** 00:00 VN of the day containing ms (as UTC ms). */
export const dayStart = (ms: number) => Math.floor((ms + VN_OFFSET) / DAY) * DAY - VN_OFFSET;
/** ISO weekday (1=Mon..7=Sun) in VN time. */
export const isoDow = (ms: number) => new Date(ms + VN_OFFSET).getUTCDay() || 7;
/** Monday 00:00 VN of the week containing ms. */
export const weekStart = (ms: number) => { const d = dayStart(ms); return d - (isoDow(d) - 1) * DAY; };

export const busyEnd = (o: Occurrence) => o.end ?? o.start + HOUR;

function matcher(rrule: string, startAt: number): ((day: number) => boolean) | null {
  if (rrule === "daily") return () => true;
  if (rrule === "monthly") {
    const dom = new Date(startAt + VN_OFFSET).getUTCDate();
    return (day) => {
      const t = new Date(day + VN_OFFSET);
      const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
      return t.getUTCDate() === Math.min(dom, last);
    };
  }
  if (rrule.startsWith("weekly:")) {
    const days = new Set(rrule.slice(7).split(",").map(Number));
    return (day) => days.has(isoDow(day));
  }
  return null;
}

export function expand(evs: EventRow[], from: number, to: number, exceptions: Set<string>): Occurrence[] {
  const out: Occurrence[] = [];
  for (const ev of evs) {
    const dur = ev.end_at === null ? null : ev.end_at - ev.start_at;
    const push = (start: number) => {
      // keep occurrences that overlap the window, including ones already in progress at `from`
      if (start >= to || start + (dur ?? HOUR) <= from || exceptions.has(`${ev.id}:${start}`)) return;
      out.push({ ev, start, end: dur === null ? null : start + dur });
    };
    if (!ev.rrule) { push(ev.start_at); continue; }
    const match = matcher(ev.rrule, ev.start_at);
    if (!match) continue;
    const tod = ev.start_at - dayStart(ev.start_at);
    const back = Math.ceil((dur ?? HOUR) / DAY) * DAY; // look back far enough for overnight/multi-day occurrences
    for (let d = Math.max(dayStart(from) - back, dayStart(ev.start_at)); d < to; d += DAY) {
      const start = d + tod;
      if (ev.until_at !== null && start > ev.until_at) break;
      if (start >= ev.start_at && match(d)) push(start);
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

export function overlaps(occs: Occurrence[], start: number, end: number | null): Occurrence[] {
  const e = end ?? start + HOUR;
  return occs.filter((o) => o.start < e && busyEnd(o) > start);
}

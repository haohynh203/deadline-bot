import { VN_OFFSET, HOUR, DAY } from "./time";

export type EventRow = {
  id: number; title: string; note: string | null; start_at: number; end_at: number | null;
  all_day: number; rrule: string | null; until_at: number | null; remind_min: number; created_at: number;
};
/** One concrete occurrence; end null = no end given. */
export type Occurrence = { ev: EventRow; start: number; end: number | null };

export const WINDOW_START_H = 8;
export const WINDOW_END_H = 22;

/** 00:00 VN of the day containing ms (as UTC ms). */
export const dayStart = (ms: number) => Math.floor((ms + VN_OFFSET) / DAY) * DAY - VN_OFFSET;
/** ISO weekday (1=Mon..7=Sun) in VN time. */
const isoDow = (ms: number) => ((new Date(ms + VN_OFFSET).getUTCDay() + 6) % 7) + 1;
/** Monday 00:00 VN of the week containing ms. */
export const weekStart = (ms: number) => { const d = dayStart(ms); return d - (isoDow(d) - 1) * DAY; };

export const busyEnd = (o: Occurrence) => o.end ?? o.start + HOUR;

function matches(rrule: string, day: number, startAt: number): boolean {
  if (rrule === "daily") return true;
  if (rrule === "monthly") {
    const dom = new Date(startAt + VN_OFFSET).getUTCDate();
    const t = new Date(day + VN_OFFSET);
    const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    return t.getUTCDate() === Math.min(dom, last);
  }
  if (rrule.startsWith("weekly:")) return rrule.slice(7).split(",").map(Number).includes(isoDow(day));
  return false;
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
    if (!ev.rrule) {
      // one-off: include if it overlaps the window (multi-hour/all-day events starting earlier still count)
      const end = ev.end_at ?? ev.start_at + HOUR;
      if (ev.start_at < to && end > from && !exceptions.has(`${ev.id}:${ev.start_at}`)) out.push({ ev, start: ev.start_at, end: ev.end_at });
      continue;
    }
    const tod = ev.start_at - dayStart(ev.start_at);
    const back = Math.ceil((dur ?? HOUR) / DAY) * DAY; // look back far enough for overnight/multi-day occurrences
    for (let d = Math.max(dayStart(from) - back, dayStart(ev.start_at)); d < to; d += DAY) {
      const start = d + tod;
      if (ev.until_at !== null && start > ev.until_at) break;
      if (start >= ev.start_at && matches(ev.rrule, d, ev.start_at)) push(start);
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

export function overlaps(occs: Occurrence[], start: number, end: number | null): Occurrence[] {
  const e = end ?? start + HOUR;
  return occs.filter((o) => o.start < e && busyEnd(o) > start);
}

export function freeSlots(occs: Occurrence[], from: number, to: number, minMs: number): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  for (let d = dayStart(from); d < to; d += DAY) {
    let cur = Math.max(d + WINDOW_START_H * HOUR, from);
    const stop = Math.min(d + WINDOW_END_H * HOUR, to);
    for (const o of occs) {
      const s = o.start, e = busyEnd(o);
      if (e <= cur || s >= stop) continue;
      if (s > cur && s - cur >= minMs) out.push({ start: cur, end: s });
      cur = Math.max(cur, e);
    }
    if (stop > cur && stop - cur >= minMs) out.push({ start: cur, end: stop });
  }
  return out.filter((s) => s.end > s.start);
}

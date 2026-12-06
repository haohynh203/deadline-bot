export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const VN_OFFSET = 7 * HOUR;

const pad = (n: number) => String(n).padStart(2, "0");

/** Local VN wall-clock → UTC ms, or null if the date is invalid. */
export function vnToUtc(y: number, mo: number, d: number, h: number, mi: number): number | null {
  if (h > 23 || mi > 59) return null;
  const ms = Date.UTC(y, mo - 1, d, h, mi);
  const t = new Date(ms);
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return ms - VN_OFFSET;
}

export function parseAddArgs(text: string, now: number): { title: string; due: number } | null {
  const m = text.trim().match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?:\s+(\d{1,2})[:h](\d{2}))?\s+(.+)$/s);
  if (!m) return null;
  const [, d, mo, y, h, mi, title] = m;
  const hh = h ? +h : 23, mm = mi ? +mi : 59;
  const nowYear = new Date(now + VN_OFFSET).getUTCFullYear();
  let due = vnToUtc(y ? +y : nowYear, +mo, +d, hh, mm);
  if (due === null) return null;
  if (!y && due < now) due = vnToUtc(nowYear + 1, +mo, +d, hh, mm);
  if (due === null || !title.trim()) return null;
  return { title: title.trim(), due };
}

export const warnAt = (created: number, due: number) => created + 0.8 * (due - created);

export function formatVN(ms: number): string {
  const t = new Date(ms + VN_OFFSET);
  return `${pad(t.getUTCDate())}/${pad(t.getUTCMonth() + 1)} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`;
}

export function vnHourMinute(ms: number) {
  const t = new Date(ms + VN_OFFSET);
  return { h: t.getUTCHours(), m: t.getUTCMinutes() };
}

/** "Thứ Tư, 2026-11-25 07:00" for prompts. */
export function vnNowString(ms: number): string {
  const t = new Date(ms + VN_OFFSET);
  const days = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
  return `${days[t.getUTCDay()]}, ${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`;
}

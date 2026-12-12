import type { Env } from "./env";
import type { EventDraft } from "./gemini";
import * as db from "./db";
import { renderList, renderSummary, renderDay, navRow, clip, escapeHtml, shortLabel, type Keyboard } from "./format";
import { expand, dayStart, type Occurrence } from "./events";
import { renderDetail, renderWeekTracking, renderReport, partitionOpenForPeriod } from "./taskview";
import { DAY, formatVN } from "./time";

export type View = { text: string; keyboard?: Keyboard };

export const draftOcc = (d: EventDraft, id = 0): Occurrence => ({ ev: { ...d, id, created_at: 0 }, start: d.start_at, end: d.end_at });

/** The only button on a saved item: it asks what to change (the answer is a reply to that question). */
export const editKeyboard = (kind: "t" | "e", id: number): Keyboard => ({ inline_keyboard: [[{ text: "Sửa", callback_data: `ed:${kind}:${id}` }]] });

export const undoKeyboard = (ids: number[]): Keyboard => ({ inline_keyboard: [[{ text: "Hoàn tác", callback_data: `un:${ids.join(",")}` }]] });

export async function occurrencesIn(env: Env, from: number, to: number): Promise<Occurrence[]> {
  return expand(await db.eventsInRange(env.DB, from, to), from, to, await db.exceptionKeys(env.DB, from, to));
}

const lower = (s: string) => s.toLocaleLowerCase("vi");
const matches = (d: db.Deadline, kw: string) => [d.title, d.label, d.note].some((f) => f && lower(f).includes(lower(kw)));

export async function listView(env: Env, now: number, kw?: string, offset = 0): Promise<View> {
  const all = await db.listOpen(env.DB);
  const items = kw ? all.filter((d) => matches(d, kw)) : all;
  const start = offset > 0 && offset >= items.length ? 0 : offset;
  const header = kw ? `<b>Việc cần làm</b> · “${escapeHtml(kw)}” · ${items.length} việc` : undefined;
  return renderList(items, now, header, false, start, kw);
}

export async function summaryView(env: Env, now: number): Promise<View> {
  const agenda = await todayView(env, now, "");
  return renderSummary(await db.listOpen(env.DB), now, agenda.text.trim());
}

export async function detailView(env: Env, id: number, now: number): Promise<View | null> {
  const d = await db.getById(env.DB, id);
  return d ? renderDetail(d, now) : null;
}

export async function todayView(env: Env, now: number, title = "<b>Hôm nay</b>"): Promise<View> {
  const day = dayStart(now);
  const text = clip(`${title}\n\n${renderDay(await occurrencesIn(env, day, day + DAY), await db.listOpen(env.DB), day)}`);
  return { text, keyboard: { inline_keyboard: [navRow("today")] } };
}

export async function weekView(env: Env, ws: number, now: number): Promise<View> {
  const to = ws + 7 * DAY;
  const [occs, done, open] = await Promise.all([occurrencesIn(env, ws, to), db.listDoneBetween(env.DB, ws, to), db.listOpen(env.DB)]);
  const { inPeriod, carry } = partitionOpenForPeriod(open, ws, to, now >= ws && now < to);
  return renderWeekTracking({ ws, occs, done, inPeriod, carry }, now);
}

export async function reportView(env: Env, from: number, to: number, now: number, weekly = to - from === 7 * DAY, kw?: string): Promise<View> {
  const [doneRaw, openRaw] = await Promise.all([db.listDoneBetween(env.DB, from, to), db.listOpen(env.DB)]);
  const done = kw ? doneRaw.filter((d) => matches(d, kw)) : doneRaw;
  const open = kw ? openRaw.filter((d) => matches(d, kw)) : openRaw;
  const { inPeriod, carry } = partitionOpenForPeriod(open, from, to, now >= from && now < to);
  return renderReport({ from, to, done, inPeriod, carry, weekly, kw }, now);
}

export async function findView(env: Env, kw: string, now: number): Promise<View> {
  const found = (await db.listAll(env.DB)).filter((d) => matches(d, kw));
  if (!found.length) return { text: `Không tìm thấy việc nào khớp “${escapeHtml(kw)}”.`, keyboard: { inline_keyboard: [navRow("list")] } };
  const shown = found.slice(0, 30);
  const lines = shown.map((d) => {
    const icon = d.done ? "✅" : d.doing ? "🔵" : "⬜";
    const ts = d.done ? (d.done_at ? formatVN(d.done_at) : "") : d.due_at !== null ? formatVN(d.due_at) : "";
    const meta = [ts, d.label ? `<i>${escapeHtml(d.label)}</i>` : "", d.note ? "✎" : "", `/t${d.id}`].filter(Boolean).join(" · ");
    return `${icon} <b>${escapeHtml(shortLabel(d.title, 90))}</b>\n   ${meta}`;
  });
  const head = `🔎 <b>Tìm “${escapeHtml(kw)}”</b> · ${found.length} kết quả${found.length > 30 ? " (hiện 30)" : ""}`;
  return { text: clip(`${head}\n\n${lines.join("\n")}`, 4000), keyboard: { inline_keyboard: [navRow("list")] } };
}

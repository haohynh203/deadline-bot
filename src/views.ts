import type { Env } from "./env";
import type { EventDraft } from "./gemini";
import * as db from "./db";
import { renderList, renderSummary, renderDay, renderWeek, navRow, clip, escapeHtml, type Keyboard } from "./format";
import { expand, dayStart, type Occurrence } from "./events";
import { renderDetail, renderDone, renderTrash, DONE_PAGE, TRASH_DAYS } from "./taskview";
import { DAY } from "./time";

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

/** Open tasks; with `kw`, only those whose title, label or note contains it. */
/** Telegram rejects callback data over 64 bytes, so a long list is cut; whatever does not fit stays restorable from /trash. */
export const restoreKeyboard = (ids: number[]): Keyboard => {
  let data = "rs:";
  for (const id of ids) {
    const next = data + (data === "rs:" ? "" : ",") + id;
    if (next.length > 64) break;
    data = next;
  }
  return { inline_keyboard: [[{ text: "Khôi phục", callback_data: data }]] };
};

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

/** One page of finished tasks; asks for one extra row to know whether an older page exists. */
export async function doneView(env: Env, now: number, offset = 0): Promise<View> {
  const rows = await db.listDone(env.DB, offset, DONE_PAGE + 1);
  if (!rows.length && offset > 0) return doneView(env, now, 0); // the page emptied (e.g. everything reopened)
  return renderDone(rows.slice(0, DONE_PAGE), now, offset, rows.length > DONE_PAGE);
}

export async function trashView(env: Env, now: number): Promise<View> {
  return renderTrash(await db.listTrash(env.DB, now - TRASH_DAYS * DAY), now);
}

export async function detailView(env: Env, id: number, now: number): Promise<View | null> {
  const d = await db.getById(env.DB, id);
  return d ? renderDetail(d, now) : null;
}

export async function todayView(env: Env, now: number, title = "<b>Hôm nay</b>"): Promise<View> {
  const day = dayStart(now);
  const text = clip(`${title}\n\n${renderDay(await occurrencesIn(env, day, day + DAY), await db.listOpen(env.DB), day, now)}`);
  return { text, keyboard: { inline_keyboard: [navRow("today")] } };
}

export async function weekView(env: Env, weekStartMs: number, now: number): Promise<View> {
  return renderWeek(await occurrencesIn(env, weekStartMs, weekStartMs + 7 * DAY), await db.listOpen(env.DB), weekStartMs, now);
}

import type { EventRow } from "./events";
import { nextDue } from "./repeat";

/** A task. `due_at` is null for tasks without a deadline (never warned). Status: done → ✅, else doing → 🔵, else ⬜. */
export type Deadline = {
  id: number; title: string; created_at: number; due_at: number | null; warned: number; done: number;
  doing: number; note: string | null; label: string | null; done_at: number | null;
  deleted_at: number | null; priority: number; repeat: string | null; next_id: number | null; overdue_asked: number;
};

type Extra = { note?: string | null; label?: string | null; repeat?: string | null };

export async function addDeadline(db: D1Database, title: string, created: number, due: number | null, extra: Extra = {}): Promise<number> {
  const r = await db.prepare("INSERT INTO deadlines (title, created_at, due_at, note, label, priority, repeat) VALUES (?, ?, ?, ?, ?, 0, ?)")
    .bind(title, created, due, extra.note ?? null, extra.label ?? null, extra.repeat ?? null).run();
  return Number(r.meta.last_row_id);
}

const LIVE = "deleted_at IS NULL";

/** Open tasks: dated ones by due time, then those without a deadline in creation order. */
export async function listOpen(db: D1Database): Promise<Deadline[]> {
  return (await db.prepare(`SELECT * FROM deadlines WHERE done = 0 AND ${LIVE} ORDER BY due_at IS NULL, due_at, id`).all<Deadline>()).results;
}

/** All live tasks (open first, then completed, newest first). */
export async function listAll(db: D1Database): Promise<Deadline[]> {
  return (await db.prepare(`SELECT * FROM deadlines WHERE ${LIVE} ORDER BY done ASC, COALESCE(done_at, due_at, created_at) DESC, id DESC`).all<Deadline>()).results;
}

export async function listDoneBetween(db: D1Database, from: number, to: number): Promise<Deadline[]> {
  const { results } = await db.prepare(
    `SELECT * FROM deadlines WHERE done = 1 AND ${LIVE} AND done_at >= ?1 AND done_at < ?2
     UNION ALL
     SELECT * FROM deadlines WHERE done = 1 AND ${LIVE} AND done_at IS NULL AND created_at >= ?1 AND created_at < ?2`,
  ).bind(from, to).all<Deadline>();
  return results.sort((a, b) => (a.done_at ?? a.created_at) - (b.done_at ?? b.created_at) || a.id - b.id);
}

export async function markDone(db: D1Database, id: number, now: number): Promise<boolean> {
  return (await db.prepare(`UPDATE deadlines SET done = 1, doing = 0, done_at = ? WHERE id = ? AND done = 0 AND ${LIVE}`).bind(now, id).run()).meta.changes > 0;
}

/** Marks a task done; a repeating task with a due date gets its next occurrence (first one after `now`). */
export async function completeTask(db: D1Database, id: number, now: number): Promise<{ ok: boolean; next: { id: number; due: number } | null }> {
  const t = await db.prepare(`UPDATE deadlines SET done = 1, doing = 0, done_at = ? WHERE id = ? AND done = 0 AND ${LIVE} RETURNING *`).bind(now, id).first<Deadline>();
  if (!t) return { ok: false, next: null };
  const due = t.repeat && t.due_at !== null ? nextDue(t.repeat, t.due_at, now) : null;
  if (due === null) return { ok: true, next: null };
  const nextId = await addDeadline(db, t.title, now, due, { note: t.note, label: t.label, repeat: t.repeat });
  await db.prepare("UPDATE deadlines SET next_id = ? WHERE id = ?").bind(nextId, id).run();
  return { ok: true, next: { id: nextId, due } };
}

/** Reopens a finished task. Its auto-created next occurrence is removed, unless it has already been started or finished. */
export async function reopen(db: D1Database, id: number): Promise<boolean> {
  const t = await db.prepare(`SELECT next_id FROM deadlines WHERE id = ? AND done = 1 AND ${LIVE}`).bind(id).first<{ next_id: number | null }>();
  if (!t) return false;
  await db.prepare("UPDATE deadlines SET done = 0, done_at = NULL, next_id = NULL WHERE id = ?").bind(id).run();
  if (t.next_id) await db.prepare("DELETE FROM deadlines WHERE id = ? AND done = 0 AND doing = 0").bind(t.next_id).run();
  return true;
}

/** Mark/unmark a task as being worked on. False if it does not exist or is already done. */
export async function setDoing(db: D1Database, id: number, on: boolean): Promise<boolean> {
  return (await db.prepare(`UPDATE deadlines SET doing = ? WHERE id = ? AND done = 0 AND ${LIVE}`).bind(on ? 1 : 0, id).run()).meta.changes > 0;
}

export async function setNote(db: D1Database, id: number, note: string | null): Promise<void> {
  await db.prepare("UPDATE deadlines SET note = ? WHERE id = ?").bind(note, id).run();
}

export async function appendNote(db: D1Database, id: number, text: string): Promise<void> {
  await db.prepare("UPDATE deadlines SET note = CASE WHEN note IS NULL OR note = '' THEN ?1 ELSE note || char(10) || ?1 END WHERE id = ?2").bind(text, id).run();
}

export async function remove(db: D1Database, id: number): Promise<boolean> {
  return (await db.prepare(`DELETE FROM deadlines WHERE id = ? AND ${LIVE}`).bind(id).run()).meta.changes > 0;
}

/** Open dated tasks whose reminder time has arrived (within 6h) and have not been notified yet. */
export async function dueForReminder(db: D1Database, now: number): Promise<Deadline[]> {
  return (await db.prepare(`SELECT * FROM deadlines WHERE done = 0 AND ${LIVE} AND warned = 0 AND due_at IS NOT NULL AND due_at <= ?1 AND due_at > ?1 - 21600000 ORDER BY due_at`).bind(now).all<Deadline>()).results;
}

export async function setWarned(db: D1Database, id: number): Promise<boolean> {
  return (await db.prepare("UPDATE deadlines SET warned = 1 WHERE id = ? AND warned = 0").bind(id).run()).meta.changes > 0;
}

export async function unwarn(db: D1Database, id: number): Promise<void> {
  await db.prepare("UPDATE deadlines SET warned = 0 WHERE id = ?").bind(id).run();
}

export async function addPending(db: D1Database, payload: unknown, now: number): Promise<number> {
  const r = await db.prepare("INSERT INTO pending (payload, created_at) VALUES (?, ?)").bind(JSON.stringify(payload), now).run();
  return Number(r.meta.last_row_id);
}

/** Atomically removes and returns a pending draft (null if already handled). */
export async function takePending<T>(db: D1Database, id: number): Promise<T | null> {
  const row = await db.prepare("DELETE FROM pending WHERE id = ? RETURNING payload").bind(id).first<{ payload: string }>();
  return row ? (JSON.parse(row.payload) as T) : null;
}

/** Reads a draft without consuming it (used to toggle items before saving). */
export async function getPending<T>(db: D1Database, id: number): Promise<T | null> {
  const row = await db.prepare("SELECT payload FROM pending WHERE id = ?").bind(id).first<{ payload: string }>();
  return row ? (JSON.parse(row.payload) as T) : null;
}

export async function setPending(db: D1Database, id: number, payload: unknown): Promise<void> {
  await db.prepare("UPDATE pending SET payload = ? WHERE id = ?").bind(JSON.stringify(payload), id).run();
}

export async function purgePending(db: D1Database, before: number): Promise<void> {
  await db.prepare("DELETE FROM pending WHERE created_at < ?").bind(before).run();
}

export async function getById(db: D1Database, id: number): Promise<Deadline | null> {
  return db.prepare(`SELECT * FROM deadlines WHERE id = ? AND ${LIVE}`).bind(id).first<Deadline>();
}

/** SQL fragment: when due_at changes, allow reminding again without altering created_at. */
const REBASE = "warned = CASE WHEN due_at IS ?1 THEN warned ELSE 0 END, due_at = ?1";

export async function snooze(db: D1Database, id: number, newDue: number): Promise<void> {
  await db.prepare(`UPDATE deadlines SET ${REBASE} WHERE id = ?2`).bind(newDue, id).run();
}

// ---- events ----
export type NewEvent = Omit<EventRow, "id" | "created_at">;
const EV_COLS = "title, note, start_at, end_at, all_day, rrule, until_at, remind_min";
const evVals = (e: NewEvent) => [e.title, e.note, e.start_at, e.end_at, e.all_day, e.rrule, e.until_at, e.remind_min];

export async function addEvent(db: D1Database, e: NewEvent, now: number): Promise<number> {
  const r = await db.prepare(`INSERT INTO events (${EV_COLS}, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(...evVals(e), now).run();
  return Number(r.meta.last_row_id);
}

export async function updateEvent(db: D1Database, id: number, e: NewEvent): Promise<boolean> {
  const r = await db.prepare("UPDATE events SET title=?, note=?, start_at=?, end_at=?, all_day=?, rrule=?, until_at=?, remind_min=? WHERE id=?").bind(...evVals(e), id).run();
  if (r.meta.changes > 0) await db.prepare("DELETE FROM event_reminded WHERE event_id = ?").bind(id).run();
  return r.meta.changes > 0;
}

export async function getEvent(db: D1Database, id: number): Promise<EventRow | null> {
  return db.prepare("SELECT * FROM events WHERE id = ?").bind(id).first<EventRow>();
}

export async function removeEvent(db: D1Database, id: number): Promise<boolean> {
  const ok = (await db.prepare("DELETE FROM events WHERE id = ?").bind(id).run()).meta.changes > 0;
  if (ok) await Promise.all([
    db.prepare("DELETE FROM event_exceptions WHERE event_id = ?").bind(id).run(),
    db.prepare("DELETE FROM event_reminded WHERE event_id = ?").bind(id).run(),
  ]);
  return ok;
}

/** Rows that may have an occurrence in [from, to). */
export async function eventsInRange(db: D1Database, from: number, to: number): Promise<EventRow[]> {
  return (await db.prepare(
    `SELECT * FROM events WHERE start_at < ?1 AND (
       (rrule IS NULL AND COALESCE(end_at, start_at + 3600000) > ?2) OR
       (rrule IS NOT NULL AND (until_at IS NULL OR until_at >= ?2))) ORDER BY start_at`,
  ).bind(to, from).all<EventRow>()).results;
}

export async function addException(db: D1Database, id: number, occStart: number): Promise<void> {
  await db.prepare("INSERT OR IGNORE INTO event_exceptions (event_id, occ_start) VALUES (?, ?)").bind(id, occStart).run();
}

export async function exceptionKeys(db: D1Database, from?: number, to?: number): Promise<Set<string>> {
  const q = from !== undefined && to !== undefined
    ? db.prepare("SELECT event_id, occ_start FROM event_exceptions WHERE occ_start >= ? AND occ_start < ?").bind(from, to)
    : db.prepare("SELECT event_id, occ_start FROM event_exceptions");
  const rows = (await q.all<{ event_id: number; occ_start: number }>()).results;
  return new Set(rows.map((r) => `${r.event_id}:${r.occ_start}`));
}

export async function purgeExceptions(db: D1Database, before: number): Promise<void> {
  await db.prepare("DELETE FROM event_exceptions WHERE occ_start < ?").bind(before).run();
}

/** True if newly recorded (i.e. not reminded before). */
export async function markReminded(db: D1Database, id: number, occStart: number): Promise<boolean> {
  return (await db.prepare("INSERT OR IGNORE INTO event_reminded (event_id, occ_start) VALUES (?, ?)").bind(id, occStart).run()).meta.changes > 0;
}

export async function purgeReminded(db: D1Database, before: number): Promise<void> {
  await db.prepare("DELETE FROM event_reminded WHERE occ_start < ?").bind(before).run();
}

export async function unmarkReminded(db: D1Database, id: number, occStart: number): Promise<void> {
  await db.prepare("DELETE FROM event_reminded WHERE event_id = ? AND occ_start = ?").bind(id, occStart).run();
}

/** Largest positive remind_min among timed events, or 0 if none have reminders. */
export async function maxRemindMin(db: D1Database): Promise<number> {
  const r = await db.prepare("SELECT MAX(remind_min) AS m FROM events WHERE all_day = 0 AND remind_min > 0").first<{ m: number | null }>();
  return r?.m ?? 0;
}

export async function updateDeadline(db: D1Database, id: number, title: string, due: number | null): Promise<boolean> {
  return (await db.prepare(`UPDATE deadlines SET title = ?2, ${REBASE} WHERE id = ?3`).bind(due, title, id).run()).meta.changes > 0;
}

// ---- daily summary ----
export type DailyPart = "summary" | "weekly";

/** True if this part has not been sent for the day yet (and is now claimed). */
export async function claimDaily(db: D1Database, day: number, part: DailyPart): Promise<boolean> {
  if (await db.prepare("SELECT 1 FROM daily_sent WHERE day = ? AND part = ?").bind(day, part).first()) return false;
  return (await db.prepare("INSERT OR IGNORE INTO daily_sent (day, part) VALUES (?, ?)").bind(day, part).run()).meta.changes > 0;
}

export async function releaseDaily(db: D1Database, day: number, part: DailyPart): Promise<void> {
  await db.prepare("DELETE FROM daily_sent WHERE day = ? AND part = ?").bind(day, part).run();
}

export async function purgeDaily(db: D1Database, before: number): Promise<void> {
  await db.prepare("DELETE FROM daily_sent WHERE day < ?").bind(before).run();
}

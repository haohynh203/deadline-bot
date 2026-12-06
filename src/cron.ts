import type { Env } from "./env";
import * as db from "./db";
import * as tg from "./telegram";
import { renderSummary, renderWarning, renderReminder } from "./format";
import { renderOverdue, renderEvening, renderWeekly, TRASH_DAYS } from "./taskview";
import { dayStart, weekStart } from "./events";
import { occurrencesIn, todayView } from "./views";
import { vnHourMinute, MINUTE, DAY, VN_OFFSET } from "./time";
import { MAX_REMIND_MIN } from "./gemini";

const SUMMARY_FROM_H = 7;
const SUMMARY_UNTIL_H = 12;
const EVENING_FROM_H = 21;
const WEEKLY_FROM_H = 20; // Sundays

/** Called every minute. `now` = the cron's scheduled time (UTC ms). Each job fails on its own. */
export async function runCron(env: Env, now: number): Promise<void> {
  for (const job of [sendWarnings, sendOverdueQuestions, sendReminders, sendMorningSummary, sendWeekly, sendEvening, cleanUp]) {
    try {
      await job(env, now);
    } catch (e) {
      console.error("cron", job.name, e);
    }
  }
}

async function sendWarnings(env: Env, now: number) {
  for (const d of await db.dueForWarning(env.DB, now)) {
    // Mark only after a successful send, so a failed send is retried next minute.
    const w = renderWarning(d, now);
    if (await tg.send(env, w.text, w.keyboard)) await db.setWarned(env.DB, d.id);
  }
}

/** Timed occurrences whose reminder time has come; each sent once. */
async function sendReminders(env: Env, now: number) {
  const to = now + MAX_REMIND_MIN * MINUTE + MINUTE;
  const occs = await occurrencesIn(env, now, to);
  for (const o of occs) {
    if (o.ev.all_day || o.ev.remind_min <= 0 || o.start <= now || o.start - o.ev.remind_min * MINUTE > now) continue;
    // claim first (no double send), release on failure so the next minute retries
    if (await db.markReminded(env.DB, o.ev.id, o.start) && !(await tg.send(env, renderReminder(o, now)))) await db.unmarkReminded(env.DB, o.ev.id, o.start);
  }
}

/** Runs `send` at most once per (day, part): claims first, releases the claim if sending failed so the next minute retries. */
async function once(env: Env, day: number, part: db.DailyPart, send: () => Promise<boolean>) {
  if (!(await db.claimDaily(env.DB, day, part))) return;
  let ok = false;
  try { ok = await send(); } finally { if (!ok) await db.releaseDaily(env.DB, day, part); }
}

/** Sent at 07:00 VN; if that run is missed or fails, caught up until noon. */
async function sendMorningSummary(env: Env, now: number) {
  const { h } = vnHourMinute(now);
  if (h < SUMMARY_FROM_H || h >= SUMMARY_UNTIL_H) return;
  const day = dayStart(now);
  await once(env, day, "summary", async () => {
    const agenda = await todayView(env, now, "");
    const s = renderSummary(await db.listOpen(env.DB), now, agenda.text.trim());
    return tg.send(env, s.text, s.keyboard);
  });
}

/** A task that has just passed its due time is asked about once ("still working on it?"). */
async function sendOverdueQuestions(env: Env, now: number) {
  for (const d of await db.overdueToNudge(env.DB, now)) {
    const v = renderOverdue(d, now);
    if (await tg.send(env, v.text, v.keyboard)) await db.setOverdueAsked(env.DB, d.id);
  }
}

/** 21:00 VN, once a day (caught up until midnight): what got done, what is overdue, what is due tomorrow. Silent if nothing to say. */
async function sendEvening(env: Env, now: number) {
  if (vnHourMinute(now).h < EVENING_FROM_H) return;
  const day = dayStart(now);
  await once(env, day, "evening", async () => {
    const tomorrow = (await db.listOpen(env.DB)).filter((d) => d.due_at !== null && d.due_at >= day + DAY && d.due_at < day + 2 * DAY);
    const e = renderEvening({ done: await db.listDoneBetween(env.DB, day, day + DAY), overdue: await db.listOverdue(env.DB, now), tomorrow }, now);
    return e ? tg.send(env, e.text, e.keyboard) : true;
  });
}

/** Sunday 20:00 VN, once: this week's numbers (Monday until now). */
async function sendWeekly(env: Env, now: number) {
  const isSunday = new Date(now + VN_OFFSET).getUTCDay() === 0;
  if (!isSunday || vnHourMinute(now).h < WEEKLY_FROM_H) return;
  await once(env, dayStart(now), "weekly", async () => {
    const from = weekStart(now), to = now + MINUTE;
    const w = renderWeekly({
      from, to: now, done: await db.listDoneBetween(env.DB, from, to), created: await db.countCreatedBetween(env.DB, from, to),
      overdue: (await db.listOverdue(env.DB, now)).length, open: (await db.listOpen(env.DB)).length,
    }, now);
    return w ? tg.send(env, w.text) : true;
  });
}

async function cleanUp(env: Env, now: number) {
  await db.purgePending(env.DB, now - DAY);
  await db.purgeReminded(env.DB, now - 7 * DAY);
  await db.purgeDaily(env.DB, now - 7 * DAY);
  await db.purgeDeleted(env.DB, now - TRASH_DAYS * DAY);
}

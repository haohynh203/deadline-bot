import type { Env } from "./env";
import * as db from "./db";
import * as tg from "./telegram";
import { renderTaskReminder, renderReminder } from "./format";
import { renderReport, partitionOpenForPeriod } from "./taskview";
import { dayStart, weekStart } from "./events";
import { occurrencesIn, summaryView } from "./views";
import { vnHourMinute, MINUTE, DAY, VN_OFFSET } from "./time";
import { MAX_REMIND_MIN } from "./gemini";

const SUMMARY_FROM_H = 7;
const SUMMARY_UNTIL_H = 12;
const WEEKLY_FROM_H = 20; // Sundays

/** Called every minute. `now` = the cron's scheduled time (UTC ms). Each job fails on its own. */
export async function runCron(env: Env, now: number): Promise<void> {
  for (const job of [sendTaskReminders, sendReminders, sendMorningSummary, sendWeekly, cleanUp]) {
    try {
      await job(env, now);
    } catch (e) {
      console.error("cron", job.name, e);
    }
  }
}

async function sendTaskReminders(env: Env, now: number) {
  for (const d of await db.dueForReminder(env.DB, now)) {
    // Claim first so concurrent crons cannot double-send; release on failure so the next minute retries.
    if (!(await db.setWarned(env.DB, d.id))) continue;
    const w = renderTaskReminder(d, now);
    if (!(await tg.send(env, w.text, w.keyboard))) await db.unwarn(env.DB, d.id);
  }
}

/** Timed occurrences whose reminder time has come; each sent once. */
async function sendReminders(env: Env, now: number) {
  const maxMin = Math.min(await db.maxRemindMin(env.DB), MAX_REMIND_MIN);
  if (maxMin <= 0) return;
  const to = now + maxMin * MINUTE + MINUTE;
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
    const s = await summaryView(env, now);
    return tg.send(env, s.text, s.keyboard);
  });
}

/** Sunday 20:00 VN, once: weekly work report ready to copy. */
async function sendWeekly(env: Env, now: number) {
  const isSunday = new Date(now + VN_OFFSET).getUTCDay() === 0;
  if (!isSunday || vnHourMinute(now).h < WEEKLY_FROM_H) return;
  await once(env, dayStart(now), "weekly", async () => {
    const ws = weekStart(now), to = ws + 7 * DAY;
    const [done, open] = await Promise.all([db.listDoneBetween(env.DB, ws, to), db.listOpen(env.DB)]);
    const { inPeriod, carry } = partitionOpenForPeriod(open, ws, to, true);
    if (!done.length && !inPeriod.length && !carry.length) return true;
    const r = renderReport({ from: ws, to, done, inPeriod, carry, weekly: true }, now);
    return tg.send(env, r.text, r.keyboard);
  });
}

async function cleanUp(env: Env, now: number) {
  if (vnHourMinute(now).m !== 0) return;
  await Promise.all([
    db.purgePending(env.DB, now - DAY),
    db.purgeReminded(env.DB, now - 7 * DAY),
    db.purgeExceptions(env.DB, now - 30 * DAY),
    db.purgeDaily(env.DB, now - 7 * DAY),
  ]);
}

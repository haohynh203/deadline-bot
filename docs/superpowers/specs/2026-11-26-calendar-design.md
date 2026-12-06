# Calendar feature — design

## Intent
Turn the deadline bot into a lightweight time-optimisation tool: record events of the week
(e.g. "đi chơi 29/11 18h-22h") so that when something new comes up, the owner can quickly
see when they are busy and when they are free. Feature set inspired by Google Calendar,
but everything stays inside Telegram.

## Goals
- Create events in natural language (Vietnamese) via Gemini, like `/dl`.
- Timed events (start–end) and all-day events (no time given).
- Recurring events: daily, weekly on given weekdays (optional end date).
- Optional location/note.
- Overlap warning on create (still saves).
- Views: today, week (with deadlines merged in, ◀ ▶ navigation), free slots.
- Edit (re-describe in words) and delete; for recurring: "only this one" or "whole series".
- Reminder before each timed event (default 30 min, overridable per event).
- Today's events added to the existing 07:00 summary.

## Non-goals
Inviting people, multiple calendars/colours, web UI, Google Calendar sync, auto-scheduling.

## Anti-goals
- Events must not behave like deadlines (no 80% warning, no done/snooze).
- No breaking change to existing deadline commands or tests.

## Constraints
- Cloudflare Worker + D1, single owner chat (`OWNER_CHAT_ID`), Vietnam time (UTC+7, `src/time.ts`).
- Cron runs every minute (`src/cron.ts`); reuse it for reminders.
- Gemini may be overloaded → same "busy" fallback as `/dl`.

## Approaches considered
- **A. Own calendar in the bot (chosen).** Events in D1, Telegram commands. Simple, no login.
- B. Read/write real Google Calendar via OAuth. Rejected: owner wants Telegram-only; OAuth setup cost.
- C. A + .ics export. Not needed now; possible later.

## Commands (English, short)
| Command | Action |
|---|---|
| `/event <text>` | Create event(s) from natural language; preview with ✅ Save / ❌ Cancel (same pending flow as `/dl`). |
| `/today` | Today's events + deadlines due today. |
| `/week` | Mon–Sun of current week, grouped by day, events + deadlines, free ranges per day; buttons ◀ ▶ to move week. |
| `/free [hours]` | Free slots this week (from now) of at least `hours` (default 1), within 08:00–22:00. |

Each event in `/today`/`/week` lists get inline buttons ✏️ Edit and 🗑 Delete (or listed by `#id`, with `/edit <id> <text>` and `/delevent <id>` as text fallbacks — builder's call on exact layout, keep consistent with existing grouped lists).

## Data
```sql
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  note TEXT,                 -- location / note
  start_at INTEGER NOT NULL, -- UTC ms; for all-day = 00:00 VN of that day
  end_at INTEGER,            -- UTC ms or NULL (no end given); all-day = 00:00 VN next day
  all_day INTEGER NOT NULL DEFAULT 0,
  rrule TEXT,                -- NULL | 'daily' | 'weekly:1,3' (ISO weekdays)
  until_at INTEGER,          -- recurrence end (UTC ms) or NULL
  remind_min INTEGER NOT NULL DEFAULT 30, -- 0/negative = no reminder
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS event_exceptions (  -- "delete only this occurrence"
  event_id INTEGER NOT NULL, occ_start INTEGER NOT NULL, PRIMARY KEY (event_id, occ_start)
);
CREATE TABLE IF NOT EXISTS event_reminded (    -- idempotent reminders per occurrence
  event_id INTEGER NOT NULL, occ_start INTEGER NOT NULL, PRIMARY KEY (event_id, occ_start)
);
```
Occurrences are expanded in code for a time window (pure function, unit-tested), skipping exceptions.

## Behaviour details
- **Parsing:** new Gemini extraction (separate prompt from deadlines) returning
  `{title, start, end?, all_day, rrule?, until?, note?, remind_min?}` or `{ask}`. A start time is expected for timed events; end is optional and stored as NULL (shown as just "18:00"). For overlap/free-time maths only, an event without end counts as 1 hour busy.
- **Overlap:** on preview and on save, list overlapping occurrences: "⚠️ trùng với: Đi chơi 18:00–22:00".
- **Free time:** day window 08:00–22:00 VN; busy = event occurrences (all-day = whole window). Deadlines do not block time but are shown; a free slot before a deadline is marked "trước ⏰ <deadline>".
- **Reminders:** cron each minute sends "🔔 <title> lúc HH:MM (<note>)" for occurrences with `start - remind_min ≤ now < start`, records in `event_reminded`. All-day events: no reminder (covered by 07:00 summary). Purge `event_reminded` rows older than 7 days.
- **07:00 summary:** append today's events section.
- **Edit:** `/edit`-style flow re-parses the new text with Gemini and replaces fields (whole series for recurring).
- **Delete recurring:** buttons "Chỉ lần này" (adds exception) / "Cả chuỗi" (deletes row).
- `/help` text updated with the new commands.

## Left to the builder
Exact message wording/emojis, keyboard layout, callback_data prefixes (must not collide with existing `ok/no/un/...`), Gemini prompt wording, file split (suggest `src/events.ts` for expansion/free-slot logic).

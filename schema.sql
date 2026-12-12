CREATE TABLE IF NOT EXISTS deadlines (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, created_at INTEGER NOT NULL, due_at INTEGER, warned INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, doing INTEGER NOT NULL DEFAULT 0, note TEXT, label TEXT, done_at INTEGER, deleted_at INTEGER, priority INTEGER NOT NULL DEFAULT 0, repeat TEXT, next_id INTEGER, overdue_asked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS pending (id INTEGER PRIMARY KEY AUTOINCREMENT, payload TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, note TEXT, start_at INTEGER NOT NULL, end_at INTEGER, all_day INTEGER NOT NULL DEFAULT 0, rrule TEXT, until_at INTEGER, remind_min INTEGER NOT NULL DEFAULT 30, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS event_exceptions (event_id INTEGER NOT NULL, occ_start INTEGER NOT NULL, PRIMARY KEY (event_id, occ_start));
CREATE TABLE IF NOT EXISTS daily_sent (day INTEGER NOT NULL, part TEXT NOT NULL, PRIMARY KEY (day, part));
CREATE TABLE IF NOT EXISTS event_reminded (event_id INTEGER NOT NULL, occ_start INTEGER NOT NULL, PRIMARY KEY (event_id, occ_start));
CREATE INDEX IF NOT EXISTS idx_deadlines_open ON deadlines (due_at) WHERE done = 0 AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_deadlines_done ON deadlines (done_at) WHERE done = 1 AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_events_start ON events (start_at);

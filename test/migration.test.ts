import { it, expect } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

it("migration keeps existing rows and ids, allows null due, keeps AUTOINCREMENT going", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE deadlines (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, created_at INTEGER NOT NULL, due_at INTEGER NOT NULL, warned INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0)");
  db.exec("INSERT INTO deadlines (title, created_at, due_at, warned, done) VALUES ('A', 1, 100, 1, 0), ('B', 2, 200, 0, 1), ('C', 3, 300, 0, 0)");
  db.exec("DELETE FROM deadlines WHERE id = 3"); // id 3 was used once and must not be reused

  db.exec(readFileSync("migrations/2026-12-03-tasks.sql", "utf8"));

  expect(db.prepare("SELECT id, title, due_at, warned, done, doing, note, label, done_at FROM deadlines ORDER BY id").all()).toEqual([
    { id: 1, title: "A", due_at: 100, warned: 1, done: 0, doing: 0, note: null, label: null, done_at: null },
    { id: 2, title: "B", due_at: 200, warned: 0, done: 1, doing: 0, note: null, label: null, done_at: null },
  ]);
  db.exec("INSERT INTO deadlines (title, created_at, due_at) VALUES ('no due', 5, NULL)");
  expect((db.prepare("SELECT id FROM deadlines WHERE title = 'no due'").get() as any).id).toBe(4);
});

it("second migration adds the feature columns, keeps rows, and does not re-ask about tasks that are already overdue", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE deadlines (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, created_at INTEGER NOT NULL, due_at INTEGER NOT NULL, warned INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0)");
  db.exec("INSERT INTO deadlines (title, created_at, due_at) VALUES ('past', 1, 100), ('future', 1, 99999999999999)");
  db.exec(readFileSync("migrations/2026-12-03-tasks.sql", "utf8"));
  db.exec("INSERT INTO deadlines (title, created_at, due_at) VALUES ('undated', 5, NULL)");

  db.exec(readFileSync("migrations/2026-12-04-features.sql", "utf8"));

  const rows = db.prepare("SELECT title, priority, repeat, next_id, deleted_at, overdue_asked FROM deadlines ORDER BY id").all();
  expect(rows).toEqual([
    { title: "past", priority: 0, repeat: null, next_id: null, deleted_at: null, overdue_asked: 1 },
    { title: "future", priority: 0, repeat: null, next_id: null, deleted_at: null, overdue_asked: 0 },
    { title: "undated", priority: 0, repeat: null, next_id: null, deleted_at: null, overdue_asked: 0 },
  ]);
});

it("schema.sql and the two migrations produce the same columns", () => {
  const cols = (db: DatabaseSync) => (db.prepare("SELECT name, type, \"notnull\" AS nn, dflt_value AS d FROM pragma_table_info('deadlines') ORDER BY name").all() as any[]).map((c) => `${c.name}:${c.type}:${c.nn}:${c.d}`);
  const fresh = new DatabaseSync(":memory:"); fresh.exec(readFileSync("schema.sql", "utf8"));
  const migrated = new DatabaseSync(":memory:");
  migrated.exec("CREATE TABLE deadlines (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, created_at INTEGER NOT NULL, due_at INTEGER NOT NULL, warned INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0)");
  migrated.exec(readFileSync("migrations/2026-12-03-tasks.sql", "utf8"));
  migrated.exec(readFileSync("migrations/2026-12-04-features.sql", "utf8"));
  expect(cols(migrated)).toEqual(cols(fresh));
});

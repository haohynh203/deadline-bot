-- Việc (task): hạn không bắt buộc, thêm trạng thái đang làm, ghi chú, nhãn, giờ xong.
-- SQLite không bỏ được NOT NULL của due_at nên tạo lại bảng. Sao lưu trước:
--   npx wrangler d1 export deadline-bot --remote --output backup.sql
-- Chạy một lần: npx wrangler d1 execute deadline-bot --remote --file migrations/2026-12-03-tasks.sql
CREATE TABLE deadlines_new (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, created_at INTEGER NOT NULL, due_at INTEGER, warned INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, doing INTEGER NOT NULL DEFAULT 0, note TEXT, label TEXT, done_at INTEGER);
INSERT INTO deadlines_new (id, title, created_at, due_at, warned, done) SELECT id, title, created_at, due_at, warned, done FROM deadlines;
-- Giữ bộ đếm id: id đã dùng (kể cả đã xoá) không được cấp lại, kẻo nút bấm cũ trong chat trỏ nhầm việc mới.
INSERT OR IGNORE INTO deadlines_new (id, title, created_at) SELECT seq, '', 0 FROM sqlite_sequence WHERE name = 'deadlines';
DELETE FROM deadlines_new WHERE title = '' AND created_at = 0;
DROP TABLE deadlines;
ALTER TABLE deadlines_new RENAME TO deadlines;

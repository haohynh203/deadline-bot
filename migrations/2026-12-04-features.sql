-- Thùng rác (deleted_at), ưu tiên, việc lặp lại (repeat, next_id), hỏi khi quá hạn (overdue_asked).
-- Chỉ thêm cột, không tạo lại bảng. Sao lưu trước:
--   npx wrangler d1 export deadline-bot --remote --output backup.sql
-- Chạy một lần: npx wrangler d1 execute deadline-bot --remote --file migrations/2026-12-04-features.sql
ALTER TABLE deadlines ADD COLUMN deleted_at INTEGER;
ALTER TABLE deadlines ADD COLUMN priority INTEGER NOT NULL DEFAULT 0;
ALTER TABLE deadlines ADD COLUMN repeat TEXT;
ALTER TABLE deadlines ADD COLUMN next_id INTEGER;
ALTER TABLE deadlines ADD COLUMN overdue_asked INTEGER NOT NULL DEFAULT 0;
-- Việc đã quá hạn từ trước thì không hỏi lại một loạt khi bot được nâng cấp.
UPDATE deadlines SET overdue_asked = 1 WHERE due_at IS NOT NULL AND due_at < CAST(strftime('%s', 'now') AS INTEGER) * 1000;

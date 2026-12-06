# Việc (task) thay cho deadline — thiết kế

Ngày: 2026-12-03. Hướng A đã được người dùng chọn: mở rộng bảng `deadlines`, không thêm bảng mới.

## Vấn đề
Sau buổi họp, người dùng cần ghi nhanh nhiều việc, trong đó nhiều việc chưa có hạn. Bot chỉ có "deadline bắt buộc có hạn", chỉ hai trạng thái, việc xong thì biến mất, và không có ghi chú.

## Mô hình
Mỗi việc: `title`, `due_at` (có thể trống), `note`, `label` (ví dụ "họp 25/11"), trạng thái `todo → doing → done` (cột `doing`, `done`, `done_at`).
Chỉ việc có hạn mới được cảnh báo 80%. Việc không hạn vẫn nằm trong danh sách và bản tóm tắt 7h.

## Cách dùng
- Dán ghi chú họp: `/dl <ghi chú>` (trong chat riêng, gửi thẳng không cần lệnh). Gemini tách nhiều việc, có hạn hoặc không, kèm ghi chú và nhãn. Bản nháp có nút bật/tắt từng việc, rồi Lưu một lần.
- Ghi nhanh: `/todo Gọi khách | số 0901...`. Hạn cụ thể: `/add dd/mm [hh:mm] nội dung` (giữ nguyên).
- Xem: `/list [từ khoá]` chia nhóm 🔵 Đang làm, 🔴 Quá hạn, 🟠 Hôm nay, 🟡 Tuần này, ⚪ Sau đó, ⬜ Chưa có hạn. Mỗi dòng có nút ✅ và ⋯ (mở chi tiết).
- Chi tiết: ▶ Bắt đầu / ⏸ Bỏ đang làm, ✅ Xong, ⏳ Dời 1 ngày, 🗑 Xoá, ghi chú, nhãn.
- Việc xong không biến mất: `/done` (không số) hoặc nút ✅ Đã xong, 7 ngày gần nhất, có nút ↩️ Mở lại.
- `/done 1 2 3`, `/del 1 2`, `/doing 3`, `/note 3 nội dung` (thêm vào ghi chú; `-` để xoá).

## Không làm
Nhiều buổi họp như một thực thể riêng, người phụ trách, việc con, lặp lại.

## Di chuyển dữ liệu
SQLite không bỏ được ràng buộc NOT NULL của `due_at`, nên tạo lại bảng một lần (`migrations/2026-12-03-tasks.sql`), sao lưu trước bằng `wrangler d1 export`.

# Bot Telegram nhắc deadline — Thiết kế

Ngày: 2026-11-25

## Mục đích
Bot Telegram cá nhân (chỉ một người dùng) để ghi lại deadline và nhắc, giúp không bỏ lỡ hạn.

## Mục tiêu
- Thêm deadline bằng câu tự nhiên (Gemini phân tích) hoặc lệnh `/add`.
- Tóm tắt các deadline còn mở lúc 07:00 giờ VN mỗi ngày.
- Cảnh báo một lần khi đã trôi qua 80% thời gian, tính từ lúc thêm đến hạn.

## Không làm
Nhiều người dùng, giao diện web, nhắc lặp lại.

## Các phương án đã cân nhắc
- A. Python + python-telegram-bot + SQLite trên VPS: đơn giản, nhưng VPS chỉ có trong một thời gian.
- B. Node + grammY trên VPS: cùng nhược điểm với A.
- **C. Cloudflare Workers + D1 + Cron Trigger (đã chọn):** miễn phí, không cần máy chạy liên tục; cảnh báo có thể trễ khoảng 1 phút.

## Thiết kế
- **Công nghệ:** Worker viết bằng TypeScript, triển khai bằng `wrangler`; Telegram gửi tin tới Worker qua webhook.
- **D1, bảng `deadlines`:** id, title, created_at, due_at (UTC), warned (0/1), done (0/1).
- **Lệnh:**
  - `/add <dd/mm[/yyyy] [hh:mm]> <nội dung>`; không ghi giờ thì mặc định 23:59.
  - `/list`, `/done <id>`, `/del <id>`.
- **Câu tự nhiên:** tin nhắn không bắt đầu bằng `/` được gửi sang Gemini (bản Flash), kèm thời điểm hiện tại theo giờ VN.
  - Gemini trả JSON `{items:[{title,due}]}`, hoặc báo là thiếu thông tin.
  - Bot xác nhận bằng nút inline ✅ Lưu / ❌ Huỷ trước khi lưu.
  - Bản nháp chờ xác nhận được lưu trong bảng `pending`.
  - Thiếu ngày thì bot hỏi lại.
- **Cron mỗi phút:**
  - Gửi cảnh báo cho deadline chưa xong, chưa cảnh báo, và đã tới `now >= created + 0.8*(due-created)`; sau đó đặt warned=1.
  - Lúc 00:00 UTC (07:00 VN), gửi tóm tắt xếp theo hạn, đánh dấu những deadline đã quá hạn.
- **Bảo mật:**
  - Bot chỉ trả lời `OWNER_CHAT_ID`.
  - Webhook kiểm tra header `X-Telegram-Bot-Api-Secret-Token`.
  - Các khoá lưu bằng `wrangler secret`: BOT_TOKEN, GEMINI_API_KEY, WEBHOOK_SECRET.
- **Lưu ý:** nội dung tin nhắn đi qua máy chủ Google (gói miễn phí của Gemini).

## Để người làm tự quyết
Cấu trúc file, cách viết prompt, định dạng tin nhắn.

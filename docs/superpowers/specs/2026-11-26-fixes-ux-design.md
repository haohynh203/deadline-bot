# Sửa lỗi, dọn code và làm đẹp giao diện chat

## Mục tiêu
Bot cá nhân phải nhắc đúng, không im lặng khi lỗi, tin nhắn dễ đọc và thao tác được bằng nút.

Không làm: thêm lệnh mới, đổi dữ liệu đang có, màn hình chi tiết từng việc, tự deploy.

## Các hướng đã cân nhắc
- A. Chỉ chỉnh chữ: ít rủi ro, thao tác không đổi.
- **B. Thẻ gọn kèm nút điều hướng (đã chọn):** dễ dùng hơn với lượng code vừa phải.
- C. Menu hoàn toàn bằng nút: nhiều code hơn, nhiều lần chạm hơn.

## Sửa lỗi
1. **Tin quá dài:** mọi tin dài đều được cắt dưới giới hạn Telegram. Danh sách ghi rõ còn bao nhiêu việc chưa hiện, nút chỉ ứng với việc đang hiện.
2. **Dời, sửa hạn:** khi hạn thay đổi, mốc 80% tính trên khoảng từ lúc đổi đến hạn mới. `created_at` được đặt lại thành lúc đổi. Chỉ sửa tiêu đề thì giữ nguyên mốc. Dời việc đã quá hạn thì hạn mới là hạn cũ + 1 ngày; nếu vẫn ở quá khứ thì lấy lúc bấm + 1 ngày.
3. **Sự kiện nhiều ngày:** `end` Gemini trả về cho sự kiện cả ngày là ngày cuối, tính cả ngày đó. Sửa cả prompt và code.
4. **Nhắc trước:** tối đa 30 ngày. Giá trị lớn hơn được giảm còn 30 ngày và bản xem trước ghi rõ. Bản xem trước luôn hiện thời gian nhắc.
5. **Lỗi mạng:** gọi Telegram lỗi thì trả về thất bại, không ném lỗi. Lời nhắc được thử lại phút sau. Một phần của cron lỗi không chặn phần khác.
6. **Tóm tắt buổi sáng:** gửi từ 07:00, nếu lỡ thì gửi bù trước 12:00, mỗi ngày một lần. Ghi lại phần nào đã gửi trong bảng mới `daily_sent`.
7. **Gemini:** timeout 10 giây mỗi lần gọi, thử lại cả 502 và 504. Phân biệt ba thông báo: quá tải, lỗi kết nối hoặc cấu hình, và không hiểu câu.
8. **README:** bảng lệnh đầy đủ, cập nhật các hành vi trên.

## Giao diện
- Danh sách chia nhóm Quá hạn, Hôm nay, Tuần này, Sau đó. Mỗi việc hai dòng: tên, rồi hạn · thời gian còn lại hoặc trễ · #id.
- Nút xong ghi tên việc (rút gọn nếu dài).
- Hàng điều hướng 📅 Hôm nay · 🗓 Tuần · 📋 Danh sách · 🔄 Làm mới, bỏ nút của màn hình đang xem (Làm mới thay thế). Bấm nút thì sửa tin tại chỗ.
- Lịch ngày, tuần, giờ trống, bản xem trước, cảnh báo, nhắc sự kiện, trợ giúp và câu báo lỗi dùng chung một kiểu trình bày.
- Giữ nguyên định dạng dữ liệu của nút cũ để các tin đã gửi vẫn bấm được.
- Bấm làm mới khi nội dung không đổi thì không báo lỗi.

## Dọn code
- Tách `src/index.ts`: điểm vào, xử lý lệnh, xử lý nút bấm.
- Gom hằng số thời gian vào `src/time.ts`.
- Bỏ khai báo kiểu và code lặp.

## Ràng buộc
- Mỗi lỗi có test tái hiện trước khi sửa. Toàn bộ test và `tsc` phải qua.
- Trước khi deploy phải chạy lại `schema.sql` (chỉ thêm bảng).
- `OWNER_USER_ID` không tự điền.

## Người làm tự quyết
Câu chữ, biểu tượng, độ dài rút gọn và tên file sau khi tách.

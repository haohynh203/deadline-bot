# Deadline Bot

Bot Telegram cá nhân chạy trên Cloudflare Workers:
- Lưu deadline bằng `/add` hoặc câu tự nhiên (do Gemini phân tích).
- Gửi bản tóm tắt lúc 07:00 sáng mỗi ngày. Nếu lượt đó bị lỡ hoặc gửi lỗi, bot gửi bù trước 12:00, mỗi ngày một lần.
- Cảnh báo một lần khi đã trôi qua 80% thời hạn.

## Lệnh
| Lệnh | Ý nghĩa |
|---|---|
| `/start`, `/help` | Hướng dẫn |
| `/dl <ghi chú họp hoặc câu bình thường>` | Gemini tách thành nhiều việc (có hạn hoặc không, kèm ghi chú, nhãn buổi họp). Xem trước, bấm số để bỏ bớt, rồi ✅ Lưu. Trong chat riêng không cần gõ `/dl`, cứ gửi thẳng. Tối đa 2000 ký tự |
| 🎙 *tin nhắn thoại* | Chat riêng: gửi voice (tối đa 3 phút), Gemini nghe rồi tách việc như ghi chú gõ tay, kèm dòng "Nghe được: …" để bạn kiểm tra trước khi lưu |
| `/todo Gọi khách \| ghi chú` | Ghi nhanh một việc chưa có hạn (phần sau dấu `\|` là ghi chú, không bắt buộc) |
| `/add 05/12 17:00 Nộp báo cáo` | Thêm việc có hạn (không ghi giờ thì là 23:59; ngày đã qua trong năm thì hiểu là năm sau) |
| `/list [từ khoá]` | Việc còn mở, chia nhóm; có từ khoá thì lọc theo tên, nhãn hoặc ghi chú |
| `/doing <id>` | Đánh dấu đang làm (gõ lại để bỏ) |
| `/done <id> [id...]` | Đánh dấu đã xong, nhiều việc một lúc: `/done 3 4 5`. Không có số thì xem lại các việc đã xong |
| `/hot <id>` | Đánh dấu ưu tiên 🔥 (gõ lại để bỏ). Việc ưu tiên nổi lên đầu nhóm của nó |
| `/del <id> [id...]` | Xoá vào thùng rác (khôi phục được) |
| `/report [tuần trước\|tháng\|tháng trước]` | Báo cáo công việc đã xong (mặc định tuần này) trong một khung chạm để sao chép, kèm việc đang làm và quá hạn |
| `/clear [n]` | Dọn chat: xoá ~100 tin gần nhất (tối đa 500; Telegram chỉ cho xoá tin dưới 48 giờ), rồi hiện lại danh sách |
| `/trash` | Thùng rác: việc đã xoá trong 7 ngày qua, bấm ↩️ để khôi phục. Sau 7 ngày mới xoá hẳn |
| `/note <id> [nội dung]` | Thêm ghi chú vào việc; không có nội dung thì xem; `-` thì xoá ghi chú |
| `/editdl <id> thay đổi` | Sửa tên hoặc hạn bằng câu tự nhiên (việc chưa có hạn cũng đặt được hạn lần đầu) |
| `/event nội dung` | Thêm sự kiện vào lịch |
| `/today` | Lịch hôm nay |
| `/week` | Lịch tuần và giờ trống |
| `/free <giờ>` | Khoảng trống trong 7 ngày tới (mặc định 1 giờ) |
| `/edit <id> nội dung` | Sửa sự kiện (viết lại toàn bộ nội dung) |
| `/delevent <id>` | Xoá sự kiện |

## Cài đặt

1. **Tạo bot:** nhắn @BotFather, gõ `/newbot` và lưu lại token.
2. **Lấy chat ID:** nhắn một tin bất kỳ cho bot, rồi mở
   `https://api.telegram.org/bot<TOKEN>/getUpdates` và tìm `"chat":{"id":...}`.
3. **Lấy khoá Gemini** tại https://aistudio.google.com/apikey
4. **Cài đặt và đăng nhập Cloudflare:**
   ```bash
   npm install
   npx wrangler login
   cp wrangler.toml.example wrangler.toml       # file cấu hình riêng, đã nằm trong .gitignore
   npx wrangler d1 create deadline-bot          # chép database_id vào wrangler.toml
   npx wrangler d1 execute deadline-bot --remote --file schema.sql
   ```
5. Trong `wrangler.toml`, sửa `OWNER_CHAT_ID` thành chat ID (nhóm hoặc chat riêng) và `BOT_USERNAME` thành username của bot (không có `@`). Nếu dùng trong nhóm, bỏ dấu `#` ở dòng `OWNER_USER_ID` và điền user ID Telegram của bạn (nhắn @userinfobot để lấy) để chỉ mình bạn dùng được bot; người khác trong nhóm sẽ bị bỏ qua.
   Trong nhóm, bot giữ privacy mode: chỉ nhận lệnh `/...`, bỏ qua tin thường, lệnh lạ và lệnh gửi cho bot khác (`/start@bot_khac`).
6. **Lưu các khoá bí mật:**
   ```bash
   npx wrangler secret put BOT_TOKEN
   npx wrangler secret put GEMINI_API_KEY
   npx wrangler secret put WEBHOOK_SECRET   # tự đặt một chuỗi ngẫu nhiên, chỉ gồm chữ, số, _ và -
   ```
7. **Đưa bot lên Cloudflare:** `npx wrangler deploy`. Lệnh này in ra URL dạng `https://deadline-bot.<ten>.workers.dev`.
8. **Đăng ký webhook với Telegram:**
   ```bash
   curl "https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://deadline-bot.<ten>.workers.dev&secret_token=<WEBHOOK_SECRET>"
   # hoặc gọi route /setup trên chính Worker:
   curl -X POST "https://deadline-bot.<ten>.workers.dev/setup" -H "X-Telegram-Bot-Api-Secret-Token: <WEBHOOK_SECRET>"
   ```

Muốn đổi model Gemini thì thêm `GEMINI_MODEL = "..."` vào mục `[vars]`. Mặc định là `gemini-flash-lite-latest` (nhanh); nếu quá tải, bot tự chuyển sang `gemini-flash-latest`.

## Việc (task)
Mỗi việc có tên, hạn (không bắt buộc), ghi chú, nhãn và trạng thái ⬜ Cần làm → 🔵 Đang làm → ✅ Xong.
- `/list` chia nhóm: 🔵 Đang làm, 🔴 Quá hạn, 🟠 Hôm nay, 🟡 Tuần này, ⚪ Sau đó, ⬜ Chưa có hạn.
- Chỉ việc có hạn mới bị cảnh báo 80%. Việc chưa có hạn vẫn nằm trong bản tóm tắt 7h sáng.
- Việc xong không biến mất: xem ở nút **✅ Đã xong** hoặc `/done` (mới nhất trước, có nút ◀ ▶ để lật trang), bấm ↩️ để mở lại. Mỗi dòng ghi ngày giờ hoàn thành. Việc xong từ trước bản này không có ngày hoàn thành nên ghi "không rõ ngày" kèm ngày tạo và xếp theo ngày tạo.
- Thẻ chi tiết (mở bằng `/t12`): ▶ Bắt đầu / ⏸ Bỏ đang làm, ✅ Xong, ⏳ Dời 1 ngày, 🗑 Xoá.

### Việc lặp lại, nhắc quá hạn, tổng kết
- **Lặp lại:** nói ngay trong câu, ví dụ "mỗi thứ 6 nộp báo cáo 5h chiều" (`daily`, `weekly:1,5`, `monthly`). Khi bạn đánh dấu xong, bot tự tạo lần kế tiếp (lần đầu tiên sau thời điểm hiện tại, giữ nguyên giờ). Mở lại việc đã xong thì bản kế tiếp tự tạo cũng bị bỏ, trừ khi bạn đã bắt đầu làm nó.
- **Hỏi khi quá hạn:** ngay sau khi một việc quá hạn (trong vòng 6 giờ), bot hỏi một lần: ✅ Xong hay ⏳ Dời 1 ngày. Việc đã trễ từ lâu không bị hỏi.
- **21:00 mỗi ngày:** tổng kết việc đã xong hôm nay, việc quá hạn (có nút dời hết sang ngày mai, giữ nguyên giờ) và việc đến hạn ngày mai. Không có gì để báo thì bot im.
- **20:00 Chủ nhật:** thống kê tuần: số việc xong, tỷ lệ đúng hạn, việc thêm mới, quá hạn, còn mở.

## Menu lệnh (chạy một lần)
Khi gõ `/` trong Telegram, menu lệnh sẽ hiện ra:
```bash
curl -s "https://api.telegram.org/bot<TOKEN>/setMyCommands" -H "content-type: application/json" -d '{"commands":[
 {"command":"dl","description":"Dán ghi chú họp hoặc câu tự nhiên"},
 {"command":"todo","description":"Ghi nhanh một việc chưa có hạn"},
 {"command":"add","description":"Thêm việc có hạn: dd/mm hh:mm nội dung"},
 {"command":"list","description":"Việc còn mở (lọc: /list từ khoá)"},
 {"command":"doing","description":"Đang làm: /doing <id>"},
 {"command":"done","description":"Xong: /done 3 4 5 (không số: xem đã xong)"},
 {"command":"note","description":"Ghi chú: /note <id> nội dung"},
 {"command":"hot","description":"Ưu tiên 🔥: /hot <id>"},
 {"command":"report","description":"Báo cáo việc đã xong (tuần/tháng)"},
 {"command":"clear","description":"Dọn chat cho gọn"},
 {"command":"trash","description":"Thùng rác: khôi phục việc đã xoá"},
 {"command":"del","description":"Xoá: /del <id>"},
 {"command":"editdl","description":"Sửa hạn: /editdl <id> thay đổi"},
 {"command":"event","description":"Thêm sự kiện vào lịch"},
 {"command":"today","description":"Lịch hôm nay"},
 {"command":"week","description":"Lịch tuần + giờ trống"},
 {"command":"free","description":"Tìm khoảng trống: /free <giờ>"},
 {"command":"edit","description":"Sửa sự kiện: /edit <id> nội dung"},
 {"command":"delevent","description":"Xoá sự kiện: /delevent <id>"},
 {"command":"help","description":"Hướng dẫn"}]}'
```

## Cập nhật database
**Bản "việc" (2026-12-03) đổi cấu trúc bảng `deadlines`: phải chạy file di chuyển trước khi deploy, nếu không bot sẽ lỗi khi thêm việc.**
```bash
npx wrangler d1 export <ten-db> --remote --output backup.sql                      # sao lưu trước
npx wrangler d1 execute <ten-db> --remote --file migrations/2026-12-03-tasks.sql   # chạy một lần
```
File này giữ nguyên mọi việc và id cũ. Database mới tạo từ đầu thì chỉ cần `schema.sql`.

**Bản "thùng rác, ưu tiên, lặp lại" (2026-12-04)** thêm 5 cột vào `deadlines` (chỉ thêm, không tạo lại bảng). Chạy sau file trên và trước khi deploy:
```bash
npx wrangler d1 execute <ten-db> --remote --file migrations/2026-12-04-features.sql
```
File này cũng đánh dấu các việc đã quá hạn từ trước là "đã hỏi", để bot không hỏi hàng loạt ngay sau khi nâng cấp.

Với thay đổi chỉ thêm bảng mới (ví dụ `daily_sent`), chạy lại `schema.sql`:
Sau khi kéo code có thay đổi `schema.sql` (ví dụ tính năng lịch), chạy một lần trước khi deploy:
```bash
npx wrangler d1 execute <ten-db> --remote --file=schema.sql
```

## Lịch
- `/event đi chơi 29/11 18h-22h ở quán X`: thêm sự kiện. Không bắt buộc giờ kết thúc; không có giờ thì là cả ngày; lặp lại được ("học thứ 2 hàng tuần 7h-9h").
- `/today`, `/week` (nút ◀ ▶ và 🗑 từng sự kiện), `/free 2`: khoảng trống ≥ 2 giờ trong 7 ngày tới (khung 8h–22h).
- Nhắc trước 30 phút (hoặc theo câu "nhắc trước 1 tiếng"), tối đa 30 ngày. Sự kiện cả ngày không có lời nhắc riêng. Tóm tắt sáng có thêm lịch hôm nay.
- Sự kiện cả ngày có thể kéo dài nhiều ngày ("du lịch 01/12 đến 03/12", tính cả ngày cuối).

## Nút bấm
- Hàng điều hướng: chuyển giữa 📋 Việc, ✅ Đã xong, 📅 Hôm nay, 🗓 Tuần. Tin được sửa tại chỗ.
- Danh sách hiện tối đa 30 việc (ít hơn nếu tiêu đề dài), phần còn lại ghi "còn N việc nữa".
- Danh sách và bản tóm tắt sáng: việc được đánh số 1, 2, 3…; một lưới nút `✅1 ✅2 …` (6 nút một hàng) đánh dấu xong việc có số đó và danh sách cập nhật tại chỗ. Chữ `/t12` cuối mỗi việc bấm được: mở thẻ chi tiết của việc đó (Telegram tự biến nó thành lệnh). Tab "Đã xong" và thùng rác dùng lưới `↩️1 ↩️2 …` để khôi phục.
- Tin cảnh báo 80%: nút ✅ Xong · ⏳ Dời 1 ngày (muốn xoá thì mở `/t<số>` của việc đó). Khi hạn thay đổi (dời hoặc `/editdl`), mốc 80% được tính từ lúc đổi đến hạn mới. Dời một việc quá hạn đã lâu thì hạn mới là 1 ngày kể từ lúc bấm.
- Tin "Đã lưu": nút ↩️ Hoàn tác.

## Phát triển
```bash
npm test           # chạy test (vitest)
npm run typecheck  # kiểm tra kiểu TypeScript
npx wrangler tail  # xem log khi bot đang chạy
```

Lưu ý: nội dung tin nhắn gửi cho Gemini sẽ đi qua máy chủ Google.

## An toàn
- Chỉ chat `OWNER_CHAT_ID` (và nếu đặt, chỉ người `OWNER_USER_ID`) mới dùng được bot; webhook kiểm tra `WEBHOOK_SECRET`.
- Gemini không có công cụ nào, chỉ trả về JSON. Hướng dẫn nằm ở `systemInstruction`, tin nhắn người dùng nằm riêng và được coi là dữ liệu. Kết quả được kiểm tra lại (ngày giờ, quy tắc lặp), tiêu đề cắt ở 100 ký tự và được escape HTML.
- `/dl` và tin nhắn chat riêng tối đa 2000 ký tự; các lệnh khác (`/add`, `/todo`, `/note`, `/event`, `/edit`, `/editdl`) tối đa 500 ký tự.

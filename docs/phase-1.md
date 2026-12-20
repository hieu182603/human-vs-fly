# Phase 1: biên bản tiến độ (MVP phòng ngủ)

Phase 1 theo lộ trình là toàn bộ MVP phòng ngủ, chia 7 mốc M1 đến M7 (kế hoạch tuần 6 đến 38, spec mục 12). Ruồi, người và hiệu ứng vẫn là khối tạm; chủ dự án dựng bản thật trong Blender sau. File này ghi từng mốc: đã làm gì, test nào chứng minh, còn thiếu gì.

Phần người đo ở Gate 0 (3/3 người thử đậu tường và trần trong 2 phút, ms/frame trên máy chủ dự án) chưa có kết quả gửi về; Phase 1 vẫn tiếp tục, hai mục này vẫn mở.

## M1: ruồi đầy đủ, camera, Pointer Lock, gamepad, bắt đầu trận

### Đã làm và có test

| Mục spec                | Đã làm                                                                                                                                                                                                             | Test chứng minh                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| MVP-FLY-02              | Thể lực 0 đến 100, tăng tốc tới 2,5 m/s tốn 40/giây, bay thường tới 1,5 m/s, hồi 15/giây khi đậu và 5/giây khi bay thường, hết thì khoá tới khi hồi lên 30                                                         | `flight-m1.test.ts`: tiêu hao, tốc độ trần hai chế độ, khoá khi kiệt sức, hồi khi đậu và khi bay                   |
| MVP-FLY-04              | Tiếng cánh luôn có khi bay, to theo lực đẩy; phím vo ve to nhất trong 2 giây, chờ 4 giây; ruồi đang đậu không vo ve. Âm lượng là giá trị trong sim                                                                 | `flight-m1.test.ts`: âm lượng theo lực đẩy, thời gian 2 và 4 giây, ruồi đậu im lặng                                |
| MVP-FLY-05              | Đậu trên cốc nước ngọt 2 giây là một lần ăn: +30 thể lực, nghỉ 10 giây; rời cốc sớm thì không tính                                                                                                                 | `flight-m1.test.ts`: một lần ăn, lần thứ hai sau 10 giây, không ăn khi xa cốc hoặc cất cánh sớm                    |
| MVP-FLY-06              | Choáng theo nguyên nhân: mềm 2 s, giữa không trung 1,5 s, ấn nhẹ 1,5 s, bị ném 3 s, luồng khí 2 s; rơi chậm, mất điều khiển, hết choáng thì điều khiển lại                                                         | `flight-m1.test.ts`: đủ 5 nguyên nhân, rơi không quá 1,23 m/s, lực đẩy bị bỏ qua khi choáng, điều khiển lại        |
| MVP-FLY-01, 03          | Giữ nguyên Phase 0; thêm phím E giữ để đậu (giới hạn tốc độ 0,4 m/s để lần chạm tiếp theo luôn là đậu)                                                                                                             | `flight-m1.test.ts`: lao vào tường với E giữ thì đậu ngay lần chạm đầu                                             |
| MVP-CTRL-01             | Bàn phím và chuột đổi phím được (bảng phím trong `@hvf/input`), phát hiện phím trùng, Space ngồi dậy, cuộn chuột đẩy tầm nhắm xa gần                                                                               | `input.test.ts`: phím đổi dùng ngay, E đậu và cất cánh, phím trùng, Space ra cờ ngồi dậy                           |
| MVP-CTRL-02             | Gamepad theo GDD 2.2: ruồi stick trái, stick phải, RT lên, LT xuống, A tăng tốc, X đậu, Y vo ve; người stick phải nhắm, LB/RB xa gần, LT/RT đập theo độ ấn, A ngồi dậy; nhấn stick phải đổi camera, Start tạm dừng | `input.test.ts` với tay cầm giả lập: vùng chết, hướng nhìn, cú đập khi nhả cò với lực bằng độ ấn sâu nhất          |
| MVP-FLOW-04             | Seed mới mỗi trận (`?seed=` để chơi lại đúng trận); ruồi xuất phát ở 1 trong 4 điểm theo seed, mỗi điểm cách mặt người ít nhất 1,5 m; người nằm ngủ, đèn tắt; đếm ngược 3 giây đóng băng thế giới rồi đồng hồ chạy | `maps.test.ts` (4 điểm hợp lệ), `match.test.ts` (cùng seed cùng điểm, dùng đủ 4 điểm, đóng băng 3 giây, cùng hash) |
| Camera thứ nhất, thứ ba | Người mặc định thứ nhất, ruồi mặc định thứ ba, V hoặc nhấn stick phải để đổi; camera thứ ba quét va chạm nên không nhìn xuyên tường                                                                                | `render.test.ts`: 1.000 vị trí ngẫu nhiên, không lần nào có bề mặt chắn giữa nhân vật và camera                    |
| Nằm và ngồi dậy         | Người bắt đầu nằm, vai và mắt theo tư thế; Space hoặc A ngồi dậy trong 1,2 giây                                                                                                                                    | `hands.test.ts`, `match.test.ts`: nằm tới khi có lệnh, ngồi sau 1,2 giây, tay trong tầm với vai khi nằm            |
| Luật trận cơ bản        | Hết giờ thì ruồi thắng, ruồi chết thì người thắng; 3, 5, 8 phút                                                                                                                                                    | `match.test.ts`: đủ 3 độ dài, kết quả không đổi sau khi trận kết thúc                                              |
| Tạm dừng cơ bản         | Esc, mất Pointer Lock, ẩn tab hoặc Start tạm dừng sim; nút Tiếp tục                                                                                                                                                | Playwright `m1.spec.ts` (chỉ chạy trên CI)                                                                         |

Sửa thêm một lỗi từ Phase 0: ruồi bò dọc sàn có thể chui vào trong tường ở góc phòng. Giờ bò bị chặn bởi mọi bề mặt khác trên đường (`flight.test.ts`, 10.000 tick ngẫu nhiên).

### Cách kiểm

- Node: `pnpm test` chạy toàn bộ test trên; CI chạy lại mỗi lần push vào develop.
- Trình duyệt: Playwright `phase0.spec.ts` và `m1.spec.ts` chỉ chạy trên CI vì máy làm việc không tải được Chromium của Playwright.
- Tay cầm thật Xbox và PlayStation, cảm giác điều khiển: cần chủ dự án thử, chưa có.

### Chưa làm trong M1

- Rage, bỏ cuộc, điểm, bảng kết quả đầy đủ: M6. Hiện chỉ có thắng, thua và lý do.
- Ánh sáng 3 trạng thái đèn: trận đã ghi đèn tắt trong sim, còn hình vẫn sáng như Phase 0 cho dễ nhìn; ánh sáng thật ở M4.
- AI cho vai còn lại: M3. Hiện vai còn lại đứng yên (ruồi lơ lửng, người nằm).
- Đi, đứng, cúi của người: M2 (MVP-HAND-09).

### Con số khởi đầu mới (chỉnh ở M7)

Drag khi choáng 8/s (rơi tối đa khoảng 1,2 m/s); tốc độ tối đa khi giữ E để đậu 0,4 m/s; ruồi cách điểm thức ăn dưới 6 cm là đang ở trên cốc; âm lượng cánh 0,25 khi lơ lửng tới 0,8 khi bay hết lực có tăng tốc; ngồi dậy 1,2 giây; tầm nhắm 0,3 đến 1,5 m; 4 điểm xuất phát của ruồi: cạnh tủ quần áo, trước rèm, trên cao phía tủ đầu giường trái, cuối giường.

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

## M2: tay người đầy đủ, thân người, đồ vật Rapier, công tắc đèn

### Đã làm và có test

| Mục spec         | Đã làm                                                                                                                                                                                                  | Test chứng minh                                                                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MVP-HAND-02      | Đập càng mạnh càng lệch: lệch ngang ngẫu nhiên theo seed, tối đa 12 mm ở lực tối đa, không lệch ở lực 0                                                                                                 | `body-m2.test.ts`: lực 0 không lệch, lệch tăng theo lực, không vượt giới hạn, cùng seed cùng độ lệch                                                           |
| MVP-HAND-03      | Hai nút chuột trong 150 ms (hoặc LT và RT) là vỗ: hai tay lao vào nhau ở giữa hai đích                                                                                                                  | `input.test.ts` (cửa sổ 150 ms, không thành hai cú đập)                                                                                                        |
| MVP-HIT-03       | Lúc hai lòng bàn tay chạm nhau: ruồi trong thể tích giữa hai bàn tay chết; ruồi cách mép tới 4 cm bị luồng khí hất văng (choáng 2 giây)                                                                 | `hands-m2.test.ts`: ruồi ở tâm chết 200/200; cách mép 3 cm ở cả 4 phía 0 chết, 200/200 bị hất văng                                                             |
| MVP-HAND-04      | Shift + chuột (X hoặc D-pad trái trên tay cầm) là chộp: tay lao tới, khép trong 0,3 giây; bắt được thì giữ ruồi, chuột trái bóp chết, chuột phải ném (ruồi choáng 4 giây)                               | `hands-m2.test.ts`: bóp ra HitConfirmed luật bóp; ném ra FlyThrown, choáng 4 giây; ruồi đi theo tay khi đang bị giữ                                            |
| MVP-HIT-04       | Ruồi trong tay khép kín bị bắt; trong 0,3 giây khép tay, ruồi bay ra đúng hướng khe (khe hẹp dần theo độ khép) thì thoát, bay hướng khác thì vướng ngón và bị bắt                                       | `hands-m2.test.ts`: tay khép kín bắt 200/200; thoát qua khe ở 4 thời điểm trong cửa sổ; bay vào ngón, sang ngang, vào lòng bàn tay đều bị bắt                  |
| MVP-HAND-05      | Q (Y trên tay cầm) xua tay phải, hoặc tay trái khi tay phải đang giữ ruồi; xua tạo nón gió 45 cm phía trước, không bao giờ giết                                                                         | `hands-m2.test.ts`: 10.000 ca không có HitConfirmed; ruồi trong nón 30 cm bị đẩy ít nhất 10 cm 200/200                                                         |
| MVP-HIT-06       | Tay di chuyển đẩy không khí phía trước: trong 6 cm đi cùng tốc độ tay, giảm dần tới 0 ở 15 cm; ruồi bị không khí kéo theo; ruồi đậu bị thổi bay nếu gió mạnh kéo dài hơn 0,1 giây (cú đập thì ngắn hơn) | `hands-m2.test.ts`: tay 1 m/s chạm ruồi lơ lửng dưới 5% của 1.000 ca; tay 8 m/s chạm ít nhất 30% của 1.000 ca                                                  |
| MVP-HAND-06      | Đập bề mặt cứng trên 6 m/s mà không trúng ruồi thì đau tay 3 giây: tốc độ còn 60%, lệch gấp đôi                                                                                                         | `body-m2.test.ts`: 100/100 ca trên tủ đầu giường; không đau dưới 6 m/s, trên chăn mềm, hoặc khi đập chết ruồi; tốc độ 60%; lệch gấp đôi                        |
| MVP-HAND-07      | Tay chạm mặt mình trên 2,5 m/s là tự tát; mặt là bề mặt cứng nên ruồi đậu trên mặt bị kẹp vẫn chết                                                                                                      | `body-m2.test.ts`: tát má ở 3 m/s ra SelfSlap, 2 m/s thì không; ruồi trên má chết theo luật kẹp                                                                |
| MVP-HAND-09      | Nằm, Space ngồi dậy, Space lần nữa đứng dậy cạnh giường; đứng thì WASD đi tối đa 1,2 m/s, giữ C cúi (0,6 m/s), thân quay theo camera; E bật tắt đèn khi vai cách công tắc không quá 0,7 m               | `body-m2.test.ts`: đi ngẫu nhiên 10 lượt x 30 giây không xuyên tường, giường, tủ, không vượt tốc độ; `room.test.ts`: công tắc theo tầm với 0,7 m ở 150+ vị trí |
| MVP-HAND-08      | Tay là khối động học trong Rapier, đẩy đồ một chiều; đồ bị đẩy thì ruồi, tay và luật trúng thấy vị trí mới                                                                                              | `props-m2.test.ts`: tay quét cốc khỏi tủ, tay 10 m/s không xuyên qua cốc, chạm nhẹ không vỡ, cùng đường tay cùng hash Rapier mỗi tick                          |
| MVP-MAP-06       | Đèn ngủ (vỡ thì tắt hẳn), cốc (đổ, vỡ), điện thoại (rơi xuống sàn tính thiệt hại, vẫn nằm đó); ngưỡng vỡ và thiệt hại trong data (cốc 50, đèn ngủ 150, điện thoại 200 theo spec); tối đa 8 vật          | `props-m2.test.ts`: để yên 10 giây không xê dịch quá 1 mm, cốc vỡ đúng một lần, điện thoại rơi tính đúng một lần; `room.test.ts`: đèn ngủ vỡ thì tắt ngay      |
| Đèn 3 trạng thái | Sim giữ đèn trần và đèn ngủ; trạng thái đèn nằm trong pose buffer; bản chơi thử đổi độ sáng tạm (tối, đèn ngủ, đèn trần)                                                                                | `room.test.ts`, Playwright `m2.spec.ts` (E bật tắt đèn ngủ, chỉ chạy trên CI)                                                                                  |

Mã xác định trạng thái (golden hash) đổi sang 2103754588 vì sim có thêm gió, đồ vật Rapier và đèn. Thời gian choáng khi bị ném sửa từ 3 thành 4 giây cho đúng MVP-HAND-04.

### Chưa làm trong M2

- AI người chọn bóp khi Bực mình trở lên, ném khi thấp hơn (phần chấp nhận của MVP-HAND-04): làm cùng AI người ở M3.
- Perception đọc độ sáng vùng khi đèn ngủ vỡ (phần chấp nhận của MVP-MAP-06): M3. Hiện sim đã ghi đèn ngủ vỡ và tắt.
- Cốc đổ thành vũng nước ngọt trên sàn (MVP-MAP-05): M3.
- Điểm (thiệt hại, cú hụt, tự tát), rung camera khi tự tát, Annoyance +10: M3 và M6. Hiện sim đã phát sự kiện SelfSlap, PropBroken kèm giá trị thiệt hại.
- Ánh sáng thật cho 3 trạng thái (bake): M4. Hiện là đèn tạm.
- Tay cầm thật và cảm giác vỗ, chộp, xua: cần chủ dự án thử.

### Con số khởi đầu mới (chỉnh ở M7)

Gió tay: lõi 6 cm, tầm 15 cm, tay chậm hơn 0,3 m/s không tạo gió; ruồi theo gió với hệ số 25/giây; ruồi đậu bị thổi khi gió trên 0,8 m/s kéo dài 0,1 giây. Xua tay: nón nửa góc 60 độ, tầm 45 cm, gió 3 m/s ở lòng bàn tay. Vỗ: hai tay cộng lại trên 2,5 m/s mới giết, vùng giết là lòng bàn tay cộng ngón, cách mặt phẳng hai tay gặp nhau tối đa 3 cm. Chộp: vùng giữ bán kính 4 cm, tay lao 4 m/s, ném 3 m/s. Lệch tối đa 12 mm. Đồ vật: đèn 1,2 kg vỡ ở 2 m/s, cốc 0,25 kg vỡ ở 2,5 m/s, điện thoại 0,18 kg tính rơi ở 2,5 m/s; vỡ chỉ tính khi đồ chạm phòng hoặc đồ khác, không tính lúc chỉ chạm tay. Công tắc: đèn trần cạnh cửa, cao 1,2 m; đèn ngủ trên tủ đầu giường phải.

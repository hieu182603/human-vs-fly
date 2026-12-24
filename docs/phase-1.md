# Phase 1: biên bản tiến độ (MVP phòng ngủ)

Phase 1 theo lộ trình là toàn bộ MVP phòng ngủ, chia 7 mốc M1 đến M7 (kế hoạch tuần 6 đến 38, spec mục 12). Người và bốn loài ruồi đã dùng mẫu Blender của chủ dự án từ 2026-12-23 (cách dựng ở `docs/architecture.md` mục 8); hiệu ứng vẫn là bản tạm. Các mốc cũ bên dưới có thể còn nhắc tới khối tạm của lúc đó. File này ghi từng mốc: đã làm gì, test nào chứng minh, còn thiếu gì.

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
| Tạm dừng cơ bản         | Esc, mất Pointer Lock, ẩn tab hoặc Start tạm dừng sim; nút Tiếp tục                                                                                                                                                | Playwright `m1.spec.ts`                                                                                            |

Sửa thêm một lỗi từ Phase 0: ruồi bò dọc sàn có thể chui vào trong tường ở góc phòng. Giờ bò bị chặn bởi mọi bề mặt khác trên đường (`flight.test.ts`, 10.000 tick ngẫu nhiên).

### Cách kiểm

- Node: `pnpm test` chạy toàn bộ test trên; CI chạy lại mỗi lần push vào develop.
- Trình duyệt dùng Chromium cài sẵn cho Playwright, xem phần kiểm thử bổ sung M6.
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
| MVP-HAND-09      | Nằm, Space ngồi dậy, Space lần nữa đứng dậy cạnh giường; đứng thì WASD đi tối đa 1,2 m/s, giữ C cúi (0,6 m/s), thân quay theo camera; E bật tắt đèn khi vai cách công tắc không quá 0,9 m               | `body-m2.test.ts`: đi ngẫu nhiên 10 lượt x 30 giây không xuyên tường, giường, tủ, không vượt tốc độ; `room.test.ts`: công tắc theo tầm với 0,9 m ở 150+ vị trí |
| MVP-HAND-08      | Tay là khối động học trong Rapier, đẩy đồ một chiều; đồ bị đẩy thì ruồi, tay và luật trúng thấy vị trí mới                                                                                              | `props-m2.test.ts`: tay quét cốc khỏi tủ, tay 10 m/s không xuyên qua cốc, chạm nhẹ không vỡ, cùng đường tay cùng hash Rapier mỗi tick                          |
| MVP-MAP-06       | Đèn ngủ (vỡ thì tắt hẳn), cốc (đổ, vỡ), điện thoại (rơi xuống sàn tính thiệt hại, vẫn nằm đó); ngưỡng vỡ và thiệt hại trong data (cốc 50, đèn ngủ 150, điện thoại 200 theo spec); tối đa 8 vật          | `props-m2.test.ts`: để yên 10 giây không xê dịch quá 1 mm, cốc vỡ đúng một lần, điện thoại rơi tính đúng một lần; `room.test.ts`: đèn ngủ vỡ thì tắt ngay      |
| Đèn 3 trạng thái | Sim giữ đèn trần và đèn ngủ; trạng thái đèn nằm trong pose buffer; bản chơi thử đổi độ sáng tạm (tối, đèn ngủ, đèn trần)                                                                                | `room.test.ts`, Playwright `m2.spec.ts` (E bật tắt đèn ngủ)                                                                                                    |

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

## M3: AI người, AI ruồi, Perception, bản đồ phòng ngủ đầy đủ

### Đã làm và có test

| Mục spec   | Đã làm                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Test chứng minh                                                                                                                                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MVP-AIH-01 | `@hvf/perception`: sim mô tả thân người, ruồi, đèn thành `HumanView`, `FlyView`; Perception biến thành `PerceptionSnapshot` có nhiễu cho từng AI: thị giác (kích thước góc, chuyển động, tương phản, độ sáng, nón nhìn, mắt nhắm, bị vật che), thính giác (hướng sai số giảm khi gần, người ngủ nghe kém), xúc giác, kèm thân mình và sự kiện đã lọc. Độ sáng đọc theo trạng thái đèn, đèn ngủ vỡ, vùng tối. AI chỉ import `@hvf/core` và `@hvf/perception` (ESLint chặn) | `perception.test.ts` (15 test): ruồi đứng yên khi tắt đèn bị thấy dưới 30% so với đèn trần, nón nhìn, mắt nhắm vẫn nghe và chạm, che khuất, đèn ngủ vỡ, vùng tối; `ai-human.test.ts` (sim): AI là hàm thuần của snapshot và seed |
| MVP-AIH-02 | Máy trạng thái ngủ, mơ màng, bật đèn, ngồi dậy, đuổi, bỏ cuộc (`transitionAllowed`); người không tự thức (Annoyance gốc 0)                                                                                                                                                                                                                                                                                                                                                | `ai-human.test.ts`: bảng chuyển trạng thái, ngủ 5 phút yên lặng không dậy, đi đủ chuỗi theo Annoyance; `ai-match.test.ts`: không có chuyển trạng thái ngoài bảng trong trận bot, người một mình ngủ 300 giây                     |
| MVP-AIH-03 | 5 mức, mỗi mức đổi phản xạ, độ chính xác, lực đập, độ kiên nhẫn (`EMOTION_PARAMS`); log đổi mức ghi kèm tham số; sàn phản xạ 250 ms (Thường), 180 ms (Khó)                                                                                                                                                                                                                                                                                                                | `ai-human.test.ts`: mọi trường khác nhau giữa 5 mức, log mức, `sampleReactionMs` không dưới sàn trên 4.000 mẫu                                                                                                                   |
| MVP-AIH-04 | Nhớ vị trí và vận tốc thấy cuối, heatmap chỉ ghi điểm ruồi đậu yên mà AI đã nhìn thấy (tiếng động không ghi), trí nhớ 20 giây                                                                                                                                                                                                                                                                                                                                             | `ai-human.test.ts`: nhớ lần thấy cuối, heatmap bỏ tiếng động và ruồi đang bay                                                                                                                                                    |
| MVP-AIH-05 | `createEmotionSystem` (phase emotion): đủ bảng sự kiện, vo ve trong 15 cm quanh tai +2/giây, giảm 2/giây sau 3 giây yên, hệ số độ khó chỉ nhân phần tăng; phát `AnnoyanceChanged` và `RageEntered` cho luật trận của M6                                                                                                                                                                                                                                                   | `ai-human.test.ts`: mỗi sự kiện một test, vo ve gần và xa, giảm dần, hệ số 0,8 và 1,2, `RageEntered` đúng một lần ở 80                                                                                                           |
| MVP-AIH-06 | Đi theo đồ thị đường đi trong map (`humanNav`), tìm chỗ nấp chỉ khi có dấu hiệu (thấy, nghe, chạm, heatmap), ghi lý do mỗi lần kiểm tra                                                                                                                                                                                                                                                                                                                                   | `ai-human.test.ts`: đồ thị nối liền, tìm đường, 90 giây đuổi không dấu hiệu thì 0 lần kiểm chỗ nấp                                                                                                                               |
| MVP-AIF-01 | Mô hình đói, bay tới cốc (tránh khi người đang nhìn), đậu ăn                                                                                                                                                                                                                                                                                                                                                                                                              | `ai-match.test.ts`: ruồi ăn ít nhất 1 lần trong 100% trận (16 trận đo)                                                                                                                                                           |
| MVP-AIF-02 | Vo ve quanh tai, đậu mặt người đang nằm mắt nhắm                                                                                                                                                                                                                                                                                                                                                                                                                          | `ai-match.test.ts`: Khó chịu trước 2 phút, đo được 100% (16 trận)                                                                                                                                                                |
| MVP-AIF-03 | Phát hiện vật lao tới qua tốc độ phình góc nhìn, né sau độ trễ trong khoảng của độ khó, log độ trễ; không né tay ngoài tầm thấy                                                                                                                                                                                                                                                                                                                                           | `ai-fly.test.ts`: 3 độ khó x 30 hạt giống, độ trễ đo nằm trong khoảng; không né khi Perception không có tay                                                                                                                      |
| MVP-AIF-04 | Chọn chỗ nấp tối và xa tay, bay qua điểm vào khai báo rồi đáp; đường vòng qua đồ vật bằng đồ thị điểm bay                                                                                                                                                                                                                                                                                                                                                                 | `ai-match.test.ts`: khi người Tức giận, ruồi nấp xong trong 10 giây (3 trên 3 lần đo)                                                                                                                                            |
| MVP-AIF-05 | Nhớ phía người hay đập (theo độ khó) và tránh phía đó                                                                                                                                                                                                                                                                                                                                                                                                                     | `ai-fly.test.ts`: sau 5 lần bị đập từ phải, tỉ lệ tiếp cận từ phải giảm ít nhất 30%; Dễ không nhớ                                                                                                                                |
| MVP-MAP-01 | Phòng 3,5 x 4 x 2,7 m đủ đồ trong spec, thêm độ tương phản mỗi mặt, nếp chăn, rèm cách tường; validator kiểm chỗ nấp, đồ thị đi bộ, thức ăn                                                                                                                                                                                                                                                                                                                               | `maps.test.ts`: kích thước, đồ đạc, JSON hai chiều, validator bắt lỗi                                                                                                                                                            |
| MVP-MAP-04 | 5 chỗ nấp khai báo độ sáng và lối vào                                                                                                                                                                                                                                                                                                                                                                                                                                     | `maps.test.ts`: đường vào không chạm mặt nào; `hide-spots.test.ts`: ruồi bay vào, đáp, cất cánh và ra khỏi từng chỗ bằng hệ bay thật                                                                                             |
| MVP-MAP-05 | `createSpillSystem`: cốc vỡ hoặc nghiêng quá 60 độ thì mất nguồn ăn trong cốc và sinh vũng nước ngọt trên mặt bên dưới                                                                                                                                                                                                                                                                                                                                                    | `spill.test.ts`: kịch bản cốc nghiêng, cốc vỡ, và cốc bị tay đập khỏi tủ bằng Rapier thật                                                                                                                                        |

Ghép vào trận: `packages/sim/src/ai.ts` (Perception, cảm xúc, hai AI) và `createMatch({ ..., ai })`. AI chỉ bật khi truyền `ai`, nên các test cũ dùng `controller: 'ai'` với Command tay không đổi. Worker (`apps/web/src/worker/sim.worker.ts`) truyền `ai` cho chế độ trận. Hash vàng đổi sang 4032785116 do map đổi (rèm dời, thêm nếp chăn). Hàm `datan2` thêm vào `@hvf/core` dmath. Trận bot: `ai-match.test.ts`, đặt `HVF_BOT_MATCHES=200` để chạy đủ 200 trận.

### Cập nhật M3 sau khi cân bằng ở M7

- Người chờ hết thời gian phản xạ rồi vỗ nếu thấy ruồi giữa không trung trong tầm hai tay. Gần mặt hoặc mặt cứng thì đập, trên mặt mềm thì chộp. `ai-human.test.ts` kiểm thời điểm vỗ và hai đích trong Command sau lượng tử hóa.
- Ruồi kiếm ăn trước, phân biệt chuyển động của chính nó với tay lao tới, có thể bay qua trước mặt khi trêu và rời chỗ nấp sau 4 giây (Khó là 10 giây) để thử tiếp cận lại. `ai-fly.test.ts` kiểm độ trễ né. `ai-match.test.ts` kiểm chuỗi trạng thái, đủ 5 mức, ăn, nấp và sàn phản xạ trên trận thật. Bảng số ở M7.
- Khi đo kết quả, cả hai bộ chạy bot xác nhận ngay đoạn phim Rage để đồng hồ bắt đầu như chế độ tắt phim. Không đổi ngưỡng 80, thời hạn 45 giây, luật thắng hay phán định trúng.

### Bổ sung hành vi M3

- `sleep.test.ts` kiểm người ngủ trở mình qua Command, vai đổi vị trí rồi trở lại. Đúng tick bỏ cuộc, người chơi và AI nhận Command nằm lại trên giường, tắt cả hai đèn và kéo chăn. Chuyển cảnh thẳng về giường khi kết thúc, chưa có hoạt ảnh bước về giường. `lighting.test.ts` kiểm chăn phủ và trả về chỗ cũ.
- `hand-landing.test.ts` kiểm hạ cánh trên lòng bàn tay, đi theo tay và rời tay. `perception.test.ts` kiểm tiếp xúc da.
- Hướng mắt theo yaw và pitch của camera, độc lập với đích bàn tay và hỗ trợ ngắm. `player-gaze.test.ts`, `core.test.ts` và `touch.test.ts` kiểm cảm nhận, Command 32 byte và tương thích bản ghi cũ.
- Đã thu 25 cảnh báo và 25 mẫu đối chứng sau 194 trận AI. Quy trình chấm độc lập ở M4.

### Con số khởi đầu mới (chỉnh ở M7)

Nón nhìn người 80 độ (lõi 20 độ), ruồi mù nón 30 độ phía sau; nửa khoảng nghe 0,6 m, người ngủ nghe kém 2,5 lần. Annoyance: +8 mặt, +3 cốc, +4 đập hụt, +10 tự tát, +6 đau tay, +8 vỡ đồ, +2/giây vo ve 15 cm, -2/giây sau 3 giây. Lực đập theo mức 0,3 đến 0,95; kiên nhẫn 6 đến 0,6 giây. Looming: góc phình trên 1 rad/giây, trong 0,9 m. Đe dọa: người đứng 0,9, ngồi 0,35, mỗi cú vung gần đây +0,1 (tối đa 0,3), đèn trần bật 0,8.

## M4: replay, Kill Cam, Near Miss, ánh sáng 3 trạng thái, âm thanh

### Đã làm và có test

| Mục spec    | Đã làm                                                                                                                                                                                                                                                                                         | Test chứng minh                                                                                                                                                                                                               |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MVP-TECH-02 | `ReplayRecorder` (`@hvf/cinematic`) chép khung hình của mọi tick (vị trí các nhân vật, tay, ruồi, đồ vật, đèn) vào vòng đệm 15 giây; worker cắt clip khi có sự kiện; clip là bản sao riêng, chỉ đọc sim chứ không ghi vào sim                                                                  | `cinematic.test.ts`: vòng đệm giữ đúng 15 giây, bản sao độc lập; hash trận giống hệt trên 1.500 tick khi có recorder, director và phát clip; `cinematic-glue.test.ts`: cùng kiểm trong worker host với trận thật có kill      |
| MVP-CINE-01 | Kill Cam: 2,5 giây cuối, quay chậm 0,4 lần; camera quay quanh ruồi, tự chọn 1 trong 16 góc (8 hướng x 2 độ cao) thoáng nhất, không xuyên tường; bật ở mọi cú hạ gục không giới hạn tần suất; phím, nút hay chạm bất kỳ bỏ qua được sau 0,6 giây; kết quả trận hiện sau Kill Cam                | `cinematic.test.ts`: 1.000 vị trí ruồi ngẫu nhiên, camera không nằm trong vật nào và không có gì chắn giữa camera và ruồi; góc chọn xác định; vị trí ruồi và mọi khớp tay lệch dưới 1 mm so với trận gốc (thực tế bằng 0)     |
| MVP-CINE-02 | Near Miss: 0,5 giây trước và sau khoảnh khắc, quay chậm 0,25 lần, hiện khoảng cách bằng mm (ví dụ `3,2 mm`); dùng bộ luật `CinematicPlanner` của M6 (1 lần mỗi 60 giây, tổng dưới 10% trận, cài đặt Tất cả, Chỉ Kill Cam, Tắt)                                                                 | `cinematic.test.ts`: khoảng cách mm, 60 giây, cài đặt; `cinematic-glue.test.ts`: worker chờ đủ 0,5 giây sau sự kiện mới cắt clip, nhãn mm hiện trên khung                                                                     |
| MVP-MAP-02  | 3 trạng thái đèn là 4 đèn luôn có sẵn trong cảnh (nền, đèn đường, đèn ngủ, đèn trần); đổi trạng thái chỉ đổi số nên không dựng lại shader và không tốn frame; `LightFlickerGuard` giữ tối đa 3 lần đổi mỗi giây                                                                                | `lighting.test.ts`: sáng dần tắt, đèn ngủ, đèn trần; đổi 300 lần không thêm hay bớt đèn nào và dưới 1 ms mỗi lần; khi bật tắt mỗi khung hình thì mọi cửa sổ 1 giây có tối đa 3 lần đổi, luôn dừng ở trạng thái sim yêu cầu    |
| MVP-MAP-03  | Mặt cứng (tủ đầu giường, tường, đầu giường, trần, chụp đèn, điện thoại) nhẵn; mặt mềm (chăn, gối, nệm, rèm) nhám hẳn, khác màu; phần va chạm thật của MVP-HIT-01 và 02 đã có từ trước                                                                                                          | `lighting.test.ts`: mọi bề mặt của phòng có kiểu hiển thị, mềm luôn nhám 1, cứng dưới 1                                                                                                                                       |
| MVP-MAP-07  | `pnpm assets:check` kiểm thêm dung lượng từng file đi kèm người chơi (nhạc dưới 2 MB, glb dưới 8 MB, texture dưới 4 MB trong `apps/web/public`); file gốc trong `assets/` không tính                                                                                                           | `licenses.test.ts`: file quá cỡ bị báo đúng tên và số MB, file gốc 70 MB trong `assets/` không bị báo                                                                                                                         |
| MVP-AUD-01  | Vo ve 3D bằng PannerNode HRTF đặt đúng vị trí ruồi mỗi frame, tai nghe đặt ở camera; cao độ 170 đến 290 Hz theo lực đẩy cánh (số từ sim); Doppler tính từ vận tốc ruồi và người nghe (nhân 8 để nghe được vì ruồi chậm); ruồi đậu hoặc chết thì im                                             | `audio.test.ts`: vị trí nguồn âm bằng vị trí ruồi qua 60 khung hình, vị trí người nghe, cao độ theo lực đẩy, Doppler lên khi lại gần, xuống khi ra xa, không đổi khi bay ngang                                                |
| MVP-AUD-02  | Sáu vật liệu (gỗ, tường, vải, da, nhựa, kính), mỗi vật liệu một bộ lọc nhiễu và độ vang riêng; tiếng đập mạnh nhẹ theo tốc độ (0,06 đến 1 ở 10 m/s); đồ đổ, vỡ (kính vỡ có thêm mảnh), điện thoại rơi, tát, vỗ tay, công tắc; mọi âm là tổng hợp, không có file âm thanh nên không cần license | `audio.test.ts`: mọi bề mặt của phòng ngủ có vật liệu khai báo rõ, mọi sự kiện va chạm ra một cue có âm lượng lớn hơn 0, đập mạnh to hơn nhẹ, kính vỡ bắt đầu đúng 6 nguồn                                                    |
| MVP-AUD-03  | Hơi thở, ngáy (khi nằm), thở dài, lầm bầm, gầm gừ, gầm thét theo 6 mức (đang ngủ, bình thường, bực mình, khó chịu, tức giận, cuồng nộ); nhịp thở 12, 14, 18, 24, 32, 44 lần mỗi phút; kêu đau khi đau tay hoặc tự tát; không có lời nói                                                        | `audio.test.ts`: 6 bộ khác nhau, nhịp thở tăng dần và đúng bảng, ngáy chỉ khi ngủ, mức cao có gầm gừ                                                                                                                          |
| MVP-AUD-04  | 5 bus (Tổng, Nhạc, Hiệu ứng, Âm nền, Giao diện) chỉnh dB và tắt riêng; âm nền đêm gồm quạt, tiếng kim đồng hồ mỗi giây, xe xa 18 đến 40 giây một lần; không tạo AudioContext trước lần bấm, phím hoặc chạm đầu tiên; tạm dừng thì tắt dần 0,35 giây rồi dừng bộ lập lịch                       | `audio.test.ts`: không có AudioContext và không âm nào trước cử chỉ đầu, bus chỉnh riêng, tắt dần khi dừng, đồng hồ 599 đến 601 tiếng trong 10 phút, xe cách nhau 18 đến 40 giây; `cinematic-glue.test.ts`: unlock đúng 1 lần |

Ghép vào bản chơi (`apps/web`): `worker/cinematics-host.ts` (recorder và clip trong worker), `cinematic-playback.ts` (phát clip, camera, nhãn mm), `audio-host.ts` (cử chỉ đầu, tai nghe là camera, vo ve theo ruồi, giọng người theo tư thế và cảm xúc), thông điệp `clip` và `cinematic-setting` ở `cinematic-messages.ts` (không đụng giao thức của `@hvf/sim`).

### Chênh so với TDD 3.8, cần chủ dự án biết

- TDD ghi "vòng đệm Command cộng snapshot mỗi 0,5 giây, cinematic chạy trong Simulation riêng". Sim chưa có cách lưu và khôi phục toàn bộ trạng thái (bay, tay, AI, Rapier), nên cinematic phát lại khung hình đã ghi của mỗi tick thay vì mô phỏng lại. Kết quả khớp tuyệt đối với trận gốc và không tốn CPU thêm, nhưng nếu sau này cần "tua lại và đổi góc nhìn vật lý" thì phải làm khung lưu trạng thái trong sim.
- Ánh sáng 3 trạng thái là bộ đèn đặt tay, chưa phải lightmap bake: bake cần phòng ngủ dựng xong trong Blender (việc của chủ dự án). Việc Perception đọc độ sáng từng vùng vẫn là của M3.

### Bổ sung M4 và M6

- Worker lập lịch cả bốn clip từ replay thật, tính cả tốc độ chậm và khung cuối vào chung ngân sách 10%. Đặt trước thời gian cho Kill Cam và Rage. Bỏ qua vẫn tính cả clip. Đổi cài đặt không cấp lại ngân sách. `rules.test.ts` và `cinematic.test.ts` kiểm tổng thời gian và hồi chiêu.
- `cinematic-glue.test.ts` kiểm dừng ngay giữa nhóm tick, phát tiếp, tắt phim, ưu tiên cú hạ gục, camera theo đầu và các góc máy. Rage dùng 2 giây trước sự kiện ở tốc độ 0,5, tối đa 10 giây thực. Epic Fail chiếu từ 2,5 giây trước tới 1 giây sau sự kiện ở góc rộng. Mặt nhân vật đỏ dần rồi về màu cũ khi hết clip (`lighting.test.ts`). Trong cảnh Rage nhân vật diễn động tác gầm lấy từ Blender (`human-acts.test.ts`).
- Tạo bộ chấm bằng `node tools/sim-bench/src/near-cli.ts generate test-results/near-miss-review --matches 500` vào thư mục mới. Chỉ đưa `review.html` cho người chấm. Trang chạy ngoại tuyến, có hai góc nhìn, tua chậm và xuất `labels.json`. Chạy `node tools/sim-bench/src/near-cli.ts score test-results/near-miss-review test-results/near-miss-review/labels.json` để đối chiếu với kết quả máy trong `predictions.json`. Mẫu gồm 25 lần báo Near Miss và 25 cú hụt gần không báo, trộn theo seed. `near.test.ts` kiểm cắt khung, tách nhãn, từ chối thiếu nhãn và ngưỡng 45/50.

### Bổ sung giọng người M4

`AudioHost` dùng tổng `AnnoyanceChanged` theo cùng các ngưỡng 20, 40, 60, 80 với HUD rồi gọi `AudioEngine.setVoiceState`. `cinematic-glue.test.ts` kiểm đủ sáu trạng thái từ ngủ đến cuồng nộ, giảm bực, người chơi đang thức trên giường, trùm chăn và đặt lại khi bắt đầu trận. Vẫn là âm tổng hợp.

- `features.spec.ts` tạo cú đập thật trong sandbox, kiểm Kill Cam dừng tick và bỏ qua bằng phím K. Kiểm AudioContext chạy sau thao tác đầu tiên, không tạo trùng hay báo lỗi console.

### Chưa làm trong M4

- Cần người gắn nhãn độc lập cho 50 clip Near Miss. Chưa kết luận độ chính xác 90%.
- Chưa chấm độ chính xác của Epic Fail trên bộ clip riêng.

- Âm thanh là tổng hợp bằng Web Audio, nghe còn thô; thay bằng bản thu thật (có dòng license) khi chủ dự án có. Nghe thử bằng tai nghe (checklist MVP-AUD-01) cần người.

### Con số khởi đầu mới (chỉnh ở M7)

Kill Cam 2,5 giây ở tốc độ 0,4; Near Miss 0,5 + 0,5 giây ở 0,25; bán kính camera 20 cm (Kill Cam) và 14 cm (Near Miss), xoay thêm 0,5 và 0,25 rad trong clip; bỏ qua được sau 0,6 giây. Đèn: nền 0,35, đèn ngủ 2,2, đèn trần 6. Âm: cao độ vo ve 170 đến 290 Hz, Doppler nhân 8 và giới hạn 0,9 đến 1,1, tắt dần khi dừng 0,35 giây; mức bus mặc định: Tổng 0, Nhạc -8, Hiệu ứng 0, Âm nền -14, Giao diện -4 dB.

## M5: cảm ứng, preset Mobile

### Đã làm và có test

| Mục spec    | Đã làm                                                                                                                                                                                                                                                                                                                                                                                                            | Test chứng minh                                                                                                                                                                                                                                                          |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| MVP-CTRL-03 | `@hvf/input` có `TouchHands` (người) và `TouchFly` (ruồi), thuần số liệu như bộ gamepad. Nửa trái màn hình là tay trái, nửa phải là tay phải; vuốt nhanh là đập, tốc độ vuốt là lực; hai ngón vuốt vào nhau là vỗ; giữ một ngón đứng yên 350 ms là chộp (giữ đến khi nhấc); kéo chậm là xoay camera. Cả hai đi qua `humanCommandFrom` và `flyCommandFrom`, nên ra cùng Command lượng tử hoá như chuột và bàn phím | `touch.test.ts`: lực theo tốc độ vuốt, kéo chậm không đập, vỗ không sinh đập, chộp, hai ngón cùng nửa bị bỏ qua; cùng trạng thái ra cùng byte Command với chuột (ruồi: joystick đẩy hết về trước ra cùng byte với W; nút lên, xuống, vo ve ra cùng byte với Space, C, F) |
| MVP-CTRL-03 | Nút ảo: người có xua tay, đứng dậy, bật đèn, cúi, tạm dừng; ruồi có joystick ảo bên trái, kéo bên phải đổi hướng nhìn, nút lên, xuống, tăng tốc, đậu, vo ve. `layoutButtons` xếp nút và không cho nhỏ hơn 44 x 44                                                                                                                                                                                                 | `touch.test.ts` (cờ Wave, Stand, Interact, Crouch, Boost, Land, TakeOff), `touch-ui.test.ts`: mọi nút từ 44 px trở lên, nằm trong màn hình, không chồng nhau ở 5 cỡ màn hình từ 568 x 320 đến 1180 x 820                                                                 |
| MVP-CTRL-03 | Hỗ trợ nhắm `assistAim`: xoay hướng tay về con ruồi đang chuyển động gần nhất trong nón 0,5 rad, tối đa 0,17 rad và giữ lại ít nhất 40% độ lệch, nên tự nó không bao giờ gây trúng                                                                                                                                                                                                                                | `touch.test.ts`: 2.000 ca ngẫu nhiên không vượt giới hạn xoay và không bao giờ về 0 độ lệch; bỏ qua vật đứng yên, ngoài nón, không có mục tiêu                                                                                                                           |
| MVP-PERF-02 | `quality-presets.ts` (chỉ chứa dữ liệu preset): Mobile giới hạn 30 fps (`FrameLimiter`), pixel ratio tối đa 1,25, độ phân giải động từ 0,5 đến 1 (`DynamicResolution`), tối đa 5 vật Rapier động. Máy cảm ứng tự chọn Mobile; `?quality=low\|medium\|high\|mobile` ép preset. `main.ts` dùng pixel ratio, giới hạn fps và độ phân giải động của preset                                                            | `quality-presets.test.ts`: chọn preset, 30 fps trên màn 60 Hz và 120 Hz đúng 300 khung mỗi 10 giây, độ phân giải động giảm khi quá hạn, tăng chậm, bỏ qua một khung giật                                                                                                 |

### Bổ sung M5

- Khi bắt đầu trận, worker nhận giới hạn từ preset. Rapier lấy tối đa 5 đồ vật đầu theo thứ tự bản đồ ở Mobile, 8 ở máy tính. Vật còn lại vẫn hiển thị đúng chỉ số và có va chạm tĩnh. Đổi preset giữa trận chỉ đổi hình ảnh ngay, ngân sách vật lý áp dụng từ trận sau. `props-budget.test.ts` kiểm va chạm, số vật động và hash khi lặp lại.
- `view.setEffects` tắt riêng bóng đổ và hậu kỳ (ánh xạ tông màu). Mobile và Thấp tắt cả hai. `lighting.test.ts` kiểm bóng của người, tay và đồ vật và từng tổ hợp công tắc. `quality-presets.test.ts` kiểm preset.
- Nhãn nút, biểu tượng và tên trợ năng của điều khiển cảm ứng qua `t()`. `ui-m6.test.ts` kiểm cả `touch-ui.ts`.

- `features.spec.ts` giữ và nhả nút Xua tay bằng sự kiện chạm của Chromium, kiểm bit Wave trong Command 32 byte gửi vào worker. Sửa lỗi khoá chuột khiến nút không giữ được ngón.

### Chưa làm trong M5

- Số đo 30 fps ổn định, p99 dưới 40 ms trong 5 phút trên một máy Android và một iPhone thật (phần chấp nhận của MVP-PERF-02): cần máy thật và chủ dự án đo, ghi vào biên bản. Hiện chưa có số nào.
- "Người thử trên điện thoại hiểu điều khiển dưới 3 phút" (MVP-CTRL-03): cần người thử thật. Cũng chưa thử cảm giác ngưỡng vuốt, giữ chộp, vỗ trên màn hình thật.

- Câu hỏi cho chủ dự án. Khi người đứng, nên dùng thao tác nào để đi bộ trên cảm ứng mà vẫn điều khiển được hai tay? Chưa triển khai vì spec chưa quy định.

### Con số khởi đầu mới (chỉnh ở M7)

Vuốt: tối thiểu 1,4 chiều cao màn hình mỗi giây, lực tối đa ở 5 chiều cao mỗi giây, đo trong 90 ms cuối. Chộp: giữ yên 350 ms trong vùng 2,5% chiều cao. Vỗ: hai ngón khép 12% chiều cao trong 350 ms. Xoay camera: 3,2 rad mỗi chiều cao màn hình. Joystick bán kính 16% chiều cao. Hỗ trợ nhắm: tối đa 0,17 rad, giữ lại 40% độ lệch. Mobile: 30 fps, pixel ratio 1,25, độ phân giải động 0,5 đến 1, 5 vật.

## M6: luật trận, điểm, độ khó, Rage, menu, lưu dữ liệu

Phần sim (backend) làm trước và có test xác định; phần giao diện làm sau, nằm ở `apps/web`. Luật thuần nằm trong `@hvf/sim/rules` (không cần worker) để web và test dùng chung.

### Đã làm và có test

| Mục spec                 | Đã làm                                                                                                                                                                                                       | Test chứng minh                                                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MVP-MATCH-01, 02, 03     | `packages/sim/src/match.ts`: đồng hồ 36000 tick, kết thúc do chết, hết giờ, bỏ cuộc; thống kê và `MatchSummary` cho màn kết quả                                                                              | `match-m6.test.ts` (đồng hồ, các kiểu kết thúc, tóm tắt)                                                                                                |
| MVP-MATCH-04             | `difficulty.ts`: bảng Dễ, Thường, Khó (phản xạ, sai số, độ nhạy khó chịu, nhịp, hồi chiêu); chỉ nhân phần tăng khó chịu                                                                                      | `rules.test.ts` (bảng, sàn, `scaleAnnoyance`); tỉ lệ thắng 200 trận do `tools/sim-bench balance` đo                                                     |
| MVP-MATCH-05 (Rage)      | `rage.ts` và `match.ts`: `RageEntered` làm đóng băng thế giới chờ cinematic (tối đa 10 giây), rồi 45 giây (5400 tick) tăng sức mạnh tay và thân; hết 45 giây thì ruồi thắng, giết trong Rage thì người thắng | `match-m6.test.ts` (vòng đời Rage, tăng chỉ số, khôi phục, hết giờ, hash xác định); `hit-harness.test.ts` chạy HIT-01, 02, 05 cả ở bình thường lẫn Rage |
| MVP-MATCH-05 (điểm)      | `score.ts`: điểm người và ruồi từ sự kiện, tổng không âm, khoá điểm cao theo vai, độ khó, độ dài                                                                                                             | `rules.test.ts`, `match-m6.test.ts` (điểm tính từ sự kiện)                                                                                              |
| MVP-FLOW-01 đến 08       | `ui/flow.ts` (máy trạng thái màn hình), `ui/screens.ts` (title, setup, tutorial, about, settings, pause, result, error), `ui/hud.ts`, loading                                                                | `ui/ui-m6.test.ts` (mọi đường đi), e2e `m1.spec.ts`, `m2.spec.ts`, `phase0.spec.ts`                                                                     |
| MVP-SAVE-01, MVP-DATA-01 | `save.ts` (phiên bản, di chuyển dữ liệu, dữ liệu hỏng thì khôi phục mặc định, kỷ lục), `playlog.ts` (xuất nhật ký chơi), `apps/web/src/save/store.ts` (IndexedDB, chặn lưu thì vẫn chơi được)                | `rules.test.ts`, `ui/ui-m6.test.ts` (backend hỏng, dữ liệu hỏng, vòng đi về)                                                                            |
| MVP-L10N-01              | `l10n/vi.json` và `t()` cho menu, HUD, gợi ý và điều khiển cảm ứng                                                                                                                                           | `ui/ui-m6.test.ts` kiểm khoá tồn tại và rà chữ viết cứng                                                                                                |
| MVP-A11Y-01, 02          | `ui/theme.ts` (tương phản >= 4,5:1), phụ đề, cỡ chữ, giảm chuyển động, đổi phím (`ui/keybinds.ts`), điều hướng menu bằng tay cầm                                                                             | `ui/ui-m6.test.ts` (tương phản, phím, vòng tiêu điểm)                                                                                                   |
| MVP-CINE-03, 04, 05      | `packages/cinematic/src/rules.ts` (`CinematicPlanner`: hồi 60 giây, ngân sách 10% trận, Rage đúng một lần, cài đặt tất cả / chỉ Kill Cam / tắt)                                                              | `packages/cinematic/src/rules.test.ts`                                                                                                                  |
| MVP-AUD-05               | `packages/audio/src/music.ts` (hạ nhạc 12 dB khi ruồi trong 50 cm, chuyển bài 2 giây), `direction.ts` (vòng chỉ hướng tiếng vo ve)                                                                           | `packages/audio/src/music.test.ts`                                                                                                                      |

- `features.spec.ts` đi từ menu qua bắt đầu, tạm dừng, tiếp tục, kết quả hết giờ và chơi lại. Test rút đồng hồ xuống 6 giây ở thông điệp khởi tạo, không thay sự kiện hay kết quả. Chạy Chromium cài sẵn bằng `HVF_CHROMIUM_PATH`, đặt đầu ra riêng bằng `HVF_E2E_OUTPUT`. Đã chạy `pnpm test:e2e --workers=1` qua 12/12 ca. Nút chọn vai dùng tên trợ năng ổn định để dấu chọn không làm đổi tên nút.

- Trình phát Rage, Epic Fail và cách tính thời lượng chung đã ghi tại phần bổ sung M4.

### Chưa làm trong M6 (nói thật)

- Không dùng React 19 như spec: React chưa có trong `tech-stack.json` (luật 1), nên giao diện viết bằng TypeScript và DOM thuần. Cần chủ dự án quyết định có thêm React hay không.
- Chưa có file font nhúng (chưa có giấy phép và tài sản); đang dùng font hệ thống.
- Chưa có file nhạc nào (`MUSIC_TRACKS` rỗng); luật chuyển bài và hạ nhạc đã có test nhưng chưa nghe được.
- Giới hạn lấy đà khi Rage phía thiết bị vẫn cần đối chiếu với cấu hình. `RageEntered` và `AnnoyanceChanged` đã phát trong trận bot, AI dùng hệ số nhiễu x1,5.

- Hash vàng đổi từ 2103754588 sang 4032785116 do M3 đổi hình học `BEDROOM_GRAYBOX` (rèm, blanket-fold), không phải do M6; luật M6 không đổi hash trước khi vào Rage.

### Con số khởi đầu mới (chỉnh ở M7)

Rage 45 giây; cinematic Rage tối đa 10 giây; tay x1,2, đòn x1,25 (tối đa 15), thời gian vung 0,6 xuống 0,3 giây; đổi lại độ tản x1,3 và đau tay 6 xuống 5. Epic Fail: trượt rồi tự gây hại trong 0,5 giây. Điểm cao khoá theo vai, độ khó, độ dài.

## M7: công cụ đo cân bằng, hiệu năng, ổn định, phát hành (nền móng)

M7 đầy đủ cần người chơi thử và máy thật nên chưa thể xong. Phần dưới là công cụ chạy không cần trình duyệt, để có số thật khi các mốc M3, M4, M5, M6 xong. Công cụ nằm ở `tools/sim-bench` (chạy bằng `node tools/sim-bench/src/cli.ts <lệnh>`), không sửa mã `packages/*` hay `apps/web`.

### Đã làm và có test

| Mục spec     | Đã làm                                                                                                                                                                                                          | Test chứng minh                                                                                                                                      |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| MVP-MATCH-04 | `balance`: chạy N trận AI đấu AI theo seed liên tiếp, độ khó Dễ, Thường, Khó (hoặc `--difficulty all`), tỉ lệ thắng của người kèm khoảng tin cậy 95% Wilson, kiểm dải 40% đến 60% ở Thường và Dễ ≥ Thường ≥ Khó | `sim-bench.test.ts`: chạy xong trận ngắn, lỗi thành kết quả chứ không sập, dừng ở giới hạn tick, phán 40% đến 60% theo khoảng tin cậy, quét 3 độ khó |
| MVP-TECH-01  | `determinism`: cùng seed chạy N lần phải ra một hash duy nhất (hash gộp từ hash mọi tick)                                                                                                                       | `sim-bench.test.ts`: cùng seed cùng hash, seed khác hash khác, bộ dựng không xác định thì báo lệch                                                   |
| MVP-TECH-03  | `stability`: N trận liên tiếp, đếm crash và lỗi console, độ tăng heap Node sau khi khởi động nóng                                                                                                               | `sim-bench.test.ts`: 4 trận, 0 crash, 0 lỗi console                                                                                                  |
| MVP-PERF-01  | `perf`: chi phí mỗi tick của sim trên Node (trung bình, p99, lớn nhất), so với một phần tư của 8,33 ms                                                                                                          | chạy tay, xem kết quả bên dưới                                                                                                                       |
| MVP-REL-01   | `release-cli.ts`: kiểm thư mục build tĩnh (index.html ở gốc, title, description, og:image, đường dẫn tương đối, không có file header COOP/COEP, không dùng SharedArrayBuffer)                                   | `sim-bench.test.ts`: bản sạch qua, thiếu từng mục thì báo đúng luật                                                                                  |
| MVP-PERF-03  | Đã có sẵn `pnpm bundle:check` chặn 20 MB; M7 chưa thêm gì                                                                                                                                                       | `tools/bundle-budget/src/measure.test.ts`                                                                                                            |

Checklist cho người: `docs/release-checklist.md`.

### Kết quả đo cũ trước khi sửa bộ chạy

`defaultFactory` cũ tạo nhân vật có nhãn AI nhưng thiếu tùy chọn `ai` của `createMatch`. Hai bên không phát Command nên hai dòng cân bằng cũ dưới đây không đo được khả năng của bot.

- `balance --difficulty all --matches 10 --duration 60`: người thắng 0 trên 10 ở cả 3 độ khó (khoảng tin cậy 0% đến 27,8%). Chưa đạt dải 40% đến 60%; AI người chưa giết được ruồi trong 60 giây. Cần M3 hoàn chỉnh rồi chạy lại 200 trận mỗi độ khó, và chỉnh số.
- `balance --matches 20` (180 giây, Thường): 0 thắng người trên 20, hết giờ cả 20.
- `determinism` 3 lần: cùng hash. `stability` 10 trận 30 giây: 0 crash, 0 lỗi console, heap 18,3 đến 18,2 MB.
- `perf` 3 trận 60 giây: trung bình 0,31 ms mỗi tick, p99 tệ nhất 1,99 ms, trong ngân sách 2,08 ms; tick đơn lẻ lớn nhất 136 ms (khởi động JIT hoặc GC, cần xem lại khi đo dài).

### Đo lại Gate 1 sau chỉnh AI lần đầu

Cùng 180 giây và cùng seed trước và sau. `ai-match.test.ts` chạy 200 trận Thường, seed 1000–1199, không đếm ngược. `node tools/sim-bench/src/cli.ts balance --matches 200 --difficulty all` chạy seed 1–200 cho từng độ khó, có đếm ngược. Mốc trước dùng AI của `cc92969` với bộ chạy đã bật cả hai bot. Bộ chạy cân bằng bỏ bản sao replay và hash từng tick để tiết kiệm thời gian. `sim-bench.test.ts` so kết quả giữa chạy tuần tự, song song và tắt ghi. Kiểm deterministic vẫn ghi hash.

| Chỉ số             | Trước          | Sau             |
| ------------------ | -------------- | --------------- |
| Ngủ tới đuổi       | 33/200 (16,5%) | 170/200 (85%)   |
| Đủ 5 mức           | 1/200 (0,5%)   | 111/200 (55,5%) |
| Hạ ruồi trong Rage | 0/1            | 18/128 (14,1%)  |
| Người thắng Dễ     | 8/200 (4%)     | 94/200 (47%)    |
| Người thắng Thường | 13/200 (6,5%)  | 94/200 (47%)    |
| Người thắng Khó    | 5/200 (2,5%)   | 85/200 (42,5%)  |

Khoảng tin cậy Wilson 95% của Thường là 40,2–53,9%. Dễ bằng Thường, cả hai cao hơn Khó. Cả hai lượt 600 trận đều không lỗi và không có trận dở dang. Tỉ lệ hạ ruồi khi vào Rage chưa đạt khoảng đề xuất 25–50%. Mức thắng của người thật còn cần playtest. Tham số thay đổi ghi ở mục 13 của `mvp-spec.md`.

### Cân bằng Rage lần hai (M3, M6 và M7)

Trong khi đồng hồ Rage chạy, AI người thử đánh ruồi bay tới 2 m/s thay vì 0,6 m/s. AI ước lượng vận tốc từ hai lần nhìn thấy ruồi, vẫn kiểm tra tầm tay và chờ phản xạ. Ngoài Rage vẫn dùng 0,6 m/s. Ở Dễ, điểm trêu gần tai dịch từ 12 cm lên 16 cm theo hướng nhìn để ruồi dễ bị phát hiện hơn. Không đổi luật trúng, độ nhiễu, thời hạn 45 giây hay điều kiện thắng.

- `ai-human.test.ts` cho ruồi lướt qua ở tốc độ ước lượng 1,6 m/s khi mức khó chịu đã xuống 45. Chỉ AI đang trong Rage ra đòn, chờ ít nhất 250 ms và vẫn bỏ qua mục tiêu 2,6 m/s. `rules.test.ts` kiểm thứ tự độ lệch điểm trêu.
- `ai-match.test.ts` với `HVF_BOT_MATCHES=200 HVF_BOT_SECONDS=180` kiểm cả hai biên 25–50%. Mẫu số là số trận đã vào Rage, tử số là số cơn kết thúc do hạ ruồi. Chạy lại cùng hai bộ seed và lệnh cân bằng ở trên, đối chiếu với `7ff50e6`.

| Chỉ số             | Trước           | Sau            |
| ------------------ | --------------- | -------------- |
| Hạ ruồi trong Rage | 18/128 (14,1%)  | 33/128 (25,8%) |
| Ngủ tới đuổi       | 170/200 (85%)   | 170/200 (85%)  |
| Đủ 5 mức           | 111/200 (55,5%) | 110/200 (55%)  |
| Người thắng Dễ     | 94/200 (47%)    | 122/200 (61%)  |
| Người thắng Thường | 94/200 (47%)    | 106/200 (53%)  |
| Người thắng Khó    | 85/200 (42,5%)  | 99/200 (49,5%) |

Bot-match qua 14/14 test. Cả 600 trận cân bằng kết thúc không lỗi. Khoảng tin cậy Wilson 95% ở Thường là 46,1–59,8%. Tỉ lệ hạ trong Rage chỉ cao hơn sàn một lần hạ ruồi (32/128 là 25%). Kết quả áp dụng cho bộ seed đã đo, chưa có playtest. Playwright qua 12/12 ca, hash vàng giữ nguyên.

### Cân bằng sau khi theo đúng nhân vật Blender

Đầu to hơn và vai cao hơn làm thay đổi khoảng cách, nên cân bằng đã lệch và **chưa đạt** MVP-MATCH-04. Cùng lệnh, cùng seed 1–200 cho mỗi độ khó, không lỗi, không trận dở dang.

| Chỉ số             | Trước          | Sau          | Tin cậy 95% sau |
| ------------------ | -------------- | ------------ | --------------- |
| Người thắng Dễ     | 122/200 (61%)  | 38/200 (19%) | 14,2–25,0%      |
| Người thắng Thường | 106/200 (53%)  | 70/200 (35%) | 28,7–41,8%      |
| Người thắng Khó    | 99/200 (49,5%) | 88/200 (44%) | 37,3–50,9%      |

Thứ tự Dễ ≥ Thường ≥ Khó cũng bị ngược. AI người còn tự tát trung bình 2,5 lần mỗi trận ở Dễ, 1,5 ở Thường và 0,5 ở Khó. Nguyên nhân và cách sửa ở mục kế tiếp.

Sửa kèm theo:

- Ruồi nằm sát nệm không còn ấn mình xuống nệm khi tìm chỗ nấp (`ai-fly.test.ts`).
- Tay đang chờ không làm đổ đồ và trượt theo vật cản thay vì kẹt lại; tay đang đánh, chộp, vỗ hoặc xua vẫn đẩy đồ (`room.test.ts`).

### Cân bằng sau khi sửa vòng lặp substep và AI người (24/12/2026)

Hai nguyên nhân làm người thua, đều đo được trong trận thật:

1. **Lỗi của sim, có từ commit đầu.** Mỗi tick, tay chạy đủ 4 substep rồi luật trúng mới chạy, nên luật trúng chỉ thấy 13–25% quãng đường của cú đập và không bao giờ thấy cú bóp hay ném (0 trên 9). Người chơi thật cũng bị: bắt được ruồi rồi mà không giết và không ném được. Giờ ba hệ chạy xen kẽ từng substep, luật trúng thấy 100% cả hai (ADR 0008). `substeps.test.ts` chạy qua `Simulation` thật và trượt với vòng lặp cũ.
2. **AI người không nhìn lên xuống.** Ruồi ở dưới sàn hay sát đầu thì AI không thấy, không cúi, và đứng yên khi đầu mình chắn tay. Giờ AI nhìn theo ruồi, xoay người về phía ruồi trong lúc chờ ra đòn và cúi khi ruồi ở dưới sàn.

Để người không thắng quá nhiều sau khi sửa, AI người nhắm kém hơn khi ruồi đang bay nhanh. Trong cơn cuồng nộ, AI nghỉ giữa hai đòn bằng nửa bình thường. Bốn test mới trong `ai-human.test.ts` trượt với cách cũ. Luật thắng thua, luật trúng và bảng độ khó không đổi. Hash vàng đổi từ `1157823049` sang `2294449343`, bản ghi cũ không phát lại đúng.

**Cách đo sửa theo spec ở hai điểm:**

- Spec cần "bot đại diện người chơi", nhưng bộ chạy cũ đổi tay nghề của cả hai bên theo độ khó. Giờ `balance --player human|fly` giữ bot đại diện ở mức Thường, chỉ đối thủ đổi.
- Bộ chạy cũ đo trận 3 phút trong khi game mặc định 5 phút. Trận dài hơn có lợi cho người. Giờ bộ chạy mặc định 5 phút.

Seed 1–200 cho mỗi cột, không lỗi, không trận dở dang. Ở Thường hai bên ngang tay nghề nên hai vai dùng chung một lượt đo:

| Vai của bot đại diện | Độ dài trận          | Thắng ở Dễ      | Thắng ở Thường  | Thắng ở Khó     |
| -------------------- | -------------------- | --------------- | --------------- | --------------- |
| Người                | 5 phút (mặc định)    | 144/200 (72%)   | 111/200 (55,5%) | 83/200 (41,5%)  |
| Người                | 3 phút               | 125/200 (62,5%) | 100/200 (50%)   | 63/200 (31,5%)  |
| Người                | 8 phút               | 148/200 (74%)   | 113/200 (56,5%) | 109/200 (54,5%) |
|                      | Tin cậy 95% (5 phút) | 65,4–77,8%      | 48,6–62,2%      | 34,9–48,4%      |
| Ruồi                 | 5 phút (mặc định)    | 109/200 (54,5%) | 89/200 (44,5%)  | 55/200 (27,5%)  |
| Ruồi                 | 3 phút               | 135/200 (67,5%) | 100/200 (50%)   | 66/200 (33%)    |
| Ruồi                 | 8 phút               | 100/200 (50%)   | 87/200 (43,5%)  | 53/200 (26,5%)  |
|                      | Tin cậy 95% (5 phút) | 47,6–61,3%      | 37,8–51,4%      | 21,8–34,1%      |

- Đối chứng trên seed 201–400, không dùng để chỉnh số: ở Thường người thắng 114/200 (57%) ở 5 phút, 100/200 (50%) ở 3 phút, 119/200 (59,5%) ở 8 phút.
- Gộp 400 trận 5 phút ở Thường: người thắng 225 (56,3%), tin cậy 95% 51,4–61,0%. Điểm đo nằm trong khoảng 40–60%, nhưng đầu trên của khoảng tin cậy vượt trần 1 điểm: người hơi có lợi.
- Hạ ruồi trong Rage ở Thường, trận 5 phút: 32/117 (27%) và 37/118 (31%) trên hai bộ seed, trong khoảng 25–50%.
- Trước khi chỉnh hai số cuối, đo kiểu cũ (cả hai bên đổi tay nghề, 3 phút) ra người thắng 35,5% ở Dễ, 53,5% ở Thường, 50% ở Khó. Dễ thấp vì AI người ở Dễ cũng vụng hơn; đó không phải điều người chơi gặp.
- Còn yếu: ruồi thắng ở Dễ trận 8 phút chỉ 50%, và vai người ở Khó trận 8 phút (54,5%) gần bằng Thường (56,5%). Chưa có playtest với người thật.

### Bổ sung phát hành M7

`apps/web/index.html` có mô tả tiếng Việt, `og:title` và `og:image`. Ảnh `./share.svg` là **ảnh tạm**, đi kèm bản dựng để dùng dưới đường dẫn con. Khi có host, thay bằng ảnh chia sẻ chính thức và URL tuyệt đối. `sim-bench.test.ts` đọc trang và kiểm tệp ảnh tồn tại. Kiểm bản dựng bằng `node tools/sim-bench/src/release-cli.ts apps/web/dist`.

### Chưa làm trong M7 (cần người hoặc máy thật)

- Playtest, chỉnh số độ khó và số trận cuối cùng (MVP-MATCH-04): bot chỉ cho cận dưới, không thay người chơi.
- Đo fps, p99 khung hình trên laptop mục tiêu và điện thoại thật (MVP-PERF-01, MVP-PERF-02), cả WebGPU và WebGL 2.
- Thời gian tải 20 giây ở 20 Mbps (MVP-PERF-03) và heap trình duyệt sau 10 trận (MVP-TECH-03): cần Playwright trên CI hoặc đo tay.
- Chơi đủ một trận trên web riêng và khung nhúng itch.io, so số phiên bản và hash (MVP-REL-01); hosting và tên miền chưa chọn.
- `tools/sim-bench` chưa có `package.json` vì luật stack khoá cần mục mới trong `tech-stack.json` (`layers`); do đó `pnpm -r typecheck` chưa bao gồm nó (chạy `npx tsc -p tools/sim-bench/tsconfig.json`) và chưa có script `pnpm` ở gốc. Chờ chủ dự án đồng ý.
- Chưa gắn vào CI: cần chủ dự án đồng ý thêm bước.

## Bổ sung sau M7: các việc còn mở làm được bằng code

| Việc                                         | Đã làm                                                                                                                                                                                                            | Test chứng minh                                                                                       |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Âm lượng trong Settings (MVP-UI-04)          | `AudioHost.applyVolumes` đưa 5 thanh âm lượng vào bus của bộ âm thanh; 0 là tắt hẳn. `ambient` của Settings ứng với bus `ambience`                                                                                | `cinematic-glue.test.ts`: mỗi thanh ra đúng bus và đúng số dB                                         |
| Thanh đói của ruồi (MVP-UI-01)               | `@hvf/flight` có `hunger`: bắt đầu 0,7, đầy sau 90 giây, ăn xong về 0 (cùng mô hình với AI ruồi). Ghi vào pose; HUD ruồi hiện phần trăm đói, số bữa và thanh màu. Không tính vào hash, hash vàng giữ nguyên       | `flight-m1.test.ts`: tăng theo thời gian, về 0 khi ăn, không quá 1                                    |
| Chất liệu bề mặt (MVP-AUD-02)                | Danh sách chất liệu ở `@hvf/core`; mỗi bề mặt trong `@hvf/maps` có trường `material`, validator chặn chất liệu lạ. Âm thanh nhận bảng chất liệu từ map lúc khởi động, không còn bảng viết cứng trong `@hvf/audio` | `maps.test.ts`: mọi bề mặt của mọi map có chất liệu hợp lệ; `audio.test.ts`: phòng ngủ đủ 5 chất liệu |
| Rung camera khi tự tát (MVP-HAND-07)         | `camera-shake.ts`: rung 0,35 giây, tối đa 1,5 cm, chỉ ở camera người; tắt theo cài đặt rung camera hoặc giảm chuyển động                                                                                          | `camera-shake.test.ts`                                                                                |
| Cả trận bằng cảm ứng (MVP-CTRL-03)           | Trận 8 giây do ruồi chơi bằng nút và cần ảo so với cùng trận bằng bàn phím                                                                                                                                        | `touch-match.test.ts`: cùng byte Command và cùng hash ở mọi tick                                      |
| Ruồi đứng yên không còn thắng (MVP-MATCH-02) | Hết giờ mà mức giận chưa từng đạt 40 thì người thắng với lý do `slept`; HUD ruồi hiện mục tiêu đánh thức người cho tới khi đạt                                                                                    | `match-m6.test.ts`: ruồi không gửi Command, ở điểm xuất phát hoặc trên thức ăn, thua ở cả ba độ khó   |

## Phòng ánh trăng, trò nghịch và combo (24/12/2026)

Theo D-08, D-09 và MVP-MATCH-06. Thiết kế: `docs/superpowers/specs/2026-12-24-do-hoa-va-tro-nghich-design.md`.

| Việc                        | Đã làm                                                                                                                                                                                                   | Test chứng minh                                                   |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Ánh sáng và hậu kỳ          | Trăng chiếu qua cửa sổ có bóng, cột sáng và bụi; viền sáng cho người và ruồi; quầng sáng, bóng khe, chỉnh màu, vệt tốc độ. Mức Thấp và Mobile không có hậu kỳ; đang để Tự động mà máy chậm thì tự hạ mức | `lighting.test.ts`, `moonbeam.test.ts`, `quality-presets.test.ts` |
| Chăn sao, cảnh đêm, vệt bay | Chăn xanh có sao vàng, thành phố ngoài cửa sổ, vệt bay sau ruồi (không có khi tàng hình)                                                                                                                 | `fly-view.test.ts`                                                |
| Trò nghịch và combo         | `packages/sim/src/pranks.ts`, đọc từ sự kiện ở pha cuối của tick, chỉ cộng điểm                                                                                                                          | `pranks.test.ts`, `rules.test.ts`; hash vàng giữ nguyên           |
| HUD và màn kết quả          | Danh sách trò, thanh combo, chữ nổi, băng báo xong trò; kết quả có sao và sổ trò nghịch                                                                                                                  | `tricks.test.ts`, `features.spec.ts`                              |
| Cảm giác                    | Rung máy theo lực va chạm cho cả hai vai, mở góc nhìn khi ruồi tăng tốc, viền đỏ khi tay lao tới, chuông combo. Tắt theo cài đặt rung hoặc giảm chuyển động                                              | `camera-shake.test.ts`, `screen-feel.test.ts`, `audio.test.ts`    |
| Điểm trực tiếp của ruồi     | Trước đây luôn cộng sẵn 500 điểm thắng, nên hiện 512 mà kết quả chỉ 30. Giờ chỉ cộng khi người đã thức                                                                                                   | `match-m6.test.ts`                                                |

Độ khó của trò nghịch đặt lại theo 250 trận máy đấu máy 5 phút ở Thường, sau khi sửa vòng lặp substep: né sát tay chỉ xảy ra ở 15–18% trận nên cần 1 lần; “không vỡ đồ” và “không cuồng nộ” xuống hạng vừa, “tóm sống” và “đập sượt sát” lên hạng khó. Kiểm trên 90 trận: ruồi máy được 2 sao (trung vị), 18% trận đủ 3 sao; người máy được 1 sao, 6% trận đủ 3 sao.

Chưa làm: playtest với người thật, đo trên điện thoại và laptop yếu thật. Cân bằng thắng thua được sửa ngay sau đó, xem mục M7.

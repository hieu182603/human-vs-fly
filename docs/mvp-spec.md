# Spec MVP: Human vs Fly Simulator, bản hoàn chỉnh với phòng ngủ

Bản 1.0, ngày 20/12/2026 (D-01 đến D-07 đã chốt). Bản đọc trên web, có sơ đồ: [Spec MVP (Claude Doc)](https://claude.ai/artifact/FDQMqpR5Hfe9dgotpATTWp). Tài liệu gốc: [GDD, TDD và lộ trình](https://claude.ai/artifact/NAGt1BReZ4idJNKxc5PhSn), [Kiến trúc](architecture.md). Khi file này và Claude Doc lệch nhau, sửa cả hai cùng lúc.

MVP là một game hoàn chỉnh, phát hành được, chỉ có **một bản đồ: phòng ngủ ban đêm**. Người chơi chọn vai người tay không hoặc vai ruồi, AI điều khiển vai còn lại, chơi trên máy tính và điện thoại ngay trong trình duyệt. Có đủ menu, hướng dẫn, 3 độ khó, điểm, kết quả, cài đặt, lưu, giao diện tiếng Việt, 4 cinematic; chỉ thiếu bản đồ khác, multiplayer và nội dung mở khoá. Ước lượng **khoảng 38 tuần với 40 giờ mỗi tuần**, bản 1.0 khoảng tuần 71 (đã chốt ngày 20/12/2026, D-01).

## 0. Cách đọc spec

- Mỗi tính năng có một ID dạng `MVP-<NHÓM>-<số>`, mức ưu tiên và tiêu chí chấp nhận đo được. Code, test và issue nhắc tới ID này.
- **P0**: thiếu thì không phát hành MVP. **P1**: nên có, cắt được nếu trễ mà không hỏng trải nghiệm chính. Mọi thứ khác nằm trong danh sách Out.
- Con số trong spec là giá trị khởi đầu, chỉnh và chốt ở Gate 0 hoặc ở bước cân bằng M7, trừ khi đã ghi “đã chốt”. Đổi con số chỉ cần sửa file JSON tham số và ghi vào nhật ký ở mục 13.
- **(đề xuất)** đánh dấu lựa chọn sản phẩm mà chủ dự án chưa quyết. Các lựa chọn lớn có mã D-xx ở mục 13.
- Không tính năng nào được coi là xong khi chưa có test chứng minh (AGENTS.md luật 6). Stub phải tự ghi là stub và không đổi state.

## 1. Mục tiêu và thước đo

| Mục tiêu                            | Thước đo khi nghiệm thu MVP                                                                           |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Cảm giác đập ruồi thật và công bằng | Ít nhất 70% người playtest đánh giá cú hụt là công bằng                                               |
| Hai vai đều vui                     | Ít nhất 60% người playtest muốn chơi thêm vai còn lại                                                 |
| Dễ vào                              | Hiểu điều khiển dưới 3 phút trên máy tính và điện thoại; mở link tới lúc điều khiển được dưới 20 giây |
| Giữ chân                            | Phiên chơi trung vị từ 15 phút trong playtest                                                         |
| Ổn định                             | 0 crash trong 100 trận bot liên tiếp; 0 lỗi Critical khi phát hành                                    |

## 2. Phạm vi

MVP có mọi thứ của một sản phẩm trọn vẹn với một bản đồ; thứ gì không nằm trong bảng In là chưa làm ở MVP.

### 2.1 Có trong MVP (In)

| Nhóm       | Nội dung                                                                                                               |
| ---------- | ---------------------------------------------------------------------------------------------------------------------- |
| Bản đồ     | Phòng ngủ ban đêm, 3 trạng thái đèn, bề mặt mềm và cứng, chỗ nấp, mồi, 3 đồ vỡ                                         |
| Vai        | Người tay không và ruồi nhà, cả hai chơi được và cả hai có AI                                                          |
| Tay        | Đập một tay, vỗ hai tay, chộp (bóp hoặc ném), xua tay, Hand Pain, tự tát, làm đổ đồ                                    |
| Ruồi       | Bay 6DOF có quán tính, tăng tốc bùng nổ, thể lực, đậu và bò trên tường, trần, cất cánh, vo ve                          |
| Phán định  | Swept test, khe ngón, luồng khí, bề mặt mềm và cứng, không tự trúng                                                    |
| AI người   | Nhận thức không gian lận kể cả bóng tối, chuỗi ngủ tới đuổi, 5 mức cảm xúc, trí nhớ, bỏ cuộc                           |
| AI ruồi    | Kiếm ăn, khiêu khích, né theo looming, nấp, đổi chiến thuật                                                            |
| Cinematic  | Kill Cam, Near Miss, Epic Fail, Rage; dựng từ replay thật, bỏ qua được                                                 |
| Luồng game | Khởi động, menu, chọn vai, độ khó, độ dài trận, hướng dẫn, trận, tạm dừng, kết quả, chơi lại                           |
| Độ khó     | 3 mức: Dễ, Thường, Khó                                                                                                 |
| Điểm       | Điểm theo vai, điểm cao nhất theo vai và độ khó                                                                        |
| Cài đặt    | Điều khiển, đổi phím bàn phím, âm thanh, đồ hoạ, ngôn ngữ, trợ năng                                                    |
| Lưu        | Cài đặt, điểm cao, thống kê, đã xem hướng dẫn; IndexedDB trên máy                                                      |
| Thiết bị   | Bàn phím và chuột, gamepad, cảm ứng; desktop, laptop, điện thoại màn hình ngang                                        |
| Âm thanh   | Vo ve 3D HRTF, tiếng đập theo vật liệu, tiếng người không lời, âm nền ban đêm, nhạc nền không lời ở menu và trong trận |
| Ngôn ngữ   | Chỉ tiếng Việt (đã chốt D-03); chữ nằm trong bảng chuỗi để thêm tiếng Anh sau mà không sửa code                        |
| Phát hành  | Build tĩnh chạy được trên web riêng và trong khung nhúng của itch.io                                                   |

### 2.2 Không có trong MVP (Out)

| Hạng mục                                              | Lý do, phase                                          |
| ----------------------------------------------------- | ----------------------------------------------------- |
| Bếp, văn phòng, quán ăn, phòng gaming, sân vườn       | Alpha và Beta                                         |
| Multiplayer, phòng online, mời bạn                    | Phase 5                                               |
| Loài ruồi khác, kiểu người AI khác, mở khoá           | Alpha; MVP chỉ có ruồi nhà và một người               |
| Thử thách hằng ngày, thành tích, bảng xếp hạng online | Cần server, sau 1.0                                   |
| Tài khoản, lưu trên cloud                             | Không có server ở MVP                                 |
| Thu tiền, quảng cáo                                   | Chốt ở Phase 3 (GDD 2.10)                             |
| Analytics, telemetry gửi về server                    | Không có dịch vụ nào trong stack khoá (đã chốt D-07)  |
| Nhạc có lời hát                                       | Dễ át tiếng vo ve; MVP chỉ dùng nhạc không lời (D-06) |
| Preset Low cho Chromebook 4 GB                        | Beta (Gate 4)                                         |
| Màn hình dọc trên điện thoại                          | Chỉ hỗ trợ màn hình ngang                             |
| Đổi nút gamepad, đổi cử chỉ cảm ứng                   | Chỉ bàn phím được đổi phím ở MVP                      |
| Mô phỏng vải cho chăn, rèm                            | Mesh tĩnh, chỉ animation nhẹ                          |
| Lưu và chia sẻ video replay, photo mode               | Sau 1.0                                               |
| Bản desktop (Electron, Tauri), Steam, cổng game       | Sau 1.0                                               |

## 3. Thiết bị, trình duyệt và ngân sách

Máy tính phải đạt 60 fps, điện thoại 30 fps, tải ban đầu dưới 20 MB; các ID MVP-PERF ở mục 10 biến bảng này thành tiêu chí test.

| Mục            | Yêu cầu                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------ |
| Máy mục tiêu   | Laptop GPU tích hợp loại Intel Iris Xe hoặc Apple M1, Chrome, 1080p có dynamic resolution, 60 fps            |
| Điện thoại     | Máy tầm trung, Chrome trên Android 12 trở lên hoặc Safari trên iOS 26, màn hình ngang, 30 fps, preset Mobile |
| Trình duyệt    | Chrome và Edge bản mới: đủ tính năng. Firefox và Safari bản mới: không lỗi chặn                              |
| Backend render | WebGPU khi có, tự lùi về WebGL 2; mặc định chốt ở Phase 0 theo số đo                                         |
| Tải ban đầu    | Dưới 20 MB (engine + phòng ngủ); mở link tới lúc điều khiển được dưới 20 giây ở 20 Mbps                      |
| Frame          | Laptop: trung bình 60 fps, p99 dưới 20 ms. Điện thoại: 30 fps, p99 dưới 40 ms. Đo 5 phút                     |
| Bộ nhớ         | Laptop: JS heap dưới 300 MB, texture GPU dưới 400 MB. Điện thoại: JS heap dưới 200 MB, texture dưới 150 MB   |
| Render         | Laptop: dưới 250 draw call, dưới 1 triệu tam giác. Điện thoại: dưới 120 draw call, dưới 300 nghìn tam giác   |

## 4. Luồng game từ đầu đến cuối

Một phiên chơi đi từ màn hình chính qua thiết lập vào trận; tạm dừng và cinematic luôn quay về trận, kết quả cho chơi lại, đổi vai hoặc về menu mà không tải lại trang.

```mermaid
flowchart LR
  boot[Khởi động, tải] --> title[Màn hình chính]
  title --> settings[Cài đặt]
  title --> setup[Thiết lập trận]
  setup --> match[Trận]
  match -- sự kiện sim --> cine[Cinematic]
  cine -- xong, bỏ qua --> match
  match -- Esc, đổi tab --> pause[Tạm dừng]
  pause -- tiếp tục --> match
  match -- hạ gục, hết giờ, người bỏ cuộc --> result[Kết quả]
  result -- đổi vai --> setup
  result -- về màn hình chính --> title
```

Chơi lại từ Kết quả vào thẳng Trận với cùng thiết lập. Lần đầu chơi mỗi vai, trận có gợi ý hướng dẫn (MVP-FLOW-08). Cài đặt mở được từ màn hình chính và từ menu tạm dừng.

### MVP-FLOW-01 Khởi động và tải (P0)

- Mở link là thấy màn hình tải có thanh tiến độ trong 1 giây. Tải engine, worker, phòng ngủ một lần; lần sau dùng cache HTTP của trình duyệt.
- Không có WebGL 2 thì hiện thông báo không hỗ trợ bằng ngôn ngữ của máy, không để màn hình trắng.
- Điện thoại màn hình dọc: hiện lời nhắc xoay ngang, game tự tiếp tục khi xoay.
- Chấp nhận: tới màn hình chính dưới 20 giây ở 20 Mbps (Playwright, mạng giả lập); trình duyệt không có WebGL 2 thấy thông báo (Playwright, tắt WebGL); lỗi tải asset hiện nút Thử lại thay vì treo.

### MVP-FLOW-02 Màn hình chính (P0)

- Nút: Chơi, Cài đặt, Hướng dẫn, Giới thiệu (credit và license asset). Nền là phòng ngủ thật với ruồi bay quanh do AI điều khiển.
- Âm thanh chỉ bật sau lần chạm hoặc bấm đầu tiên (luật autoplay của trình duyệt).
- Chấp nhận: mọi nút dùng được bằng chuột, bàn phím (Tab, Enter), gamepad và cảm ứng; màn Giới thiệu liệt kê đủ asset trong assets/LICENSES.md.

### MVP-FLOW-03 Thiết lập trận (P0)

- Chọn vai: Người hoặc Ruồi. Độ khó AI: Dễ, Thường, Khó (mặc định Thường). Độ dài: 3, 5 hoặc 8 phút (mặc định 5, đã chốt D-04). Camera mặc định: người góc nhìn thứ nhất, ruồi góc nhìn thứ ba; đổi được.
- Lựa chọn lần trước được nhớ (MVP-SAVE-01).
- Chấp nhận: mọi tổ hợp 2 vai x 3 độ khó x 3 độ dài vào được trận đúng tham số (Vitest cho cấu hình trận, Playwright cho 2 tổ hợp).

### MVP-FLOW-04 Bắt đầu trận (P0)

- Seed ngẫu nhiên mỗi trận, ghi vào kết quả để tái hiện lỗi. Ruồi xuất phát ngẫu nhiên ở 1 trong 4 điểm cách mặt người ít nhất 1,5 m.
- Người luôn bắt đầu nằm ngủ trên giường, đèn tắt. Nếu người chơi là người: nhân vật nằm, mắt mở; đồng hồ trận chạy sau 3 giây đếm ngược.
- Chấp nhận: cùng seed và cùng chuỗi Command cho cùng state hash (MVP-TECH-01); 4 điểm xuất phát đều hợp lệ (test map).

### MVP-FLOW-05 Tạm dừng (P0)

- Esc, nút Start của gamepad hoặc nút tạm dừng trên màn cảm ứng mở menu: Tiếp tục, Cài đặt, Chơi lại, Về màn hình chính.
- Tự tạm dừng khi tab bị ẩn, mất Pointer Lock, cửa sổ mất tiêu điểm hoặc rút tay cầm.
- Khi tạm dừng: sim ngừng tick, đồng hồ trận ngừng, âm thanh tắt dần trong 200 ms.
- Chấp nhận: state hash trước và sau 10 phút tạm dừng giống nhau ở cùng tick (Vitest); Playwright đổi tab rồi quay lại thấy menu tạm dừng.

### MVP-FLOW-06 Kết quả trận (P0)

- Hiện thắng hay thua và lý do (hạ gục, hết giờ, người bỏ cuộc, người ngủ ngon), điểm và từng thành phần điểm (MVP-MATCH-03), điểm cao nhất, thống kê (số cú đập, hụt, Near Miss, mức giận cao nhất, thời gian sống), seed trận.
- Nút: Chơi lại (cùng thiết lập), Đổi vai, Thiết lập trận, Màn hình chính.
- Chấp nhận: điểm hiển thị khớp điểm tính trong sim ở 100% trận bot (Vitest); điểm cao mới được lưu và hiện nhãn “Kỷ lục mới”.

### MVP-FLOW-07 Chơi lại nhanh (P0)

- Từ Kết quả bấm Chơi lại vào trận mới dưới 2 giây, không tải lại asset.
- Chấp nhận: Playwright đo từ lúc bấm tới tick đầu tiên dưới 2 giây trên runner CI.

### MVP-FLOW-08 Hướng dẫn lần đầu (P0)

- Lần đầu chơi mỗi vai, trận có gợi ý theo ngữ cảnh: hiện đúng lúc cần, mỗi gợi ý một lần, tắt được trong cài đặt.
- Người: nhắm và đập, vỗ hai tay, chộp, bật đèn, đứng dậy, “đập trên chăn chỉ làm ruồi choáng”.
- Ruồi: bay, lên xuống, đậu, tăng tốc, vo ve gần tai để ghi điểm, nấp khi người giận.
- Màn Hướng dẫn trong menu có sơ đồ điều khiển theo thiết bị đang dùng.
- Chấp nhận: playtest 5 đến 8 người hiểu điều khiển dưới 3 phút trên mỗi loại thiết bị; gợi ý không che tâm ngắm.

## 5. Luật trận

Người thắng khi giết được ruồi; ruồi thắng khi hết giờ và đã đánh thức được người, hoặc khi người không hạ được ruồi trong 45 giây cuồng nộ. Độ khó chỉ đổi tốc độ và độ chính xác của AI, không bao giờ cho AI thêm thông tin.

### MVP-MATCH-01 Độ dài và đồng hồ (P0)

- Mặc định 5 phút (GDD 2.1), chọn được 3 hoặc 8 phút (đã chốt D-04). Đồng hồ ngừng khi tạm dừng và trong cinematic.
- Chấp nhận: trận 5 phút kết thúc đúng tick 36.000, không tính tick tạm dừng (Vitest).

### MVP-MATCH-02 Điều kiện thắng thua (P0)

| Kết thúc      | Điều kiện                                                                                      | Ai thắng |
| ------------- | ---------------------------------------------------------------------------------------------- | -------- |
| Hạ gục        | Sự kiện HitConfirmed: đập kẹp, vỗ, hoặc bóp chết sau khi chộp                                  | Người    |
| Ném ruồi đi   | Chộp rồi ném: ruồi choáng 4 giây, trận tiếp tục                                                | Chưa ai  |
| Hết giờ       | Đồng hồ về 0, ruồi còn sống và mức giận từng đạt 40 trở lên (người đã bị đánh thức)            | Ruồi     |
| Ngủ ngon      | Đồng hồ về 0, ruồi còn sống nhưng mức giận chưa từng đạt 40                                    | Người    |
| Người bỏ cuộc | Hết 45 giây của cơn cuồng nộ (MVP-MATCH-05) mà ruồi còn sống; người tắt đèn, kéo chăn trùm đầu | Ruồi     |

- Luật bỏ cuộc áp dụng cho nhân vật người dù AI hay người chơi điều khiển (đã chốt D-02 ngày 20/12/2026).
- Chấp nhận: mỗi kiểu kết thúc có test kịch bản Vitest; không có kết thúc nào khác.

### MVP-MATCH-03 Điểm (P0)

Công thức đề xuất, chỉnh ở M7:

- Người: (thắng ? 1.000 + 5 x giây còn lại : 0) − 30 x số cú hụt − thiệt hại − 100 x số lần tự tát, nhỏ nhất 0. Thiệt hại: cốc 50, đèn ngủ 150, điện thoại rơi 200.
- Ruồi: 2 x giây sống + 5 x tổng Annoyance gây ra + 50 x lần ăn + 100 x Near Miss + (thắng ? 500 : 0).
- Lưu điểm cao nhất theo vai x độ khó x độ dài.
- Chấp nhận: test Vitest cho từng thành phần; bảng kết quả cộng đúng tổng.

### MVP-MATCH-04 Độ khó (P0)

| Tham số                        | Dễ         | Thường    | Khó       |
| ------------------------------ | ---------- | --------- | --------- |
| Phản xạ AI người, trung vị     | 450 ms     | 300 ms    | 220 ms    |
| Nhiễu khi nhắm của AI người    | 6 cm       | 3 cm      | 1,5 cm    |
| Hệ số tăng giận                | 0,8        | 1,0       | 1,2       |
| Phản xạ né của AI ruồi         | 150–260 ms | 90–180 ms | 60–120 ms |
| AI ruồi nhớ phía người hay đập | Không      | 60 giây   | 120 giây  |

- Số là đề xuất. Sàn cứng: phản xạ AI người trung vị không dưới 250 ms ở Thường (Gate 1) và không dưới 180 ms ở Khó.
- Chấp nhận: 200 trận bot mỗi độ khó; ở Thường tỉ lệ thắng mỗi bên 40% đến 60%; bot đại diện người chơi thắng ở Dễ nhiều hơn Thường, ở Khó ít hơn. Bot đại diện giữ tay nghề mức Thường, chỉ đối thủ đổi theo độ khó; đo riêng cho vai người và vai ruồi (`balance --player human|fly`), ở độ dài mặc định 5 phút.

### MVP-MATCH-05 Cơn cuồng nộ 45 giây (P0)

- Lần đầu nhân vật người lên mức Cuồng nộ (Annoyance từ 80) trong trận, Rage cinematic chạy, xong thì cơn cuồng nộ bắt đầu: một đồng hồ riêng 45 giây chạy liên tục, kể cả khi Annoyance tụt dưới 80; chỉ dừng khi tạm dừng và trong cinematic. Mỗi trận chỉ có một cơn cuồng nộ.
- Tăng sức trong 45 giây (số đề xuất): tốc độ đỉnh khi đập tăng 25% (tối đa 15 m/s), thời gian lấy đà tối đa giảm từ 0,6 xuống 0,3 giây, tay di chuyển nhanh hơn 20%, đi nhanh hơn 20%.
- Cái giá: ngón xoè rộng hơn 30%, nhiễu nhắm x1,5, ngưỡng Hand Pain hạ từ 6 xuống 5 m/s. Luật trúng và hụt giữ nguyên, không tự trúng.
- Hạ được ruồi trong 45 giây: người thắng. Hết 45 giây mà ruồi còn sống: người kiệt sức và bỏ cuộc, ruồi thắng. Hết giờ trận trước đó: ruồi thắng như thường.
- Áp dụng như nhau cho người chơi và AI. HUD cả hai vai hiện đồng hồ đếm ngược; vai người thêm viền màn hình đỏ.
- Chấp nhận: Vitest kịch bản: cơn cuồng nộ bắt đầu ngay sau Rage cinematic lần đầu Annoyance chạm 80, kết thúc đúng 5.400 tick sau (45 x 120) không tính tick tạm dừng và cinematic, không bắt đầu lần hai; hệ số tăng sức và cái giá đúng số trong data; harness MVP-HIT chạy lại trong trạng thái tăng sức vẫn đạt mọi ngưỡng; 200 trận bot ở Thường: người hạ được ruồi trong cơn cuồng nộ ở 25% đến 50% số cơn (đề xuất).

### MVP-MATCH-06 Trò nghịch và combo (P1)

- Mỗi trận, mỗi vai có 3 trò nghịch rút từ seed: một dễ, một vừa, một khó (18 trò, 9 mỗi vai). Cùng seed cho cùng trò. Mỗi trò xong là 1 sao và 150 điểm.
- Combo: hành động liều của vai mình cộng điểm gốc nhân bậc. Cứ 2 hành động lên một bậc, tối đa x5. Chuỗi tắt sau 8 giây không làm gì; cùng một hành động lặp lại trong 2 giây không được tính. Ruồi mất chuỗi khi bị bắt hoặc bị choáng; người mất chuỗi khi tự tát, đau tay hoặc làm vỡ đồ.
- Chỉ cộng điểm. Không đổi ai thắng, không đổi hash trạng thái, AI không đọc được trò nghịch hay combo.
- HUD hiện 3 trò lúc đếm ngược rồi thu vào góc trái, kèm thanh combo, chữ nổi và tiếng chuông cao dần theo bậc. Màn hình nhỏ và cảm ứng chỉ giữ trò đang làm. Màn kết quả hiện sao, 3 trò và sổ trò nghịch (số trò đã từng làm được, lưu cùng save).
- Chấp nhận: Vitest cho việc rút trò, từng trò, bậc combo, tắt chuỗi, tổng điểm khớp từng dòng, hash vàng không đổi, save cũ vẫn đọc được, mọi trò và hành động có chữ tiếng Việt; e2e thấy đủ 3 trò trong trận và ở màn kết quả.

## 6. Tay, ruồi và phán định

Mọi kết quả đến từ vật lý thật: tay là chuỗi capsule quét giữa hai substep 480 Hz, ruồi là hình cầu bán kính 4 mm, và không có tự động trúng kể cả khi bật hỗ trợ nhắm.

### 6.1 Tay (vai người)

Tay trong sim là skeleton rút gọn: vai, khuỷu, cổ tay, 5 ngón x 3 đốt, mỗi đốt một capsule, cộng một hộp lòng bàn tay (TDD 3.6). Tầm với 1 m từ vai (tăng ngày 23/12/2026 để hợp đầu và thân của mẫu Blender).

#### MVP-HAND-01 Di chuyển và nhắm (P0)

- Mỗi tay có một điểm đích; tay đi tới đích theo giới hạn khớp và tốc độ tối đa. Chuột, stick hoặc ngón kéo dời điểm đích; cuộn chuột hoặc LB/RB đẩy xa gần.
- Chấp nhận: điểm đích ngoài tầm với bị kẹp về mặt cầu tầm với (Vitest); tay không xuyên tường hay giường (Vitest với map collision).

#### MVP-HAND-02 Đập một tay (P0)

- Nhấn để đập nhanh, giữ để lấy đà (tối đa 0,6 giây); lực quyết định tốc độ đỉnh 3 đến 12 m/s. Lực càng mạnh, ngón càng xoè và quỹ đạo càng lệch.
- Chấp nhận: tốc độ đỉnh tăng đơn điệu theo thời gian giữ; độ xoè ngón tăng theo lực và theo mức giận (Vitest).

#### MVP-HAND-03 Vỗ hai tay (P0)

- Hai tay lao vào nhau tại điểm giữa hai đích. Kết quả theo MVP-HIT-03.

#### MVP-HAND-04 Chộp (P0)

- Bàn tay khép quanh điểm đích. Bắt được thì giữ ruồi trong tay, người chọn Bóp (thắng) hoặc Ném (ruồi choáng 4 giây, văng theo hướng ném).
- Chấp nhận: theo MVP-HIT-04; AI người chọn Bóp ở mức Bực mình trở lên, Ném ở mức thấp hơn (Vitest).

#### MVP-HAND-05 Xua tay (P0)

- Tay quét ngang tạo luồng khí mạnh, không giết; dùng để đuổi ruồi khỏi mặt, khỏi cốc.
- Chấp nhận: xua tay không phát HitConfirmed trong 10.000 ca harness; ruồi trong nón luồng khí 30 cm bị đẩy ra ít nhất 10 cm.

#### MVP-HAND-06 Hand Pain (P0)

- Đập bề mặt cứng với tốc độ pháp tuyến trên 6 m/s (đề xuất) mà không trúng ruồi: tay đó đau 3 giây, tốc độ tối đa còn 60%, nhiễu nhắm x2, có hiệu ứng trên HUD và tiếng kêu.
- Chấp nhận: kích hoạt đúng điều kiện trong 100% ca kịch bản, không kích hoạt khi đập bề mặt mềm (Vitest).

#### MVP-HAND-07 Tự tát (P0)

- Tay chạm mặt chính mình với tốc độ trên 2,5 m/s là tự tát: Annoyance +10, rung camera (tắt được), trừ điểm và tính vào Epic Fail. Ruồi đậu trên mặt bị kẹp giữa tay và mặt vẫn có thể chết, vì mặt tính là bề mặt cứng để hạ gục.
- Chấp nhận: 100% ca kịch bản đúng; ruồi trên mặt chết theo đúng luật MVP-HIT-01 (harness).

#### MVP-HAND-08 Làm đổ và vỡ đồ (P0)

- Tay chạm đồ Rapier truyền xung lực một chiều; đồ đổ, rơi, vỡ theo ngưỡng của từng vật (MVP-MAP-06). Kết quả Rapier không quyết định trúng hay trượt.
- Chấp nhận: cùng seed và Command cho cùng vị trí đồ vật (state hash); đồ vỡ phát sự kiện PropBroken đúng một lần.

#### MVP-HAND-09 Di chuyển thân người (P0)

- Trên giường: nằm, ngồi dậy. Khi đứng: đi tối đa 1,2 m/s, cúi. Bật tắt đèn ngủ và đèn trần bằng phím Tương tác khi tay với tới công tắc.
- Chấp nhận: không đi xuyên tường, giường, tủ (Vitest với map collision); công tắc chỉ dùng được khi vai cách không quá 0,9 m.

### 6.2 Ruồi

#### MVP-FLY-01 Mô hình bay (P0)

- Semi-implicit Euler ở 480 Hz, có quán tính, drag và giới hạn quay. Tham số khởi đầu trong @hvf/flight: khối lượng 12 mg, bán kính 4 mm, tốc độ tối đa 2,5 m/s, gia tốc tối đa 20 m/s², drag 4/s, quay tối đa 20 rad/s.
- Hỗ trợ bay (giữ thăng bằng, giữ độ cao) bật mặc định, tắt được.
- Chấp nhận: không vượt tốc độ và gia tốc tối đa trong 10.000 tick ngẫu nhiên (Vitest); 3/3 người thử đậu được lên tường và trần trong 2 phút đầu (Gate 0).

#### MVP-FLY-02 Tăng tốc bùng nổ và thể lực (P0)

- Thể lực 0 đến 100. Tăng tốc cho phép tới 2,5 m/s và tốn 40 mỗi giây; bay thường tới 1,5 m/s (đề xuất). Hồi 15 mỗi giây khi đậu, 5 mỗi giây khi bay thường. Hết thể lực thì không tăng tốc được tới khi hồi lên 30.
- Chấp nhận: các ngưỡng đúng trong Vitest; HUD ruồi hiện thể lực.

#### MVP-FLY-03 Đậu, bò và cất cánh (P0)

- Đậu khi tốc độ tương đối dưới 0,6 m/s và góc tới phù hợp; đậu được trên tường, trần, rèm, chăn, mặt người, cốc. Khi đậu thì bò 3 cm/s theo bề mặt. Cất cánh mất 30 ms nạp.
- Chấp nhận: đậu thành công 100% ở 0,3 m/s và thất bại 100% ở 1 m/s (Vitest); bò không rời bề mặt.

#### MVP-FLY-04 Vo ve (P0)

- Tiếng cánh luôn có khi bay, to theo lực đẩy. Phím Vo ve phát tiếng khiêu khích to hơn trong 2 giây, hồi 4 giây.
- Chấp nhận: âm lượng phát ra là một giá trị trong sim để Perception đọc (Vitest); vo ve trong 15 cm quanh tai làm Annoyance tăng (MVP-AIH-05).

#### MVP-FLY-05 Ăn (P0)

- Đậu trên cốc nước ngọt ở tủ đầu giường và giữ 2 giây là một lần ăn: hồi 30 thể lực, +50 điểm. Nghỉ 10 giây giữa hai lần ăn.
- Chấp nhận: test kịch bản Vitest.

#### MVP-FLY-06 Choáng (P0)

- Bị đập trên bề mặt mềm, đập giữa không trung, bị ném hoặc bị luồng khí mạnh: choáng 1,5 đến 4 giây, rơi chậm, mất điều khiển, điều khiển trở lại khi hết choáng.
- Chấp nhận: thời gian choáng đúng theo từng nguyên nhân (Vitest).

### 6.3 Va chạm và phán định

#### MVP-HIT-01 Đập kẹp trên bề mặt cứng (P0)

- Chết khi phần tay chạm ruồi với tốc độ pháp tuyến trên 2,5 m/s và ruồi bị kẹp giữa tay và bề mặt cứng.
- Chấp nhận: lòng bàn tay áp ruồi đậu trên tủ đầu giường ở 3 m/s chết 100% qua 500 ca harness (Gate 1); 0 lần xuyên qua trong 10.000 cú đập ngẫu nhiên, tay tới 15 m/s, render 30 fps (Gate 0).

#### MVP-HIT-02 Bề mặt mềm và giữa không trung (P0)

- Bề mặt mềm (chăn, gối, nệm, rèm) và đập giữa không trung chỉ làm choáng (MVP-FLY-06), không bao giờ chết.
- Chấp nhận: 0% chết qua 500 ca harness trên chăn và gối ở 3 m/s; 0% chết khi không có bề mặt kẹp.

#### MVP-HIT-03 Vỗ hai tay (P0)

- Ruồi trong thể tích hai lòng bàn tay khép lại ở thời điểm chạm nhau thì chết; lệch ra ngoài thì luồng khí đẩy văng.
- Chấp nhận: ruồi ở tâm chết; cách mép 3 cm không chết và bị đẩy văng (harness).

#### MVP-HIT-04 Chộp và cửa sổ thoát (P0)

- Ruồi trong thể tích bàn tay khép kín thì bị bắt sống. Ruồi có 0,3 giây thoát qua khe nếu bàn tay chưa khép kín và ruồi bay đúng hướng khe.
- Chấp nhận: thể tích kín bắt 100%; khe mở trong cửa sổ 0,3 giây cho ruồi thoát khi bay đúng hướng (harness).

#### MVP-HIT-05 Khe ngón (P0)

- Khe giữa hai ngón tại vị trí ruồi rộng hơn 9 mm (đường kính 8 mm cộng biên 1 mm) thì ruồi sống và có thể phát Near Miss.
- Chấp nhận: khe rộng hơn ngưỡng 100% sống, hẹp hơn 100% chết, 500 ca harness đọc cùng tham số với data.

#### MVP-HIT-06 Luồng khí (P0)

- Tay di chuyển tạo trường gió đẩy ruồi trước khi tay tới; đập chậm gần như không chạm được ruồi đang bay.
- Chấp nhận: tay 1 m/s lao vào ruồi đang lơ lửng chạm được ruồi dưới 5% qua 1.000 ca harness; tay 8 m/s chạm được ít nhất 30% (ngưỡng chốt ở Gate 0).

#### MVP-HIT-07 Near Miss (P0)

- Ruồi thoát với khoảng cách nhỏ nhất dưới 8 mm khi tay có tốc độ trên 2 m/s thì phát sự kiện NearMiss kèm khoảng cách.
- Chấp nhận: đúng ít nhất 90% trên bộ 50 clip đã gắn nhãn (Gate 1).

## 7. AI người và AI ruồi

Cả hai AI chạy 20 Hz, chỉ đọc PerceptionSnapshot, chỉ ghi Command (AGENTS.md luật 3), nên mọi hành vi của AI cũng làm được bằng điều khiển của người chơi.

### 7.1 AI người

#### MVP-AIH-01 Nhận thức (P0)

- Thị giác: xác suất thấy theo kích thước góc, chuyển động, độ tương phản với nền và độ sáng vùng đó; chỉ trong nón nhìn khi mắt mở. Thính giác: hướng gần đúng của tiếng vo ve, sai số giảm khi gần. Chạm: biết vị trí khi ruồi đậu trên da.
- Bóng tối: khi tắt đèn, tỉ lệ thấy ruồi đứng yên dưới 30% tỉ lệ khi bật đèn trần (200 trận bot, Gate 1).
- Chấp nhận: 0 lần AI đọc vị trí đối thủ ngoài Perception trong 200 trận bot (assertion build debug); ESLint chặn import sai.

#### MVP-AIH-02 Chuỗi ngủ tới đuổi (P0)

| Trạng thái     | Vào khi          | Hành vi                                             |
| -------------- | ---------------- | --------------------------------------------------- |
| Ngủ            | Đầu trận         | Mắt nhắm, chỉ nghe và chạm, trở mình                |
| Mơ màng        | Annoyance từ 20  | Xua tay khi nằm, đập vào chỗ bị chạm trên mặt       |
| Bật đèn        | Annoyance từ 40  | Với tay bật đèn ngủ, mắt mở                         |
| Ngồi dậy       | Ngay sau bật đèn | Ngồi trên giường, nhìn theo ruồi, rình ruồi đậu gần |
| Đứng dậy, đuổi | Annoyance từ 60  | Bật đèn trần, đi quanh phòng, tìm và đuổi           |
| Bỏ cuộc        | MVP-MATCH-02     | Tắt đèn, nằm xuống, trùm chăn                       |

- Người không tự thức trong 5 phút khi ruồi không làm gì.
- Chấp nhận: ít nhất 30% trận bot đi qua đủ Ngủ, Mơ màng, Bật đèn, Đứng dậy (Gate 1); không có chuyển trạng thái nào ngoài bảng (Vitest).

#### MVP-AIH-03 Thang cảm xúc (P0)

- Annoyance 0 đến 100, 5 mức: Bình thường 0–19, Khó chịu 20–39, Bực mình 40–59, Tức giận 60–79, Cuồng nộ 80–100 (đã có trong @hvf/ai-human). Mỗi mức đổi tham số đo được: phản xạ, độ chính xác, lực đập, độ xoè ngón, kiên nhẫn chờ.
- Chấp nhận: cả 5 mức xuất hiện trong ít nhất 30% trận bot; mỗi mức đổi tham số đo được trong log Emotion (Gate 1).

#### MVP-AIH-04 Trí nhớ và dự đoán (P0)

- Nhớ vị trí thấy cuối, heatmap chỗ ruồi hay đậu, thời điểm thấy cuối; trí nhớ mờ dần sau 20 giây. Ngoại suy vận tốc ruồi; chờ sẵn ở bề mặt ruồi hay đậu.
- Chấp nhận: sau khi mất dấu, AI tìm ở vị trí thấy cuối trước (Vitest kịch bản); heatmap chỉ ghi điểm AI đã thật sự thấy.

#### MVP-AIH-05 Sự kiện tăng và giảm giận (P0)

| Sự kiện                       | Annoyance (đề xuất) |
| ----------------------------- | ------------------- |
| Vo ve trong 15 cm quanh tai   | +2 mỗi giây         |
| Ruồi đậu lên mặt hoặc tay     | +8                  |
| Ruồi đậu lên cốc nước         | +3                  |
| Đập hụt                       | +4                  |
| Tự tát                        | +10                 |
| Hand Pain                     | +6                  |
| Làm vỡ đồ                     | +8                  |
| Không có sự kiện trong 3 giây | −2 mỗi giây         |

- Áp dụng cho nhân vật người dù ai điều khiển. Với người chơi vai người, giận làm ngón xoè hơn và nhắm rung hơn, giống AI.
- Chấp nhận: mỗi sự kiện có test Vitest; hệ số độ khó (MVP-MATCH-04) chỉ nhân phần tăng.

#### MVP-AIH-06 Tìm và đuổi (P0)

- Từ mức Tức giận, đi theo đường đi khai báo trong map, kiểm tra chỗ nấp quen, đập nhanh hơn nhưng kém chính xác.
- Chấp nhận: AI không bao giờ tới chỗ nấp ruồi đang ở mà chưa có dấu hiệu Perception dẫn tới (assertion và log 200 trận).

### 7.2 AI ruồi

Utility AI theo nhu cầu đói, an toàn, thể lực và trạng thái người mà ruồi cảm nhận được. Ruồi chỉ thấy tay khi tay nằm trong trường nhìn rộng của nó, không đọc input người chơi.

#### MVP-AIF-01 Kiếm ăn (P0)

- Bay tới cốc khi đói và người không nhìn trực tiếp vào cốc.
- Chấp nhận: trong 200 trận bot, ruồi ăn ít nhất 1 lần ở 80% trận.

#### MVP-AIF-02 Khiêu khích (P0)

- Khi người ngủ, bình tĩnh hoặc mệt: vo ve quanh tai, đậu lên mặt người đang nằm.
- Chấp nhận: ở độ khó Thường, AI ruồi làm người qua mức Khó chịu trước phút 2 ở ít nhất 70% trận bot.

#### MVP-AIF-03 Né theo looming (P0)

- Phát hiện vật lao tới qua tốc độ phình to góc nhìn, cất cánh ngược hướng sau độ trễ ngẫu nhiên theo độ khó (MVP-MATCH-04).
- Chấp nhận: độ trễ phản xạ đo được nằm trong khoảng của độ khó (log); không né khi tay ngoài trường nhìn.

#### MVP-AIF-04 Nấp (P0)

- Khi người Tức giận trở lên: tìm gầm giường, sau rèm, nếp chăn, trần nhà, trong chụp đèn; ưu tiên chỗ tối và xa tay.
- Chấp nhận: ở mức Tức giận, ruồi tới chỗ nấp trong 10 giây ở 80% trường hợp (bot).

#### MVP-AIF-05 Đổi chiến thuật (P0)

- Nhớ phía người hay đập (theo độ khó) và tiếp cận từ phía khác.
- Chấp nhận: sau 5 lần bị đập từ bên phải, tỉ lệ tiếp cận từ bên phải giảm ít nhất 30% (Vitest kịch bản).

## 8. Phòng ngủ, cinematic và âm thanh

Phòng ngủ ban đêm là bản đồ duy nhất của MVP; mọi cinematic dựng lại từ replay của trận thật và tiếng vo ve là nguồn thông tin chính của vai người trong bóng tối.

### 8.1 Phòng ngủ

#### MVP-MAP-01 Bố cục (P0)

- Phòng 3,9 × 4,3 × 2,7 m có giường đôi, 2 tủ đầu giường, đèn ngủ, cốc nước ngọt, điện thoại, tủ quần áo, góc máy tính có bàn ghế và màn hình, rèm cửa sổ, công tắc đèn trần cạnh cửa và đèn trần có chụp.
- Dữ liệu map JSON khai báo bề mặt đậu được, độ cứng, nguồn thức ăn, vùng tối, chỗ nấp, đồ vỡ, đường đi của người, điểm xuất phát.
- Chấp nhận: validator @hvf/maps không lỗi; mỗi bề mặt có hardness.

#### MVP-MAP-02 Ba trạng thái đèn (P0)

- Tối (chỉ ánh đèn đường qua rèm), đèn ngủ, đèn trần. Lightmap bake cho cả 3; Perception đọc độ sáng từng vùng theo trạng thái hiện tại.
- Chấp nhận: cả 3 trạng thái đạt ngân sách hiệu năng; đổi đèn không tụt quá 1 frame; không nhấp nháy quá 3 lần mỗi giây.

#### MVP-MAP-03 Bề mặt cứng và mềm (P0)

- Cứng: tủ đầu giường, tường, đầu giường, trần, chụp đèn, mặt điện thoại, mặt người. Mềm: chăn, gối, nệm, rèm.
- Chấp nhận: MVP-HIT-01 và MVP-HIT-02.

#### MVP-MAP-04 Chỗ nấp (P0)

- Gầm giường, sau rèm, nếp chăn, trần nhà, trong chụp đèn. Mỗi chỗ có độ sáng và lối vào khai báo.
- Chấp nhận: ruồi vào và ra được mọi chỗ nấp (test đường bay); người chỉ thấy ruồi ở đó qua Perception.

#### MVP-MAP-05 Mồi và điểm làm phiền (P0)

- Cốc nước ngọt; tai và mặt người. Cốc đổ thì nước loang thành nguồn thức ăn mới trên sàn.
- Chấp nhận: test kịch bản đổ cốc tạo nguồn thức ăn.

#### MVP-MAP-06 Đồ vỡ và thiệt hại (P0)

- Đèn ngủ (vỡ thì vùng đó tối hơn), cốc (đổ, vỡ), điện thoại (rơi). Tối đa 8 vật Rapier động, 5 vật ở preset Mobile.
- Chấp nhận: mỗi vật có ngưỡng vỡ và giá trị thiệt hại trong data; đèn ngủ vỡ đổi độ sáng vùng trong Perception.

#### MVP-MAP-07 Asset và license (P0)

- Texture và HDRI từ Poly Haven, người từ MakeHuman, animation từ Mixamo, ruồi và đồ có gameplay tự làm trong Blender (đã chốt chỉ dùng asset miễn phí).
- Chấp nhận: 100% asset có dòng trong assets/LICENSES.md (nguồn, license, ngày tải), kiểm bằng script trong CI.

### 8.2 Cinematic

Mọi cinematic dựng lại từ replay buffer của trận thật, chỉ kích hoạt bởi sự kiện của sim, bỏ qua được bằng bất kỳ phím, nút hay chạm nào. Trong singleplayer, trận và đồng hồ dừng khi cinematic chạy.

#### MVP-CINE-01 Kill Cam (P0)

- Khi HitConfirmed: 2 đến 3 giây cuối quay chậm, góc camera chọn tự động. Luôn chạy, không giới hạn tần suất.
- Chấp nhận: bật ở 100% cú hạ gục; vị trí ruồi và tay lệch dưới 1 mm so với trận gốc (Gate 1).

#### MVP-CINE-02 Near Miss (P0)

- Khi NearMiss: slow-motion khoảnh khắc lọt khe hoặc né, hiện khoảng cách bằng mm.
- Chấp nhận: đúng ít nhất 90% trên bộ 50 clip gắn nhãn.

#### MVP-CINE-03 Epic Fail (P0)

- Khi hụt kèm tự tát, Hand Pain hoặc làm vỡ đồ: tua lại, góc rộng thấy hậu quả.
- Chấp nhận: đúng ít nhất 90% trên bộ clip gắn nhãn (ngưỡng của Gate 2 chuyển sang MVP).

#### MVP-CINE-04 Rage (P0)

- Khi nhân vật người vào mức Cuồng nộ lần đầu trong trận: cận mặt đổi biểu cảm, đứng dậy, bắt đầu truy đuổi; cinematic xong thì cơn cuồng nộ 45 giây bắt đầu (MVP-MATCH-05).
- Chấp nhận: bật đúng 1 lần mỗi trận khi điều kiện đạt, không bật khi không đạt.

#### MVP-CINE-05 Giới hạn và cài đặt (P0)

- Near Miss, Epic Fail, Rage: mỗi loại tối đa 1 lần mỗi 60 giây. Tổng thời gian cinematic không quá 10% thời lượng trận (đề xuất). Cài đặt: Tất cả, Chỉ Kill Cam, Tắt.
- Chấp nhận: Vitest cho bộ giới hạn tần suất (đã có khung trong @hvf/cinematic).

### 8.3 Âm thanh

#### MVP-AUD-01 Vo ve 3D (P0)

- Web Audio PannerNode HRTF, Doppler tự tính theo vận tốc, cao độ theo lực đẩy cánh.
- Chấp nhận: vị trí nguồn âm khớp vị trí ruồi mỗi frame (Vitest cho phần tính toán); kiểm tra nghe bằng tai nghe trong checklist.

#### MVP-AUD-02 Tiếng va chạm theo vật liệu (P0)

- Gỗ, tường, vải, da, nhựa, kính; tiếng đồ đổ và vỡ; tiếng đập mạnh nhẹ theo tốc độ.
- Chấp nhận: mỗi vật liệu trong map có âm thanh; không có va chạm nào im lặng.

#### MVP-AUD-03 Tiếng người (P0)

- Thở, ngáy, càu nhàu, kêu đau; không có lời nói để không phải dịch (đề xuất). Nhịp thở tăng theo cơn giận.
- Chấp nhận: mỗi mức cảm xúc có bộ âm thanh riêng.

#### MVP-AUD-04 Âm nền và trộn âm (P0)

- Âm nền đêm (đồng hồ, xe xa, quạt). Bus: Tổng, Nhạc, Hiệu ứng, Âm nền, Giao diện, chỉnh trong cài đặt.
- Chấp nhận: âm thanh chỉ chạy sau tương tác đầu tiên; tắt dần khi tạm dừng.

#### MVP-AUD-05 Nhạc nền (P0, đã chốt D-06)

- Nhạc không lời, miễn phí, license cho phép dùng thương mại, ghi vào assets/LICENSES.md như mọi asset khác.
- Một bản cho menu. Trong trận nhạc đổi theo tình huống: êm khi người ngủ hoặc bình thường, căng hơn từ mức Tức giận, bản riêng cho 45 giây cuồng nộ (MVP-MATCH-05); chuyển bản bằng crossfade 2 giây.
- Nhạc tự nhỏ đi khi ruồi gần: ruồi trong 50 cm quanh đầu người thì nhạc giảm dần tới 12 dB (số đề xuất), để tiếng vo ve luôn nghe rõ. Áp dụng cho cả hai vai.
- Nhạc tải sau khi vào menu, không tính vào 20 MB tải ban đầu; mỗi bản nén dưới 2 MB (đề xuất). Phát bằng Web Audio đã có trong stack, không thêm thư viện.
- Bus Nhạc riêng, chỉnh và tắt được trong cài đặt.
- Chấp nhận: Vitest kiểm mức giảm âm lượng theo khoảng cách ruồi và chọn đúng bản khi đổi mức cảm xúc, khi cơn cuồng nộ bắt đầu và kết thúc; bundle check vẫn dưới 20 MB; checklist nghe: ở âm lượng mặc định người thử vẫn nghe ra hướng tiếng vo ve khi nhạc đang chạy; 100% bài nhạc có dòng license.

## 9. UI, điều khiển và trợ năng

UI và HUD viết bằng React 19 trên lớp DOM (đã có trong stack khoá); HUD chỉ đọc số liệu từ snapshot của sim, không tự tính. Mỗi thao tác có bản cho bàn phím và chuột, gamepad và cảm ứng.

### 9.1 UI và HUD

#### MVP-UI-01 HUD vai người (P0)

- Đồng hồ trận, thanh giận 5 mức, biểu tượng Hand Pain trên tay bị đau, đồng hồ 45 giây của cơn cuồng nộ (MVP-MATCH-05), tâm ngắm nhỏ.
- Chấp nhận: mọi chỉ số HUD đọc từ snapshot của sim (review và Vitest).

#### MVP-UI-02 HUD vai ruồi (P0)

- Đồng hồ trận, thể lực, đói, điểm làm phiền, chỉ báo nguy hiểm khi tay đang lao tới trong trường nhìn ruồi, mức giận của người (ruồi đọc được qua biểu cảm, HUD hiện rõ hơn).
- Chấp nhận: như MVP-UI-01.

#### MVP-UI-03 Menu và màn hình (P0)

- Màn hình chính, thiết lập trận, cài đặt, tạm dừng, kết quả, hướng dẫn, giới thiệu, thông báo lỗi; dùng được bằng mọi thiết bị nhập.
- Chấp nhận: Playwright đi hết luồng màn hình chính → trận → tạm dừng → kết quả → chơi lại bằng bàn phím và bằng chạm giả lập.

#### MVP-UI-04 Cài đặt (P0)

| Nhóm       | Mục                                                                                                            |
| ---------- | -------------------------------------------------------------------------------------------------------------- |
| Điều khiển | Độ nhạy chuột và stick, đảo trục Y, đổi phím bàn phím, hỗ trợ bay, hỗ trợ nhắm cảm ứng, giữ hay bật tắt cho đà |
| Camera     | Góc nhìn mặc định từng vai, FOV 60–100, rung camera bật tắt                                                    |
| Âm thanh   | Tổng, Nhạc, Hiệu ứng, Âm nền, Giao diện                                                                        |
| Đồ hoạ     | Preset Thấp, Vừa, Cao, Mobile; backend Tự động, WebGPU, WebGL 2; dynamic resolution; giới hạn fps              |
| Ngôn ngữ   | Chỉ tiếng Việt ở MVP; mục chọn ngôn ngữ chỉ hiện khi có ngôn ngữ thứ hai                                       |
| Trợ năng   | Mục 9.3                                                                                                        |
| Gameplay   | Cinematic: Tất cả, Chỉ Kill Cam, Tắt; gợi ý hướng dẫn bật tắt                                                  |

- Đổi cài đặt có hiệu lực ngay, không tải lại trang, trừ backend render (cần tải lại và hỏi trước). Có nút Khôi phục mặc định.
- Chấp nhận: mỗi cài đặt lưu và đọc lại đúng sau khi tải lại trang (Playwright); đổi phím phát hiện trùng phím.

### 9.2 Điều khiển theo thiết bị

#### MVP-CTRL-01 Bàn phím và chuột (P0)

Theo GDD 2.2, thêm phím Tương tác, ngồi dậy và tạm dừng cho phòng ngủ (đề xuất).

| Hành động                      | Phím                                                      |
| ------------------------------ | --------------------------------------------------------- |
| Người: nhắm tay                | Di chuột, cuộn để đẩy xa gần                              |
| Người: đập trái, phải          | Chuột trái, chuột phải (giữ để lấy đà)                    |
| Người: vỗ hai tay              | Bấm cùng lúc hai chuột                                    |
| Người: chộp                    | Shift + chuột; khi đã bắt: chuột trái bóp, chuột phải ném |
| Người: xua tay                 | Q                                                         |
| Người: đi, cúi, ngồi dậy       | WASD, C, Space                                            |
| Người: bật tắt đèn             | E                                                         |
| Ruồi: bay                      | WASD lực đẩy, chuột hướng, Space lên, C xuống             |
| Ruồi: tăng tốc, đậu, vo ve     | Shift, E, F                                               |
| Cả hai: đổi góc nhìn, tạm dừng | V, Esc                                                    |

- Pointer Lock khi bấm vào trận; Esc thoát và tạm dừng. Không dùng tổ hợp Ctrl.
- Chấp nhận: test @hvf/input cho mọi phím tạo đúng Command; đổi phím trong cài đặt được dùng ngay.

#### MVP-CTRL-02 Gamepad (P0)

- Bố cục GDD 2.2 trên Gamepad API chuẩn (Xbox, PlayStation); Start tạm dừng; điều hướng menu bằng D-pad, A, B. Lực đập theo độ ấn LT, RT.
- Chấp nhận: test @hvf/input với gamepad giả lập; checklist thử tay cầm Xbox và PlayStation thật trên Chrome.

#### MVP-CTRL-03 Cảm ứng (P0)

- Theo GDD 2.2: nửa trái tay trái, nửa phải tay phải; vuốt nhanh để đập, tốc độ vuốt quyết định lực; hai ngón vuốt vào nhau để vỗ; giữ rồi thả nhanh để chộp; nút ảo xua tay, đứng dậy, bật đèn, tạm dừng. Ruồi: joystick ảo trái, kéo phải đổi hướng, nút ảo lên, xuống, tăng tốc, đậu, vo ve.
- Hỗ trợ nhắm chỉ đổi hướng tay về vật chuyển động gần nhất, không bao giờ tự đập trúng.
- Chấp nhận: cùng chuỗi Command cho cùng state hash với desktop; người thử trên điện thoại hiểu điều khiển dưới 3 phút; nút ảo không nhỏ hơn 44 x 44 pt.

### 9.3 Trợ năng

#### MVP-A11Y-01 Trợ năng cơ bản (P0)

- Phụ đề cho tiếng quan trọng (vo ve gần, đồ vỡ, người kêu); cỡ chữ UI 100%, 125%, 150%; độ tương phản chữ ít nhất 4,5:1; không dùng màu làm tín hiệu duy nhất.
- Giảm chuyển động: tắt rung camera và hiệu ứng chớp trong slow-motion. Không có ánh sáng nhấp nháy quá 3 lần mỗi giây.
- Cho phép bật tắt thay cho giữ nút ở các thao tác giữ (lấy đà, tăng tốc).
- Chấp nhận: checklist trợ năng ở mục 11.4; Playwright kiểm độ tương phản của các thành phần chữ chính.

#### MVP-A11Y-02 Chỉ báo hướng âm thanh (P1)

- Vòng chỉ báo hướng tiếng vo ve cho người chơi không nghe được, tắt mặc định.
- Chấp nhận: hướng chỉ báo khớp hướng nguồn âm trong 15 độ (Vitest).

## 10. Lưu, ngôn ngữ, kỹ thuật và phát hành

Dữ liệu chỉ nằm trên máy người chơi, không gửi gì về server; sim phải deterministic giữa mọi trình duyệt và thiết bị; build là một thư mục tĩnh chạy được cả trên web riêng lẫn itch.io.

### 10.1 Lưu và dữ liệu người chơi

#### MVP-SAVE-01 Lưu trên máy (P0)

- IndexedDB lưu cài đặt, lựa chọn trận gần nhất, điểm cao theo vai x độ khó x độ dài, thống kê tổng, gợi ý đã xem. Có số phiên bản schema và hàm migrate.
- Dữ liệu hỏng: khôi phục mặc định và báo cho người chơi, không treo game. Trình duyệt chặn IndexedDB: vẫn chơi được, không lưu, có báo.
- Chấp nhận: Playwright lưu, tải lại trang, đọc lại; Vitest cho migrate và dữ liệu hỏng.

#### MVP-DATA-01 Không thu thập dữ liệu (P0, đã chốt D-07)

- Không gửi gì về server sau khi tải xong asset; không cookie, không analytics, không theo dõi. Nhạc nền (MVP-AUD-05) cũng tải xong ở menu, trước khi vào trận.
- Playtest dùng nhật ký trận lưu trên máy: người thử bấm Xuất nhật ký để tải file JSON (seed, cấu hình, sự kiện, frame time) và tự gửi.
- Lỗi JavaScript được ghi vào nhật ký trên máy và hiện màn hình báo lỗi có nút Tải lại.
- Chấp nhận: Playwright ghi lại mọi request mạng trong một trận 5 phút: 0 request sau khi vào trận.

### 10.2 Ngôn ngữ

#### MVP-L10N-01 Giao diện tiếng Việt (P0, đã chốt D-03)

- MVP chỉ có tiếng Việt. Mọi chữ trong UI nằm trong một file bảng chuỗi JSON (vi.json), không có chữ cứng trong code, để sau này thêm tiếng Anh chỉ cần thêm một file. Không thêm thư viện i18n: dùng một hàm tra chuỗi tự viết để giữ đúng stack khoá.
- Font có đủ dấu tiếng Việt, nhúng cùng game, không phụ thuộc font của máy; trang có lang="vi".
- Chấp nhận: Vitest kiểm mọi khoá dùng trong code đều có trong vi.json và không có chuỗi hiển thị viết thẳng trong component; Playwright chụp các màn hình chính không có chữ tràn khung hay mất dấu.

### 10.3 Kỹ thuật, hiệu năng và phát hành

#### MVP-TECH-01 Deterministic (P0)

- Cùng seed và chuỗi Command chạy 10 phút cho state hash giống nhau mọi tick, 20 lần liên tiếp; giống nhau trên Node, Chrome, Firefox và giữa desktop với điện thoại.
- Chấp nhận: CI chạy test hash; Playwright so hash Chrome với Node; checklist so hash Firefox, Safari và điện thoại.

#### MVP-TECH-02 Replay (P0)

- Ring buffer 15 giây Command cộng snapshot mỗi 0,5 giây; cinematic chạy trong Simulation riêng, không đổi trận đang chơi.
- Chấp nhận: state hash của trận đang chơi không đổi khi cinematic chạy (Vitest); Kill Cam lệch dưới 1 mm.

#### MVP-TECH-03 Ổn định (P0)

- 0 crash và 0 lỗi console trong 100 trận bot liên tiếp chạy headless; JS heap sau 10 trận liên tiếp trong trình duyệt tăng dưới 10%.
- Chấp nhận: bot runner trên CI; Playwright chơi 10 trận ngắn bằng AI cho cả hai vai và đo heap.

#### MVP-PERF-01 Hiệu năng máy tính (P0)

- Trung bình 60 fps, p99 dưới 20 ms trong 5 phút trên laptop mục tiêu, cả WebGPU và WebGL 2, cả 3 trạng thái đèn, có cinematic.
- Chấp nhận: Playwright ghi frame time trên CI để theo dõi xu hướng; số chính thức đo thủ công trên laptop mục tiêu, ghi vào biên bản.

#### MVP-PERF-02 Hiệu năng điện thoại (P0)

- 30 fps ổn định, p99 dưới 40 ms trong 5 phút trên một máy Android và một iPhone tầm trung, preset Mobile.
- Chấp nhận: đo trên máy thật, ghi vào biên bản.

#### MVP-PERF-03 Dung lượng và thời gian tải (P0)

- Tải ban đầu dưới 20 MB; mở link tới lúc điều khiển được dưới 20 giây ở 20 Mbps.
- Chấp nhận: pnpm bundle:check trên CI đã chặn 20 MB; Playwright đo thời gian với mạng giả lập.

#### MVP-REL-01 Bản phát hành (P0)

- Build tĩnh một thư mục, chạy được trên hosting tĩnh và trong khung nhúng của itch.io, không cần header COOP, COEP. Trang có tiêu đề, mô tả, ảnh chia sẻ. Phát hành cùng lúc trên web riêng và itch.io (đã chốt D-05): một bản build duy nhất đưa lên cả hai nơi, cùng số phiên bản hiện trong màn Giới thiệu. Dịch vụ hosting và tên miền cho web riêng chưa chọn; theo luật stack khoá, cần chủ dự án đồng ý trước khi thêm.
- Chấp nhận: checklist chơi đủ một trận ở cả web riêng và khung nhúng itch.io, trên Chrome và trên điện thoại; hai nơi hiện cùng số phiên bản và cùng state hash cho cùng chuỗi Command.

## 11. Definition of Done và kế hoạch kiểm thử

MVP chỉ xong khi mọi mục P0 đạt tiêu chí và có bằng chứng: link CI, biên bản đo trên máy thật, biên bản playtest.

### 11.1 Definition of Done

1. Mọi mục P0 đạt tiêu chí chấp nhận; mục P1 đạt hoặc ghi rõ là cắt.
2. Toàn bộ Gate 1 trong tài liệu kế hoạch (mục 5) đạt, kể cả phần cho bản web và cho phòng ngủ.
3. pnpm verify và pnpm test:e2e xanh trên develop; harness 10.000 cú đập và 200 trận bot mỗi độ khó chạy trên CI.
4. Không còn stub trong đường chơi: mọi system đã đổi state thật và có test.
5. Checklist thủ công ở mục 11.4 đã chạy trên 4 thiết bị: laptop Windows với Chrome, MacBook với Safari, Android với Chrome, iPhone với Safari.
6. Playtest 5 đến 8 người trên máy tính và điện thoại qua link web đạt các mục tiêu ở mục 1.
7. 0 lỗi Critical, tối đa 5 lỗi Major đã biết và ghi trong danh sách (đề xuất).
8. 100% asset có license đã kiểm; màn Giới thiệu đủ credit.
9. Spec, docs/architecture.md và tài liệu kế hoạch khớp với code; mọi thay đổi con số ghi ở mục 13.
10. Chủ dự án đồng ý đưa develop lên main.

### 11.2 Loại test

| Loại                 | Công cụ (đã có trong stack khoá)   | Chạy khi             | Phủ                                                        |
| -------------------- | ---------------------------------- | -------------------- | ---------------------------------------------------------- |
| Unit và kịch bản sim | Vitest trong Node                  | Mỗi push             | Mọi luật HAND, FLY, HIT, AIH, AIF, MATCH, SAVE             |
| Harness phán định    | Vitest và tools, headless          | Mỗi push             | MVP-HIT, 10.000 cú đập ngẫu nhiên, 500 ca mỗi luật         |
| Bot match            | Bot runner trong Node              | Mỗi push vào develop | 200 trận mỗi độ khó: cân bằng, cảm xúc, ngủ thức, gian lận |
| Deterministic        | Vitest, Playwright                 | Mỗi push             | MVP-TECH-01, MVP-TECH-02                                   |
| End-to-end           | Playwright trên Chromium           | Mỗi push             | Luồng màn hình, lưu, ngôn ngữ, mạng, tải, frame time       |
| Bộ clip gắn nhãn     | Event log và 50 clip mỗi loại      | Mỗi milestone        | Near Miss, Epic Fail                                       |
| Đo hiệu năng thật    | Thủ công trên máy mục tiêu         | Cuối M5 và M7        | MVP-PERF                                                   |
| Playtest             | Phiếu khảo sát và nhật ký xuất tay | M7                   | Mục tiêu ở mục 1                                           |

Playwright chỉ chạy Chromium trên CI; Firefox và Safari kiểm bằng checklist thủ công.

### 11.3 Test theo nhóm tính năng

| Nhóm ID            | Test tự động chính                                           | Kiểm thủ công                      |
| ------------------ | ------------------------------------------------------------ | ---------------------------------- |
| MVP-FLOW           | Playwright đi hết luồng; Vitest cấu hình trận                | Đi luồng bằng gamepad và cảm ứng   |
| MVP-MATCH          | Vitest kết thúc trận, điểm; bot tỉ lệ thắng                  | Đọc bảng kết quả                   |
| MVP-HAND           | Vitest pose, lực, Hand Pain, tự tát; harness xua tay         | Cảm giác tay trong playtest        |
| MVP-FLY            | Vitest giới hạn bay, đậu, thể lực, ăn, choáng                | Gate 0: đậu tường và trần          |
| MVP-HIT            | Harness 500 ca mỗi luật và 10.000 cú đập                     | Xem clip Near Miss                 |
| MVP-AIH            | Bot 200 trận: cảm xúc, ngủ thức, bóng tối, phản xạ, gian lận | Playtest: AI có công bằng không    |
| MVP-AIF            | Bot 200 trận: ăn, khiêu khích, nấp; Vitest đổi chiến thuật   | Playtest vai người                 |
| MVP-MAP            | Validator map; test đường bay vào chỗ nấp; script license    | Xem 3 trạng thái đèn               |
| MVP-CINE           | Vitest giới hạn tần suất; so snapshot Kill Cam; bộ clip      | Bỏ qua cinematic trên mọi thiết bị |
| MVP-AUD            | Vitest vị trí nguồn âm, bus                                  | Nghe bằng tai nghe                 |
| MVP-UI             | Playwright luồng, cài đặt lưu, HUD đọc snapshot              | Đọc trên màn hình điện thoại nhỏ   |
| MVP-CTRL           | Vitest @hvf/input cho phím, gamepad, chạm giả lập; hash chéo | Tay cầm thật, điện thoại thật      |
| MVP-A11Y           | Playwright độ tương phản; Vitest chỉ báo hướng               | Checklist trợ năng                 |
| MVP-SAVE, MVP-DATA | Playwright lưu và tải lại; đếm request mạng                  | Chế độ ẩn danh                     |
| MVP-L10N           | Vitest đủ khoá trong vi.json; Playwright chụp màn hình       | Đọc lại câu chữ                    |
| MVP-TECH, MVP-PERF | Hash 10 phút x 20 lần; bundle check; frame time              | Đo máy thật                        |
| MVP-REL            | Build tĩnh chạy không cần COOP, COEP                         | Chơi trong khung nhúng itch.io     |

### 11.4 Checklist playtest thủ công (mỗi thiết bị)

- [ ] Mở link, tới màn hình chính dưới 20 giây; xoay dọc thấy lời nhắc (điện thoại).
- [ ] Chơi một trận đủ 5 phút mỗi vai ở độ khó Thường.
- [ ] Người: đập trúng ruồi đậu trên tủ, đập trên chăn chỉ làm choáng, vỗ hai tay, chộp rồi bóp, chộp rồi ném, xua tay, tự tát, Hand Pain, làm đổ cốc, bật đèn ngủ và đèn trần.
- [ ] Ruồi: bay, đậu trần và rèm, bò, ăn ở cốc, vo ve gần tai, đậu lên mặt người, nấp gầm giường, thoát qua khe ngón ít nhất một lần.
- [ ] AI người đi qua Ngủ, Mơ màng, Bật đèn, Ngồi dậy, Đứng dậy; thấy Rage cinematic và đồng hồ 45 giây; người thua đúng lúc hết 45 giây nếu ruồi còn sống.
- [ ] Thấy và bỏ qua được Kill Cam, Near Miss, Epic Fail, Rage.
- [ ] Tạm dừng, đổi tab, quay lại; đổi cài đặt trong lúc tạm dừng.
- [ ] Đổi cỡ chữ, giảm chuyển động; tải lại trang thấy cài đặt còn.
- [ ] Kết quả trận đúng lý do thắng thua; kỷ lục mới được lưu.
- [ ] Tay cầm (máy tính): chơi trọn một trận và đi menu không cần chuột.
- [ ] Không có ánh sáng nhấp nháy khó chịu; chữ tiếng Việt không tràn khung, không mất dấu.
- [ ] Ghi frame time và cảm nhận vào biên bản.

## 12. Ánh xạ spec vào lộ trình

Chủ dự án đã chốt D-01 ngày 20/12/2026: MVP mất khoảng 38 tuần. Phase 0 và M1 đến M5 giữ nguyên, thêm M6 (tuần 30–35) cho lớp sản phẩm hoàn chỉnh, M7 là M6 cũ dời sang tuần 36–38.

M6 gồm: Epic Fail và Rage 1,5 tuần; menu, kết quả, tạm dừng, cài đặt 2 tuần; độ khó và điểm 1 tuần; lưu và bảng chuỗi tiếng Việt 0,5 tuần (nửa tuần bớt được nhờ chỉ làm tiếng Việt dùng cho nhạc nền); hướng dẫn và trợ năng 0,5 tuần; nhạc nền 1 tuần. M6 vì vậy thành khoảng 6,5 tuần và MVP khoảng 38,5 tuần; lộ trình vẫn ghi mốc tuần 38 và sẽ làm tròn lại khi ước lượng lại sau Phase 0. Phần lớn việc này vốn nằm ở Alpha và Phase 4, nên Alpha ngắn lại khoảng 5 tuần và bản 1.0 khoảng tuần 71 (trước là 70). Các phase sau: Alpha tuần 39–49, Beta và demo tuần 50–61, phát hành 1.0 tuần 62–71, multiplayer tuần 72–87; tài liệu kế hoạch mục 4 đã cập nhật.

| Mốc      | Tuần  | Spec ID                                                                                                                                                    |
| -------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 0  | 1–5   | Prototype MVP-FLY-01, MVP-HIT-01, MVP-HIT-05; khung MVP-TECH-01; pipeline MVP-MAP-07. Kết thúc bằng Gate 0                                                 |
| M1       | 6–9   | MVP-FLY-01 đến 06, MVP-CTRL-01, MVP-CTRL-02, MVP-FLOW-04, camera thứ nhất và thứ ba                                                                        |
| M2       | 10–13 | MVP-HAND-01 đến 09, MVP-HIT-01 đến 07, MVP-MAP-06                                                                                                          |
| M3       | 14–18 | MVP-AIH-01 đến 06, MVP-AIF-01 đến 05, MVP-MAP-01, MVP-MAP-04, MVP-MAP-05                                                                                   |
| M4       | 19–25 | MVP-TECH-02, MVP-CINE-01, MVP-CINE-02, MVP-MAP-02, MVP-MAP-03, MVP-MAP-07, MVP-AUD-01 đến 04                                                               |
| M5       | 26–29 | MVP-CTRL-03, MVP-PERF-02, preset Mobile                                                                                                                    |
| M6 (mới) | 30–35 | MVP-FLOW-01 đến 08, MVP-MATCH-01 đến 05, MVP-CINE-03 đến 05, MVP-UI-01 đến 04, MVP-SAVE-01, MVP-DATA-01, MVP-L10N-01, MVP-A11Y-01, MVP-A11Y-02, MVP-AUD-05 |
| M7       | 36–38 | Cân bằng MVP-MATCH-04, MVP-PERF-01, MVP-PERF-03, MVP-TECH-03, MVP-REL-01, playtest. Kết thúc bằng Gate 1                                                   |

## 13. Quyết định còn mở

D-01 đến D-07 đã chốt ngày 20/12/2026, D-08 và D-09 ngày 24/12/2026; không còn quyết định nào mở. Câu hỏi mới phát sinh sẽ thêm vào bảng này từ mã D-10. Các con số ghi “đề xuất” trong spec vẫn chỉnh được ở Gate 0 hoặc M7.

| Mã   | Câu hỏi                                                                                                     | Đề xuất                                                                                             |
| ---- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| D-01 | MVP là bản hoàn chỉnh (menu, cài đặt, 3 độ khó, điểm, lưu, 4 cinematic, 2 ngôn ngữ), MVP từ 32 lên 38 tuần? | Đã chốt 20/12/2026: đồng ý 38 tuần, bản 1.0 khoảng tuần 71                                          |
| D-02 | Người chơi vai người có thua sau 45 giây ở mức Cuồng nộ không?                                              | Đã chốt 20/12/2026: lên Cuồng nộ thì có 45 giây tăng sức, không hạ được ruồi là thua (MVP-MATCH-05) |
| D-03 | Ngôn ngữ của MVP                                                                                            | Đã chốt 20/12/2026: chỉ tiếng Việt, chữ để sẵn trong bảng chuỗi                                     |
| D-04 | Độ dài trận                                                                                                 | Đã chốt 20/12/2026: mặc định 5 phút, chọn được 3 và 8 phút                                          |
| D-05 | Nơi đặt bản MVP để playtest và phát hành                                                                    | Đã chốt 20/12/2026: cả web riêng và itch.io cùng lúc                                                |
| D-06 | Nhạc nền                                                                                                    | Đã chốt 20/12/2026: có nhạc cả trong trận, nhạc tự nhỏ khi ruồi gần (MVP-AUD-05)                    |
| D-07 | Analytics và báo lỗi                                                                                        | Đã chốt 20/12/2026: không gửi gì về server; playtest dùng nhật ký xuất tay (MVP-DATA-01)            |
| D-08 | Phong cách phòng ngủ trong trận                                                                             | Đã chốt 24/12/2026: ánh trăng xanh, đèn vàng ấm, chăn sao; giữ đồ đạc và neon làm điểm nhấn         |
| D-09 | Lý do chơi lại trong trận                                                                                   | Đã chốt 24/12/2026: 3 trò nghịch mỗi vai và combo tới x5; không đổi luật thắng thua (MVP-MATCH-06)  |

Nhật ký thay đổi con số ở M7

- Sau khi đo bot, đập hụt tăng 11 điểm, tự tát tăng 16 điểm. Sau 10 giây yên tĩnh, giảm 0,5 điểm mỗi giây. Giữ nguyên các mốc cảm xúc, phản xạ tối thiểu và luật thắng thua.
- Trong 45 giây Rage, AI người thử đánh ruồi nhìn thấy trong tầm với khi tốc độ ước lượng không quá 2 m/s. Ngoài Rage vẫn là 0,6 m/s. Thời gian phản xạ và độ nhiễu nhắm giữ nguyên.
- Ruồi bắt đầu với độ đói 0,7. Ở Dễ, Thường, Khó, xác suất thử bay trước mặt mỗi 4 giây khi ở gần người đã dậy lần lượt là 90%, 40%, 3%. Điểm trêu gần tai lệch theo hướng nhìn 16 cm, 11,2 cm, −11 cm. Khi còn nguy hiểm, thời gian nghỉ trong chỗ nấp trước lần thử tiếp cận mới lần lượt là 4, 4, 10 giây. Xem số đo trước và sau trong `phase-1.md` mục M7.
- AI người nhìn lên xuống theo ruồi, xoay người về phía ruồi trong lúc chờ ra đòn và cúi khi ruồi nằm dưới sàn, qua đúng Command của người chơi. Mắt xoay cùng tốc độ thân người. Sai số nhắm cộng thêm tốc độ ruồi nhân 0,04 giây; tay càng run thì càng tránh xa đầu mình. Trong cơn cuồng nộ, AI người nghỉ giữa hai đòn bằng nửa bình thường, như thời gian lấy đà. Bảng độ khó giữ nguyên.
- Trò nghịch xếp lại theo 250 trận bot 5 phút ở Thường: “đậu nhiều chỗ” cần 3 chỗ thay vì 4; “đập hụt tối đa” còn 3 lần thay vì 6; “không vỡ đồ” và “không cuồng nộ” xuống hạng vừa; “tóm sống” và “đập sượt sát” lên hạng khó.

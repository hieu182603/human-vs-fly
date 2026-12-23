# Phase 0: biên bản tiến độ

Bản chơi thử đầu tiên: phòng ngủ dựng bằng khối xám, ruồi bay, tay đập và bộ test phán định. Ruồi, người và hiệu ứng là khối tạm; chủ dự án sẽ dựng bản thật trong Blender sau (quyết định ngày 20/12/2026).

## Đã làm và có test

| Mục spec          | Đã làm                                                                                                      | Test chứng minh                                                                                                   |
| ----------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| MVP-FLY-01        | Semi-implicit Euler 480 Hz, quán tính, lực cản, giới hạn gia tốc, tốc độ, quay; hỗ trợ bay tự giữ lơ lửng   | 10.000 tick ngẫu nhiên không vượt 2,5 m/s và 20 m/s², không lần nào vào trong bề mặt (`flight.test.ts`)           |
| MVP-FLY-03        | Đậu trên mọi bề mặt đậu được (tường, trần), bò 3 cm/s không rời bề mặt, cất cánh 30 ms                      | Đậu 100% ở 0,3 m/s, 0% ở 1 m/s trên tủ, 2 tường, trần (200 ca mỗi tốc độ)                                         |
| MVP-HAND-01, 02   | Tay 19 capsule, nhắm trong tầm với 1,0 m, chờ cách bề mặt 18 cm, đập úp lòng bàn tay, 3 đến 12 m/s theo lực | Tốc độ đỉnh tăng theo lực, ngón xoè theo lực, 1.000 cú đập tới 15 m/s không capsule nào vào bàn (`hands.test.ts`) |
| MVP-HIT-01        | Chết khi bị kẹp giữa tay và bề mặt cứng, tốc độ vào bề mặt trên 2,5 m/s                                     | 500/500 ca lòng bàn tay áp ruồi trên tủ đầu giường ở 3 m/s đều chết (`hit-harness.test.ts`)                       |
| MVP-HIT-02        | Bề mặt mềm và giữa không trung chỉ làm choáng                                                               | 0/500 chết trên chăn, 0/500 chết giữa không trung                                                                 |
| MVP-HIT-05        | Khe ngón rộng hơn 9 mm thì ruồi sống, đọc cùng tham số với data                                             | 500 ca, khớp luật cả hai chiều                                                                                    |
| MVP-HIT-07        | Sự kiện Near Miss khi cú đập trượt sát dưới 8 mm (chưa kiểm bằng bộ clip gắn nhãn, Gate 1)                  | Chỉ có code, chưa có test riêng                                                                                   |
| MVP-TECH-01 khung | Mọi state của tay và ruồi nằm trong hash; trận kịch bản có hash chuẩn                                       | Node: 2 lần chạy 2 phút giống từng tick; Playwright: hash trong Chromium = hash chuẩn của Node                    |
| MVP-CTRL-01       | Bàn phím và chuột cho vai ruồi và vai người                                                                 | Test từng phím ra đúng Command (`input.test.ts`)                                                                  |
| MVP-MAP-07        | Script kiểm license asset chạy trong CI (`pnpm assets:check`)                                               | `licenses.test.ts`                                                                                                |

## Gate 0

| Hạng mục     | Tiêu chí                                                                     | Trạng thái                                                                    |
| ------------ | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Tunneling    | 0 lần xuyên qua trong 10.000 cú đập ngẫu nhiên, tay tới 15 m/s, input 30 fps | Đạt trên CI: so với mẫu tham chiếu lấy dày 0,1 mm, 0 lần hệ thống bỏ sót chạm |
| Cảm giác bay | 3/3 người thử đậu được lên tường và trần trong 2 phút đầu                    | Chưa đo: cần playtest người thật trên bản chơi thử                            |
| Pipeline     | Build sạch và test xanh trên CI sau mỗi commit                               | Đạt trên `develop`; `main` chưa cập nhật vì chờ chủ dự án                     |

## Chưa làm trong Phase 0

- So hiệu năng WebGPU và WebGL 2 trên laptop mục tiêu để chọn backend mặc định: cần máy thật. Bản chơi thử hiện ms/frame và p99 ở góc trái; mở thêm `?backend=webgl2` để đo đường WebGL 2.
- Pipeline asset Blender → glTF → KTX2: phần Blender để sau theo quyết định của chủ dự án; bước tối ưu glTF và kiểm license đã có.
- Vỗ hai tay, chộp, xua tay, Hand Pain, tự tát, luồng khí: M2 theo lộ trình.
- AI người và AI ruồi: M3. Trong bản chơi thử vai còn lại đứng yên.

## Con số khởi đầu mới (chỉnh ở Gate 0)

Tay chờ cách bề mặt nhắm 18 cm; gia tốc cú đập 1.200 m/s²; đi quá điểm nhắm 8 cm nếu không chạm gì; giữ tay trên bề mặt 0,12 s; choáng 1,5 s khi bị hất giữa không trung và 2 s trên bề mặt mềm; ruồi tính là bị kẹp khi bề mặt cách dưới 2 mm; tốc độ bay thường 1,5 m/s; lực bật khi cất cánh 0,5 m/s; người ngồi ở mép giường cạnh tủ đầu giường bên phải.

## Chạy thử

```bash
pnpm install
pnpm dev
```

Mở địa chỉ Vite in ra, chọn vai. Phím ở màn hình đầu.

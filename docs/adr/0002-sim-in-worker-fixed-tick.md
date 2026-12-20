# ADR 0002: Sim trong Web Worker, fixed tick 120/480/20 Hz

- Trạng thái: Chấp nhận, 20/12/2026

## Bối cảnh

Tay đập tới 15 m/s và ruồi bán kính 4 mm: nếu phán định theo frame render, tay sẽ xuyên qua ruồi ở 30 fps. Main thread lại phải dành cho render, input và âm thanh.

## Quyết định

- `@hvf/sim` chạy trong một Web Worker, tick cố định 120 Hz; `hands`, `flight`, `hit` chạy 4 substep (480 Hz); AI 20 Hz.
- Worker sở hữu đồng hồ (`FixedStepper`), system chỉ thấy số tick. Tối đa 8 tick mỗi lần bù để tab bị treo không kéo theo vòng lặp chết.
- Main ↔ worker bằng `postMessage` với buffer transferable. Không dùng `SharedArrayBuffer` (cần COOP/COEP, khó nhúng iframe).

## Hệ quả

Không tunneling ở bất kỳ frame rate nào. Render nội suy giữa hai snapshot, trễ hình thêm tối đa 1 tick (8,3 ms). `Simulation` không phụ thuộc worker nên có thể chạy trên main thread cho máy yếu.

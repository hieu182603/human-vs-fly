# ADR 0008: Tay, ruồi và luật trúng chạy xen kẽ trong từng substep

- Trạng thái: Chấp nhận, chủ dự án duyệt 24/12/2026. Bổ sung cho ADR 0002, không đổi `SYSTEM_PHASES`

## Bối cảnh

ADR 0002 cho `hands`, `flight`, `hit` chạy 4 substep mỗi tick, và spec (MVP-HIT) ghi tay là chuỗi capsule quét giữa hai substep 480 Hz. Từ commit đầu, `Simulation.step()` lại chạy đủ 4 substep của tay, rồi 4 substep của ruồi, rồi mới tới 4 substep của luật trúng.

Hậu quả đo được trong trận thật (4 seed, mức Khó):

- Luật trúng chỉ thấy đoạn cuối của tay trong mỗi tick: 13% đến 25% quãng đường của một cú đập.
- Cú bấm bóp hoặc ném chỉ tồn tại trong một substep, nên luật trúng không thấy lần nào (0 trên 9). Bắt được ruồi rồi thì không giết và không ném được, với cả người chơi lẫn AI.

Test cũ không phát hiện vì chúng tự ghép ba hệ theo từng substep, không đi qua `Simulation`.

## Quyết định

Trong một tick, với mỗi substep từ 0 đến 3: chạy `hands`, rồi `flight`, rồi `hit`. Thứ tự các phase, tần số và mọi luật trúng giữ nguyên.

## Hệ quả

- Luật trúng thấy 100% quãng vung và 100% cú bấm (đo lại trên cùng 4 seed).
- Hành vi trận thay đổi nên hash vàng đổi từ `1157823049` sang `2294449343`. Bản ghi replay cũ không phát lại đúng.
- `packages/sim/src/substeps.test.ts` chạy qua `Simulation` thật: thứ tự gọi, quãng quét không có khoảng hở, bóp giết và ném làm choáng. Cả ba trượt với vòng lặp cũ.

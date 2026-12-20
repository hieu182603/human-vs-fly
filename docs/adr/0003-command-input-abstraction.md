# ADR 0003: Command là cửa vào duy nhất

- Trạng thái: Chấp nhận, 20/12/2026

## Quyết định

Mọi nguồn điều khiển (chuột + Pointer Lock, bàn phím, Gamepad API, cảm ứng, AI, replay, mạng) tạo cùng một `Command` 16 × Int16 = 32 byte (`@hvf/core/command.ts`). Toạ độ lượng tử 1 mm, lực và hướng lượng tử 1/32767. Agent giữ Command cuối cùng tới khi có cái mới.

## Hệ quả

- AI không làm được điều người chơi không làm được.
- Replay và mạng thấy đúng từng bit Command mà trận gốc thấy (encode → decode → encode cho kết quả giống hệt, có test).
- Gói tin multiplayer nhỏ và cố định.

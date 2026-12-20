# ADR 0004: Deterministic

- Trạng thái: Chấp nhận, 20/12/2026

## Bối cảnh

Replay, Kill Cam, test 10.000 cú đập và multiplayer đều cần cùng chuỗi Command cho cùng state hash trên Node, Chrome, Firefox, Safari và server.

## Quyết định

1. Cộng, trừ, nhân, chia, `Math.sqrt` theo IEEE 754 nên an toàn. `Math.sin/cos/tan/atan2/exp/log/pow/hypot/...` không được đảm bảo giống nhau giữa engine: sim dùng `dsin/dcos` của `@hvf/core` (sai số dưới 1e-8, có test). ESLint chặn các hàm kia trong package sim.
2. Không `Math.random`, `Date.now`, `new Date`, `performance` trong sim: dùng `SeededRng` (sfc32) và số tick.
3. Rapier: dùng **`@dimforge/rapier3d-deterministic-compat`**. README của package `@dimforge/rapier3d-compat` ghi rõ bản thường "không đảm bảo deterministic giữa các nền tảng (chỉ deterministic trên cùng máy)", còn bản `-deterministic` "đảm bảo deterministic giữa các nền tảng", chậm hơn một chút. Đây là điểm sửa so với TDD (TDD dựa trên trang docs chung của Rapier). Bản `-compat` nhúng WASM dạng base64 nên không cần plugin Vite cho WASM.
4. State hash FNV-1a 32-bit trên bit IEEE 754 của mọi giá trị trong World State và snapshot Rapier.

## Hệ quả

Test `packages/sim` chạy cùng seed và Command 1.200 tick hai lần, hash giống nhau ở mọi tick. Gate 1 mở rộng thành 10 phút, 20 lần, trên Node, Chrome và Firefox.

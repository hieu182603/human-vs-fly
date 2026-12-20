# ADR 0007: Ranh giới module được kiểm bằng máy

- Trạng thái: Chấp nhận, 20/12/2026

## Quyết định

Hai lớp kiểm, cả hai chạy trên CI:

1. `tools/stack-guard` kiểm cạnh trong `package.json` theo `tech-stack.json` → `layers` (ví dụ `@hvf/core` không phụ thuộc gì, AI chỉ phụ thuộc `core` và `perception`).
2. ESLint (`eslint.config.js`) kiểm câu lệnh import và global:
   - Package sim (`core, maps, flight, hands, hit, props, perception, ai-human, ai-fly, replay, sim, net`) không import `three`, `react`, `@hvf/render|audio|cinematic|input|web`; không dùng `window`, `document`, `navigator`, `performance`, `requestAnimationFrame`, `localStorage`.
   - Package AI không import `@hvf/flight|hands|hit|props|sim|replay|net` (AI chỉ biết đối thủ qua Perception, TDD 3.7).
   - `tsconfig` của package sim chỉ có lib `ES2023`, không có DOM, nên dùng API trình duyệt là lỗi typecheck.

## Hệ quả

Vi phạm bị chặn trước khi merge, kể cả khi do AI coding agent viết.

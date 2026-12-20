# ADR 0001: Web stack TypeScript, Vite, three.js

- Trạng thái: Chấp nhận, 20/12/2026 (giờ Việt Nam)
- Người quyết định: chủ dự án

## Bối cảnh

Game phải chơi ngay trên trình duyệt, cả desktop và điện thoại, phát hành trên web riêng hoặc itch.io. Phương án Unreal Engine 5.9 bị thay vì không chạy trên trình duyệt.

## Quyết định

TypeScript strict, Vite, pnpm workspace; three.js `WebGPURenderer` (tự lùi về WebGL 2); Rapier WASM cho đồ vật; sim tay và ruồi tự viết; Web Audio; glTF + KTX2 + Meshopt; Colyseus trên Node cho multiplayer sau này.

## Hệ quả

Toàn bộ là TypeScript, cùng một sim core chạy trong trình duyệt, test Node và server. Phải tự dựng tooling (inspector, editor) nhiều hơn Babylon.js. WebGPU của three.js còn Experimental, nên phải đo cả hai backend ở Phase 0 (`?backend=webgl2`).

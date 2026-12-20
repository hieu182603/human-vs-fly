# Tech stack đã khoá

Kiểm tra lần cuối: 19/12/2026, từ npm registry, nodejs.org và repo GitHub chính thức của từng Action.
Bản máy đọc: [`tech-stack.json`](../tech-stack.json). CI chạy `pnpm stack:check` và fail khi có thứ không nằm ở đây.

**Luật:** không thêm, bỏ hay đổi phiên bản bất kỳ thứ gì dưới đây khi chưa có sự đồng ý của chủ dự án. Quy trình ở [ADR 0005](adr/0005-locked-stack.md).

## Runtime

| Thành phần | Phiên bản | Ghi chú                                     |
| ---------- | --------- | ------------------------------------------- |
| Node.js    | 26.15.1   | LTS mới nhất (Lithium). `.nvmrc`, `engines` |
| pnpm       | 12.30.1   | `packageManager`                            |

## Package npm đang dùng (installed)

| Package                                 | Phiên bản | Dùng ở                | Để làm gì                                                                                                |
| --------------------------------------- | --------- | --------------------- | -------------------------------------------------------------------------------------------------------- |
| typescript                              | 6.0.3     | root                  | Ngôn ngữ, strict. Không dùng 7.x vì typescript-eslint chưa hỗ trợ ([ADR 0006](adr/0006-typescript-6.md)) |
| vite                                    | 8.4.4     | @hvf/web              | Dev server, build, bundle Web Worker                                                                     |
| three                                   | 0.187.0   | @hvf/render, @hvf/web | Render 3D: WebGPURenderer, lùi về WebGL 2; loader glTF, KTX2, Meshopt có sẵn                             |
| @types/three                            | 0.187.0   | @hvf/render, @hvf/web | Kiểu cho three.js                                                                                        |
| @dimforge/rapier3d-deterministic-compat | 0.21.0    | @hvf/props            | Vật lý đồ vật, bản deterministic giữa nền tảng ([ADR 0004](adr/0004-determinism.md))                     |
| @gltf-transform/core                    | 4.5.1     | @hvf/asset-pipeline   | Đọc, ghi glTF                                                                                            |
| @gltf-transform/functions               | 4.5.1     | @hvf/asset-pipeline   | dedup, prune, weld, meshopt                                                                              |
| @gltf-transform/extensions              | 4.5.1     | @hvf/asset-pipeline   | Extension glTF (Meshopt, KTX2)                                                                           |
| meshoptimizer                           | 1.3.0     | @hvf/asset-pipeline   | Bộ nén Meshopt                                                                                           |
| vitest                                  | 5.1.2     | root                  | Unit test, test sim headless trong Node                                                                  |
| @playwright/test                        | 1.66.1    | @hvf/web              | Smoke test, đo frame time trên Chromium thật                                                             |
| eslint                                  | 10.17.0   | root                  | Lint và ranh giới module                                                                                 |
| @eslint/js                              | 10.0.1    | root                  | Bộ luật cơ bản của ESLint                                                                                |
| typescript-eslint                       | 8.76.0    | root                  | Luật TypeScript cho ESLint                                                                               |
| prettier                                | 3.10.3    | root                  | Định dạng code                                                                                           |
| @types/node                             | 26.6.12   | root                  | Kiểu cho tool, test, config chạy trên Node                                                               |

## Package npm đã duyệt, cài khi tới mốc (planned)

| Package              | Phiên bản | Dùng ở      | Khi nào                                                           |
| -------------------- | --------- | ----------- | ----------------------------------------------------------------- |
| react                | 19.3.1    | @hvf/web    | Menu và HUD lớp DOM (TDD 3.1), M1                                 |
| react-dom            | 19.3.1    | @hvf/web    | M1                                                                |
| @types/react         | 19.3.4    | @hvf/web    | M1                                                                |
| @types/react-dom     | 19.3.0    | @hvf/web    | M1                                                                |
| @vitejs/plugin-react | 6.3.1     | @hvf/web    | M1                                                                |
| colyseus             | 0.18.12   | @hvf/server | Server multiplayer, Phase 5. Kiểm lại phiên bản trước khi bắt đầu |
| @colyseus/sdk        | 0.18.10   | @hvf/net    | Client multiplayer, Phase 5                                       |

## GitHub Actions (ghim theo commit SHA)

| Action                  | Tag    | SHA                                      |
| ----------------------- | ------ | ---------------------------------------- |
| actions/checkout        | v7.0.1 | 3d3c42e5aac5ba805825da76410c181273ba90b1 |
| actions/setup-node      | v7.2.0 | 8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce |
| pnpm/action-setup       | v6.1.1 | 73e46992e05b19abd31f2f3c20e0e7370d762115 |
| actions/upload-artifact | v7.0.2 | cf430e030ddbb5b0abf93d22962f4752f3646cd9 |

## Công cụ ngoài npm

| Công cụ                 | Phiên bản                    | Để làm gì                                            |
| ----------------------- | ---------------------------- | ---------------------------------------------------- |
| Git LFS                 | 3.8.1                        | File nguồn Blender và ảnh gốc                        |
| KTX-Software (`toktx`)  | 4.4.2                        | Nén texture KTX2 (Basis)                             |
| Blender                 | 5.3.1                        | Ruồi, chi tiết tay, biểu cảm mặt, đồ vỡ; export glTF |
| Chromium cho Playwright | theo @playwright/test 1.66.1 | Smoke test                                           |

## API trình duyệt dùng trực tiếp (không cài gì)

WebGPU và WebGL 2 (qua three.js), Web Workers + postMessage transferable, Web Audio (PannerNode HRTF), Pointer Lock, Pointer Events, Gamepad API, IndexedDB (Alpha).

## Chưa chọn, cần chủ dự án quyết định

- Hosting và bản preview mỗi PR (TDD 3.11 nêu Cloudflare Pages hoặc Vercel): cần tài khoản.
- Ghi lỗi và crash cho demo công khai (Gate 4 cần tỉ lệ crash): quyết định ở Phase 3.

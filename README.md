# Human vs Fly Simulator

Game 3D chơi ngay trên trình duyệt: người tay không đập ruồi, hoặc làm ruồi né người. Người chơi chọn một vai, AI điều khiển vai còn lại.

Trạng thái: **Phase 0, khung repo.** Chưa có gameplay; có sim core deterministic chạy trong Web Worker, renderer three.js vẽ phòng gray box, CI đầy đủ.

## Chạy

```bash
nvm use            # Node 26.15.1
npm i -g pnpm@12.30.1
pnpm install
pnpm dev           # http://localhost:5173  (?backend=webgl2 để ép WebGL 2)
pnpm verify        # stack check, format, lint, typecheck, test, build, bundle size
pnpm test:e2e      # Playwright, cần: pnpm --filter @hvf/web exec playwright install chromium
```

## Tài liệu

- Kế hoạch: [GDD, TDD và lộ trình](https://claude.ai/artifact/NAGt1BReZ4idJNKxc5PhSn)
- [Spec MVP: bản hoàn chỉnh với phòng ngủ](docs/mvp-spec.md) (bản web: [Claude Doc](https://claude.ai/artifact/FDQMqpR5Hfe9dgotpATTWp))
- [Kiến trúc hệ thống](docs/architecture.md)
- [Tech stack đã khoá](docs/TECH_STACK.md) và [luật thêm mới](docs/adr/0005-locked-stack.md)
- [Luật cho AI coding agent](AGENTS.md)
- [Quy trình nhánh và đóng góp](CONTRIBUTING.md)
- [License asset](assets/LICENSES.md)
- Code: Apache License 2.0 ([LICENSE](LICENSE))

## Cấu trúc

```
apps/web            App Vite: renderer trên main thread, sim trong Web Worker
packages/core       Tick, Command, World State, RNG, hash, toán deterministic
packages/sim        Ráp các system, chạy được ở worker, Node và server
packages/{flight,hands,hit,props,perception,ai-human,ai-fly,replay,maps,net}
packages/{input,render,audio,cinematic}   chỉ chạy trên main thread
tools/stack-guard   Kiểm danh sách công nghệ khoá
tools/bundle-budget Kiểm dung lượng tải ban đầu (< 20 MB)
tools/asset-pipeline glTF → Meshopt (KTX2 qua toktx)
```

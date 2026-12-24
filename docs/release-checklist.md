# Checklist phát hành và đo thật (M7)

Dành cho chủ dự án. Phần máy tự làm được đã có công cụ trong `tools/sim-bench`; phần còn lại cần người và máy thật. Đánh dấu và ghi số vào biên bản, không điền số khi chưa đo.

## 1. Máy tự kiểm (chạy trước mỗi bản phát hành)

| Lệnh                                                                                                        | Chứng minh                                                                                                  |
| ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `pnpm verify`                                                                                               | stack, format, lint, typecheck, test, build, bundle dưới 20 MB                                              |
| `node tools/sim-bench/src/release-cli.ts apps/web/dist`                                                     | MVP-REL-01 phần tĩnh: index.html, title, description, ảnh chia sẻ, đường dẫn tương đối, không cần COOP/COEP |
| `node tools/sim-bench/src/cli.ts determinism --matches 20 --duration 600`                                   | MVP-TECH-01/03: cùng seed 20 lần ra đúng một hash 10 phút                                                   |
| `node --expose-gc tools/sim-bench/src/cli.ts stability --matches 100 --duration 60`                         | MVP-TECH-03: 100 trận liên tiếp, 0 crash, 0 lỗi console                                                     |
| `node tools/sim-bench/src/cli.ts perf --matches 10 --duration 180`                                          | Chi phí mỗi tick của sim trên Node (không thay cho đo máy thật)                                             |
| `node tools/sim-bench/src/cli.ts balance --difficulty all --matches 200 --player human` (và `--player fly`) | MVP-MATCH-04: bot đại diện người chơi ở từng vai thắng Dễ > Thường > Khó, khoảng tin cậy 95%                |

## 2. Cần người và máy thật (chưa làm)

- [ ] MVP-PERF-01: laptop mục tiêu, trung bình 60 fps, p99 dưới 20 ms trong 5 phút, WebGPU và WebGL 2, 3 trạng thái đèn, có cinematic. Ghi: máy, trình duyệt, fps, p99.
- [ ] MVP-PERF-02: một Android và một iPhone tầm trung, preset Mobile, 30 fps, p99 dưới 40 ms trong 5 phút.
- [ ] MVP-PERF-03: mở link tới lúc điều khiển được dưới 20 giây ở 20 Mbps (Playwright mạng giả lập trên CI, hoặc DevTools throttling).
- [ ] MVP-TECH-03: JS heap sau 10 trận liên tiếp trong trình duyệt tăng dưới 10% (Playwright trên CI, `--expose-gc` không có trong trình duyệt nên đo bằng `performance.memory` hoặc CDP).
- [ ] MVP-REL-01: chơi đủ một trận trên web riêng và trong khung nhúng itch.io, trên Chrome và trên điện thoại; hai nơi cùng số phiên bản và cùng state hash cho cùng chuỗi Command.
- [ ] MVP-REL-01: chọn hosting và tên miền cho web riêng (luật stack khoá: cần chủ dự án đồng ý trước khi thêm).
- [ ] MVP-MATCH-04: playtest người thật, chỉnh số độ khó; bot chỉ là cận dưới, không thay người chơi.
- [ ] Gate 1: biên bản playtest, link CI, biên bản đo máy thật.

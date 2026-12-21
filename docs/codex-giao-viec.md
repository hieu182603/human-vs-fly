# Prompt giao việc cho Codex: phần còn thiếu của M1–M7

Dán toàn bộ khối dưới đây cho Codex.

---

Bạn làm việc trong repo `human-vs-fly` (game web TypeScript, pnpm monorepo), nhánh `develop`.

## Đọc trước khi sửa

1. `AGENTS.md`: luật bắt buộc. Đặc biệt:
   - Không thêm, bỏ hay nâng phiên bản dependency/tool ngoài `tech-stack.json`. Cần thì dừng lại và hỏi.
   - Các package sim (`core, maps, flight, hands, hit, props, perception, ai-human, ai-fly, replay, sim, net`) phải thuần: không three.js, DOM, input; không `Math.random`, `Date.now`, `performance`, `Math.sin/cos`. Dùng dmath và `SeededRng` của `@hvf/core`.
   - `ai-human` và `ai-fly` chỉ import `@hvf/core` và `@hvf/perception`, đọc `PerceptionSnapshot`, ghi `Command`.
   - Mọi thay đổi đi qua `Command`. Không đổi `SYSTEM_PHASES`.
   - Không có tính năng giả. Chỉ đánh dấu xong khi có test chứng minh.
   - Chỉ dùng nhánh `develop`. Không tạo nhánh mới, không push, không mở PR.
2. `docs/architecture.md`, `docs/TECH_STACK.md`, `docs/adr/`.
3. `docs/mvp-spec.md` (tiêu chí chấp nhận của từng mã MVP-…) và `docs/phase-1.md` (biên bản tiến độ; các mục "Chưa làm trong M…" là danh sách việc).

## Việc cần làm (theo thứ tự ưu tiên)

Mỗi việc làm xong phải có test và cập nhật mục tương ứng trong `docs/phase-1.md` (viết bằng tiếng Việt). Mã, tên biến và commit message viết bằng tiếng Anh.

### A. Hoàn thiện M3 (AI và map): việc quan trọng nhất, nhiều việc khác đang chờ

1. Mô hình cảm xúc của người (`packages/ai-human/src/emotion.ts`) phát `AnnoyanceChanged` và `RageEntered` từ trận thật, không bơm tay. Tự tát thì Annoyance +10.
2. AI người hạ được ruồi: bóp khi từ Bực mình trở lên, ném khi thấp hơn (MVP-HAND-04). Áp dụng hệ số x1,5 cho thời gian vung và nhiễu ngắm khi Rage (dữ liệu đã có ở M6).
3. Perception đọc độ sáng theo vùng khi đèn ngủ vỡ hoặc đèn tắt (MVP-MAP-06).
4. Cốc đổ thành vũng nước ngọt trên sàn, ruồi ăn được (MVP-MAP-05).
5. Chuyển chất liệu bề mặt từ `SURFACE_MATERIALS` trong `@hvf/audio` sang trường `material` của `Surface` trong `@hvf/maps`.
6. Nối mức cảm xúc vào pose để `AudioEngine.setVoiceState` phân biệt bực mình và tức giận.
7. Thêm thanh đói của ruồi vào sim; HUD ruồi hiện thanh đói thay cho số bữa ăn.

Nghiệm thu A: `node tools/sim-bench/src/cli.ts balance --difficulty all --matches 50 --duration 180` cho người thắng hơn 0 ở cả 3 độ khó. Ghi số vào `docs/phase-1.md`. Hash vàng thay đổi thì ghi rõ lý do.

### B. Phần còn thiếu của M4–M6

1. Trình phát cinematic Rage và clip Epic Fail (MVP-CINE-03, 04): dựng góc máy theo `SHOT_TEMPLATES`. `playCinematic` trong `main.ts` không được trả về ngay nữa.
2. Gộp ngân sách 10% thời lượng trận làm một: hiện worker (Kill Cam, Near Miss) và trang (Rage, Epic Fail) đang tính riêng.
3. Âm lượng nhạc và âm môi trường trong Settings phải có tác dụng: bộ âm thanh đọc `settingsListeners`.
4. Chuyển chuỗi tiếng Việt viết cứng trong `apps/web/src/touch-ui.ts` vào bảng chuỗi l10n.
5. Áp `maxDynamicProps` của preset Mobile (5 vật Rapier) vào sim. Thêm công tắc trong renderer để preset Mobile tắt bóng và hậu kỳ.
6. Thêm mục chọn preset đồ hoạ vào menu Settings.
7. Test chạy cả trận bằng Command cảm ứng giả lập, cho ra cùng state hash với Command desktop tương đương.

### C. Phần làm được của M7

1. Thêm meta description và og:image vào `apps/web/index.html` để `tools/sim-bench/src/release-cli.ts` chạy qua.
2. Viết Playwright spec cho Kill Cam, âm thanh và cảm ứng (trên máy này không chạy được; ghi rõ là chỉ chạy trên CI).
3. Sau khi xong A, chạy `balance` 200 trận mỗi độ khó, rồi chỉnh số độ khó vào dải 40–60% ở mức Thường, Dễ ≥ Thường ≥ Khó. Ghi số trước và sau.

## Không được làm (để chủ dự án quyết)

- Thêm React, font, nhạc, hay package mới; tạo `package.json` cho `tools/sim-bench`; thêm bước CI.
- Ghi license cho `assets/*.glb`.
- Đo trên máy thật, playtest, chọn hosting.
  Gặp những việc này thì ghi vào `docs/phase-1.md` mục "cần chủ dự án" rồi đi tiếp.

## Cách làm và báo cáo

- Làm từng việc nhỏ. Sau mỗi việc chạy `pnpm verify`. Không để test đỏ.
- Commit trên `develop`, mỗi việc một commit, message bằng tiếng Anh. Không push.
- Cuối cùng báo cáo: việc đã xong (kèm tên test), việc chưa xong và lý do, các con số balance và perf.

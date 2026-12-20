# ADR 0005: Khoá tech stack và luật thêm mới

- Trạng thái: Chấp nhận, 20/12/2026
- Yêu cầu của chủ dự án: "cố định công nghệ luôn để trong quá trình làm không tự thêm công nghệ linh tinh"

## Quyết định

- `tech-stack.json` là danh sách khoá duy nhất: runtime (Node, pnpm), từng package npm với phiên bản chính xác và package nào được dùng, từng GitHub Action ghim theo commit SHA, luật cạnh giữa các package nội bộ.
- `docs/TECH_STACK.md` là bản đọc cho người; stack guard kiểm tra hai file khớp nhau.
- `pnpm stack:check` (bước đầu tiên của CI) fail khi: có dependency ngoài danh sách; phiên bản không ghim chính xác (`^`, `~`); package dùng ở nơi không được phép; Action không ghim SHA; Node trong `.nvmrc` khác bản khoá.
- Thư viện có trạng thái `planned` (React, Colyseus) đã được duyệt phiên bản nhưng chỉ cài khi tới mốc của nó.

## Luật thêm hoặc đổi công nghệ

1. Mở issue hoặc ghi chú nêu: cần gì, vì sao code hiện có hoặc thư viện đã khoá không làm được, kích thước tải thêm, license.
2. **Chờ chủ dự án đồng ý.** AI agent không được tự thêm, kể cả khi CI cho phép tạm.
3. Cập nhật `tech-stack.json`, `docs/TECH_STACK.md` và một ADR mới trong cùng PR.
4. Nâng phiên bản của thư viện đã khoá cũng theo luật này (trừ bản vá bảo mật khẩn cấp, vẫn phải báo lại).

## Hệ quả

Dependency bắc cầu (transitive) không bị kiểm từng cái; `pnpm-lock.yaml` ghim chúng và CI cài bằng `--frozen-lockfile`.

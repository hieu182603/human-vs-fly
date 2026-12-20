# ADR 0006: TypeScript 6.0.3 thay vì 7.x

- Trạng thái: Chấp nhận, 20/12/2026

## Bối cảnh

Ngày 19/12/2026, bản mới nhất trên npm là TypeScript 7.1.2. `typescript-eslint` 8.76.0 (mới nhất) khai báo peer `typescript >=4.8.4 <6.1.0`.

## Quyết định

Ghim TypeScript 6.0.3, bản mới nhất mà typescript-eslint hỗ trợ. Xem lại khi typescript-eslint hỗ trợ 7.x.

## Hệ quả

Lint có kiểm theo kiểu và chặn import sai vẫn chạy. Mất tốc độ typecheck của TS 7 (bản native), chấp nhận được ở quy mô hiện tại.

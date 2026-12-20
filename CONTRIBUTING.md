# Quy trình làm việc

## Nhánh: chỉ có `main` và `develop`

Luật của chủ dự án (20/12/2026): repo chỉ có hai nhánh.

| Nhánh     | Dùng để                                            | Ai cập nhật                                 |
| --------- | -------------------------------------------------- | ------------------------------------------- |
| `develop` | Mọi thay đổi hằng ngày được commit và push vào đây | Người làm và AI coding agent                |
| `main`    | Bản ổn định, khớp với bản đang chơi được           | Chỉ merge từ `develop` khi chủ dự án đồng ý |

- **Không tạo thêm nhánh nào**, kể cả nhánh tạm, nhánh tính năng, nhánh `claude/...` hay nhánh do công cụ tự đặt.
- Đưa `develop` lên `main` bằng một pull request từ `develop` vào `main`, hoặc merge trực tiếp khi chủ dự án yêu cầu.
- CI chạy trên mọi push vào `main` và `develop` và trên pull request vào `main`.

## Trước khi push

```bash
pnpm verify      # stack check, format, lint, typecheck, test, build, bundle size
pnpm test:e2e    # Playwright smoke test
```

## Công nghệ

Không thêm, bỏ hay nâng phiên bản bất kỳ thư viện, công cụ hay GitHub Action nào ngoài [`tech-stack.json`](tech-stack.json) khi chưa có sự đồng ý của chủ dự án ([ADR 0005](docs/adr/0005-locked-stack.md)).

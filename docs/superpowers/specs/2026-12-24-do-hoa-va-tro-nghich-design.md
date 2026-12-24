# Thiết kế: phòng ánh trăng, trò nghịch và combo

Ngày 24/12/2026. Chủ dự án đã chọn hướng: phòng ánh trăng nhưng giữ neon (D-08), trò nghịch và combo (D-09).

## Vì sao

Menu trông như phim hoạt hình, còn trong trận thì ánh sáng phẳng, ruồi chìm vào nền. Trận 5 phút chỉ có một mục tiêu, né sát tay chỉ hiện một dòng chữ. Mục tiêu: hình trong trận gần với `assets/source/ui/concepts/moon/match.png`, và lúc nào người chơi cũng có việc vui để thử.

## Không làm

- Không đổi luật thắng thua, bản đồ va chạm, thứ tự hệ thống, AI, độ khó hay phụ thuộc (ADR 0005). Hiệu ứng chỉ dùng phần có sẵn trong three.js 0.187.
- Không mở khoá nội dung, không gửi dữ liệu ra ngoài.

## Các cách đã cân nhắc

- **Trò nghịch + combo (đã chọn):** thêm mục tiêu ngắn và lý do chơi lại, chỉ cộng điểm nên không làm lệch cân bằng.
- Nâng cấp trong trận: sâu hơn nhưng phải cân bằng lại toàn bộ AI.
- Chỉ tăng độ đã tay: nhanh nhất nhưng ít lý do chơi lại.

## Đồ hoạ

- Ánh trăng đi qua cửa sổ, in bóng khung cửa xuống giường và sàn. Đèn ngủ và đèn trần vẫn là 3 trạng thái của MVP-MAP-02.
- Chăn xanh đêm có sao vàng, một gối trăng và một gối sao. Neon tím giữ làm điểm nhấn. Mọi thay đổi nằm trong khối va chạm cũ.
- Người và ruồi có viền sáng để tách khỏi nền, kể cả khi tối. Ruồi cát tàng hình thì không có viền và không có vệt bay.
- Hậu kỳ: quầng sáng, bóng khe, chỉnh màu, tối góc, vệt tốc độ. Mức Cao có đủ; Trung bình bỏ bóng khe; Thấp và Mobile không có hậu kỳ. Máy chậm tự hạ mức khi đang để Tự động.
- Giảm chuyển động tắt vệt tốc độ, rung và phóng máy.

## Trò nghịch

- Mỗi trận chọn 3 trò cho mỗi vai từ seed: một dễ, một vừa, một khó. Cùng seed cho cùng trò. Mỗi trò xong là 1 sao và 150 điểm.
- Mức khó đặt theo số đo 44 trận máy đấu máy. Né sát tay chỉ xảy ra ở 23% trận nên cần 1 lần, không phải 3 lần như bản nháp. (Đã đặt lại theo 250 trận sau khi sửa sim, xem `docs/phase-1.md`.)
- Tiến độ chỉ tính từ sự kiện mô phỏng. AI không đọc trò nghịch.
- Sổ trò nghịch lưu các trò đã từng làm được, để người chơi muốn sưu tập đủ.

## Combo

- Hành động của vai mình cộng điểm gốc và nối chuỗi. Mỗi 2 hành động tăng một bậc, tối đa x5. Điểm thưởng = điểm gốc x bậc.
- Chuỗi tắt sau 8 giây không làm gì. Đồng hồ chuỗi ngừng khi trận ngừng.
- Lặp lại cùng một hành động trong 2 giây không được tính, để không thể spam.
- Bị bắt hoặc bị choáng làm ruồi mất chuỗi. Tự tát, đau tay hoặc làm vỡ đồ làm người mất chuỗi.

## Kiểm chứng

- Vitest: chọn trò theo seed, từng trò, combo tăng và tắt, tổng điểm khớp, hash vàng không đổi, save cũ vẫn đọc được.
- Trình duyệt: chụp cùng seed trước và sau, đo thời gian khung hình ở cả WebGPU và WebGL 2.
- `pnpm verify` và e2e.

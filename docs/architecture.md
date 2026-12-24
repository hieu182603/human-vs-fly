# Kiến trúc hệ thống: Human vs Fly Simulator

Tài liệu nguồn: [GDD, TDD và lộ trình](https://claude.ai/artifact/NAGt1BReZ4idJNKxc5PhSn) (mục 3 TDD). File này là bản kỹ thuật đi kèm code; khi hai bên lệch nhau, sửa cả hai trong cùng một PR.

## 1. Nguyên tắc gốc

1. **Một simulation core, chạy mọi nơi.** `@hvf/sim` là TypeScript thuần, không DOM, không three.js, không đọc đồng hồ. Cùng một code chạy trong Web Worker của trình duyệt, trong test Node trên CI và trên server multiplayer sau này.
2. **Fixed tick.** Sim chạy 120 Hz; tay, ruồi và phán định trúng chạy 4 substep mỗi tick (480 Hz); AI nghĩ 20 Hz (mỗi 6 tick). Render nội suy giữa hai snapshot nên màn hình 60 Hz hay 144 Hz đều mượt mà sim không đổi.
3. **Command là cửa duy nhất.** Bàn phím, chuột, gamepad, cảm ứng, AI, replay và mạng đều tạo cùng một Command 32 byte đã lượng tử hoá. Nhân vật không biết ai điều khiển nó.
4. **AI không gian lận bằng kiến trúc.** Package AI chỉ được import `@hvf/core` và `@hvf/perception`. ESLint và stack guard chặn mọi import khác.
5. **Deterministic.** Không `Math.random`, không `Date.now`, không `Math.sin/cos/...` trong sim (dùng `dsin/dcos` của core). Rapier dùng bản build deterministic. State hash so được giữa Node, Chrome, Firefox và server.
6. **Stack bị khoá.** Mọi thư viện, công cụ, GitHub Action nằm trong `tech-stack.json`; CI fail nếu có thứ ngoài danh sách (ADR 0005).

## 2. Sơ đồ package

```mermaid
flowchart LR
  subgraph main["Main thread (trình duyệt)"]
    web["apps/web"]
    input["@hvf/input"]
    render["@hvf/render (three.js)"]
    audio["@hvf/audio (Web Audio)"]
    cine["@hvf/cinematic"]
  end
  subgraph worker["Web Worker / Node / Server"]
    sim["@hvf/sim (composition root)"]
    aih["@hvf/ai-human"]
    aif["@hvf/ai-fly"]
    perc["@hvf/perception"]
    hands["@hvf/hands"]
    flight["@hvf/flight"]
    hit["@hvf/hit"]
    props["@hvf/props (Rapier WASM)"]
    replay["@hvf/replay"]
    maps["@hvf/maps"]
    core["@hvf/core"]
    net["@hvf/net (Phase 5)"]
  end
  web --> input & render & audio & cine
  web -. "postMessage" .-> sim
  sim --> aih & aif & hands & flight & hit & props & perc & replay & maps
  aih --> perc
  aif --> perc
  hit --> hands & flight
  perc --> maps
  props --> maps
  flight --> maps
  net --> sim
  cine --> render
  input --> core
  render --> core
  sim --> core
```

Cạnh được phép giữa các package nằm ở `tech-stack.json` → `layers`. `pnpm stack:check` fail nếu `package.json` có cạnh khác; ESLint fail nếu file import sai.

| Package           | Trách nhiệm                                                                                                                 | Chạy ở               | Trạng thái hiện tại                                                                                  |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------- |
| `@hvf/core`       | Fixed tick, World State, Command, Event Bus, RNG có seed, state hash, toán deterministic, layout snapshot, va chạm hộp tĩnh | Worker, Node         | Có code và test                                                                                      |
| `@hvf/maps`       | Schema map (bề mặt đậu, thức ăn, vùng tối, đồ vỡ, đường đi), map gray box                                                   | Mọi nơi              | Có schema, validator, phòng ngủ khối xám (Phase 0)                                                   |
| `@hvf/flight`     | Mô hình bay của ruồi                                                                                                        | Worker, Node         | Chạy thật: bay, đậu, bò, cất cánh, choáng theo nguyên nhân, thể lực, vo ve, ăn (M1)                  |
| `@hvf/hands`      | Skeleton tay rút gọn, swing procedural, xoè ngón, Hand Pain                                                                 | Worker, Node         | Chạy thật: nhắm, đập, lệch theo lực, vỗ, chộp, xua, Hand Pain, tự tát, nằm, ngồi, đứng, đi, cúi (M2) |
| `@hvf/hit`        | Swept capsule vs sphere, kẹp bề mặt, vỗ, chộp, khe ngón, luồng khí                                                          | Worker, Node         | Chạy thật: swept CCD, kẹp, mềm, khe ngón, Near Miss, vỗ, chộp, bóp, ném, luồng khí (M2)              |
| `@hvf/props`      | Rapier cho đồ vật và collision tĩnh                                                                                         | Worker, Node         | Chạy thật: đèn ngủ, cốc, điện thoại đổ và vỡ; tay đẩy một chiều; hash (M2)                           |
| `@hvf/perception` | Thị giác vật nhỏ, thính giác, chạm                                                                                          | Worker, Node         | Kiểu dữ liệu (M3)                                                                                    |
| `@hvf/ai-human`   | State machine, Emotion Model, trí nhớ, dự đoán                                                                              | Worker, Node         | Thang 5 mức cảm xúc + system rỗng (M3)                                                               |
| `@hvf/ai-fly`     | Utility AI, né theo looming, nấp                                                                                            | Worker, Node         | Hàm chọn hành vi + system rỗng (M3)                                                                  |
| `@hvf/replay`     | Ring buffer Command + snapshot, so hash                                                                                     | Worker, Node         | Ring buffer 15 giây                                                                                  |
| `@hvf/sim`        | Ráp các system theo thứ tự cố định, giao thức worker                                                                        | Worker, Node, Server | Chạy thật: luật trận (đếm ngược, đồng hồ, thắng thua), test deterministic                            |
| `@hvf/net`        | Transport multiplayer                                                                                                       | Node, trình duyệt    | Interface + loopback (Phase 5)                                                                       |
| `@hvf/input`      | Adapter thiết bị → Command                                                                                                  | Main                 | Bàn phím, chuột, đổi phím và gamepad chạy thật (M1); cảm ứng M5                                      |
| `@hvf/render`     | three.js WebGPURenderer, nội suy snapshot                                                                                   | Main                 | Phòng ngủ 3D, camera thứ nhất và thứ ba có va chạm                                                   |
| `@hvf/audio`      | Web Audio HRTF, bus âm lượng                                                                                                | Main                 | Engine mở khoá khi người chơi bấm (M4)                                                               |
| `@hvf/cinematic`  | Camera director dựng Kill Cam, Near Miss, Epic Fail, Rage                                                                   | Main                 | Luật giới hạn tần suất GDD 2.6 (M4)                                                                  |
| `apps/web`        | App Vite, khởi động renderer và worker                                                                                      | Trình duyệt          | Chạy được, smoke test Playwright                                                                     |
| `tools/*`         | stack guard, bundle budget, asset pipeline                                                                                  | Node                 | Chạy thật, có test                                                                                   |

"System rỗng" nghĩa là system đã đăng ký đúng phase và đúng tần số nhưng chưa thay đổi state. Không có tính năng gameplay giả.

## 3. Luồng dữ liệu main thread ↔ worker

```mermaid
sequenceDiagram
  participant D as Thiết bị (chuột, phím, gamepad, cảm ứng)
  participant M as Main thread (apps/web)
  participant W as Sim Worker (@hvf/sim)
  M->>W: start {seed, mapId, agents}
  W-->>M: ready {simHz: 120}
  loop mỗi animation frame
    D->>M: sự kiện thô
    M->>M: @hvf/input tạo Command 32 byte
    M->>W: command {agent, Int16Array} (transfer)
  end
  loop timer 4 ms trong worker
    W->>W: FixedStepper → n tick 120 Hz (tối đa 8)
    W->>W: commands → ai (20 Hz) → hands/flight/hit ×4 → props → perception → emotion → replay
    W-->>M: snapshot {tick, stateHash, Float32Array} (transfer)
    W-->>M: events [HitConfirmed, NearMiss, ...]
  end
  M->>M: @hvf/render nội suy 2 snapshot, vẽ; @hvf/audio, @hvf/cinematic phản ứng theo event
```

- Giao tiếp bằng `postMessage` với buffer transferable. Không cần `SharedArrayBuffer`, nên không cần header COOP/COEP và nhúng được vào iframe của itch.io (TDD 1.2).
- Kiểu message nằm ở `packages/sim/src/protocol.ts`.
- Snapshot có header `[tick, agentCount]`, mỗi agent có dạng `[id, role, px, py, pz, qx, qy, qz, qw]`. Buffer pose đi kèm chứa đồng hồ trận, 19 capsule mỗi bàn tay, trạng thái ruồi, tư thế người và đạo cụ. Mỗi ruồi có thêm loài, thời gian hiệu lực, hồi chiêu, vị trí phát hiệu ứng và tọa độ ba phân thân. Xem `Simulation.writePose` và `packages/core/src/pose.ts`.
- Va chạm với map: `@hvf/maps` đổi map thành danh sách hộp tĩnh (`StaticBox` trong core), nên flight, hands và hit va chạm với phòng mà không phụ thuộc schema map.
- Có thể chạy sim ngay trên main thread cho máy yếu (TDD 3.2): `Simulation` không phụ thuộc worker.

## 4. Thứ tự trong một tick

| Bước | Phase        | Tần số             | Ghi chú                                        |
| ---- | ------------ | ------------------ | ---------------------------------------------- |
| 1    | `commands`   | 120 Hz             | Command giữ nguyên tới khi có cái mới          |
| 2    | `ai`         | 20 Hz              | AI chỉ đọc PerceptionSnapshot, chỉ ghi Command |
| 3    | `hands`      | 480 Hz (4 substep) | Pose tay                                       |
| 4    | `flight`     | 480 Hz             | Bay của ruồi                                   |
| 5    | `hit`        | 480 Hz             | Swept test, quyết định trúng/trượt             |
| 6    | `props`      | 120 Hz             | Rapier step, đồ vật đổ, vỡ; đèn và công tắc    |
| 7    | `perception` | 120 Hz             | Cảm biến của AI                                |
| 8    | `emotion`    | 120 Hz             | Annoyance                                      |
| 9    | `replay`     | 120 Hz             | Ghi Command + state hash vào ring buffer       |

Ba bước 480 Hz chạy xen kẽ: mỗi substep đi đủ `hands`, `flight`, `hit` rồi mới sang substep kế (ADR 0008).

Thứ tự là một phần của tính deterministic: đổi thứ tự cần ADR mới.

### Kỹ năng của ruồi

Mỗi trận có một lựa chọn loài ruồi, áp dụng cho cả ruồi do người chơi điều khiển và ruồi AI. Bản lưu cũ mặc định dùng ruồi nhà. Phím **Q**, nút **B** trên tay cầm và nút **Kỹ năng** trên màn hình cảm ứng đều tăng `skillSeq` trong lệnh của ruồi. Lệnh vẫn dài 32 byte. Người chơi vai người vẫn dùng **Q** để xua tay.

| Loài          | Kỹ năng          | Hiệu lực                                                            | Hồi chiêu |
| ------------- | ---------------- | ------------------------------------------------------------------- | --------- |
| Ruồi nhà      | Lướt chớp nhoáng | Lướt khoảng 0,87 m theo hướng di chuyển và dừng khi gặp vật cản     | 5 giây    |
| Nhặng xanh    | Giáp sinh học    | Chặn một cú đập hoặc vỗ hai tay trong 2 giây. Vẫn có thể bị bắt     | 15 giây   |
| Ruồi cát      | Tàng hình        | Gần như vô hình trong 3 giây, vẫn phát tiếng vo ve và có thể bị đập | 12 giây   |
| Ruồi trái cây | Phân thân        | Ba bản sao bay tách ra trong 4 giây. Chỉ ruồi thật có thể bị đập    | 18 giây   |

`@hvf/flight` xử lý lần nhấn mới và đếm thời gian một lần mỗi tick. Hồi chiêu bắt đầu ngay lúc kích hoạt. Kỹ năng không tốn thể lực. Giữ nút hoặc nhấn khi đang hồi chiêu không tự kích hoạt khi hết thời gian chờ. Các thông số nằm trong `packages/core/src/skills.ts`.

`@hvf/hit` ghi nhận cú đánh đã phá giáp để các lần kiểm tra va chạm tiếp theo của cùng cú đánh không gây thêm sát thương. `@hvf/perception` đưa phân thân vào tầm nhìn của AI và giảm độ tương phản của ruồi tàng hình. Hiệu ứng và HUD đọc dữ liệu từ pose để khớp với lúc tạm dừng và phát lại. Có thể thêm `?debug` vào địa chỉ game để xem thông số kỹ thuật trong trận.

## 5. Ngân sách hiệu năng

Lấy từ TDD 3.10. Cột điện thoại là đề xuất ban đầu, chốt lại cuối Phase 0 sau khi đo máy thật.

| Hạng mục                            | Laptop mục tiêu (60 fps) | Điện thoại mục tiêu (30 fps) | Chromebook 4 GB (30 fps, Low) |
| ----------------------------------- | ------------------------ | ---------------------------- | ----------------------------- |
| Tổng frame                          | 16,6 ms, p99 < 20 ms     | 33,3 ms, p99 < 40 ms         | 33,3 ms                       |
| Main thread JS                      | 5 ms                     | 10 ms                        | 10 ms                         |
| Worker (core, Rapier, AI) mỗi frame | 4 ms (≈ 2 ms mỗi tick)   | 8 ms                         | 8 ms                          |
| GPU                                 | 12 ms                    | 25 ms                        | 25 ms                         |
| Draw call                           | < 250                    | < 120                        | < 150                         |
| Tam giác trong khung                | < 1 triệu                | < 300 nghìn                  | < 400 nghìn                   |
| Bộ nhớ texture GPU                  | < 400 MB                 | < 150 MB                     | < 200 MB                      |
| JS heap                             | < 300 MB                 | < 200 MB                     | < 250 MB                      |
| Tải ban đầu (engine + phòng ngủ)    | < 20 MB                  | < 20 MB                      | < 20 MB                       |
| Mỗi bản đồ thêm                     | < 30 MB                  | < 30 MB                      | < 30 MB                       |
| Mở trang → điều khiển được          | < 20 s ở 20 Mbps         | < 20 s                       | < 20 s                        |

Đo hiện tại (build skeleton, 19/12/2026): tải ban đầu 4,95 MB (1,78 MB gzip), trong đó file worker (gồm Rapier WASM nhúng base64) chiếm 4,17 MB. CI chặn khi vượt 20 MB (`pnpm bundle:check`).

## 6. Cinematic và replay

- `@hvf/replay` giữ 15 giây Command mỗi tick và snapshot đầy đủ mỗi 0,5 giây.
- Cinematic chạy lại từ snapshot trong một `Simulation` riêng, không đụng trận đang chơi. Vì sim deterministic nên cảnh quay lại đúng từng mm với trận gốc (Gate 1: lệch dưới 1 mm).
- `@hvf/cinematic` chọn template shot theo event và giới hạn tần suất (mỗi loại 1 lần/60 giây, trừ Kill Cam).

## 7. Multiplayer sau này (Phase 5)

Server Node chạy chính `@hvf/sim` (package `@hvf/server` sẽ tạo ở Phase 5, đã có sẵn luật layer). Client gửi Command, server gửi snapshot, client dự đoán nhân vật của mình và reconcile. Phán định trúng trên server dùng `@hvf/replay` để tua về thời điểm ra đòn. Colyseus đã nằm trong danh sách khoá với trạng thái planned.

## 8. Asset pipeline

Blender (nguồn `.blend` trong Git LFS) → export `.glb` → `tools/asset-pipeline` (dedup, prune, weld, Meshopt) → texture KTX2 bằng `toktx` (KTX-Software) → `apps/web/public/maps/<map>/`. Mỗi asset ghi nguồn và license vào `assets/LICENSES.md`.

**Người và ruồi.** `tools/asset-pipeline/src/build-actors.ts` đọc bản GLB xuất từ Blender trong `assets/source/animation/`, giảm số tam giác, giữ sáu động tác của người và một đoạn bay của mỗi loài ruồi, tách đầu khỏi thân, vá các lỗ nhỏ trên mặt và ghi vào `apps/web/public/models/`. Ảnh của các mẫu này là WebP do Blender nén, chưa dùng KTX2, nên tải nhẹ nhưng tốn bộ nhớ card đồ hoạ hơn. Chạy lại khi mẫu gốc đổi:

```bash
BLENDER=<đường dẫn blender> node tools/asset-pipeline/src/build-actors.ts
```

**Tỉ lệ người.** Cơ thể trong sim (`DEFAULT_BODY_PARAMS`) đo từ mẫu Blender phóng 1,15 lần: đầu to, thân dài, chân ngắn. Hộp đầu để tính trúng rộng 52 cm, cao 58 cm. Tay với được 1 m tính từ vai; khi với xa, thân nghiêng theo và cánh tay dài ra. Riêng bàn tay giữ cỡ của sim nên nhỏ hơn bản Blender.

**Chuyển động.** Mỗi khung hình `human-rig.ts` đặt từng xương theo capsule tay, đầu, ngực và hông của sim, nên bàn tay nhìn thấy trùng với bàn tay dùng để tính trúng. Bước chân tính từ quãng đường đi được, bàn chân chạm sàn không trượt. `human-acts.ts` chọn động tác Blender phủ lên trên:

| Lúc nào                         | Động tác             | Phần cơ thể |
| ------------------------------- | -------------------- | ----------- |
| Ruồi đậu lên mặt                | `flinch`             | Mặt         |
| Đau tay hoặc tự tát             | `wince`              | Mặt         |
| Đánh hụt                        | `miss`               | Mặt         |
| Cảnh quay nổi điên              | `roar`               | Từ hông lên |
| Hết trận, người thắng hoặc thua | `victory`, `give-up` | Từ hông lên |

Trong lúc chơi chỉ có mặt diễn, vì tay phải khớp với phép tính trúng. Ruồi dùng đoạn bay của Blender với cánh vỗ nhanh hơn; dáng bò ba chân, xoa chân và nghiêng khi rẽ được tính trong `fly-rig.ts` và `fly-view.ts`. `actors.test.ts` kiểm vị trí từng đốt ngón tay, kích thước đầu, bàn chân không trượt, sáu động tác và kích thước ruồi.

**Ảnh menu.** `build-menu-art.ts` nén ảnh duyệt trong `assets/source/ui/concepts/moon/` thành WebP trong `apps/web/src/ui/art/`.

## 9. Bản đồ MVP: phòng ngủ

![Phòng ngủ với đèn ngủ đang bật, nhìn từ cuối giường](phong-ngu.jpg)

Phòng rộng 3,9 m, dài 4,3 m, cao 2,7 m. Diện tích sàn là 16,77 m². Tường đầu giường giữ nguyên vị trí. Mỗi bên giường có thêm 20 cm và lối đi cuối giường có thêm 30 cm.

[`addBedroom`](../packages/render/src/bedroom.ts) dựng nội thất bằng three.js khi tải phòng. Bàn, màn hình, ghế, giường và rèm lấy vị trí từ các hộp va chạm trong `@hvf/maps`. Bản đồ giữ mã `bedroom-graybox` để tương thích với trận đã lưu. Tranh sói, hình nền màn hình, vân gỗ và vải được tạo tại chỗ.

Ánh sáng trang trí từ dải LED và đèn rọi đầu giường được tính vào màu đỉnh khi dựng phòng. Khi đổi trạng thái đèn, game cập nhật cường độ nguồn sáng và độ phát sáng của chụp đèn tương ứng. Mô phỏng vẫn dùng ba trạng thái cũ.

Chủ dự án chốt ngày 20/12/2026: bản đồ đầu tiên là phòng ngủ ban đêm, bếp chuyển sang Alpha (GDD mục 2.12). Ảnh hưởng tới kiến trúc:

| Yếu tố phòng ngủ                          | Package chịu trách nhiệm                      | Việc cần làm                                                                                                                               |
| ----------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 3 trạng thái đèn (tối, đèn ngủ, đèn trần) | `@hvf/maps`, `@hvf/perception`, `@hvf/render` | Đồng bộ ánh sáng trong phòng với trạng thái đèn của mô phỏng                                                                               |
| Người bắt đầu nằm ngủ                     | `@hvf/ai-human`                               | Trạng thái `asleep`, `drowsy`, `switching-light-on`, `sitting-up` (đã khai báo trong `HUMAN_AI_STATES`); khi ngủ chỉ nghe và cảm giác chạm |
| Chăn, gối, nệm, rèm mềm                   | `@hvf/maps`, `@hvf/hit`                       | Bề mặt `hardness: 'soft'` (đã có trong schema): đập chỉ làm choáng                                                                         |
| Ít đồ vỡ (đèn ngủ, cốc, điện thoại)       | `@hvf/props`                                  | Ít vật Rapier hơn, nhẹ hơn cho điện thoại                                                                                                  |

## 10. Quyết định đã ghi (ADR)

- [0001 Web stack: TypeScript, Vite, three.js](adr/0001-web-stack.md)
- [0002 Sim trong Web Worker, fixed tick 120/480/20 Hz](adr/0002-sim-in-worker-fixed-tick.md)
- [0003 Command là cửa vào duy nhất](adr/0003-command-input-abstraction.md)
- [0004 Deterministic: toán riêng, Rapier bản deterministic](adr/0004-determinism.md)
- [0005 Khoá tech stack và luật thêm mới](adr/0005-locked-stack.md)
- [0006 TypeScript 6.0 thay vì 7.x](adr/0006-typescript-6.md)
- [0007 Ranh giới module được kiểm bằng máy](adr/0007-module-boundaries.md)
- [0008 Tay, ruồi và luật trúng chạy xen kẽ trong từng substep](adr/0008-interleaved-substeps.md)

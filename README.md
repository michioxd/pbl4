# PBL4 - Hệ thống quản lý bãi đỗ xe

PBL4 quản lý lượt xe vào, ra và tình trạng chỗ đỗ. Nhân viên theo dõi hai làn trên web; API đối chiếu thẻ RFID với biển số, tính phí và gửi lệnh mở barie. Có thể chạy web và API bằng cấu hình mô phỏng trước khi lắp camera và bộ điều khiển.

## Luồng xe vào và ra

1. Khi quẹt thẻ ở làn vào, API đối chiếu với biển số nhận diện gần đây ở đúng làn. UID chưa đăng ký được dùng như thẻ khách; UID đã đăng ký phải khớp với xe được gán thẻ. Bãi đầy thì từ chối lượt vào, nhưng không chặn lượt ra.
2. Khi xe ra, hệ thống đối chiếu lại thẻ và biển số của lượt gửi. Xe thành viên đủ số dư ví được trừ phí và mở barie tự động. Khách vãng lai hoặc thành viên không đủ số dư phải hoàn tất thanh toán khi biển số còn hiển thị ở làn ra. Nhân viên có thể xác nhận tại màn hình cổng ra; tích hợp SePay là tùy chọn.
3. Với lượt khách cũ không có thông tin thẻ, nhân viên dùng luồng xử lý xe ra thủ công.

## Cấu trúc dự án

| Thư mục | Vai trò |
| --- | --- |
| [apps/web](apps/web) | Giao diện React, Material UI và Vite cho quản trị viên, nhân viên vận hành và khách hàng. |
| [apps/api](apps/api) | API Bun, Express và tRPC; dùng PostgreSQL qua Drizzle để lưu tài khoản, xe, chỗ đỗ, lượt gửi và thanh toán. |
| [apps/camera](apps/camera) | Relay Rust đọc webcam, HTTP MJPEG hoặc RTSP. Web xem JPEG qua WebSocket; detector đọc luồng MJPEG riêng. |
| [apps/license-plate-detector](apps/license-plate-detector) | Dịch vụ Python dùng YOLOv5 và OCR để nhận diện biển số từ hai luồng camera, rồi gửi sự kiện cho API qua WebSocket. |
| [apps/mqtt](apps/mqtt) | Cấu hình Mosquitto chạy bằng Docker Compose. API và ESP32 trao đổi trạng thái, sự kiện quẹt thẻ, lệnh và xác nhận lệnh qua broker. |
| [embedded/esp32-controller](embedded/esp32-controller) | ESP32 điều khiển thiết bị tại bãi, đọc thẻ làn vào và nhận UID làn ra qua UART. |
| [embedded/arduino-uno-exit-gate](embedded/arduino-uno-exit-gate) | Arduino Uno đọc thẻ RFID ở làn ra và chuyển UID cho ESP32 qua UART. |
| [embedded/esp32-cam](embedded/esp32-cam) | Firmware AI-Thinker ESP32-CAM phát HTTP MJPEG cho relay. |

## Chạy web và API trên máy phát triển

Cần Bun và một PostgreSQL đang chạy. Tạo database và cấp quyền cho tài khoản trong `DATABASE_URL` trước khi chạy migration. Các lệnh dưới đây dùng PowerShell, bắt đầu từ thư mục gốc của repo.

**Terminal 1: API**

```powershell
Set-Location apps/api
Copy-Item .env.example .env
bun install
```

Mở `apps/api/.env` và sửa `DATABASE_URL`. Giữ `PORT=3000` và `FRONTEND_ORIGIN=http://localhost:5173` để khớp với cấu hình Vite. Để chạy không cần thiết bị, giữ `INTEGRATION_MODE=mock`, `CAMERA_MODE=mock` và không đặt `DETECTOR_WS_URL`.

Đặt mật khẩu mẫu riêng cho `SEED_ADMIN_PASSWORD` và `SEED_OPERATOR_PASSWORD`, mỗi mật khẩu ít nhất 12 ký tự. Nếu muốn tạo khách hàng mẫu, đặt `SEED_CUSTOMER_PASSWORD` theo cùng yêu cầu; bỏ biến này nếu không cần tài khoản đó.

```powershell
bun run db:migrate
bun run db:seed
bun run dev
```

`db:seed` tạo tài khoản đăng nhập `admin`, `operator` và tùy cấu hình có thêm `customer`. Dùng tên đăng nhập, không dùng email. Chạy seed lại không đổi mật khẩu tài khoản đã tồn tại.

**Terminal 2: Web**

```powershell
Set-Location apps/web
bun install
bun run dev
```

Mở `http://localhost:5173` và đăng nhập bằng tài khoản vừa seed. `http://localhost:3000/health` kiểm tra tiến trình HTTP của API. Web gọi `/trpc` cùng origin; Vite chuyển tiếp HTTP và WebSocket tới cổng `3000`. Nếu đổi cổng API, sửa cả đích proxy trong [vite.config.ts](apps/web/vite.config.ts). Khi triển khai với `NODE_ENV=production`, phục vụ web qua HTTPS và chuyển tiếp `/trpc` cùng WebSocket để cookie phiên hoạt động.

## Kết nối thiết bị thật

Có thể bật từng phần độc lập: dùng camera thật nhưng giữ MQTT mô phỏng, hoặc nối bộ điều khiển trước khi chạy detector.

### MQTT và bộ điều khiển

1. Tạo `apps/mqtt/config/passwd` bằng `mosquitto_passwd`. Broker không cho kết nối ẩn danh. Dùng `mosquitto_passwd -c <file> <user>` khi tạo file mới; bỏ `-c` khi thêm tài khoản để không ghi đè file. Tạo tài khoản riêng cho API và thiết bị, rồi cấp quyền đọc file cho tiến trình Mosquitto.
2. Từ `apps/mqtt`, chạy `docker compose up -d`. Trong `.env` của API, đặt `INTEGRATION_MODE=mqtt`, `MQTT_URL`, `MQTT_USERNAME`, `MQTT_PASSWORD` và `MQTT_TOPIC_PREFIX`. Prefix mặc định là `pbl4`.
3. Tạo `embedded/esp32-controller/include/config.local.h` theo [giao thức MQTT thiết bị](docs/mqtt-device-protocol.md). Trên ESP32, dùng địa chỉ LAN của máy chạy broker, không dùng `127.0.0.1`. Giữ prefix và định danh thiết bị khớp với cấu hình hệ thống.
4. Dùng PlatformIO để build và nạp từ thư mục firmware tương ứng. Xem sơ đồ chân, mức điện áp UART, nối mass chung và kiểm tra thiết bị khi khởi động trong tài liệu giao thức trước khi đấu barie thật.

```powershell
pio run
pio run -t upload --upload-port COM3
pio device monitor --port COM3
```

Thay `COM3` bằng cổng của board đang nạp. Tốc độ Serial được đặt trong `platformio.ini` của từng firmware.

### Camera relay và nhận diện biển số

1. Cài Rust và FFmpeg, bảo đảm `ffmpeg` có trên `PATH`. Nếu dùng ESP32-CAM, nạp firmware và lấy URL `/stream` theo [hướng dẫn ESP32-CAM](embedded/esp32-cam/README.md). Mỗi ESP32-CAM chỉ phục vụ một kết nối `/stream` tại một thời điểm; đóng tab xem trực tiếp trước khi chạy relay.
2. Từ `apps/camera`, chép `relay.example.toml` thành `relay.toml`. Cấu hình nguồn cho `camera-entry` và `camera-exit` theo [hướng dẫn relay](apps/camera/README.md). Đặt `live_token` khớp với `CAMERA_RELAY_TOKEN` của API cho cả hai camera. Nếu chạy detector, đặt thêm `ai_token` riêng cho mỗi camera.
3. Chạy relay với `RELAY_CONFIG` trỏ tới file vừa tạo. Để bật xem camera thật, đặt `CAMERA_MODE=rust` và `CAMERA_RELAY_URL=http://127.0.0.1:8080` bên API.

```powershell
Copy-Item relay.example.toml relay.toml
# Sửa nguồn camera và token trong relay.toml trước khi chạy.
$env:RELAY_CONFIG = '.\relay.toml'
cargo run
```

4. Cài `uv` và chuẩn bị weights cho cả model phát hiện lẫn model OCR. Detector còn cần repo YOLOv5 tương thích với weights và bộ helper OCR gốc. Hai bộ mã này không có sẵn trong repo; xem tên file, cách trỏ đường dẫn và cấu hình CUDA trong [hướng dẫn detector](apps/license-plate-detector/README.md). Không thay bằng một bản YOLOv5 bất kỳ.
5. Từ `apps/license-plate-detector`, chạy detector trên CPU như sau. Thay các giá trị token bằng `ai_token` của từng camera. Nếu đổi địa chỉ relay, đặt thêm `ENTRY_FEED_URL` và `EXIT_FEED_URL`.

```powershell
uv sync --locked --extra cpu
$env:DETECTOR_DEVICE = 'cpu'
$env:ENTRY_FEED_TOKEN = '<ai_token cua camera-entry>'
$env:EXIT_FEED_TOKEN = '<ai_token cua camera-exit>'
uv run --extra cpu detector.py
```

6. Đặt `DETECTOR_WS_URL=ws://127.0.0.1:8765/ws/detections` trong `.env` của API rồi khởi động lại API. Xem `http://127.0.0.1:8765/healthz` để kiểm tra kết nối và trạng thái xử lý của từng làn. API cần biển số mới nhận diện ở đúng làn khi có lượt quẹt thẻ; nếu không có, kiểm tra nguồn ảnh và feed detector trước.

### Thanh toán SePay

Để bật đối soát chuyển khoản, cấu hình nhóm `SEPAY_*` trong [mẫu .env của API](apps/api/.env.example). API dùng polling, không cần mở webhook hoặc tunnel. Không đưa thông tin đăng nhập, mật khẩu Wi-Fi, token camera hoặc token SePay thực vào Git. Giữ camera HTTP và broker MQTT không mã hóa trong mạng tin cậy.

## Kiểm tra khi phát triển

| Thư mục | Lệnh |
| --- | --- |
| `apps/api` | `bun run typecheck`, `bun run contracts`, `bun test` |
| `apps/web` | `bun run lint`, `bun run build` |
| `apps/camera` | `cargo test` |
| `apps/license-plate-detector` | `uv run --extra cpu python -m unittest discover -s tests -v` |
| Từng dự án trong `embedded/` | `pio run` |

Khi chạy thử với phần cứng, kiểm tra riêng hai làn: đúng camera và UID khi quẹt, chỉ mở barie khi lượt được chấp nhận, không chặn xe ra khi bãi đầy, và ghi nhận đúng phí sau thanh toán. Kiểm tra cả trường hợp dùng sai thẻ hoặc biển số không còn trong khung hình.

## Tài liệu giao thức

- [Giao thức MQTT thiết bị](docs/mqtt-device-protocol.md): topic, payload, lệnh, ACK, cấu hình và đấu nối firmware.
- [Giao thức truyền ảnh](docs/protocol.md): khung JPEG nhị phân và cách đọc luồng ảnh.
- [Ghi chú tích hợp API](apps/api/README.md): cookie phiên, sự kiện detector và điều kiện xử lý tại cổng.

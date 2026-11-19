# PBL4 - Hệ thống Quản lý Bãi đỗ xe Thông minh (Smart Parking System)

Hệ thống quản lý bãi đỗ xe tự động tích hợp **AI nhận diện biển số (YOLOv5 + Rotate/Perspective OCR bất chấp góc nghiêng/méo)**, **2x ESP32-CAM (Cổng vào & Cổng ra streaming mượt 25–30 FPS)**, **ESP32 Controller (RFID RC522 + 2 Servo Barrier + 2 LCD 2004 + 4x Cảm biến vị trí đỗ MH-Sensor-Series Flying Fish lọc nhiễu 2 tầng)**, và **Cổng khách hàng (Guest UI)** với Ví điện tử & quản lý phương tiện.

---

## 🚀 Khởi động nhanh (Quick Start)

Script khởi chạy **1-click** tự kiểm tra môi trường, tự cài đặt thành phần còn thiếu (có hiển thị `%` tiến trình), tự clone YOLOv5, nạp database & khởi chạy toàn bộ hệ thống:

### Trên macOS / Linux:
```bash
chmod +x start.sh
./start.sh
```
*(Chế độ mặc định đã bật kèm AI Detector HTTP `:8000`; thêm `--no-detector` nếu muốn tắt AI tạm thời).*

### Trên Windows:
Nhấp đúp chuột vào file **`start.bat`** (hoặc chạy `start.bat` trong Terminal / PowerShell).

---

## 📁 Cấu trúc dự án

* **`apps/web`**: Giao diện Web quản trị & Khách hàng (React 19 + Vite + Material UI). Mặc định chạy tại `http://localhost:5173`.
* **`apps/api`**: Máy chủ trung tâm & MQTT Broker nội bộ (Hono + tRPC + PostgreSQL). Chạy tại `http://localhost:3000` & MQTT `:1883`.
* **`apps/license-plate-detector`**: Module AI nhận diện biển số Việt Nam (`YOLOv5` + xử lý góc nghiêng `±45°`, hiệu chỉnh phối cảnh hình thang & tách dòng xoay bất biến) + `CameraStreamHub` phát lại MJPEG 0-lag cho cả 2 ESP32-CAM. Chạy tại `http://127.0.0.1:8000`.
* **`embedded/esp32-controller`**: Firmware ESP32 trung tâm (`esp32-controller.ino` & PlatformIO `src/main.cpp`) điều khiển RC522, 2x LCD2004, 2x Servo và **4x cảm biến Flying Fish (`GPIO 32, 33, 34, 35`)** với bộ lọc 20 mẫu + giữ ổn định 2.5s loại bỏ nhiễu người đi ngang qua.
* **`embedded/esp32-cam`**: Firmware Camera #1 — **ESP32-CAM Cổng Vào (`ENTRY`)** tối ưu FPS cao (`WiFi.setSleep(false)`, `TCP_NODELAY`, `fb_count = 3`).
* **`embedded/esp32-cam-exit`**: Firmware Camera #2 — **ESP32-CAM Cổng Ra (`EXIT`)** hoạt động độc lập song song với Camera #1.
* **[docs/hardware-wiring.md](docs/hardware-wiring.md)**: Sơ đồ nối mạch chi tiết toàn bộ hệ thống phần cứng.

---

## 🔐 Tài khoản mặc định sau khi seed Database

| Vai trò | Tên đăng nhập | Mật khẩu | Chức năng |
| :--- | :--- | :--- | :--- |
| **Quản trị viên** | `admin` / `sus` | `admin12345678` / `hehe` | Toàn quyền vận hành, thiết bị, cấu hình giá & người dùng |
| **Nhân viên (Operator)** | `operator` | `operator123456` | Giám sát cổng vào/ra, quẹt thẻ, xử lý sự cố |
| **Khách hàng (Guest UI)** | `customer` | `customer123456` | Xem lịch sử đỗ xe, đăng ký xe/biển số & ví điện tử |

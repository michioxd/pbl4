# PBL4 - Hệ thống Quản lý Bãi đỗ xe Thông minh (Smart Parking System)

Hệ thống quản lý bãi đỗ xe tự động tích hợp nhận diện biển số (ALPR/YOLOv5), phần cứng nhúng (RFID + Barie Servo + ESP32-CAM) và giao diện Web điều khiển thời gian thực.

---

## 🚀 Khởi động nhanh (Quick Start)

Dự án đã có sẵn script khởi chạy 1-click cho cả macOS/Linux và Windows:

### Trên macOS / Linux:
```bash
./start.sh
```
*(Hoặc `./start.sh --detector` nếu muốn chạy cả module nhận diện biển số)*

### Trên Windows:
Nhấp đúp chuột vào file **`start.bat`** (hoặc chạy lệnh `start.bat` trong CMD/PowerShell).

---

## 📁 Cấu trúc dự án

* **`apps/web`**: Giao diện Web quản trị (React 19 + Vite + Material UI). Chạy tại `http://localhost:5173`.
* **`apps/api`**: Máy chủ xử lý dữ liệu trung tâm (Bun + Hono + tRPC + PostgreSQL). Chạy tại `http://localhost:3000`.
* **`apps/license-plate-detector`**: Module AI nhận diện biển số xe máy & ô tô Việt Nam (YOLOv5 + PyTorch + OpenCV).
* **`embedded/arduino-smt`**: Firmware nạp vi điều khiển Arduino/ESP32 (quẹt thẻ RFID RC522, điều khiển Servo mở barie, màn hình LCD).
* **`embedded/esp32-cam`**: Firmware ESP32-CAM chụp và phát luồng ảnh xe vào/ra.

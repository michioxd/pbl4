# Sơ đồ Nối Mạch Toàn Hệ Thống (Hardware Wiring Guide — PBL4 Smart Parking)

Tài liệu này mô tả chi tiết sơ đồ đấu nối hoàn chỉnh cho:
1. **1x ESP32 Controller (`embedded/esp32-controller`)**: điều khiển 2 LCD 2004, RFID RC522, **Còi báo hiệu Buzzer (`GPIO 4`)**, 2 Servo Barrier và **4 cảm biến vị trí đỗ MH-Sensor-Series (Flying Fish)**.
2. **2x ESP32-CAM AI-Thinker**: Camera #1 Cổng Vào (`embedded/esp32-cam`) và Camera #2 Cổng Ra (`embedded/esp32-cam-exit`).

---

## 1. Sơ đồ Tổng Quan Kết Nối ESP32 Controller (NodeMCU-32S / ESP32 DevKit V1)

```
                     +------------------------------------------+
                     |         ESP32 DevKit V1 (38/30 pin)      |
                     |                                          |
 [4x MH-Sensor Flying Fish]                                     |
  * VCC ---> 3V3     |  GPIO 32 <--- OUT Cảm biến Slot 1 (A01)  |
  * GND ---> GND     |  GPIO 33 <--- OUT Cảm biến Slot 2 (A02)  |
                     |  GPIO 34 <--- OUT Cảm biến Slot 3 (B01)* |
                     |  GPIO 35 <--- OUT Cảm biến Slot 4 (B02)* |
                     |                                          |
 [RFID RC522 - 3.3V!]                                           |
  * 3.3V --> 3V3     |  GPIO 5  <--> SDA / SS                   |
  * GND  --> GND     |  GPIO 18 ---> SCK                        |
                     |  GPIO 23 ---> MOSI                       |
                     |  GPIO 19 <--- MISO                       |
                     |  GPIO 27 ---> RST                        |
                     |                                          |
 [2x LCD 2004 I2C (Song song)]                                  |
  * LCD1: 0x27 (Vào) |  GPIO 21 <--> SDA (LCD1 + LCD2)          |
  * LCD2: 0x26 (Ra)  |  GPIO 22 ---> SCL (LCD1 + LCD2)          |
  * VCC ---> 5V      |  (*LCD2 hàn chập pad A0 trên mạch I2C)   |
                     |                                          |
 [2x Servo Barrier]  |                                          |
  * Nguồn ngoài 5V   |  GPIO 13 ---> PWM Servo Cổng Vào         |
    (>= 2A, chung GND)| GPIO 14 ---> PWM Servo Cổng Ra          |
                     |                                          |
 [1x Active Buzzer]  |  GPIO 4  ---> Chân (+) / I/O Còi Buzzer  |
  * GND ---> GND     |  (1 chiếc dùng chung: mặc định/đúng/sai) |
                     +------------------------------------------+
                                  | Common GND bắt buộc nối chung
```
> **(*) Lưu ý GPIO 34 & GPIO 35**: Hai chân này trên ESP32 là **Input-Only** (không có pull-up nội). Cảm biến **MH-Sensor-Series (Flying Fish)** dùng IC so sánh LM393 xuất áp push-pull HIGH (~3.3V) / LOW (0V) trực tiếp nên hoạt động ổn định với `pinMode(pin, INPUT)`.

---

## 2. Bảng Chân Chi Tiết — 4x Cảm Biến MH-Sensor-Series (Flying Fish)

Mỗi cảm biến Flying Fish có 3 chân: **`VCC`**, **`GND`**, **`OUT`**.

| Vị trí bãi đỗ | Chân ESP32 | Chân cảm biến Flying Fish | Logic đầu ra | Ghi chú phần cứng |
| :--- | :--- | :--- | :--- | :--- |
| **Slot 1 (`A01`)** | `GPIO 32` | `OUT` | `LOW` = Có xe, `HIGH` = Trống | `VCC -> 3V3`, `GND -> GND` |
| **Slot 2 (`A02`)** | `GPIO 33` | `OUT` | `LOW` = Có xe, `HIGH` = Trống | `VCC -> 3V3`, `GND -> GND` |
| **Slot 3 (`B01`)** | `GPIO 34` | `OUT` | `LOW` = Có xe, `HIGH` = Trống | `VCC -> 3V3`, `GND -> GND` (Input-only) |
| **Slot 4 (`B02`)** | `GPIO 35` | `OUT` | `LOW` = Có xe, `HIGH` = Trống | `VCC -> 3V3`, `GND -> GND` (Input-only) |

### Lưu ý chống nhiễu phần cứng & phần mềm cho Flying Fish:
1. **Bắt buộc cấp `VCC = 3.3V` (`3V3`)**: Nếu cấp 5V, chân `OUT` ở trạng thái trống (`HIGH`) xuất ~5V sẽ làm hỏng chân GPIO của ESP32 (chỉ chịu tối đa 3.3V).
2. **Chỉnh biến trở xanh trên module**: Vặn biến trở để đèn LED xanh báo vật cản tắt khi không có xe ở khoảng cách mong muốn (5–15 cm), tránh ánh nắng hoặc nền bàn/sàn phản xạ gây kích nhầm.
3. **Bộ lọc chống nhiễu 2 tầng tích hợp sẵn trong firmware (`esp32-controller.ino` & `src/main.cpp`)**:
   - **Tầng 1 (Moving Average + Hysteresis)**: Lấy mẫu mỗi `50ms` trên cửa sổ trượt **20 mẫu (1.0 giây)**; chỉ chuyển sang trạng thái thô CÓ XE khi `>= 75%` mẫu `LOW` (15/20 mẫu) và chỉ nhả về TRỐNG khi `<= 25%` mẫu `LOW`.
   - **Tầng 2 (Asymmetric Dwell-Time Filter)**: Tín hiệu thô phải giữ ổn định liên tục **`>= 2500ms` (2.5 giây)** mới xác nhận `OCCUPIED`, và **`>= 2000ms` (2.0 giây)** mới xác nhận `AVAILABLE`. Nhờ đó **người đi bộ đi ngang qua hoặc quơ tay < 2.5 giây sẽ bị bỏ qua hoàn toàn**, không ghi log giả hay đổi trạng thái slot.

---

## 3. Bảng Chân Các Thiết Bị Ngoại Vi Khác Trên ESP32 Controller

### [A] 2x Màn Hình LCD 2004 + Module I2C PCF8574
| Thiết bị | Địa chỉ I2C | VCC | GND | SDA | SCL | Lưu ý |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **LCD #1 (Cổng Vào)** | `0x27` | `5V / VIN` | `GND` | `GPIO 21` | `GPIO 22` | Để mặc định `A0, A1, A2` hở |
| **LCD #2 (Cổng Ra)** | `0x26` | `5V / VIN` | `GND` | `GPIO 21` | `GPIO 22` | **Hàn nối 2 điểm đồng tại chân `A0`** |

### [B] Đầu Đọc Thẻ RFID RC522 (SPI — CHỈ 3.3V)
| Chân RC522 | Chân ESP32 | Lưu ý |
| :--- | :--- | :--- |
| `SDA (SS)` | `GPIO 5` | |
| `SCK` | `GPIO 18` | |
| `MOSI` | `GPIO 23` | |
| `MISO` | `GPIO 19` | |
| `RST` | `GPIO 27` | |
| `GND` | `GND` | Nối chung GND hệ thống |
| `3.3V` | `3V3` | **TUYỆT ĐỐI KHÔNG CẤP 5V** |

### [C] 2x Động Cơ Servo Barrier (SG90 / MG996R)
| Thiết bị | Dây Tín hiệu (Cam/Vàng) | Dây Nguồn (Đỏ) | Dây Mass (Nâu/Đen) |
| :--- | :--- | :--- | :--- |
| **Servo Cổng Vào** | `GPIO 13` | Nguồn **5V rời >= 2A** | **GND chung** với ESP32 |
| **Servo Cổng Ra** | `GPIO 14` | Nguồn **5V rời >= 2A** | **GND chung** với ESP32 |

> ⚠️ **Quan trọng về nguồn**: Không cấp nguồn Servo (đặc biệt MG996R) từ chân `VIN`/`5V` lấy qua cáp USB máy tính. Khi servo kéo tải, sụt áp sẽ làm ESP32 tự reset liên tục. Dùng Adapter 5V >= 2A (hoặc mạch hạ áp LM2596/XL4015) cấp riêng cho 2 Servo + 2 LCD + 2 ESP32-CAM, đồng thời **nối chung dây GND** tất cả lại với nhau.

### [D] Cảm Biến Hồng Ngoại Cổng (Tùy Chọn Mở Rộng)
Mặc định trong firmware để `false` để ưu tiên 4 cảm biến slot Flying Fish. Nếu muốn gắn thêm:
- IR phát hiện xe cổng vào: `GPIO 25`
- IR phát hiện xe cổng ra: `GPIO 26`

### [E] Còi Báo Hiệu Buzzer (Active Buzzer 3.3V–5V — GPIO 4)
Dùng **1 còi Active Buzzer** (loại tự phát tiếng khi cấp mức `HIGH`) gắn chung cho cả hệ thống đọc thẻ RFID:

| Loại Buzzer | Chân tín hiệu / Dương | Chân Âm (`-`) | Chân nguồn (`VCC`, nếu có 3 chân) |
| :--- | :--- | :--- | :--- |
| **Buzzer Active 2 chân (`+` / `-`)** | Chân dài `(+)`: nối **`GPIO 4`** | Chân ngắn `(-)`: nối **`GND`** | *(Không có)* |
| **Module Buzzer 3 chân (`VCC / GND / I/O`)** | Chân **`I/O` (hoặc `S`)**: nối **`GPIO 4`** | Chân **`GND`**: nối **`GND`** | **`VCC`**: nối **`3V3`** (hoặc `5V`) |

> **Lưu ý nếu dùng module Buzzer kích mức `LOW`** (cắm vào là kêu liên tục): mở file `embedded/esp32-controller/esp32-controller.ino` và đổi `#define BUZZER_ACTIVE_HIGH 1` thành `0`. Nếu dùng **Active Buzzer 2 chân thường** hoặc module kích `HIGH`, giữ nguyên `1`.

#### Quy ước 3 kiểu tiếng còi phản hồi:
| Tình huống | Kiểu âm thanh | Thời lượng | Nguồn kích hoạt |
| :--- | :--- | :--- | :--- |
| **Vừa quẹt thẻ RFID (Mặc định)** | **Bíp 1 cái ngắn** | `1 × 80ms` | Ngay lập tức tại ESP32 (`0ms` độ trễ) |
| **Quẹt thẻ ĐÚNG / Hợp lệ** | **Bíp 2 cái nhanh** | `2 × 70ms` (nghỉ `60ms`) | Server gửi `parking/cmd/buzzer` (`pattern: "success"`) |
| **Quẹt thẻ SAI / Từ chối / Lỗi** | **Bíp 1 cái dài** | `1 × 600ms` | Server gửi `parking/cmd/buzzer` (`pattern: "error"`) |

> Có thể gõ `BUZZER:TAP`, `BUZZER:OK`, `BUZZER:ERR` trong **Serial Monitor (115200 baud)** để test nhanh 3 kiểu tiếng còi.

---

## 4. Kết Nối & Nạp Firmware Cho 2x ESP32-CAM (Cổng Vào + Cổng Ra)

| Camera | Vai trò | Firmware (Arduino IDE) | PlatformIO Env | URL Stream mặc định |
| :--- | :--- | :--- | :--- | :--- |
| **ESP32-CAM #1** | Cổng Vào (`ENTRY`) | `embedded/esp32-cam/esp32-cam.ino` | `esp32cam-entry` | `http://<IP_1>:81/stream` *(gợi ý tĩnh `192.168.1.50`)* |
| **ESP32-CAM #2** | Cổng Ra (`EXIT`) | `embedded/esp32-cam-exit/esp32-cam-exit.ino` | `esp32cam-exit` | `http://<IP_2>:81/stream` *(gợi ý tĩnh `192.168.1.51`)* |

### Sơ đồ nạp code ESP32-CAM qua mạch USB-TTL (FTDI / CP2102):
```
USB-TTL (FTDI 5V)       ESP32-CAM AI-Thinker
  5V   --------------->   5V   (Không dùng nguồn 3.3V yếu dòng của FTDI!)
  GND  --------------->   GND
  TX   --------------->   U0R  (GPIO 3)
  RX   --------------->   U0T  (GPIO 1)
                          IO0 <---> GND  (Chỉ nối tắt khi nạp firmware!)
```
1. Nối **`IO0` xuống `GND`** -> Bấm nút **RST** trên ESP32-CAM -> Bấm **Upload** trên Arduino IDE (Board: `AI Thinker ESP32-CAM`, Partition: `Huge APP (3MB No OTA)`).
2. Nạp xong **BẮT BUỘC rút dây nối `IO0 - GND`** -> Bấm lại nút **RST** -> Mở Serial Monitor (115200 baud) để xem địa chỉ IP.
3. Trên giao diện Web (**Vận hành Cổng**), chọn nguồn **ESP32-CAM** cho từng cổng Vào / Ra và nhập IP tương ứng (ví dụ `192.168.1.50` và `192.168.1.51`). Luồng video đi qua `StreamHub` zero-decode tại `server.py` nên mượt ở **25–30 FPS** và không xung đột socket.

/*
 * ============================================================================
 * HỆ THỐNG BÃI ĐỖ XE THÔNG MINH AI (PBL4-MIX)
 * FIRMWARE BỘ ĐIỀU KHIỂN TRUNG TÂM ESP32 THỨ 2 (GIAO THỨC MQTT)
 * ============================================================================
 *
 * 1. SƠ ĐỒ ĐẤU NỐI CHÂN (PINOUT CHUẨN THEO BẢNG THIẾT KẾ):
 * ----------------------------------------------------------------------------
 * [A] MÀN HÌNH LCD 2004 #1 (CỔNG VÀO - I2C 0x27):
 *     - GND  ---> GND chung
 *     - VCC  ---> 5V (Chân VIN trên ESP32 hoặc nguồn 5V ngoài)
 *     - SDA  ---> GPIO 21
 *     - SCL  ---> GPIO 22
 *
 * [B] MÀN HÌNH LCD 2004 #2 (CỔNG RA - I2C 0x26):
 *     - GND  ---> GND chung
 *     - VCC  ---> 5V
 *     - SDA  ---> GPIO 21 (Mắc song song chung đường SDA với LCD #1)
 *     - SCL  ---> GPIO 22 (Mắc song song chung đường SCL với LCD #1)
 *     * LƯU Ý: Hàn nối 2 điểm đồng tại chân A0 trên module I2C của LCD #2
 *              để đổi địa chỉ từ 0x27 sang 0x26.
 *
 * [C] ĐỘNG CƠ SERVO BARRIER (SG90 / MG996R):
 *     - Servo 1 (Barrier Cổng Vào) : Dây tín hiệu (Cam/Vàng) ---> GPIO 13
 *     - Servo 2 (Barrier Cổng Ra)  : Dây tín hiệu (Cam/Vàng) ---> GPIO 14
 *     - VCC (Đỏ)                   : Nguồn 5V ngoài (Khuyên dùng nguồn rời >= 2A)
 *     - GND (Nâu/Đen)              : Nối chung với GND của ESP32
 *
 * [D] 4 CẢM BIẾN VỊ TRÍ ĐỖ MH-SENSOR-SERIES (FLYING FISH - ACTIVE LOW):
 *     * LƯU Ý NGUỒN: Cấp VCC = 3.3V (chân 3V3) để xuất tín hiệu logic 3.3V an toàn cho ESP32!
 *     - Slot 1 (A01) : VCC->3V3, GND->GND, OUT ---> GPIO 32
 *     - Slot 2 (A02) : VCC->3V3, GND->GND, OUT ---> GPIO 33
 *     - Slot 3 (B01) : VCC->3V3, GND->GND, OUT ---> GPIO 34 (Chỉ Input)
 *     - Slot 4 (B02) : VCC->3V3, GND->GND, OUT ---> GPIO 35 (Chỉ Input)
 *
 * [D2] CẢM BIẾN CỔNG TÙY CHỌN (NẾU LẮP THÊM):
 *     - IR kích hoạt Cổng vào (tùy chọn) : OUT ---> GPIO 25
 *     - IR kích hoạt Cổng ra (tùy chọn)  : OUT ---> GPIO 26
 *
 * [E] ĐẦU ĐỌC THẺ TỪ RFID RC522 (GIAO TIẾP SPI):
 *     - SDA (SS) ---> GPIO 5
 *     - SCK      ---> GPIO 18
 *     - MOSI     ---> GPIO 23
 *     - MISO     ---> GPIO 19
 *     - RST      ---> GPIO 27
 *     - GND      ---> GND chung
 *     - 3.3V     ---> Chân 3V3 trên ESP32 (TUYỆT ĐỐI KHÔNG CẤP 5V CHO RC522!)
 *
 * [F] CÒI BÁO HIỆU (ACTIVE BUZZER 3.3V-5V - 1 chiếc dùng chung):
 *     - VCC / (+) / I/O ---> GPIO 4
 *     - GND / (-)       ---> GND chung
 *     * Quy ước âm thanh:
 *       + Bíp 1 cái ngắn (80ms)   : Mặc định ngay khi có quẹt thẻ RFID
 *       + Bíp 2 cái nhanh (2x70ms): Quẹt thẻ đúng / hợp lệ (vào/ra/gán thẻ OK)
 *       + Bíp 1 cái dài (600ms)   : Quẹt thẻ sai / từ chối / lỗi
 *
 * 2. THƯ VIỆN CẦN CÀI TRONG ARDUINO IDE (Sketch -> Include Library -> Manage Libraries):
 *     - "PubSubClient" by Nick O'Leary
 *     - "MFRC522" by GithubCommunity
 *     - "LiquidCrystal I2C" by Frank de Brabander
 *     - "ESP32Servo" by Kevin Harrington, John K. Bennett
 * ============================================================================
 */

#include <WiFi.h>
#include <Wire.h>
#include <SPI.h>
#include <PubSubClient.h>
#include <MFRC522.h>
#include <LiquidCrystal_I2C.h>
#include <ESP32Servo.h>

// ===================== 1. CẤU HÌNH WIFI & MQTT SERVER =====================
const char* WIFI_SSID     = "ඞ";      // <-- Đổi tên WiFi (2.4GHz)
const char* WIFI_PASSWORD = "Laminarflow"; // <-- Đổi mật khẩu WiFi

// Địa chỉ IP LAN của máy tính đang chạy lệnh ./start.sh (xem trên màn hình Terminal hoặc trang Thiết bị)
const char* MQTT_SERVER   = "10.161.228.183";       // <-- IP LAN hiện tại của máy bạn (đổi nếu đổi mạng WiFi)
const uint16_t MQTT_PORT  = 1883;
const char* DEVICE_ID     = "ESP32-CTRL-01";
const char* FIRMWARE_VER  = "2.1.0-MQTT";

// ===================== 2. ĐỊNH NGHĨA CHÂN PHẦN CỨNG (GPIO) =====================
// I2C cho 2 màn hình LCD 2004
#define I2C_SDA_PIN         21
#define I2C_SCL_PIN         22
#define LCD1_ADDR           0x27  // LCD Cổng vào (Mặc định)
#define LCD2_ADDR           0x26  // LCD Cổng ra (Đã hàn nối chân A0)

// Servo điều khiển thanh chắn Barrier
#define SERVO_ENTRY_PIN     13    // Servo Cổng vào
#define SERVO_EXIT_PIN      14    // Servo Cổng ra
#define SERVO_OPEN_ANGLE    90    // Góc mở thanh chắn (độ)
#define SERVO_CLOSE_ANGLE   0     // Góc đóng thanh chắn (độ)

// 4 Cảm biến slot bãi xe MH-Sensor-Series (Flying Fish) — Active LOW (LOW = Có xe, HIGH = Trống)
#define SLOT_COUNT                4
#define SLOT_1_PIN                32    // Slot A01
#define SLOT_2_PIN                33    // Slot A02
#define SLOT_3_PIN                34    // Slot B01 (Input-only GPIO34)
#define SLOT_4_PIN                35    // Slot B02 (Input-only GPIO35)

// Tham số bộ lọc chống nhiễu 2 tầng cho Flying Fish (bỏ qua người đi ngang qua < 2.5s)
#define SLOT_SAMPLE_INTERVAL_MS   50    // Lấy mẫu mỗi 50ms (20Hz)
#define SLOT_WINDOW_SIZE          20    // Trung bình trượt 20 mẫu (1.0 giây)
#define SLOT_OCCUPY_PCT           75    // >= 75% (15/20 mẫu LOW) mới coi là tín hiệu thô có xe
#define SLOT_FREE_PCT             25    // <= 25% (5/20 mẫu LOW) mới coi là tín hiệu thô trống
#define SLOT_OCCUPY_DWELL_MS      2500  // Giữ ổn định >= 2.5 giây mới xác nhận ĐÃ CÓ XE
#define SLOT_FREE_DWELL_MS        2000  // Giữ ổn định >= 2.0 giây mới xác nhận ĐÃ TRỐNG

// Cảm biến cổng tùy chọn (mặc định tắt false để không xung đột 4 slot Flying Fish)
#define IR_ENTRY_TRIG_PIN         25
#define IR_EXIT_TRIG_PIN          26
#define IR_ENTRY_SAFE_PIN         -1
#define IR_EXIT_SAFE_PIN          -1
#define ENABLE_IR_ENTRY_TRIG      false
#define ENABLE_IR_ENTRY_SAFE      false
#define ENABLE_IR_EXIT_TRIG       false
#define ENABLE_IR_EXIT_SAFE       false

// Đầu đọc thẻ RFID RC522 (SPI)
#define RFID_SS_PIN         5     // SDA / SS
#define RFID_SCK_PIN        18    // SCK
#define RFID_MOSI_PIN       23    // MOSI
#define RFID_MISO_PIN       19    // MISO
#define RFID_RST_PIN        27    // RST

// Còi báo hiệu (Active Buzzer - 1 chiếc dùng chung)
#define BUZZER_PIN          4     // Nối chân tín hiệu (+) / I/O của Buzzer vào GPIO 4
#define BUZZER_ACTIVE_HIGH  1     // 1: Kích mức HIGH để kêu (phổ biến); 0: Module còi kích mức LOW

// ===================== 3. KHỞI TẠO ĐỐI TƯỢNG PHẦN CỨNG =====================
WiFiClient espClient;
PubSubClient mqtt(espClient);

LiquidCrystal_I2C lcdEntry(LCD1_ADDR, 20, 4);
LiquidCrystal_I2C lcdExit(LCD2_ADDR, 20, 4);
MFRC522 rfid(RFID_SS_PIN, RFID_RST_PIN);

Servo servoEntry;
Servo servoExit;

// ===================== 4. BIẾN TRẠNG THÁI (NON-BLOCKING) =====================
bool barrierEntryOpen = false;
bool barrierExitOpen  = false;
unsigned long entryCloseDeadline = 0;
unsigned long exitCloseDeadline  = 0;

bool lastIrEntryTrig = false;
bool lastIrEntrySafe = false;
bool lastIrExitTrig  = false;
bool lastIrExitSafe  = false;
unsigned long lastIrCheckMs = 0;

struct SlotFilterState {
  uint8_t slotIndex;
  const char* code;
  int pin;
  uint8_t window[SLOT_WINDOW_SIZE];
  uint8_t idx;
  uint8_t count;
  uint8_t sum;
  bool smoothedActive;
  bool pendingState;
  bool confirmedOccupied;
  unsigned long candidateSinceMs;
  float ratio;
};

SlotFilterState slotFilters[SLOT_COUNT] = {
  {1, "A01", SLOT_1_PIN, {0}, 0, 0, 0, false, false, false, 0, 0.0f},
  {2, "A02", SLOT_2_PIN, {0}, 0, 0, 0, false, false, false, 0, 0.0f},
  {3, "B01", SLOT_3_PIN, {0}, 0, 0, 0, false, false, false, 0, 0.0f},
  {4, "B02", SLOT_4_PIN, {0}, 0, 0, 0, false, false, false, 0, 0.0f}
};
unsigned long lastSlotSampleMs = 0;

String lastCardUid = "";
unsigned long lastCardTimeMs = 0;

uint8_t buzzerTransitionsRemaining = 0;
bool buzzerStateOn = false;
unsigned long buzzerLastTransitionMs = 0;
unsigned long buzzerOnDurationMs = 80;
unsigned long buzzerOffDurationMs = 60;

unsigned long lastHeartbeatMs = 0;
unsigned long lastMqttRetryMs = 0;

// ===================== 5. HÀM TIỆN ÍCH JSON & HIỂN THỊ LCD =====================
// Trích xuất giá trị chuỗi từ JSON nhẹ nhàng, không phụ thuộc phiên bản ArduinoJson
String jsonGetString(const String& json, const char* key, const String& defaultVal = "") {
  String pattern = String("\"") + key + "\":";
  int idx = json.indexOf(pattern);
  if (idx < 0) return defaultVal;
  idx += pattern.length();
  while (idx < (int)json.length() && (json[idx] == ' ' || json[idx] == '\t')) idx++;
  if (idx >= (int)json.length()) return defaultVal;

  if (json[idx] == '"') {
    idx++;
    String out = "";
    while (idx < (int)json.length() && json[idx] != '"') {
      if (json[idx] == '\\' && idx + 1 < (int)json.length()) idx++;
      out += json[idx++];
    }
    return out;
  } else {
    int endIdx = idx;
    while (endIdx < (int)json.length() && json[endIdx] != ',' && json[endIdx] != '}' && json[endIdx] != ' ') {
      endIdx++;
    }
    return json.substring(idx, endIdx);
  }
}

long jsonGetInt(const String& json, const char* key, long defaultVal = 0) {
  String val = jsonGetString(json, key, "");
  if (val.length() == 0) return defaultVal;
  return val.toInt();
}

// In 1 dòng chuẩn 20 ký tự lên LCD (tự động bù khoảng trắng xóa chữ cũ)
void printLcdLine(LiquidCrystal_I2C &lcd, uint8_t row, const String &text) {
  char buf[21];
  String clean = text;
  if (clean.length() > 20) clean = clean.substring(0, 20);
  snprintf(buf, sizeof(buf), "%-20s", clean.c_str());
  lcd.setCursor(0, row);
  lcd.print(buf);
}

void updateLcdScreen(uint8_t lcdIndex, const String &l1, const String &l2, const String &l3, const String &l4) {
  LiquidCrystal_I2C &target = (lcdIndex == 2) ? lcdExit : lcdEntry;
  printLcdLine(target, 0, l1);
  printLcdLine(target, 1, l2);
  printLcdLine(target, 2, l3);
  printLcdLine(target, 3, l4);
}

// ===================== 6. ĐIỀU KHIỂN SERVO BARRIER =====================
void setEntryBarrier(bool open, unsigned long autoCloseMs = 6000) {
  servoEntry.write(open ? SERVO_OPEN_ANGLE : SERVO_CLOSE_ANGLE);
  barrierEntryOpen = open;
  if (open && autoCloseMs > 0) {
    entryCloseDeadline = millis() + autoCloseMs;
  } else {
    entryCloseDeadline = 0;
  }
  Serial.printf("[BARRIER VÀO - GPIO13] -> %s\n", open ? "MỞ (90 độ)" : "ĐÓNG (0 độ)");
}

void setExitBarrier(bool open, unsigned long autoCloseMs = 6000) {
  servoExit.write(open ? SERVO_OPEN_ANGLE : SERVO_CLOSE_ANGLE);
  barrierExitOpen = open;
  if (open && autoCloseMs > 0) {
    exitCloseDeadline = millis() + autoCloseMs;
  } else {
    exitCloseDeadline = 0;
  }
  Serial.printf("[BARRIER RA - GPIO14]  -> %s\n", open ? "MỞ (90 độ)" : "ĐÓNG (0 độ)");
}

// ===================== 6B. ĐIỀU KHIỂN CÒI BÁO HIỆU BUZZER (NON-BLOCKING) =====================
void setBuzzerOutput(bool on) {
  if (BUZZER_PIN < 0) return;
  digitalWrite(BUZZER_PIN, BUZZER_ACTIVE_HIGH ? (on ? HIGH : LOW) : (on ? LOW : HIGH));
}

void startBuzzerPattern(uint8_t count, unsigned long onMs, unsigned long offMs = 60) {
  if (BUZZER_PIN < 0) return;
  if (count < 1) count = 1;
  if (count > 10) count = 10;
  if (onMs < 30) onMs = 30;
  if (onMs > 2500) onMs = 2500;
  if (offMs < 30) offMs = 30;
  if (offMs > 1000) offMs = 1000;

  // Cho phép ghi đè ngay lập tức nếu vừa phát tiếng bíp chạm thẻ mà Server trả kết quả về
  buzzerOnDurationMs = onMs;
  buzzerOffDurationMs = offMs;
  buzzerStateOn = true;
  buzzerTransitionsRemaining = (count * 2) - 1;
  buzzerLastTransitionMs = millis();
  setBuzzerOutput(true);
}

// Mặc định khi có quẹt thẻ: bíp 1 cái ngắn
void beepCardTap() {
  Serial.println("[BUZZER - GPIO4] -> 1 bíp ngắn (Mặc định quẹt thẻ)");
  startBuzzerPattern(1, 80, 60);
}

// Khi quẹt thẻ ĐÚNG / hợp lệ: bíp 2 cái nhanh
void beepSuccess() {
  Serial.println("[BUZZER - GPIO4] -> 2 bíp nhanh (Quẹt đúng / Hợp lệ)");
  startBuzzerPattern(2, 70, 60);
}

// Khi quẹt thẻ SAI / từ chối: bíp 1 cái dài
void beepError() {
  Serial.println("[BUZZER - GPIO4] -> 1 bíp dài (Quẹt sai / Từ chối)");
  startBuzzerPattern(1, 600, 100);
}

void pollBuzzer() {
  if (buzzerTransitionsRemaining == 0) return;
  unsigned long now = millis();
  unsigned long phaseMs = buzzerStateOn ? buzzerOnDurationMs : buzzerOffDurationMs;
  if (now - buzzerLastTransitionMs >= phaseMs) {
    buzzerLastTransitionMs = now;
    buzzerTransitionsRemaining--;
    buzzerStateOn = !buzzerStateOn;
    setBuzzerOutput(buzzerStateOn);
  }
}

// ===================== 7. GIAO TIẾP MQTT VỚI SERVER =====================
void publishSlotsTelemetry(const char* sourceTag = "FLYING_FISH_FILTER") {
  if (!mqtt.connected()) return;
  String payload = "{\"deviceId\":\"";
  payload += DEVICE_ID;
  payload += "\",\"sensorModel\":\"MH-Sensor-Series\",\"source\":\"";
  payload += sourceTag;
  payload += "\",\"confirmed\":true,\"slots\":[";
  for (int i = 0; i < SLOT_COUNT; i++) {
    if (i > 0) payload += ",";
    payload += "{\"slot\":";
    payload += String(slotFilters[i].slotIndex);
    payload += ",\"code\":\"";
    payload += slotFilters[i].code;
    payload += "\",\"pin\":";
    payload += String(slotFilters[i].pin);
    payload += ",\"occupied\":";
    payload += (slotFilters[i].confirmedOccupied ? "true" : "false");
    payload += ",\"confirmed\":true";
    payload += ",\"pending\":";
    payload += (slotFilters[i].pendingState != slotFilters[i].confirmedOccupied ? "true" : "false");
    payload += ",\"ratio\":";
    payload += String(slotFilters[i].ratio, 2);
    payload += "}";
  }
  payload += "]}";
  mqtt.publish("parking/events/slots", payload.c_str());
}

void publishStatus() {
  if (!mqtt.connected()) return;
  String slotsJson = "[";
  for (int i = 0; i < SLOT_COUNT; i++) {
    if (i > 0) slotsJson += ",";
    slotsJson += "{\"slot\":";
    slotsJson += String(slotFilters[i].slotIndex);
    slotsJson += ",\"pin\":";
    slotsJson += String(slotFilters[i].pin);
    slotsJson += ",\"occupied\":";
    slotsJson += (slotFilters[i].confirmedOccupied ? "true" : "false");
    slotsJson += ",\"confirmed\":true,\"ratio\":";
    slotsJson += String(slotFilters[i].ratio, 2);
    slotsJson += "}";
  }
  slotsJson += "]";

  char payload[768];
  snprintf(
    payload,
    sizeof(payload),
    "{\"deviceId\":\"%s\",\"online\":true,\"ip\":\"%s\",\"rssi\":%d,\"firmware\":\"%s\","
    "\"barrierEntry\":\"%s\",\"barrierExit\":\"%s\",\"irEntry\":%s,\"irEntrySafety\":%s,"
    "\"irExit\":%s,\"irExitSafety\":%s,\"slots\":%s}",
    DEVICE_ID,
    WiFi.localIP().toString().c_str(),
    WiFi.RSSI(),
    FIRMWARE_VER,
    barrierEntryOpen ? "OPEN" : "CLOSED",
    barrierExitOpen ? "OPEN" : "CLOSED",
    lastIrEntryTrig ? "true" : "false",
    lastIrEntrySafe ? "true" : "false",
    lastIrExitTrig ? "true" : "false",
    lastIrExitSafe ? "true" : "false",
    slotsJson.c_str()
  );
  mqtt.publish("parking/events/status", payload);
}

void publishAck(const String &commandId, const char* message) {
  if (!mqtt.connected() || commandId.length() == 0) return;
  char payload[200];
  snprintf(payload, sizeof(payload), "{\"commandId\":\"%s\",\"status\":\"COMPLETED\",\"message\":\"%s\"}", commandId.c_str(), message);
  mqtt.publish("parking/events/ack", payload);
}

void publishRfidEvent(const String &uid, const char* gate = "AUTO") {
  Serial.printf("[RFID RC522] Phát hiện thẻ UID: %s (Gate: %s)\n", uid.c_str(), gate);
  printLcdLine(lcdEntry, 3, "DANG XU LY THE...");

  if (mqtt.connected()) {
    char payload[160];
    snprintf(payload, sizeof(payload), "{\"deviceId\":\"%s\",\"uid\":\"%s\",\"gate\":\"%s\"}", DEVICE_ID, uid.c_str(), gate);
    mqtt.publish("parking/events/rfid", payload);
  } else {
    Serial.println("[CẢNH BÁO] Chưa kết nối MQTT tới Server!");
    printLcdLine(lcdEntry, 3, "LOI KET NOI SERVER!");
  }
}

void publishIrEvent(const char* sensorName, bool blocked) {
  Serial.printf("[IR SENSOR] %s -> %s\n", sensorName, blocked ? "CÓ XE (LOW)" : "TRỐNG (HIGH)");
  if (!mqtt.connected()) return;
  char payload[160];
  snprintf(
    payload,
    sizeof(payload),
    "{\"deviceId\":\"%s\",\"sensor\":\"%s\",\"blocked\":%s}",
    DEVICE_ID,
    sensorName,
    blocked ? "true" : "false"
  );
  mqtt.publish("parking/events/ir", payload);
}

// Xử lý lệnh từ Server gửi xuống qua MQTT
void onMqttMessage(char* topic, byte* payload, unsigned int length) {
  String msg = "";
  msg.reserve(length + 1);
  for (unsigned int i = 0; i < length; i++) {
    msg += (char)payload[i];
  }
  String topicStr = String(topic);
  Serial.printf("[MQTT NHẬN] Topic: %s | Payload: %s\n", topic, msg.c_str());

  String commandId = jsonGetString(msg, "commandId", "");

  if (topicStr == "parking/cmd/barrier") {
    String gate = jsonGetString(msg, "gate", "ENTRY");
    String action = jsonGetString(msg, "action", "OPEN");
    long autoCloseMs = jsonGetInt(msg, "autoCloseMs", 6000);
    bool shouldOpen = (action == "OPEN");

    if (gate == "EXIT") {
      setExitBarrier(shouldOpen, autoCloseMs);
      publishAck(commandId, shouldOpen ? "Exit barrier opened" : "Exit barrier closed");
    } else {
      setEntryBarrier(shouldOpen, autoCloseMs);
      publishAck(commandId, shouldOpen ? "Entry barrier opened" : "Entry barrier closed");
    }
    publishStatus();
  }
  else if (topicStr == "parking/cmd/lcd") {
    long lcdNum = jsonGetInt(msg, "lcd", 1);
    String l1 = jsonGetString(msg, "line1", "");
    String l2 = jsonGetString(msg, "line2", "");
    String l3 = jsonGetString(msg, "line3", "");
    String l4 = jsonGetString(msg, "line4", "");
    updateLcdScreen((uint8_t)lcdNum, l1, l2, l3, l4);
    publishAck(commandId, "LCD updated");
  }
  else if (topicStr == "parking/cmd/buzzer") {
    String pattern = jsonGetString(msg, "pattern", "");
    pattern.toLowerCase();
    if (pattern == "success" || pattern == "ok") {
      beepSuccess();
    } else if (pattern == "error" || pattern == "fail") {
      beepError();
    } else if (pattern == "tap" || pattern == "default") {
      beepCardTap();
    } else {
      long count = jsonGetInt(msg, "count", 2);
      long durationMs = jsonGetInt(msg, "durationMs", 80);
      long gapMs = jsonGetInt(msg, "gapMs", 60);
      startBuzzerPattern((uint8_t)count, (unsigned long)durationMs, (unsigned long)gapMs);
    }
    publishAck(commandId, "Buzzer triggered");
  }
  else if (topicStr == "parking/cmd/status") {
    publishStatus();
    publishAck(commandId, "Status synced");
  }
}

// ===================== 8. QUÉT BUS I2C & KIỂM TRA PHẦN CỨNG =====================
void scanI2CBus() {
  Serial.println("\n--- ĐANG QUÉT ĐỊA CHỈ I2C (SDA=GPIO21, SCL=GPIO22) ---");
  int found = 0;
  for (byte address = 1; address < 127; address++) {
    Wire.beginTransmission(address);
    byte error = Wire.endTransmission();
    if (error == 0) {
      Serial.printf(" -> Tìm thấy thiết bị I2C tại địa chỉ: 0x%02X", address);
      if (address == LCD1_ADDR) Serial.print(" (LCD #1 - Cổng vào)");
      if (address == LCD2_ADDR) Serial.print(" (LCD #2 - Cổng ra)");
      Serial.println();
      found++;
    }
  }
  if (found == 0) {
    Serial.println(" [!] Không tìm thấy màn hình I2C nào! Hãy kiểm tra dây SDA(21), SCL(22) và nguồn 5V.");
  }
  Serial.println("------------------------------------------------------\n");
}

// ===================== 9. ĐỌC THẺ RFID, CẢM BIẾN IR & SERIAL =====================
void pollRfidReader() {
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) {
    return;
  }

  String uid = "";
  for (byte i = 0; i < rfid.uid.size; i++) {
    if (rfid.uid.uidByte[i] < 0x10) uid += "0";
    uid += String(rfid.uid.uidByte[i], HEX);
  }
  uid.toUpperCase();

  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();

  unsigned long now = millis();
  // Chống dội thẻ: bỏ qua nếu cùng 1 thẻ quẹt liên tiếp trong vòng 2 giây
  if (uid == lastCardUid && (now - lastCardTimeMs) < 2000) {
    return;
  }
  lastCardUid = uid;
  lastCardTimeMs = now;

  // Bíp 1 cái ngắn mặc định ngay khi phát hiện có quẹt thẻ RFID
  beepCardTap();

  publishRfidEvent(uid, "AUTO");
}

void pollSlotFlyingFishSensors() {
  unsigned long now = millis();
  if (now - lastSlotSampleMs < SLOT_SAMPLE_INTERVAL_MS) return;
  lastSlotSampleMs = now;

  bool anyTransition = false;

  for (int i = 0; i < SLOT_COUNT; i++) {
    SlotFilterState &s = slotFilters[i];
    // MH-Sensor-Series (Flying Fish): OUT = LOW khi có vật cản/xe, HIGH khi trống
    uint8_t sample = (digitalRead(s.pin) == LOW) ? 1 : 0;

    if (s.count == SLOT_WINDOW_SIZE) {
      s.sum -= s.window[s.idx];
    } else {
      s.count++;
    }
    s.window[s.idx] = sample;
    s.sum += sample;
    s.idx = (s.idx + 1) % SLOT_WINDOW_SIZE;
    s.ratio = (s.count > 0) ? ((float)s.sum / (float)s.count) : 0.0f;

    if (s.count < SLOT_WINDOW_SIZE) continue;

    // Tầng 1: Hysteresis trên cửa sổ trượt 20 mẫu (1 giây)
    int pct = (int)((s.sum * 100) / s.count);
    if (!s.smoothedActive && pct >= SLOT_OCCUPY_PCT) {
      s.smoothedActive = true;
    } else if (s.smoothedActive && pct <= SLOT_FREE_PCT) {
      s.smoothedActive = false;
    }

    // Tầng 2: Dwell-Time bất đối xứng — bỏ qua người đi bộ ngang qua (< 2.5s)
    if (s.smoothedActive != s.pendingState) {
      s.pendingState = s.smoothedActive;
      s.candidateSinceMs = now;
      if (s.pendingState != s.confirmedOccupied) {
        Serial.printf(
          "[FLYING FISH] Slot %s (GPIO%d): phát hiện tín hiệu tạm (%s, ratio=%.2f) -> đang kiểm tra giữ ổn định...\n",
          s.code, s.pin, s.pendingState ? "CO VAT CAN" : "TRONG", s.ratio
        );
      }
    }

    unsigned long requiredDwellMs = s.pendingState ? SLOT_OCCUPY_DWELL_MS : SLOT_FREE_DWELL_MS;
    if (s.pendingState != s.confirmedOccupied && (now - s.candidateSinceMs) >= requiredDwellMs) {
      s.confirmedOccupied = s.pendingState;
      anyTransition = true;
      Serial.printf(
        "[FLYING FISH XAC NHAN] Slot %s (GPIO%d) -> %s (ratio=%.2f, on dinh >= %lu ms)\n",
        s.code, s.pin,
        s.confirmedOccupied ? "DA CO XE" : "DA TRONG",
        s.ratio,
        requiredDwellMs
      );
    }
  }

  if (anyTransition) {
    publishSlotsTelemetry("FLYING_FISH_CONFIRMED");
    publishStatus();
  }
}

void pollIrSensors() {
  unsigned long now = millis();
  if (now - lastIrCheckMs < 120) return; // Chu kỳ đọc 120ms chống nhiễu
  lastIrCheckMs = now;

  if (ENABLE_IR_ENTRY_TRIG && IR_ENTRY_TRIG_PIN >= 0) {
    bool trig = (digitalRead(IR_ENTRY_TRIG_PIN) == LOW);
    if (trig != lastIrEntryTrig) {
      lastIrEntryTrig = trig;
      publishIrEvent("ENTRY_TRIGGER", trig);
    }
  }

  if (ENABLE_IR_ENTRY_SAFE && IR_ENTRY_SAFE_PIN >= 0) {
    bool safe = (digitalRead(IR_ENTRY_SAFE_PIN) == LOW);
    if (safe != lastIrEntrySafe) {
      lastIrEntrySafe = safe;
      publishIrEvent("ENTRY_SAFETY", safe);
    }
  }

  if (ENABLE_IR_EXIT_TRIG && IR_EXIT_TRIG_PIN >= 0) {
    bool trig = (digitalRead(IR_EXIT_TRIG_PIN) == LOW);
    if (trig != lastIrExitTrig) {
      lastIrExitTrig = trig;
      publishIrEvent("EXIT_TRIGGER", trig);
    }
  }

  if (ENABLE_IR_EXIT_SAFE && IR_EXIT_SAFE_PIN >= 0) {
    bool safe = (digitalRead(IR_EXIT_SAFE_PIN) == LOW);
    if (safe != lastIrExitSafe) {
      lastIrExitSafe = safe;
      publishIrEvent("EXIT_SAFETY", safe);
    }
  }
}

void pollBarrierAutoClose() {
  unsigned long now = millis();

  // Tự động đóng Barrier Cổng vào (nếu không vướng cảm biến an toàn)
  if (barrierEntryOpen && entryCloseDeadline > 0 && now >= entryCloseDeadline) {
    if (ENABLE_IR_ENTRY_SAFE && lastIrEntrySafe) {
      // Còn xe dưới thanh chắn -> gia hạn thêm 2 giây
      entryCloseDeadline = now + 2000;
    } else {
      setEntryBarrier(false, 0);
      publishStatus();
    }
  }

  // Tự động đóng Barrier Cổng ra (nếu không vướng cảm biến an toàn)
  if (barrierExitOpen && exitCloseDeadline > 0 && now >= exitCloseDeadline) {
    if (ENABLE_IR_EXIT_SAFE && lastIrExitSafe) {
      exitCloseDeadline = now + 2000;
    } else {
      setExitBarrier(false, 0);
      publishStatus();
    }
  }
}

// Hỗ trợ gõ lệnh trực tiếp trong Serial Monitor (115200 baud) để test nhanh phần cứng
void pollSerialCommands() {
  if (!Serial.available()) return;
  String cmd = Serial.readStringUntil('\n');
  cmd.trim();
  if (cmd.length() == 0) return;

  if (cmd.equalsIgnoreCase("HELP")) {
    Serial.println("\n=== TẬP LỆNH TEST NHANH QUA SERIAL MONITOR ===");
    Serial.println("  STATUS               : Xem trạng thái WiFi, MQTT, I2C, 4 Slot Flying Fish, Barrier");
    Serial.println("  SLOT_TEST            : Đọc giá trị RAW và tỷ lệ lọc của 4 cảm biến Flying Fish");
    Serial.println("  SCAN:RFID-SEED-CAR-001: Giả lập quẹt thẻ RFID gửi lên Server");
    Serial.println("  BUZZER:TAP / OK / ERR: Test còi (1 bíp ngắn / 2 bíp nhanh / 1 bíp dài)");
    Serial.println("  OPEN_IN / CLOSE_IN   : Mở / Đóng Servo Cổng Vào (GPIO13)");
    Serial.println("  OPEN_OUT / CLOSE_OUT : Mở / Đóng Servo Cổng Ra (GPIO14)");
    Serial.println("  LCD_TEST             : Kiểm tra hiển thị 2 màn hình LCD 0x27 & 0x26");
    Serial.println("==============================================\n");
  }
  else if (cmd.equalsIgnoreCase("STATUS")) {
    scanI2CBus();
    Serial.printf("WiFi: %s (IP: %s, RSSI: %d dBm)\n",
                  WiFi.status() == WL_CONNECTED ? "ĐÃ KẾT NỐI" : "MẤT KẾT NỐI",
                  WiFi.localIP().toString().c_str(), WiFi.RSSI());
    Serial.printf("MQTT Server: %s:%d -> %s\n",
                  MQTT_SERVER, MQTT_PORT, mqtt.connected() ? "ĐÃ KẾT NỐI" : "CHƯA KẾT NỐI");
    Serial.printf("Barrier Vào (GPIO13): %s | Barrier Ra (GPIO14): %s\n",
                  barrierEntryOpen ? "MỞ" : "ĐÓNG", barrierExitOpen ? "MỞ" : "ĐÓNG");
    for (int i = 0; i < SLOT_COUNT; i++) {
      SlotFilterState &s = slotFilters[i];
      Serial.printf("Slot %s (GPIO%d): RAW=%s | Ratio=%.2f | XacNhan=%s\n",
                    s.code, s.pin, digitalRead(s.pin) == LOW ? "LOW" : "HIGH", s.ratio,
                    s.confirmedOccupied ? "CO XE" : "TRONG");
    }
  }
  else if (cmd.equalsIgnoreCase("SLOT_TEST")) {
    for (int i = 0; i < SLOT_COUNT; i++) {
      SlotFilterState &s = slotFilters[i];
      Serial.printf("Slot %s (GPIO%d) -> RAW=%s, WindowSum=%u/%u (%.0f%%), Occupied=%s\n",
                    s.code, s.pin, digitalRead(s.pin) == LOW ? "LOW(VatCan)" : "HIGH(Trong)",
                    s.sum, s.count, s.ratio * 100.0f,
                    s.confirmedOccupied ? "YES" : "NO");
    }
    publishSlotsTelemetry("MANUAL_TEST");
  }
  else if (cmd.startsWith("SCAN:")) {
    String uid = cmd.substring(5);
    uid.trim();
    uid.toUpperCase();
    beepCardTap();
    publishRfidEvent(uid, "AUTO");
  }
  else if (cmd.equalsIgnoreCase("BUZZER:TAP") || cmd.equalsIgnoreCase("BUZZER_TEST")) {
    beepCardTap();
  }
  else if (cmd.equalsIgnoreCase("BUZZER:OK")) {
    beepSuccess();
  }
  else if (cmd.equalsIgnoreCase("BUZZER:ERR")) {
    beepError();
  }
  else if (cmd.equalsIgnoreCase("OPEN_IN")) {
    setEntryBarrier(true, 8000);
    publishStatus();
  }
  else if (cmd.equalsIgnoreCase("CLOSE_IN")) {
    setEntryBarrier(false, 0);
    publishStatus();
  }
  else if (cmd.equalsIgnoreCase("OPEN_OUT")) {
    setExitBarrier(true, 8000);
    publishStatus();
  }
  else if (cmd.equalsIgnoreCase("CLOSE_OUT")) {
    setExitBarrier(false, 0);
    publishStatus();
  }
  else if (cmd.equalsIgnoreCase("LCD_TEST")) {
    updateLcdScreen(1, "== TEST LCD 1 OK ==", "DIA CHI I2C: 0x27", "CONG VAO CHINH", "SDA:21 - SCL:22");
    updateLcdScreen(2, "== TEST LCD 2 OK ==", "DIA CHI I2C: 0x26", "CONG RA CHINH", "DA HAN CHAN A0");
    Serial.println("[TEST] Đã xuất nội dung kiểm tra ra 2 màn hình LCD!");
  }
}

// ===================== 10. KẾT NỐI WIFI & MQTT TỰ ĐỘNG =====================
void ensureConnections() {
  if (WiFi.status() != WL_CONNECTED) {
    return; // WiFi đang tự động reconnect ở chế độ nền
  }

  if (!mqtt.connected()) {
    unsigned long now = millis();
    if (now - lastMqttRetryMs > 3000) {
      lastMqttRetryMs = now;
      Serial.printf("[MQTT] Đang kết nối tới Broker %s:%d ...\n", MQTT_SERVER, MQTT_PORT);
      if (mqtt.connect(DEVICE_ID)) {
        Serial.println("[MQTT] -> ĐÃ KẾT NỐI THÀNH CÔNG TỚI SERVER! (Subscribed: parking/cmd/{barrier,lcd,status,buzzer})");
        mqtt.subscribe("parking/cmd/#");
        publishStatus();
      } else {
        Serial.printf("[MQTT] Kết nối thất bại (rc=%d). Thử lại sau 3 giây...\n", mqtt.state());
      }
    }
  }
}

// ===================== 11. SETUP & LOOP CHÍNH =====================
void setup() {
  Serial.begin(115200);
  delay(300);
  Serial.println("\n=======================================================");
  Serial.println("   KHỞI ĐỘNG BỘ ĐIỀU KHIỂN TRUNG TÂM ESP32 (MQTT)     ");
  Serial.println("=======================================================");

  // 1. Khởi tạo Bus I2C (SDA = 21, SCL = 22) và 2 màn hình LCD 2004
  Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);
  scanI2CBus();

  lcdEntry.init();
  lcdEntry.backlight();
  updateLcdScreen(1, "=== BAI DO XE AI ===", "KHOI DONG CONG VAO", "I2C ADDR: 0x27", "DANG KET NOI WIFI...");

  lcdExit.init();
  lcdExit.backlight();
  updateLcdScreen(2, "=== BAI DO XE AI ===", "KHOI DONG CONG RA", "I2C ADDR: 0x26", "DANG KET NOI WIFI...");

  // 2. Khởi tạo 4 cảm biến vị trí đỗ MH-Sensor-Series (Flying Fish) — Input trực tiếp
  for (int i = 0; i < SLOT_COUNT; i++) {
    pinMode(slotFilters[i].pin, INPUT);
  }
  if (ENABLE_IR_ENTRY_TRIG && IR_ENTRY_TRIG_PIN >= 0) pinMode(IR_ENTRY_TRIG_PIN, INPUT_PULLUP);
  if (ENABLE_IR_EXIT_TRIG && IR_EXIT_TRIG_PIN >= 0) pinMode(IR_EXIT_TRIG_PIN, INPUT_PULLUP);

  // 3. Khởi tạo Còi báo hiệu Active Buzzer (GPIO 4) & 2 động cơ Servo Barrier (GPIO13 & GPIO14)
  if (BUZZER_PIN >= 0) {
    pinMode(BUZZER_PIN, OUTPUT);
    setBuzzerOutput(false);
  }
  ESP32PWM::allocateTimer(0);
  ESP32PWM::allocateTimer(1);
  servoEntry.setPeriodHertz(50);
  servoExit.setPeriodHertz(50);
  servoEntry.attach(SERVO_ENTRY_PIN, 500, 2400);
  servoExit.attach(SERVO_EXIT_PIN, 500, 2400);
  setEntryBarrier(false, 0);
  setExitBarrier(false, 0);

  // 4. Khởi tạo Bus SPI & Đầu đọc thẻ RFID RC522
  SPI.begin(RFID_SCK_PIN, RFID_MISO_PIN, RFID_MOSI_PIN, RFID_SS_PIN);
  rfid.PCD_Init();
  delay(50);
  Serial.print("[RFID RC522] Phiên bản chip: ");
  rfid.PCD_DumpVersionToSerial();

  // 5. Kết nối WiFi
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.printf("[WiFi] Đang kết nối tới '%s' ", WIFI_SSID);

  unsigned long startAttempt = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - startAttempt < 12000) {
    delay(400);
    Serial.print(".");
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("[WiFi] Đã kết nối! Địa chỉ IP ESP32: %s\n", WiFi.localIP().toString().c_str());
    updateLcdScreen(1, "=== CONG VAO AI ===", "WIFI DA KET NOI!", WiFi.localIP().toString(), "KET NOI MQTT...");
    updateLcdScreen(2, "=== CONG RA AI ===", "WIFI DA KET NOI!", String("BROKER:") + MQTT_SERVER, "SAN SANG HOAT DONG");
  } else {
    Serial.println("[WiFi] Chưa kết nối được WiFi. Hệ thống vẫn chạy và tự kết nối lại ngầm.");
    updateLcdScreen(1, "=== CONG VAO AI ===", "CHUA KET NOI WIFI", "KIEM TRA TEN/PASS", "HOAC GO LENH SERIAL");
  }

  // 6. Cấu hình MQTT Client
  mqtt.setServer(MQTT_SERVER, MQTT_PORT);
  mqtt.setBufferSize(1024);
  mqtt.setCallback(onMqttMessage);

  Serial.println("[HỆ THỐNG] Gõ 'HELP' vào Serial Monitor (115200 baud) để xem các lệnh test nhanh!");
  if (BUZZER_PIN >= 0) {
    beepCardTap();
  }
}

void loop() {
  ensureConnections();
  mqtt.loop();

  pollBuzzer();
  pollRfidReader();
  pollSlotFlyingFishSensors();
  pollIrSensors();
  pollBarrierAutoClose();
  pollSerialCommands();

  // Gửi gói tin Heartbeat định kỳ mỗi 10 giây lên Server
  unsigned long now = millis();
  if (now - lastHeartbeatMs >= 10000) {
    lastHeartbeatMs = now;
    publishStatus();
  }
}

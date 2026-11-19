/*
 * ============================================================================
 * HỆ THỐNG BÃI ĐỖ XE THÔNG MINH AI (PBL4-MIX)
 * FIRMWARE BỘ ĐIỀU KHIỂN TRUNG TÂM ESP32 THỨ 2 (GIAO THỨC MQTT)
 * ============================================================================
 *
 * 1. SƠ ĐỒ ĐẤU NỐI CHÂN (PINOUT CHUẨN THEO BẢNG THIẾT KẾ):
 * ----------------------------------------------------------------------------
 * [A] MÀN HÌNH LCD 1602 #1 (CỔNG VÀO - I2C 0x27):
 *     - GND  ---> GND chung
 *     - VCC  ---> 5V (Chân VIN trên ESP32 hoặc nguồn 5V ngoài)
 *     - SDA  ---> GPIO 21
 *     - SCL  ---> GPIO 22
 *
 * [B] MÀN HÌNH LCD 1602 #2 (CỔNG RA - I2C 0x26):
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
 * [D] CẢM BIẾN HỒNG NGOẠI (IR SENSOR - ACTIVE LOW):
 *     - IR 1 (Kích hoạt Cổng Vào)  : OUT ---> GPIO 34 (Bắt buộc theo sơ đồ)
 *     - IR 2 (An toàn Cổng Vào)    : OUT ---> GPIO 35 (Tùy chọn - chống hạ cần vào xe)
 *     - IR 3 (Kích hoạt Cổng Ra)   : OUT ---> GPIO 32 (Tùy chọn)
 *     - IR 4 (An toàn Cổng Ra)     : OUT ---> GPIO 33 (Tùy chọn)
 *
 * [E] ĐẦU ĐỌC THẺ TỪ RFID RC522 (GIAO TIẾP SPI):
 *     - SDA (SS) ---> GPIO 5
 *     - SCK      ---> GPIO 18
 *     - MOSI     ---> GPIO 23
 *     - MISO     ---> GPIO 19
 *     - RST      ---> GPIO 4
 *     - GND      ---> GND chung
 *     - 3.3V     ---> Chân 3V3 trên ESP32 (TUYỆT ĐỐI KHÔNG CẤP 5V CHO RC522!)
 *
 * 2. THƯ VIỆN CẦN CÀI TRONG ARDUINO IDE (Sketch -> Include Library -> Manage Libraries):
 *     - MQTT and JSON use ESP32 platform libraries (ESP-MQTT / cJSON).
 *     - "MFRC522" by GithubCommunity
 *     - "LiquidCrystal I2C" by Frank de Brabander
 *     - "ESP32Servo" by Kevin Harrington, John K. Bennett
 * ============================================================================
 */

#include <WiFi.h>
#include <Wire.h>
#include <SPI.h>
#include <MFRC522.h>
#include <LiquidCrystal_I2C.h>
#include <ESP32Servo.h>
#include <Preferences.h>
#include <mqtt_client.h>
#include <cJSON.h>
#include <driver/gpio.h>
#include <time.h>
#include <assert.h>
#include "config.h"

constexpr const char *FIRMWARE_VERSION = "3.0.0";
constexpr size_t MAX_COMMAND_BYTES = 2048;
constexpr size_t CACHE_SIZE = 32;
constexpr int STATUS_LED_PIN = 2;
TaskHandle_t statusLed = nullptr;
void statusLedTask(void *)
{
  bool ready = false, on = false;
  for (;;)
  {
    uint32_t notification = 0;
    if (xTaskNotifyWait(0, UINT32_MAX, &notification, pdMS_TO_TICKS(250)) == pdTRUE)
      ready = notification == 1;
    on = ready || !on;
    digitalWrite(STATUS_LED_PIN, on ? HIGH : LOW);
  }
}
struct Slot
{
  const char *id;
  int pin;
  bool occupied = false;
  bool candidate = false;
  uint32_t since = 0;
};
Slot slots[] = {PARKING_SLOTS};
// Buttons connect GPIO27 (ENTRY) / GPIO15 (EXIT) to GND. Release GPIO15 during reset/flashing.
struct VisitorButton
{
  const char *direction;
  int pin;
  bool pressed = false, candidate = false;
  uint32_t since = 0;
  bool update(bool value, uint32_t now)
  {
    if (value != candidate)
    {
      candidate = value;
      since = now;
    }
    if (value == pressed || uint32_t(now - since) < 50)
      return false;
    pressed = value;
    return pressed;
  }
};
VisitorButton visitorButtons[] = {{"ENTRY", 27}, {"EXIT", 15}};
struct Barrier
{
  const char *type;
  int servoPin, openPin, closedPin, obstaclePin;
  Servo servo;
  const char *status = "UNKNOWN";
  bool moving = false, targetOpen = false;
  uint32_t started = 0;
  int command = -1;
};
Barrier barriers[] = {
    {"ENTRY", 13, ENTRY_OPEN_LIMIT_PIN, ENTRY_CLOSED_LIMIT_PIN, ENTRY_OBSTACLE_PIN},
    {"EXIT", 14, EXIT_OPEN_LIMIT_PIN, EXIT_CLOSED_LIMIT_PIN, EXIT_OBSTACLE_PIN}};
struct Result
{
  char id[37] = {}, status[10] = {}, message[96] = {};
  int64_t expires = 0;
};
Result results[CACHE_SIZE];
Preferences preferences;
constexpr uint8_t LCD_ENTRY_ADDRESS = 0x27, LCD_EXIT_ADDRESS = 0x26;
LiquidCrystal_I2C lcdEntry(LCD_ENTRY_ADDRESS, 16, 2), lcdExit(LCD_EXIT_ADDRESS, 16, 2);
MFRC522 rfid(5, 4);
esp_mqtt_client_handle_t mqtt = nullptr;
QueueHandle_t commands;
EventGroupHandle_t connection;
bool mqttStarted = false;
struct Display
{
  LiquidCrystal_I2C *lcd;
  String idleLine1, idleLine2;
  bool ready = false, dirty = true;
  uint32_t started = 0, duration = 0;
  void markReady()
  {
    ready = true;
  }
};
Display displays[] = {{&lcdEntry, "LOI VAO", "MOI QUET THE"},
                      {&lcdExit, "LOI RA", "HEN GAP LAI"}};
constexpr EventBits_t CONNECTED = BIT0, ANNOUNCE = BIT1;
char deviceId[37];
String baseTopic;
bool stateDirty = true;
uint32_t beepSince = 0;
unsigned beepRemaining = 0, beepDuration = 0;
bool beepOn = false;
int beepCommand = -1;
String lastCard;
uint32_t lastCardAt = 0, lastStateAt = 0;

const char *stringValue(const cJSON *object, const char *key)
{
  const cJSON *value = cJSON_GetObjectItemCaseSensitive(object, key);
  return cJSON_IsString(value) ? value->valuestring : nullptr;
}
bool uuid(const char *value)
{
  if (!value || strlen(value) != 36)
    return false;
  for (int i = 0; i < 36; ++i)
  {
    if (i == 8 || i == 13 || i == 18 || i == 23)
    {
      if (value[i] != '-')
        return false;
    }
    else if (!isxdigit(static_cast<unsigned char>(value[i])))
      return false;
  }
  return true;
}
int64_t nowMs()
{
  timeval tv;
  gettimeofday(&tv, nullptr);
  return int64_t(tv.tv_sec) * 1000 + tv.tv_usec / 1000;
}
int64_t parseExpiry(const char *text)
{
  if (!text || (strlen(text) != 24 && strlen(text) != 20))
    return 0;
  tm parsed = {};
  char *end = strptime(text, "%Y-%m-%dT%H:%M:%S", &parsed);
  if (!end)
    return 0;
  int ms = 0;
  if (*end == '.')
  {
    for (int i = 1; i <= 3; ++i)
    {
      if (end[i] < '0' || end[i] > '9')
        return 0;
      ms = ms * 10 + end[i] - '0';
    }
    end += 4;
  }
  if (strcmp(end, "Z"))
    return 0;
  time_t seconds = mktime(&parsed);
  tm normalized;
  gmtime_r(&seconds, &normalized);
  char roundtrip[21];
  strftime(roundtrip, sizeof(roundtrip), "%Y-%m-%dT%H:%M:%S", &normalized);
  if (strncmp(text, roundtrip, 19))
    return 0;
  return int64_t(seconds) * 1000 + ms;
}
String lcdText(const char *text)
{
  String output;
  // ponytail: HD44780 has no Unicode font; map each non-ASCII code point to one '?'.
  // Upgrade to a Unicode display/font to render these characters instead.
  for (size_t i = 0; text && text[i] && output.length() < 16; ++i)
  {
    unsigned char c = text[i];
    if ((c & 0xc0) == 0x80)
      continue;
    output += (c >= 32 && c < 127) ? char(c) : '?';
  }
  return output;
}
void printLine(LiquidCrystal_I2C &lcd, int row, const char *text)
{
  String line = lcdText(text);
  while (line.length() < 16)
    line += ' ';
  lcd.setCursor(0, row);
  lcd.print(line);
}
const char *connectionMessage(bool wifiConnected, bool mqttConnected, bool started, bool waiting, bool ready = false)
{
  if (!wifiConnected)
    return "WAITING WIFI";
  if (!started)
    return "LOI KHOI TAO MQTT";
  if (!mqttConnected)
    return "MQTT: CONNECTING";
  if (ready)
    return "MOI QUET THE";
  return waiting ? "DANG DOI SERVER" : "MQTT: OK";
}
int displayTarget(const cJSON *payload)
{
  const cJSON *value = cJSON_GetObjectItemCaseSensitive(payload, "barrier");
  if (!value)
    return 2; // Omitted target preserves commands intended for both LCDs.
  const char *gate = stringValue(payload, "barrier");
  return !gate ? -1 : !strcmp(gate, "ENTRY") ? 0
                  : !strcmp(gate, "EXIT")    ? 1
                                             : -1;
}
void updateDisplay(Display &display, const char *line1, const char *line2, bool idle, unsigned duration)
{
  if (idle)
  {
    display.idleLine1 = lcdText(line1);
    display.idleLine2 = lcdText(line2);
    display.markReady();
    display.dirty = true;
  }
  else
  {
    printLine(*display.lcd, 0, line1);
    printLine(*display.lcd, 1, line2);
    display.started = millis();
    display.duration = duration;
    // Any server display command (welcome or message) proves the server is ready,
    // so the LCD must not fall back to "DANG DOI SERVER" when this message expires.
    display.markReady();
  }
}
void resetDisplays()
{
  for (Display &display : displays)
  {
    display.ready = false;
    display.duration = 0;
    display.dirty = true;
  }
}
void pollConnectionDisplay()
{
  static bool wasConnected = false;
  static uint32_t connectedSince = 0;
  static const char *lastMessage = nullptr;
  bool wifiConnected = WiFi.status() == WL_CONNECTED;
  bool mqttConnected = wifiConnected && connection && (xEventGroupGetBits(connection) & CONNECTED);
  if (mqttConnected && !wasConnected)
    connectedSince = millis();
  if (!mqttConnected && wasConnected)
    resetDisplays();
  wasConnected = mqttConnected;
  const char *message = connectionMessage(wifiConnected, mqttConnected, mqttStarted,
                                          mqttConnected && uint32_t(millis() - connectedSince) >= 1500);
  bool changed = !lastMessage || strcmp(lastMessage, message);
  lastMessage = message;
  static bool ledReady = false;
  const bool ready = mqttConnected && displays[0].ready && displays[1].ready;
  if (ready != ledReady && statusLed)
  {
    xTaskNotify(statusLed, ready ? 1 : 2, eSetValueWithOverwrite);
    ledReady = ready;
  }
  for (Display &display : displays)
  {
    if (display.duration && uint32_t(millis() - display.started) >= display.duration)
    {
      display.duration = 0;
      display.dirty = true;
    }
    if (mqttConnected && display.duration)
      continue;
    if (!display.dirty && (!changed || (mqttConnected && display.ready)))
      continue;
    if (mqttConnected && display.ready)
    {
      printLine(*display.lcd, 0, display.idleLine1.c_str());
      printLine(*display.lcd, 1, display.idleLine2.c_str());
    }
    else
    {
      printLine(*display.lcd, 0, wifiConnected ? "WIFI: OK" : "WIFI: CONNECTING");
      printLine(*display.lcd, 1, message);
    }
    display.dirty = false;
  }
}
bool active(int pin) { return pin >= 0 && digitalRead(pin) == LOW; }
bool safetyConfigured(const Barrier &b)
{
#if BARRIER_BENCH_TEST
  return b.servoPin >= 0;
#else
  return b.openPin >= 0 && b.closedPin >= 0 && b.obstaclePin >= 0 && EMERGENCY_STOP_PIN >= 0;
#endif
}
bool publish(const char *suffix, const char *payload, bool retained = false)
{
  if (!mqtt || !(xEventGroupGetBits(connection) & CONNECTED))
    return false;
  // Bound the native QoS 1 outbox rather than exhausting RAM during a broker outage.
  if (esp_mqtt_client_get_outbox_size(mqtt) > 32768)
  {
    Serial.println("MQTT outbox full");
    return false;
  }
  return esp_mqtt_client_enqueue(mqtt, (baseTopic + suffix).c_str(), payload, 0, 1, retained, true) >= 0;
}
bool publishJson(const char *suffix, cJSON *json, bool retained = false)
{
  char *text = cJSON_PrintUnformatted(json);
  bool ok = text && publish(suffix, text, retained);
  cJSON_free(text);
  cJSON_Delete(json);
  return ok;
}
cJSON *envelope()
{
  cJSON *json = cJSON_CreateObject();
  cJSON_AddStringToObject(json, "deviceId", deviceId);
  return json;
}
void addSlots(cJSON *json)
{
  cJSON *array = cJSON_AddArrayToObject(json, "slots");
  for (const Slot &slot : slots)
  {
    if (!slot.id)
      continue;
    cJSON *item = cJSON_CreateObject();
    cJSON_AddStringToObject(item, "id", slot.id);
    String sensor = "gpio-" + String(slot.pin);
    cJSON_AddStringToObject(item, "sensorId", sensor.c_str());
    cJSON_AddBoolToObject(item, "occupied", slot.occupied);
    cJSON_AddItemToArray(array, item);
  }
}
void registration()
{
  cJSON *json = envelope();
  cJSON_AddStringToObject(json, "firmwareVersion", FIRMWARE_VERSION);
  addSlots(json);
  cJSON_AddNumberToObject(json, "sensorCount", cJSON_GetArraySize(cJSON_GetObjectItem(json, "slots")));
  cJSON *array = cJSON_AddArrayToObject(json, "barriers");
  for (const Barrier &b : barriers)
    cJSON_AddItemToArray(array, cJSON_CreateString(b.type));
  cJSON_AddBoolToObject(cJSON_AddObjectToObject(json, "rfid"), "shared", true);
  cJSON_AddStringToObject(cJSON_AddObjectToObject(json, "display"), "type", "LCD1602");
  if (!publishJson("registration", json, true))
    xEventGroupSetBits(connection, ANNOUNCE);
}
void state()
{
  cJSON *json = envelope();
  cJSON_AddBoolToObject(json, "online", true);
  cJSON_AddStringToObject(json, "firmwareVersion", FIRMWARE_VERSION);
  addSlots(json);
  cJSON *array = cJSON_AddArrayToObject(json, "barriers");
  for (const Barrier &b : barriers)
  {
    cJSON *item = cJSON_CreateObject();
    cJSON_AddStringToObject(item, "type", b.type);
    cJSON_AddStringToObject(item, "status", b.status);
    cJSON_AddItemToArray(array, item);
  }
  stateDirty = !publishJson("state", json, true);
}
void event(const char *type, cJSON *payload)
{
  // Events need real UTC; never invent a timestamp while SNTP is unsynchronized.
  if (nowMs() < 1700000000000LL)
  {
    cJSON_Delete(payload);
    Serial.println("Event skipped: clock unsynchronized");
    return;
  }
  cJSON *json = envelope();
  char id[37];
  uint8_t bytes[16];
  esp_fill_random(bytes, sizeof(bytes));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  snprintf(id, sizeof(id), "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
           bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7], bytes[8], bytes[9], bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]);
  cJSON_AddStringToObject(json, "eventId", id);
  cJSON_AddStringToObject(json, "type", type);
  time_t seconds = time(nullptr);
  tm utc;
  gmtime_r(&seconds, &utc);
  char timestamp[25];
  strftime(timestamp, sizeof(timestamp), "%Y-%m-%dT%H:%M:%S.000Z", &utc);
  cJSON_AddStringToObject(json, "occurredAt", timestamp);
  cJSON_AddItemToObject(json, "payload", payload);
  if (!publishJson("events", json))
    Serial.println("Event not queued (offline/outbox full)");
}
void ack(const Result &r)
{
  cJSON *json = envelope();
  cJSON_AddStringToObject(json, "commandId", r.id);
  cJSON_AddStringToObject(json, "status", r.status);
  cJSON_AddStringToObject(json, "message", r.message);
  if (!publishJson("command-ack", json))
    Serial.println("ACK not queued; retry command to replay");
}
bool remember()
{
  return preferences.putBytes("results", results, sizeof(results)) == sizeof(results);
}
void finish(int index, const char *status, const char *message)
{
  Result &r = results[index];
  strlcpy(r.status, status, sizeof(r.status));
  strlcpy(r.message, message, sizeof(r.message));
  if (!remember())
  {
    strlcpy(r.status, "ERROR", sizeof(r.status));
    strlcpy(r.message, "Cannot persist command result", sizeof(r.message));
  }
  ack(r);
}
void barrierStatus(Barrier &b, const char *status)
{
  if (!strcmp(b.status, status))
    return;
  b.status = status;
  stateDirty = true;
  cJSON *payload = cJSON_CreateObject();
  cJSON_AddStringToObject(payload, "barrier", b.type);
  cJSON_AddStringToObject(payload, "status", status);
  event("barrier.status", payload);
}
void pollBarriers()
{
  for (Barrier &b : barriers)
  {
#if BARRIER_BENCH_TEST
    // Không có công tắc hành trình: kết thúc quét servo theo thời gian, bỏ qua FAULT/timeout.
    if (b.moving && uint32_t(millis() - b.started) >= BARRIER_BENCH_SWEEP_MS)
    {
      b.servo.detach();
      b.moving = false;
      barrierStatus(b, b.targetOpen ? "OPEN" : "CLOSED");
      finish(b.command, "COMPLETED", b.status);
      b.command = -1;
    }
    else if (!b.moving && strcmp(b.status, "FAULT") && strcmp(b.status, "MOVING"))
    {
      // Giữ trạng thái OPEN/CLOSED cuối cùng thay vì báo UNKNOWN.
      if (strcmp(b.status, "OPEN") && strcmp(b.status, "CLOSED"))
        barrierStatus(b, "CLOSED");
    }
#else
    bool opened = active(b.openPin), closed = active(b.closedPin);
    bool fault = active(EMERGENCY_STOP_PIN) || (opened && closed) || active(b.obstaclePin) || (b.moving && uint32_t(millis() - b.started) >= MOVEMENT_TIMEOUT_MS);
    if (fault)
    {
      if (b.servo.attached())
        b.servo.detach();
      if (b.moving)
        finish(b.command, "ERROR", "Safety stop or movement timeout");
      b.moving = false;
      b.command = -1;
      barrierStatus(b, "FAULT");
    }
    else if (b.moving && (b.targetOpen ? opened : closed))
    {
      b.servo.detach();
      b.moving = false;
      barrierStatus(b, b.targetOpen ? "OPEN" : "CLOSED");
      finish(b.command, "COMPLETED", b.status);
      b.command = -1;
    }
    else if (!b.moving && strcmp(b.status, "FAULT"))
    {
      barrierStatus(b, opened ? "OPEN" : closed ? "CLOSED"
                                                : "UNKNOWN");
    }
#endif
  }
}
bool numberOption(cJSON *payload, const char *key, unsigned fallback, unsigned maximum, unsigned &out)
{
  cJSON *value = cJSON_GetObjectItemCaseSensitive(payload, key);
  if (!value)
  {
    out = fallback;
    return true;
  }
  if (!cJSON_IsNumber(value) || value->valuedouble < 1 || value->valuedouble > maximum || value->valuedouble != value->valueint)
    return false;
  out = value->valueint;
  return true;
}
void handleCommand(const char *text)
{
  const char *end = nullptr;
  cJSON *json = cJSON_ParseWithOpts(text, &end, true);
  if (!json || !cJSON_IsObject(json))
  {
    cJSON_Delete(json);
    return;
  }
  const char *id = stringValue(json, "commandId"), *device = stringValue(json, "deviceId");
  if (!uuid(id) || !device || strcmp(device, deviceId))
  {
    cJSON_Delete(json);
    return;
  }
  for (const Result &r : results)
  {
    if (!strcmp(r.id, id))
    {
      ack(r);
      cJSON_Delete(json);
      return;
    }
  }
  int index = -1;
  int64_t now = nowMs();
  for (size_t i = 0; i < CACHE_SIZE; ++i)
  {
    if (!results[i].id[0] || (results[i].expires < now && strcmp(results[i].status, "ACCEPTED")))
    {
      index = i;
      break;
    }
  }
  if (index < 0)
  {
    Result full;
    strlcpy(full.id, id, sizeof(full.id));
    strlcpy(full.status, "REJECTED", sizeof(full.status));
    strlcpy(full.message, "Command cache full; retry after expiry", sizeof(full.message));
    ack(full);
    cJSON_Delete(json);
    return;
  }
  Result &r = results[index];
  r = Result{};
  strlcpy(r.id, id, sizeof(r.id));
  r.expires = parseExpiry(stringValue(json, "expiresAt"));
  const char *type = stringValue(json, "type");
  cJSON *payload = cJSON_GetObjectItemCaseSensitive(json, "payload");
  auto reject = [&](const char *message)
  { finish(index, "REJECTED", message); cJSON_Delete(json); };
  if (now < 1700000000000LL || !r.expires || r.expires <= now)
  {
    reject("Clock unsynchronized, invalid expiry, or expired command");
    return;
  }
  if (!type || !cJSON_IsObject(payload))
  {
    reject("Expected type and object payload");
    return;
  }
  if (!strcmp(type, "barrier.open") || !strcmp(type, "barrier.close") || !strcmp(type, "barrier.status"))
  {
    const char *gate = stringValue(payload, "barrier");
    bool query = !strcmp(type, "barrier.status");
    if ((!gate && (!query || cJSON_HasObjectItem(payload, "barrier"))) || (gate && strcmp(gate, "ENTRY") && strcmp(gate, "EXIT")))
    {
      reject("Invalid barrier");
      return;
    }
    if (query)
    {
      stateDirty = true;
      finish(index, "COMPLETED", gate ? barriers[!strcmp(gate, "EXIT")].status : "State requested");
      cJSON_Delete(json);
      return;
    }
    Barrier &b = barriers[!strcmp(gate, "EXIT")];
    if (!safetyConfigured(b) || active(EMERGENCY_STOP_PIN) || active(b.obstaclePin) || !strcmp(b.status, "FAULT") || b.moving)
    {
      reject("Barrier unavailable, busy, or unsafe");
      return;
    }
    bool open = !strcmp(type, "barrier.open");
    if (active(open ? b.openPin : b.closedPin))
    {
      finish(index, "COMPLETED", "Already at requested limit");
      cJSON_Delete(json);
      return;
    }
    strlcpy(r.status, "ACCEPTED", sizeof(r.status));
    strlcpy(r.message, "Movement started", sizeof(r.message));
    if (!remember())
    {
      finish(index, "ERROR", "Cannot persist command before movement");
      cJSON_Delete(json);
      return;
    }
    b.servo.attach(b.servoPin, 500, 2400);
    if (!b.servo.attached())
    {
      finish(index, "ERROR", "Servo attach failed");
      cJSON_Delete(json);
      return;
    }
    if (active(EMERGENCY_STOP_PIN) || active(b.obstaclePin) || (active(b.openPin) && active(b.closedPin)))
    {
      b.servo.detach();
      finish(index, "ERROR", "Safety input changed before movement");
      cJSON_Delete(json);
      return;
    }
    b.servo.write(open ? 90 : 0);
    b.targetOpen = open;
    b.started = millis();
    b.command = index;
    b.moving = true;
    barrierStatus(b, "MOVING");
    ack(r);
  }
  else if (!strcmp(type, "display.show_message"))
  {
    const char *line1 = stringValue(payload, "line1"), *line2 = stringValue(payload, "line2");
    unsigned duration;
    int target = displayTarget(payload);
    const cJSON *idleOption = cJSON_GetObjectItemCaseSensitive(payload, "idle");
    bool idle = cJSON_IsTrue(idleOption);
    if (!line1 || !line2 || target < 0 || (idleOption && !cJSON_IsBool(idleOption)) || !numberOption(payload, "durationMs", 5000, 60000, duration))
    {
      reject("Invalid display payload (barrier, idle, duration 1..60000)");
      return;
    }
    strlcpy(r.status, "ACCEPTED", sizeof(r.status));
    if (!remember())
    {
      finish(index, "ERROR", "Cannot persist display command");
      cJSON_Delete(json);
      return;
    }
    // A valid server reply readies both LCDs, even on a single-gate device.
    for (Display &display : displays)
    {
      display.markReady();
      display.dirty = true;
    }
    for (int i = 0; i < 2; ++i)
    {
      if (target != 2 && target != i)
        continue;
      updateDisplay(displays[i], line1, line2, idle, duration);
    }
    finish(index, "COMPLETED", "LCD updated");
  }
  else if (!strcmp(type, "buzzer.beep"))
  {
    unsigned count, duration;
    if (BUZZER_PIN < 0 || beepRemaining || !numberOption(payload, "count", 1, 10, count) || !numberOption(payload, "durationMs", 100, 2000, duration))
    {
      reject("Buzzer unavailable, busy, or invalid payload");
      return;
    }
    strlcpy(r.status, "ACCEPTED", sizeof(r.status));
    if (!remember())
    {
      finish(index, "ERROR", "Cannot persist buzzer command");
      cJSON_Delete(json);
      return;
    }
    beepRemaining = count * 2 - 1;
    beepCommand = index;
    beepDuration = duration;
    beepSince = millis();
    beepOn = true;
    digitalWrite(BUZZER_PIN, HIGH);
    finish(index, "ACCEPTED", "Buzzer started");
    // Completion is recorded by the non-blocking buzzer poll.
  }
  else if (!strcmp(type, "ping"))
  {
    // Liveness probe: answer immediately so the server can confirm this device is reachable.
    finish(index, "COMPLETED", "pong");
  }
  else
  {
    reject("Unsupported command");
    return;
  }
  cJSON_Delete(json);
}

void mqttEvent(void *, esp_event_base_t, int32_t eventId, void *data)
{
  auto e = static_cast<esp_mqtt_event_handle_t>(data);
  if (eventId == MQTT_EVENT_CONNECTED)
  {
    esp_mqtt_client_subscribe(mqtt, (baseTopic + "commands").c_str(), 1);
  }
  else if (eventId == MQTT_EVENT_SUBSCRIBED)
  {
    xEventGroupSetBits(connection, CONNECTED | ANNOUNCE);
  }
  else if (eventId == MQTT_EVENT_DISCONNECTED)
  {
    xEventGroupClearBits(connection, CONNECTED);
  }
  else if (eventId == MQTT_EVENT_DATA)
  {
    // MQTT callbacks run on another task: only assemble and queue, never touch hardware.
    static char incoming[MAX_COMMAND_BYTES + 1];
    static int received = 0, total = 0;
    if (!e->current_data_offset)
    {
      received = 0;
      total = 0;
      String topic = baseTopic + "commands";
      if (e->retain || e->topic_len != int(topic.length()) || memcmp(e->topic, topic.c_str(), e->topic_len) || e->total_data_len < 1 || e->total_data_len > int(MAX_COMMAND_BYTES))
        return;
      total = e->total_data_len;
    }
    if (!total || e->current_data_offset != received || e->data_len < 0 || received + e->data_len > total)
    {
      total = 0;
      return;
    }
    if (memchr(e->data, '\0', e->data_len))
    {
      total = 0;
      return;
    }
    memcpy(incoming + received, e->data, e->data_len);
    received += e->data_len;
    if (received == total)
    {
      incoming[received] = '\0';
      if (xQueueSend(commands, incoming, 0) != pdTRUE)
        Serial.println("Command queue full");
      total = 0;
    }
  }
}
void pollInputs()
{
  for (VisitorButton &button : visitorButtons)
    if (button.update(active(button.pin), millis()))
    {
      if (!mqtt || !(xEventGroupGetBits(connection) & CONNECTED))
      {
        Serial.println("Visitor button ignored: MQTT offline");
        continue;
      }
      cJSON *payload = cJSON_CreateObject();
      cJSON_AddStringToObject(payload, "direction", button.direction);
      event("visitor.request", payload);
      Serial.printf("Visitor request: %s\n", button.direction);
    }
  for (Slot &slot : slots)
  {
    if (!slot.id)
      continue;
    bool value = active(slot.pin);
    if (value != slot.candidate)
    {
      slot.candidate = value;
      slot.since = millis();
    }
    if (value != slot.occupied && uint32_t(millis() - slot.since) >= 200)
    {
      slot.occupied = value;
      stateDirty = true;
      cJSON *payload = cJSON_CreateObject();
      cJSON_AddStringToObject(payload, "slotId", slot.id);
      String sensor = "gpio-" + String(slot.pin);
      cJSON_AddStringToObject(payload, "sensorId", sensor.c_str());
      cJSON_AddBoolToObject(payload, "occupied", value);
      event("vehicle.presence", payload);
    }
  }
  if (rfid.PICC_IsNewCardPresent() && rfid.PICC_ReadCardSerial())
  {
    String uid;
    for (byte i = 0; i < rfid.uid.size; ++i)
    {
      if (rfid.uid.uidByte[i] < 16)
        uid += '0';
      uid += String(rfid.uid.uidByte[i], HEX);
    }
    uid.toUpperCase();
    rfid.PICC_HaltA();
    rfid.PCD_StopCrypto1();
    if (uid != lastCard || uint32_t(millis() - lastCardAt) >= 2000)
    {
      lastCard = uid;
      lastCardAt = millis();
      cJSON *payload = cJSON_CreateObject();
      cJSON_AddStringToObject(payload, "uid", uid.c_str());
      // A shared reader alone cannot determine direction; let the backend resolve it.
      event("rfid.read", payload);
    }
  }
}
void selfCheck()
{
  VisitorButton button = {"ENTRY", 27};
  assert(!button.update(true, 1));
  assert(!button.update(false, 20));
  assert(!button.update(true, 30));
  assert(!button.update(true, 79));
  assert(button.update(true, 80));
  assert(!button.update(true, 2000));
  assert(!button.update(false, 2001));
  assert(!button.update(false, 2051));
  assert(!button.update(true, 2100));
  assert(button.update(true, 2150));
  assert(uuid("11111111-1111-4111-8111-111111111111"));
  assert(!uuid("ESP32-CTRL-01"));
  assert(parseExpiry("2026-10-22T15:30:10.123Z") == 1792683010123LL);
  assert(!parseExpiry("2026-02-30T15:30:10.000Z"));
  assert(!parseExpiry("2026-10-22T15:30:10.abcZ"));
  assert(lcdText("12345678901234567") == "1234567890123456");
  assert(lcdText("\xc3\xa9\xe4\xb8\xad") == "??");
  assert(!strcmp(connectionMessage(false, false, true, true), "WAITING WIFI"));
  assert(!strcmp(connectionMessage(true, false, false, false), "LOI KHOI TAO MQTT"));
  assert(!strcmp(connectionMessage(true, false, true, true), "MQTT: CONNECTING"));
  assert(!strcmp(connectionMessage(true, true, true, false), "MQTT: OK"));
  assert(!strcmp(connectionMessage(true, true, true, true), "DANG DOI SERVER"));
  assert(!strcmp(connectionMessage(true, true, true, true, true), "MOI QUET THE"));
  assert(!strcmp(connectionMessage(true, false, true, true, true), "MQTT: CONNECTING"));
  cJSON *payload = cJSON_CreateObject();
  assert(displayTarget(payload) == 2);
  cJSON_AddStringToObject(payload, "barrier", "ENTRY");
  assert(displayTarget(payload) == 0);
  cJSON_ReplaceItemInObjectCaseSensitive(payload, "barrier", cJSON_CreateString("EXIT"));
  assert(displayTarget(payload) == 1);
  cJSON_ReplaceItemInObjectCaseSensitive(payload, "barrier", cJSON_CreateString("INVALID"));
  assert(displayTarget(payload) == -1);
  cJSON_ReplaceItemInObjectCaseSensitive(payload, "barrier", cJSON_CreateNull());
  assert(displayTarget(payload) == -1);
  cJSON_Delete(payload);
  Display testDisplay = {nullptr};
  testDisplay.duration = 5000;
  updateDisplay(testDisplay, "LOI VAO", "CON 4 SLOT", true, 5000);
  assert(testDisplay.ready && testDisplay.dirty && testDisplay.duration == 5000);
  assert(testDisplay.idleLine1 == "LOI VAO" && testDisplay.idleLine2 == "CON 4 SLOT");
  assert(displays[0].idleLine1 == "LOI VAO" && displays[1].idleLine1 == "LOI RA");
  for (Display &display : displays)
    display.markReady();
  assert(displays[0].ready && displays[1].ready);
  assert(displays[0].idleLine1 == "LOI VAO" && displays[1].idleLine1 == "LOI RA");
  displays[0].duration = displays[1].duration = 5000;
  resetDisplays();
  assert(!displays[0].ready && !displays[1].ready && !displays[0].duration && !displays[1].duration);
}
void setup()
{
  Serial.begin(115200);
  pinMode(STATUS_LED_PIN, OUTPUT);
  digitalWrite(STATUS_LED_PIN, HIGH);
  if (xTaskCreate(statusLedTask, "status-led", 2048, nullptr, 1, &statusLed) != pdPASS)
    Serial.println("Cannot start status LED task");
  setenv("TZ", "UTC0", 1);
  tzset();
  selfCheck();
  int used[40] = {};
  bool validPins = true;
  auto reserve = [&](int pin, bool output = false)
  {
    if (pin == -1)
      return;
    if (!GPIO_IS_VALID_GPIO(pin) || (output && !GPIO_IS_VALID_OUTPUT_GPIO(pin)) || pin < 0 || pin >= 40 || (pin >= 6 && pin <= 11) || used[pin]++)
      validPins = false;
  };
  reserve(STATUS_LED_PIN, true);
  for (int pin : {4, 5, 18, 19, 21, 22, 23})
    reserve(pin);
  for (const Barrier &b : barriers)
  {
    reserve(b.servoPin, true);
    reserve(b.openPin);
    reserve(b.closedPin);
    reserve(b.obstaclePin);
  }
  for (const VisitorButton &button : visitorButtons)
    reserve(button.pin);
  reserve(EMERGENCY_STOP_PIN);
  reserve(BUZZER_PIN, true);
  for (size_t i = 0; i < sizeof(slots) / sizeof(slots[0]); ++i)
    if (slots[i].id)
    {
      reserve(slots[i].pin);
      if (slots[i].pin < 0 || !strlen(slots[i].id) || strlen(slots[i].id) > 64)
        validPins = false;
      for (size_t j = 0; j < i; ++j)
        if (slots[j].id && !strcmp(slots[i].id, slots[j].id))
          validPins = false;
    }
  if (!validPins)
  {
    Serial.println("Invalid, reserved, or overlapping GPIO configuration; halted");
    while (true)
      delay(1000);
  }
  for (VisitorButton &button : visitorButtons)
  {
    pinMode(button.pin, INPUT_PULLUP);
    // A held button at startup must be released before it can request admission.
    button.pressed = button.candidate = active(button.pin);
    button.since = millis();
  }
  // No servo PWM on boot. The external emergency-stop must also cut actuator power.
  for (Barrier &b : barriers)
  {
    pinMode(b.servoPin, OUTPUT);
    digitalWrite(b.servoPin, LOW);
    b.servo.setPeriodHertz(50);
    for (int pin : {b.openPin, b.closedPin, b.obstaclePin})
      if (pin >= 0)
        pinMode(pin, INPUT);
  }
#if BARRIER_BENCH_TEST
  // Reset every servo to CLOSED on startup so a reboot never leaves the barrier open.
  for (Barrier &b : barriers)
  {
    if (b.servoPin < 0)
      continue;
    b.servo.attach(b.servoPin, 500, 2400);
    b.servo.write(0);
    delay(BARRIER_BENCH_SWEEP_MS);
    b.servo.detach();
    b.status = "CLOSED";
    Serial.printf("Barrier %s reset to CLOSED\n", b.type);
  }
#endif
  if (EMERGENCY_STOP_PIN >= 0)
    pinMode(EMERGENCY_STOP_PIN, INPUT);
  if (BUZZER_PIN >= 0)
  {
    pinMode(BUZZER_PIN, OUTPUT);
    digitalWrite(BUZZER_PIN, LOW);
  }
  for (Slot &slot : slots)
    if (slot.id)
    {
      pinMode(slot.pin, INPUT);
      slot.candidate = active(slot.pin);
      slot.since = millis();
    }
  Wire.begin(21, 22);
  for (uint8_t address : {LCD_ENTRY_ADDRESS, LCD_EXIT_ADDRESS})
  {
    Wire.beginTransmission(address);
    uint8_t error = Wire.endTransmission();
    Serial.printf("LCD1602 %s (I2C 0x%02X): %s (I2C status %u)\n",
                  address == LCD_ENTRY_ADDRESS ? "ENTRY" : "EXIT", address,
                  error == 0 ? "DETECTED" : "NOT DETECTED", error);
  }
  for (LiquidCrystal_I2C *lcd : {&lcdEntry, &lcdExit})
  {
    lcd->init();
    lcd->backlight();
    printLine(*lcd, 0, "WIFI: CONNECTING");
    printLine(*lcd, 1, "WAITING WIFI");
  }
  SPI.begin(18, 19, 23, 5);
  rfid.PCD_Init();
  if (strlen(MQTT_DEVICE_ID))
  {
    if (!uuid(MQTT_DEVICE_ID))
    {
      Serial.println("Invalid configured device UUID; MQTT disabled");
      return;
    }
    strlcpy(deviceId, MQTT_DEVICE_ID, sizeof(deviceId));
  }
  else
  {
    uint64_t mac = ESP.getEfuseMac();
    snprintf(deviceId, sizeof(deviceId), "00000000-0000-4000-8000-%012llx", mac & 0xffffffffffffULL);
  }
  if (!uuid(deviceId))
  {
    Serial.println("Invalid device UUID; MQTT disabled");
    return;
  }
  Serial.printf("Device UUID: %s\n", deviceId);
  if (!preferences.begin("mqtt-protocol", false))
  {
    Serial.println("Cannot open command journal; MQTT disabled");
    return;
  }
  if (preferences.getBytesLength("results") == sizeof(results))
    preferences.getBytes("results", results, sizeof(results));
  for (Result &r : results)
    if (!strcmp(r.status, "ACCEPTED"))
    {
      strlcpy(r.status, "ERROR", sizeof(r.status));
      strlcpy(r.message, "Reboot interrupted command; inspect hardware", sizeof(r.message));
    }
  if (!remember())
  {
    Serial.println("Cannot initialize command journal; MQTT disabled");
    return;
  }
  commands = xQueueCreate(4, MAX_COMMAND_BYTES + 1);
  connection = xEventGroupCreate();
  if (!commands || !connection)
  {
    Serial.println("Cannot allocate MQTT queue");
    return;
  }
  baseTopic = String(MQTT_TOPIC_PREFIX) + "/device/" + deviceId + "/";
  static String willTopic = baseTopic + "availability";
  esp_mqtt_client_config_t config = {};
  config.uri = MQTT_URL;
  config.client_id = deviceId;
  config.username = MQTT_USERNAME;
  config.password = MQTT_PASSWORD;
  config.lwt_topic = willTopic.c_str();
  config.lwt_msg = "offline";
  config.lwt_qos = 1;
  config.lwt_retain = 1;
  if (String(MQTT_URL).startsWith("mqtts://"))
  {
    if (!strlen(MQTT_CA_CERT))
    {
      Serial.println("TLS requires MQTT_CA_CERT; MQTT disabled");
      return;
    }
    config.cert_pem = MQTT_CA_CERT;
  }
  else if (!String(MQTT_URL).startsWith("mqtt://"))
  {
    Serial.println("Unsupported MQTT URL");
    return;
  }
  config.reconnect_timeout_ms = 5000;
  config.buffer_size = MAX_COMMAND_BYTES;
  config.task_stack = 6144;
  mqtt = esp_mqtt_client_init(&config);
  WiFi.onEvent([](WiFiEvent_t event, WiFiEventInfo_t info)
  {
    if (event == ARDUINO_EVENT_WIFI_STA_CONNECTED)
      Serial.println("WiFi: connected to access point, waiting for IP");
    else if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP)
      Serial.printf("WiFi: connected, IP: %s\n", IPAddress(info.got_ip.ip_info.ip.addr).toString().c_str());
    else if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED)
      Serial.printf("WiFi: disconnected (reason %u), reconnecting\n", info.wifi_sta_disconnected.reason);
  });
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  Serial.printf("WiFi: connecting to %s\n", WIFI_SSID);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  configTime(0, 0, "pool.ntp.org", "time.nist.gov");
  mqttStarted = mqtt && esp_mqtt_client_register_event(mqtt, MQTT_EVENT_ANY, mqttEvent, nullptr) == ESP_OK && esp_mqtt_client_start(mqtt) == ESP_OK;
  if (!mqttStarted)
    Serial.println("MQTT initialization failed");
}
void loop()
{
  // Safety polling never waits for WiFi, MQTT, display timers, buzzer, or Serial input.
  pollBarriers();
  if (connection && (xEventGroupGetBits(connection) & ANNOUNCE))
  {
    xEventGroupClearBits(connection, ANNOUNCE);
    resetDisplays();
    if (!publish("availability", "online", true))
      xEventGroupSetBits(connection, ANNOUNCE);
    registration();
    stateDirty = true;
    for (const Result &r : results)
      if (r.id[0])
        ack(r);
  }
  static char command[MAX_COMMAND_BYTES + 1];
  if (commands && xQueueReceive(commands, command, 0) == pdTRUE)
    handleCommand(command);
  pollInputs();
  pollConnectionDisplay();
  if (beepRemaining && uint32_t(millis() - beepSince) >= beepDuration)
  {
    beepSince = millis();
    --beepRemaining;
    beepOn = !beepOn;
    digitalWrite(BUZZER_PIN, beepOn ? HIGH : LOW);
    if (!beepRemaining)
    {
      finish(beepCommand, "COMPLETED", "Buzzer finished");
      beepCommand = -1;
    }
  }
  if (connection && (xEventGroupGetBits(connection) & CONNECTED) && (stateDirty || uint32_t(millis() - lastStateAt) >= 10000))
  {
    lastStateAt = millis();
    state();
  }
  delay(2);
}

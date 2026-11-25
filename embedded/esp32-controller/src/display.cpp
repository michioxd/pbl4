#include "display.h"
#include "board.h"
#include "protocol.h"
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <assert.h>

namespace
{
constexpr uint8_t LCD_ENTRY_ADDRESS = 0x27, LCD_EXIT_ADDRESS = 0x26;
LiquidCrystal_I2C lcdEntry(LCD_ENTRY_ADDRESS, 16, 2), lcdExit(LCD_EXIT_ADDRESS, 16, 2);

struct Display
{
  LiquidCrystal_I2C *lcd;
  String idleLine1, idleLine2;
  bool ready = false, dirty = true, present = false;
  uint32_t started = 0, duration = 0;
  void markReady()
  {
    ready = true;
  }
};
Display displays[] = {{&lcdEntry, "LOI VAO", "MOI QUET THE"},
                      {&lcdExit, "LOI RA", "HEN GAP LAI"}};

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
    if (display.present)
    {
      printLine(*display.lcd, 0, line1);
      printLine(*display.lcd, 1, line2);
    }
    display.started = millis();
    display.duration = duration;
    // Any server display command (welcome or message) proves the server is ready,
    // so the LCD must not fall back to "DANG DOI SERVER" when this message expires.
    display.markReady();
  }
}
}

void initDisplayBus()
{
  Wire.begin(LCD_SDA_PIN, LCD_SCL_PIN);
}

uint8_t probeAndInitLcd(int lane)
{
  Wire.beginTransmission(lane == 0 ? LCD_ENTRY_ADDRESS : LCD_EXIT_ADDRESS);
  const uint8_t error = Wire.endTransmission();
  if (!error)
  {
    Display &display = displays[lane];
    display.lcd->init();
    display.lcd->backlight();
    display.present = true;
  }
  return error;
}

void showStartupMessage(const char *line1, const char *line2)
{
  for (const Display &display : displays)
    if (display.present)
    {
      printLine(*display.lcd, 0, line1);
      printLine(*display.lcd, 1, line2);
    }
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

void applyDisplayMessage(int target, const char *line1, const char *line2, bool idle, unsigned duration)
{
  // A valid server reply readies both LCDs, even on a single-gate device.
  for (Display &display : displays)
  {
    display.markReady();
    display.dirty = true;
  }
  for (int i = 0; i < 2; ++i)
    if (target == 2 || target == i)
      updateDisplay(displays[i], line1, line2, idle, duration);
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

void pollConnectionDisplay(bool wifiConnected, bool mqttConnected, bool mqttStarted)
{
  static bool wasConnected = false;
  static uint32_t connectedSince = 0;
  static const char *lastMessage = nullptr;
  if (mqttConnected && !wasConnected)
    connectedSince = millis();
  if (!mqttConnected && wasConnected)
    resetDisplays();
  wasConnected = mqttConnected;
  const char *message = connectionMessage(wifiConnected, mqttConnected, mqttStarted,
                                          mqttConnected && uint32_t(millis() - connectedSince) >= 1500);
  bool changed = !lastMessage || strcmp(lastMessage, message);
  lastMessage = message;
  for (Display &display : displays)
  {
    if (!display.present)
      continue;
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

void checkDisplayHelpers()
{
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

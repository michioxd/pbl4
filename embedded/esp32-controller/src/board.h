#pragma once

#include <Arduino.h>
#include "config.h"

constexpr int STATUS_LED_PIN = 2;
constexpr int LCD_SDA_PIN = 21, LCD_SCL_PIN = 22;
constexpr int RFID_RST_PIN = 4, RFID_SS_PIN = 5, RFID_SCK_PIN = 18, RFID_MISO_PIN = 19, RFID_MOSI_PIN = 23;

struct BarrierPins
{
  const char *direction;
  int servo, openLimit, closedLimit, obstacle;
};
constexpr BarrierPins BARRIER_PINS[] = {
    {"ENTRY", 13, ENTRY_OPEN_LIMIT_PIN, ENTRY_CLOSED_LIMIT_PIN, ENTRY_OBSTACLE_PIN},
    {"EXIT", 14, EXIT_OPEN_LIMIT_PIN, EXIT_CLOSED_LIMIT_PIN, EXIT_OBSTACLE_PIN}};

inline bool active(int pin) { return pin >= 0 && digitalRead(pin) == LOW; }

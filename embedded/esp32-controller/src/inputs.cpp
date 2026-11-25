#include "inputs.h"
#include "board.h"
#include "mqtt-link.h"
#include <driver/gpio.h>

namespace
{
struct Slot
{
  const char *id;
  int pin;
  bool occupied = false;
  bool candidate = false;
  uint32_t since = 0;
};
Slot slots[] = {PARKING_SLOTS};
}

bool validatePins()
{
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
  reserve(1, true); // UART0 debug TX.
  reserve(3);       // UART0 debug RX.
  if (EXIT_UART_RX_PIN < 0 || EXIT_UART_TX_PIN < 0)
    validPins = false;
  reserve(EXIT_UART_RX_PIN);
  reserve(EXIT_UART_TX_PIN, true);
  for (int pin : {LCD_SDA_PIN, LCD_SCL_PIN, RFID_RST_PIN, RFID_SS_PIN, RFID_SCK_PIN, RFID_MISO_PIN, RFID_MOSI_PIN})
    reserve(pin);
  for (const BarrierPins &pins : BARRIER_PINS)
  {
    reserve(pins.servo, true);
    reserve(pins.openLimit);
    reserve(pins.closedLimit);
    reserve(pins.obstacle);
  }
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
  return validPins;
}

void initInputs()
{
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

void pollInputs()
{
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
      markDeviceStateDirty();
      cJSON *payload = cJSON_CreateObject();
      cJSON_AddStringToObject(payload, "slotId", slot.id);
      String sensor = "gpio-" + String(slot.pin);
      cJSON_AddStringToObject(payload, "sensorId", sensor.c_str());
      cJSON_AddBoolToObject(payload, "occupied", value);
      event("vehicle.presence", payload);
    }
  }
}

#include "barriers.h"
#include "board.h"
#include "card-readers.h"
#include "commands.h"
#include "display.h"
#include "inputs.h"
#include "mqtt-link.h"
#include "self-check.h"
#include <WiFi.h>
#include <time.h>

namespace
{
constexpr uint32_t POST_HALF_PERIOD_MS = 50;
constexpr uint32_t WIFI_HALF_PERIOD_MS = 100;
constexpr uint32_t MQTT_HALF_PERIOD_MS = 167;
TaskHandle_t statusLed = nullptr;

void statusLedTask(void *)
{
  uint32_t halfPeriodMs = POST_HALF_PERIOD_MS;
  bool on = true;
  for (;;)
  {
    digitalWrite(STATUS_LED_PIN, on ? HIGH : LOW);
    const TickType_t wait = halfPeriodMs ? pdMS_TO_TICKS(halfPeriodMs) : portMAX_DELAY;
    uint32_t nextHalfPeriodMs;
    if (xTaskNotifyWait(0, 0, &nextHalfPeriodMs, wait) == pdTRUE)
    {
      halfPeriodMs = nextHalfPeriodMs;
      on = true;
    }
    else if (halfPeriodMs)
      on = !on;
  }
}
}

void setup()
{
  Serial.begin(115200);
  if (!validatePins())
  {
    Serial.println("Invalid, reserved, or overlapping GPIO configuration; halted");
    while (true)
      delay(1000);
  }
  pinMode(STATUS_LED_PIN, OUTPUT);
  digitalWrite(STATUS_LED_PIN, HIGH);
  if (xTaskCreate(statusLedTask, "status-led", 2048, nullptr, 1, &statusLed) != pdPASS)
    Serial.println("Cannot start status LED task");
  setenv("TZ", "UTC0", 1);
  tzset();
  initInputs();
  initBarriers();
  runPowerOnSelfCheck();
  initMqttLink();
}

void loop()
{
  pollBarriers();
  pollMqttCommands();
  pollInputs();
  pollCardReaders();
  const bool wifiConnected = WiFi.status() == WL_CONNECTED;
  const bool brokerConnected = wifiConnected && mqttConnected();
  const uint32_t halfPeriodMs = !wifiConnected ? WIFI_HALF_PERIOD_MS : !brokerConnected ? MQTT_HALF_PERIOD_MS : 0;
  static uint32_t lastHalfPeriodMs = POST_HALF_PERIOD_MS;
  if (statusLed && halfPeriodMs != lastHalfPeriodMs)
  {
    xTaskNotify(statusLed, halfPeriodMs, eSetValueWithOverwrite);
    lastHalfPeriodMs = halfPeriodMs;
  }
  pollConnectionDisplay(wifiConnected, brokerConnected, mqttHasStarted());
  pollBuzzer();
  pollMqttState();
  delay(2);
}

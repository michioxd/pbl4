#include "barriers.h"
#include "board.h"
#include "commands.h"
#include "mqtt-link.h"
#include <ESP32Servo.h>

namespace
{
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
    {BARRIER_PINS[0].direction, BARRIER_PINS[0].servo, BARRIER_PINS[0].openLimit, BARRIER_PINS[0].closedLimit, BARRIER_PINS[0].obstacle},
    {BARRIER_PINS[1].direction, BARRIER_PINS[1].servo, BARRIER_PINS[1].openLimit, BARRIER_PINS[1].closedLimit, BARRIER_PINS[1].obstacle}};

bool unsafe(const Barrier &b)
{
  return active(EMERGENCY_STOP_PIN) || active(b.obstaclePin) || (active(b.openPin) && active(b.closedPin));
}

bool safetyConfigured(const Barrier &b)
{
#if BARRIER_BENCH_TEST
  return b.servoPin >= 0;
#else
  return b.openPin >= 0 && b.closedPin >= 0 && b.obstaclePin >= 0 && EMERGENCY_STOP_PIN >= 0;
#endif
}

void barrierStatus(Barrier &b, const char *status)
{
  if (!strcmp(b.status, status))
    return;
  b.status = status;
  markDeviceStateDirty();
  cJSON *payload = cJSON_CreateObject();
  cJSON_AddStringToObject(payload, "barrier", b.type);
  cJSON_AddStringToObject(payload, "status", status);
  event("barrier.status", payload);
}
}

void initBarriers()
{
  // Field hardware is never driven during startup.
  for (Barrier &b : barriers)
  {
    pinMode(b.servoPin, OUTPUT);
    digitalWrite(b.servoPin, LOW);
    b.servo.setPeriodHertz(50);
    for (int pin : {b.openPin, b.closedPin, b.obstaclePin})
      if (pin >= 0)
        pinMode(pin, INPUT);
  }
}

void addBarriers(cJSON *json, bool registration)
{
  cJSON *array = cJSON_AddArrayToObject(json, "barriers");
  for (const Barrier &b : barriers)
  {
    if (registration)
    {
      cJSON_AddItemToArray(array, cJSON_CreateString(b.type));
      continue;
    }
    cJSON *item = cJSON_CreateObject();
    cJSON_AddStringToObject(item, "type", b.type);
    cJSON_AddStringToObject(item, "status", b.status);
    cJSON_AddItemToArray(array, item);
  }
}

const char *barrierStatus(int lane)
{
  return barriers[lane].status;
}

bool canMoveBarrier(int lane)
{
  const Barrier &b = barriers[lane];
  return safetyConfigured(b) && !active(EMERGENCY_STOP_PIN) && !active(b.obstaclePin) && strcmp(b.status, "FAULT") && !b.moving;
}

bool atBarrierLimit(int lane, bool opening)
{
  const Barrier &b = barriers[lane];
  return active(opening ? b.openPin : b.closedPin);
}

const char *startBarrierMove(int lane, bool opening, int command)
{
  Barrier &b = barriers[lane];
  b.servo.attach(b.servoPin, 500, 2400);
  if (!b.servo.attached())
    return "Servo attach failed";
  if (unsafe(b))
  {
    b.servo.detach();
    return "Safety input changed before movement";
  }
  b.servo.write(opening ? 90 : 0);
  b.targetOpen = opening;
  b.started = millis();
  b.command = command;
  b.moving = true;
  barrierStatus(b, "MOVING");
  return nullptr;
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

ServoCheck checkBarrierStartup(int lane)
{
  Barrier &b = barriers[lane];
  const char *failure = nullptr;
  const char *result = nullptr;
  bool confirmed = false;
  if (unsafe(b))
    failure = "safety input active or contradictory limit switches";
#if BARRIER_BENCH_TEST
  else
  {
    b.servo.attach(b.servoPin, 500, 2400);
    if (!b.servo.attached())
      failure = "PWM attach failed";
    else
    {
      bool stopped = unsafe(b);
      if (!stopped)
      {
        b.servo.write(0);
        const uint32_t started = millis();
        while (!(stopped = unsafe(b)) && !active(b.closedPin) && uint32_t(millis() - started) < BARRIER_BENCH_SWEEP_MS)
          delay(2);
      }
      b.servo.detach();
      if (stopped)
        failure = "safety input changed during bench close";
      else if (b.closedPin >= 0 && !active(b.closedPin))
        failure = "closed limit not reached";
      else
      {
        b.status = "CLOSED";
        confirmed = b.closedPin >= 0;
        result = confirmed ? "CLOSED limit confirmed (bench)" : "CLOSE PWM sent (bench); movement not verified";
      }
    }
  }
#else
  else if (!safetyConfigured(b))
    failure = "safety GPIOs not configured; no PWM";
  else
  {
    const bool opened = active(b.openPin), closed = active(b.closedPin);
    confirmed = opened || closed;
    result = opened ? "OPEN limit active; no PWM" : closed ? "CLOSED limit active; no PWM" : "between limits; position not verified; no PWM";
  }
#endif
  if (failure)
    b.status = "FAULT";
  Serial.printf("[POST] Servo %s (GPIO%d): %s - %s\n", b.type, b.servoPin,
                failure ? "FAIL" : confirmed ? "OK" : "UNVERIFIED", failure ? failure : result);
  return failure ? ServoCheck::Failed : confirmed ? ServoCheck::Confirmed : ServoCheck::Unverified;
}

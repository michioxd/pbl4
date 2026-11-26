#include "buzzer.h"
#include "board.h"
#include "commands.h"
#if BUZZER_TONE_HZ > 0
#include <ESP32PWM.h>
#endif

namespace
{
struct Pattern
{
  uint16_t durationMs;
  uint8_t count;
  int8_t command;
};
constexpr uint8_t QUEUE_CAPACITY = 8;
Pattern pending[QUEUE_CAPACITY];
uint8_t tail = 0, queued = 0;
Pattern current{};
uint32_t phaseStarted;
bool sounding = false, available = false;
#if BUZZER_TONE_HZ > 0
// Use the servo library's allocator so the tone cannot retune a servo timer.
ESP32PWM speaker;
#endif

void output(bool on)
{
#if BUZZER_TONE_HZ > 0
  speaker.write(on ? 128 : 0);
#else
  digitalWrite(BUZZER_PIN, on ? HIGH : LOW);
#endif
}
}

void initBuzzer()
{
  if (BUZZER_PIN < 0)
    return;
  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, LOW);
#if BUZZER_TONE_HZ > 0
  speaker.attachPin(BUZZER_PIN, BUZZER_TONE_HZ, 8);
  if (!speaker.attached())
  {
    Serial.println("Buzzer PWM unavailable");
    return;
  }
  output(false);
#endif
  available = true;
  phaseStarted = millis() - SHORT_BEEP_MS;
}

bool buzzerAvailable() { return available; }
bool buzzerBusy() { return current.count || queued; }

void queueBeeps(uint8_t count, uint16_t durationMs, int command)
{
  if (!available || queued == QUEUE_CAPACITY)
    return;
  pending[(tail + queued) % QUEUE_CAPACITY] = {durationMs, count, static_cast<int8_t>(command)};
  ++queued;
  pollBuzzer();
}

void pollBuzzer()
{
  const uint32_t now = millis();
  if (current.count && now - phaseStarted >= current.durationMs)
  {
    phaseStarted = now;
    sounding = !sounding;
    output(sounding);
    if (!sounding && --current.count == 0 && current.command >= 0)
      finish(current.command, "COMPLETED", "Buzzer finished");
  }
  if (!current.count && queued && now - phaseStarted >= SHORT_BEEP_MS)
  {
    current = pending[tail];
    tail = (tail + 1) % QUEUE_CAPACITY;
    --queued;
    phaseStarted = now;
    sounding = true;
    output(true);
  }
}

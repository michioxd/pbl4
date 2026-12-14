#pragma once

#include <stdint.h>

constexpr uint16_t SHORT_BEEP_MS = 70;
constexpr uint16_t BARRIER_BEEP_MS = 500;

void initBuzzer();
bool buzzerAvailable();
bool buzzerBusy();
void queueBeeps(uint8_t count, uint16_t durationMs, int command = -1);
void pollBuzzer();

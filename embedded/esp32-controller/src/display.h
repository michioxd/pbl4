#pragma once

#include <cJSON.h>
#include <stdint.h>

void initDisplayBus();
uint8_t probeAndInitLcd(int lane);
void showStartupMessage(const char *line1, const char *line2);
int displayTarget(const cJSON *payload);
void applyDisplayMessage(int target, const char *line1, const char *line2, bool idle, unsigned duration);
void resetDisplays();
void pollConnectionDisplay(bool wifiConnected, bool mqttConnected, bool mqttStarted, bool clockReady, bool waitingForTlsClock);
void checkDisplayHelpers();

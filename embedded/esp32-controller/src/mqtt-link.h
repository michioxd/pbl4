#pragma once

#include <cJSON.h>

void initMqttLink();
void pollMqttCommands();
void pollMqttState();
bool mqttConnected();
bool mqttHasStarted();
bool mqttClockReady();
bool mqttWaitingForTlsClock();
void markDeviceStateDirty();
// Consumes the payload even when the link is unavailable.
void event(const char *type, cJSON *payload);
void publishCommandAck(const char *id, const char *status, const char *message);

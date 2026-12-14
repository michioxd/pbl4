#pragma once

#include <cJSON.h>
#include <stdint.h>

const char *stringValue(const cJSON *object, const char *key);
bool uuid(const char *value);
int64_t nowMs();
int64_t parseExpiry(const char *text);
void checkProtocolHelpers();

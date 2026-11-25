#pragma once

#include <cJSON.h>

bool validatePins();
void initInputs();
void pollInputs();
void addSlots(cJSON *json);

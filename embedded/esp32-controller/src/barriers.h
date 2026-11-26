#pragma once

#include <cJSON.h>

void initBarriers();
void pollBarriers();
void addBarriers(cJSON *json, bool registration);
const char *barrierStatus(int lane);
bool canMoveBarrier(int lane);
bool atBarrierLimit(int lane, bool opening);
// Returns the command error, or nullptr once movement starts.
const char *startBarrierMove(int lane, bool opening, int command);
enum class ServoCheck { Confirmed, Unverified, Failed };
// Bench POST cycles closed/open/closed; field POST only closes when safe.
ServoCheck checkBarrierStartup(int lane);

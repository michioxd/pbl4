#pragma once

#include <stdint.h>

void initCardReaders();
void pollCardReaders();
uint8_t readEntryRfidVersion();

struct ExitBridgeCheck
{
  bool pong = false;
  bool hasVersion = false;
  uint8_t version = 0;
};

ExitBridgeCheck probeExitBridge();
void checkCardReaderHelpers();

#include "self-check.h"
#include "barriers.h"
#include "board.h"
#include "card-readers.h"
#include "display.h"
#include "protocol.h"

namespace
{
void reportRfidVersion(const char *lane, uint8_t version, unsigned &failures, unsigned &unverified)
{
  const char *result;
  if (version == 0x00 || version == 0xFF)
  {
    ++failures;
    result = "FAIL (check SPI wiring and 3.3 V supply)";
  }
  else if (version == 0x88 || version == 0x90 || version == 0x91 || version == 0x92)
    result = "OK (SPI version read)";
  else
  {
    ++unverified;
    result = "UNVERIFIED (unknown chip version)";
  }
  Serial.printf("[POST] RC522 %s: %s VERSION=0x%02X\n", lane, result, unsigned(version));
}
}

void runPowerOnSelfCheck()
{
  checkProtocolHelpers();
  checkDisplayHelpers();
  checkCardReaderHelpers();

  Serial.println("[POST] Checking hardware");
  unsigned failures = 0, unverified = 0;
  initDisplayBus();
  for (int lane = 0; lane < 2; ++lane)
  {
    const uint8_t error = probeAndInitLcd(lane);
    Serial.printf("[POST] LCD1602 %s: %s (I2C status %u)\n", BARRIER_PINS[lane].direction, error ? "FAIL" : "OK (I2C ACK)", error);
    failures += error != 0;
  }
  showStartupMessage("CHECKING HW", "PLEASE WAIT...");

  initCardReaders();
  reportRfidVersion("ENTRY", readEntryRfidVersion(), failures, unverified);
  for (int lane = 0; lane < 2; ++lane)
  {
    const ServoCheck result = checkBarrierStartup(lane);
    failures += result == ServoCheck::Failed;
    unverified += result == ServoCheck::Unverified;
  }

  const ExitBridgeCheck bridge = probeExitBridge();
  if (bridge.pong)
    Serial.println("[POST] Arduino Uno EXIT bridge: OK (PONG received)");
  else
  {
    ++failures;
    Serial.println("[POST] Arduino Uno EXIT bridge: FAIL (timeout waiting for OK PONG; check both UART wires)");
  }
  if (bridge.hasVersion)
    reportRfidVersion("EXIT", bridge.version, failures, unverified);
  else
  {
    ++unverified;
    Serial.println("[POST] RC522 EXIT: UNVERIFIED (no STATUS response from Uno)");
  }
  Serial.printf("[POST] Complete: %u failed, %u unverified\n", failures, unverified);
  showStartupMessage("WIFI: CONNECTING", "WAITING WIFI");
}

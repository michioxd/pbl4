#include "card-readers.h"
#include "board.h"
#include "buzzer.h"
#include "mqtt-link.h"
#include <MFRC522.h>
#include <SPI.h>
#include <assert.h>

namespace
{
MFRC522 entryRfid(RFID_SS_PIN, RFID_RST_PIN);
constexpr size_t MAX_UID_HEX = 20; // MFRC522 UIDs have up to 10 bytes.
constexpr char EXIT_CARD_PREFIX[] = "CARD UID=";
constexpr char BRIDGE_PONG[] = "OK PONG";
constexpr char RC522_STATUS_PREFIX[] = "OK RC522 VERSION=0x";
constexpr size_t BRIDGE_LINE_CAPACITY = sizeof("OK RC522 VERSION=0x00 SCAN=OFF\r");
struct BridgeLine
{
  char line[BRIDGE_LINE_CAPACITY] = {}; // Space for CR and terminator.
  size_t used = 0;
  bool overflow = false;

  const char *push(char value)
  {
    if (value != '\n')
    {
      if (value == '\0' || used == sizeof(line) - 1)
        overflow = true;
      else
        line[used++] = value;
      return nullptr;
    }

    size_t length = used;
    used = 0;
    if (overflow)
    {
      overflow = false;
      return nullptr;
    }
    if (length && line[length - 1] == '\r')
      --length;
    line[length] = '\0';
    return line;
  }
};
BridgeLine exitLine;

const char *cardUid(const char *line)
{
  constexpr size_t prefixLength = sizeof(EXIT_CARD_PREFIX) - 1;
  if (!line || strncmp(line, EXIT_CARD_PREFIX, prefixLength))
    return nullptr;
  const char *uid = line + prefixLength;
  const size_t length = strlen(uid);
  if (length != 8 && length != 14 && length != MAX_UID_HEX)
    return nullptr;
  for (size_t i = 0; i < length; ++i)
    if (!(uid[i] >= '0' && uid[i] <= '9') && !(uid[i] >= 'A' && uid[i] <= 'F'))
      return nullptr;
  return uid;
}

void recordBridgeReply(const char *line, ExitBridgeCheck &result)
{
  if (!line)
    return;
  if (!strcmp(line, BRIDGE_PONG))
  {
    result.pong = true;
    return;
  }
  constexpr size_t prefixLength = sizeof(RC522_STATUS_PREFIX) - 1;
  if (strncmp(line, RC522_STATUS_PREFIX, prefixLength))
    return;
  const char *digits = line + prefixLength;
  uint8_t version = 0;
  for (size_t i = 0; i < 2; ++i)
  {
    const char d = digits[i];
    if (d >= '0' && d <= '9')
      version = (version << 4) | (d - '0');
    else if (d >= 'A' && d <= 'F')
      version = (version << 4) | (d - 'A' + 10);
    else
      return;
  }
  if (strcmp(digits + 2, " SCAN=ON") && strcmp(digits + 2, " SCAN=OFF"))
    return;
  result.version = version;
  result.hasVersion = true;
}

struct CardReader
{
  const char *direction;
  char lastUid[MAX_UID_HEX + 1] = {};
  uint32_t lastAt = 0;
  void report(const char *uid);
};
CardReader entryReader = {"ENTRY"}, exitReader = {"EXIT"};

void CardReader::report(const char *uid)
{
  uint32_t now = millis();
  if (!strcmp(uid, lastUid) && uint32_t(now - lastAt) < 2000)
    return;
  strlcpy(lastUid, uid, sizeof(lastUid));
  lastAt = now;
  Serial.printf("[RFID] %s UID=%s\n", direction, uid);
  queueBeeps(3, SHORT_BEEP_MS);
  cJSON *payload = cJSON_CreateObject();
  cJSON_AddStringToObject(payload, "uid", uid);
  cJSON_AddStringToObject(payload, "direction", direction);
  event("rfid.read", payload);
}
}

void initCardReaders()
{
  SPI.begin(RFID_SCK_PIN, RFID_MISO_PIN, RFID_MOSI_PIN, RFID_SS_PIN);
  entryRfid.PCD_Init();
  Serial2.begin(9600, SERIAL_8N1, EXIT_UART_RX_PIN, EXIT_UART_TX_PIN);
}

uint8_t readEntryRfidVersion()
{
  return entryRfid.PCD_ReadRegister(MFRC522::VersionReg);
}

ExitBridgeCheck probeExitBridge()
{
  constexpr uint32_t timeoutMs = 2000, retryMs = 250;
  const uint32_t started = millis();
  uint32_t nextProbe = 0;
  ExitBridgeCheck result;
  while (uint32_t(millis() - started) < timeoutMs)
  {
    const uint32_t elapsed = millis() - started;
    if (elapsed >= nextProbe)
    {
      if (!result.pong)
        Serial2.print("PING\n");
      if (!result.hasVersion)
        Serial2.print("STATUS\n");
      nextProbe = elapsed + retryMs;
    }
    for (unsigned budget = 32; budget && Serial2.available(); --budget)
    {
      const int value = Serial2.read();
      if (value < 0)
        break;
      recordBridgeReply(exitLine.push(static_cast<char>(value)), result);
      if (result.pong && result.hasVersion)
        return result;
    }
    delay(2);
  }
  return result;
}

void pollCardReaders()
{
  if (entryRfid.PICC_IsNewCardPresent() && entryRfid.PICC_ReadCardSerial())
  {
    constexpr char hex[] = "0123456789ABCDEF";
    char uid[MAX_UID_HEX + 1];
    for (byte i = 0; i < entryRfid.uid.size; ++i)
    {
      byte value = entryRfid.uid.uidByte[i];
      uid[2 * i] = hex[value >> 4];
      uid[2 * i + 1] = hex[value & 0x0F];
    }
    uid[2 * entryRfid.uid.size] = '\0';
    entryRfid.PICC_HaltA();
    entryRfid.PCD_StopCrypto1();
    entryReader.report(uid);
  }
  // Bound work even when the UART is flooded; never wait for a complete line.
  for (unsigned budget = 32; budget && Serial2.available(); --budget)
  {
    int value = Serial2.read();
    if (value < 0)
      break;
    if (const char *uid = cardUid(exitLine.push(static_cast<char>(value))))
      exitReader.report(uid);
  }
}

void checkCardReaderHelpers()
{
  BridgeLine parser;
  auto feed = [&](const char *line)
  {
    const char *uid = nullptr;
    while (*line)
      uid = parser.push(*line++);
    return cardUid(uid);
  };
  assert(!parser.push('O'));
  assert(!parser.push('K'));
  const char *pong = nullptr;
  for (const char value : " PONG\r\n")
    if (value)
      pong = parser.push(value);
  assert(pong && !strcmp(pong, BRIDGE_PONG));
  assert(!cardUid(pong));
  assert(!feed("OK UNO READY\r\n"));
  assert(!feed("CARD UID=00AB"));
  const char *uid = feed("12CD\r\n");
  assert(uid && !strcmp(uid, "00AB12CD"));
  assert(!feed("CARD UID=00ab12CD\r\n"));
  assert(!feed("CARD UID=00AB\r12CD\n"));
  assert(!feed("CARD UID=1234567890\r\n"));
  assert(!feed("CARD UID=0000000000000000000000CARD UID=00AB12CD\r\n"));
  uid = feed("CARD UID=00010203040506070809\r\n");
  assert(uid && !strcmp(uid, "00010203040506070809"));
  uid = feed("CARD UID=00010203040506\n");
  assert(uid && !strcmp(uid, "00010203040506"));

  ExitBridgeCheck check;
  recordBridgeReply("CARD UID=00AB12CD", check);
  recordBridgeReply("OK RC522 VERSION=0x9", check);
  recordBridgeReply("OK RC522 VERSION=0x9Z SCAN=ON", check);
  assert(!check.hasVersion && !check.pong);
  for (const char value : "OK RC522 VERSION=0x00 SCAN=OFF\r\n")
    if (value)
      recordBridgeReply(parser.push(value), check);
  assert(check.hasVersion && check.version == 0x00 && !check.pong);
  recordBridgeReply("OK RC522 VERSION=0x92 SCAN=ON", check);
  recordBridgeReply(BRIDGE_PONG, check);
  assert(check.pong && check.hasVersion && check.version == 0x92);
}

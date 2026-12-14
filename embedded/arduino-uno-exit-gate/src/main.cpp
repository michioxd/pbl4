#include <SPI.h>
#include <MFRC522.h>
#include <string.h>

constexpr byte SS_PIN = 10;
constexpr byte RST_PIN = 9;
constexpr unsigned long HEALTH_INTERVAL_MS = 500;
constexpr unsigned long RECOVERY_INTERVAL_MS = 1000;
constexpr byte BAD_READ_LIMIT = 2;
// Own the reset pin so recovery does not depend on SPI commands reaching the chip.
MFRC522 rfid(SS_PIN, MFRC522::UNUSED_PIN);
byte readerVersion = 0xFF, badReads = 0;
bool readerReady = false;
unsigned long lastHealthCheck = 0;

char command[32];
byte commandLength = 0;
bool commandOverflow = false;

void printHexByte(byte value)
{
  if (value < 0x10)
    Serial.print('0');
  Serial.print(value, HEX);
}

bool commandIs(const char *expected)
{
  return commandLength == strlen(expected) && !memcmp(command, expected, commandLength);
}

bool spiResponding(byte version)
{
  return version != 0x00 && version != 0xFF;
}

void resetReader()
{
  digitalWrite(RST_PIN, LOW);
  delay(2);
  digitalWrite(RST_PIN, HIGH);
  delay(50);
  rfid.PCD_Init();
  readerVersion = rfid.PCD_ReadRegister(MFRC522::VersionReg);
  readerReady = spiResponding(readerVersion);
  badReads = 0;
  lastHealthCheck = millis();
}

void pollReaderHealth()
{
  const auto interval = readerReady ? HEALTH_INTERVAL_MS : RECOVERY_INTERVAL_MS;
  const auto now = millis();
  if (now - lastHealthCheck < interval)
    return;

  if (!readerReady)
  {
    resetReader();
    if (readerReady)
    {
      Serial.print(F("[RFID] RC522 recovered VERSION=0x"));
      printHexByte(readerVersion);
      Serial.println();
    }
    return;
  }
  lastHealthCheck = now;
  readerVersion = rfid.PCD_ReadRegister(MFRC522::VersionReg);
  badReads = spiResponding(readerVersion) ? 0 : badReads + 1;
  if (badReads == BAD_READ_LIMIT)
  {
    readerReady = false;
    Serial.println(F("[RFID] RC522 SPI lost; retrying hardware reset"));
  }
}

void printRfidStatus()
{
  Serial.print(F("OK RC522 VERSION=0x"));
  printHexByte(readerVersion);
  Serial.println(F(" SCAN=ON"));
}

void handleCommand()
{
  if (commandOverflow)
  {
    Serial.println(F("ERR LINE_TOO_LONG"));
    return;
  }
  if (commandLength && command[commandLength - 1] == '\r')
    --commandLength;
  // ESP32 POST uses this UART heartbeat independently of RC522 polling.
  if (commandIs("PING"))
    Serial.println(F("OK PONG"));
  else if (commandIs("STATUS"))
    printRfidStatus();
  else
    Serial.println(F("ERR UNKNOWN_COMMAND"));
}

void setup()
{
  Serial.begin(9600, SERIAL_8N1);
  SPI.begin();
  pinMode(RST_PIN, OUTPUT);
  resetReader();
  Serial.println(F("OK UNO READY"));
  printRfidStatus();
}

void loop()
{
  for (byte budget = 32; budget && Serial.available(); --budget)
  {
    int value = Serial.read();
    if (value < 0)
      break;
    if (value == '\n')
    {
      handleCommand();
      commandLength = 0;
      commandOverflow = false;
    }
    else if (commandLength == sizeof(command))
      commandOverflow = true;
    else
      command[commandLength++] = static_cast<char>(value);
  }

  pollReaderHealth();
  if (!readerReady || badReads || !rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial())
    return;
  Serial.print(F("CARD UID="));
  for (byte i = 0; i < rfid.uid.size; ++i)
    printHexByte(rfid.uid.uidByte[i]);
  Serial.println();
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
}

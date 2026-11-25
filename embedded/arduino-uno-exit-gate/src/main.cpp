#include <SPI.h>
#include <MFRC522.h>
#include <string.h>

constexpr byte SS_PIN = 10;
constexpr byte RST_PIN = 9;
MFRC522 rfid(SS_PIN, RST_PIN);
bool autoScan = true;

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

void printRfidStatus()
{
  Serial.print(F("OK RC522 VERSION=0x"));
  printHexByte(rfid.PCD_ReadRegister(MFRC522::VersionReg));
  Serial.println(autoScan ? F(" SCAN=ON") : F(" SCAN=OFF"));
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
  else if (commandIs("SCAN ON"))
  {
    autoScan = true;
    Serial.println(F("OK SCAN ON"));
  }
  else if (commandIs("SCAN OFF"))
  {
    autoScan = false;
    Serial.println(F("OK SCAN OFF"));
  }
  else
    Serial.println(F("ERR UNKNOWN_COMMAND"));
}

void setup()
{
  Serial.begin(9600, SERIAL_8N1);
  SPI.begin();
  rfid.PCD_Init();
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

  if (!autoScan || !rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial())
    return;
  Serial.print(F("CARD UID="));
  for (byte i = 0; i < rfid.uid.size; ++i)
    printHexByte(rfid.uid.uidByte[i]);
  Serial.println();
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
}

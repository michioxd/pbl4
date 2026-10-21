#include <SPI.h>
#include <MFRC522.h>
#include <Servo.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>

// Khai báo chân cho RC522
#if defined(ESP32)
  #define RST_PIN 27
  #define SS_PIN 5
  #define SPI_SCK 18
  #define SPI_MISO 19
  #define SPI_MOSI 23
#else
  #define RST_PIN 9
  #define SS_PIN 10
#endif

MFRC522 mfrc522(SS_PIN, RST_PIN);
Servo myServo;
LiquidCrystal_I2C lcd27(0x27, 16, 2);
LiquidCrystal_I2C lcd3f(0x3F, 16, 2);
LiquidCrystal_I2C* lcd = &lcd27;
bool lcdReady = false;

// Mã UID thẻ hợp lệ của bạn (đã lấy từ các bước trước)
byte validUIDs[][4] = {
  {0xA3, 0xC8, 0x0E, 0x2F},
  {0x7A, 0x85, 0x6F, 0x76}
};
const byte validUIDCount = sizeof(validUIDs) / sizeof(validUIDs[0]);

void setup() {
  Serial.begin(115200);
  Serial.println(F("[INFO] Khoi dong bai do xe..."));
#if defined(ESP32)
  SPI.begin(SPI_SCK, SPI_MISO, SPI_MOSI, SS_PIN);
  Wire.begin(21, 22);
#else
  SPI.begin();
  Wire.begin();
#endif
  mfrc522.PCD_Init();   
  delay(50);
  Serial.println(F("[INFO] RC522 da san sang."));
  mfrc522.PCD_DumpVersionToSerial();
  
  myServo.attach(4);    // Cài đặt chân điều khiển Servo ở chân số 3
  myServo.write(0);     // Vị trí đóng ban đầu (0 độ)
  Serial.println(F("[INFO] Barrier dang dong."));
  
  byte lcdAddress = 0;
  for (byte address = 1; address < 127; address++) {
    Wire.beginTransmission(address);
    if (Wire.endTransmission() == 0) {
      Serial.print(F("[INFO] Tim thay thiet bi I2C tai 0x"));
      if (address < 16) {
        Serial.print('0');
      }
      Serial.println(address, HEX);
      if (address == 0x27 || address == 0x3F) {
        lcdAddress = address;
      }
    }
  }

  if (lcdAddress == 0x3F) {
    lcd = &lcd3f;
  }
  if (lcdAddress != 0) {
    lcd->init();
    lcd->backlight();
    lcdReady = true;
    Serial.println(F("[INFO] LCD da san sang. Cho quet the..."));
  } else {
    Serial.println(F("[ERROR] Khong tim thay LCD qua I2C."));
  }
  
  // Hiển thị trạng thái chờ ban đầu
  if (lcdReady) {
    lcd->setCursor(0, 0);
    lcd->print("Bai Do Xe");
    lcd->setCursor(0, 1);
    lcd->print("Moi quet the...");
  }
}

void loop() {
  // Kiểm tra xem có thẻ mới đặt vào không
  if (!mfrc522.PICC_IsNewCardPresent()) {
    return;
  }

  Serial.println(F("[INFO] Phat hien the, dang doc UID..."));

  // Đọc mã serial của thẻ
  if (!mfrc522.PICC_ReadCardSerial()) {
    Serial.println(F("[ERROR] Khong the doc UID cua the."));
    return;
  }

  Serial.print(F("[INFO] UID: "));
  for (byte i = 0; i < mfrc522.uid.size; i++) {
    if (mfrc522.uid.uidByte[i] < 0x10) {
      Serial.print('0');
    }
    Serial.print(mfrc522.uid.uidByte[i], HEX);
    if (i + 1 < mfrc522.uid.size) {
      Serial.print(':');
    }
  }
  Serial.println();

  // Kiểm tra mã UID của thẻ vừa quẹt
  boolean match = false;
  if (mfrc522.uid.size == 4) {
    for (byte uidIndex = 0; uidIndex < validUIDCount; uidIndex++) {
      boolean currentMatch = true;
      for (byte i = 0; i < 4; i++) {
        if (mfrc522.uid.uidByte[i] != validUIDs[uidIndex][i]) {
          currentMatch = false;
          break;
        }
      }
      if (currentMatch) {
        match = true;
        break;
      }
    }
  }

  if (lcdReady) {
    lcd->clear();
  }
  if (match) {
    // Thẻ đúng
    Serial.println(F("[ACCESS] The hop le. Mo barrier."));
    if (lcdReady) {
      lcd->setCursor(0, 0);
      lcd->print("The Hop Le!");
      lcd->setCursor(0, 1);
      lcd->print("Xin Moi Vao");
    }
    
    myServo.write(90);  // Quay servo 90 độ mở barrier
    delay(3000);        // Giữ mở trong 3 giây
    myServo.write(0);   // Đóng barrier lại (về 0 độ)
    Serial.println(F("[INFO] Barrier da dong."));
  } else {
    // Thẻ sai
    Serial.println(F("[ACCESS] The sai. Tu choi truy cap."));
    if (lcdReady) {
      lcd->setCursor(0, 0);
      lcd->print("The Sai!");
      lcd->setCursor(0, 1);
      lcd->print("Tu Choi Truy Cap");
    }
    delay(2000);        // Thông báo lỗi trong 2 giây
  }

  // Đưa màn hình về trạng thái chờ ban đầu
  if (lcdReady) {
    lcd->clear();
    lcd->setCursor(0, 0);
    lcd->print("Bai Do Xe");
    lcd->setCursor(0, 1);
    lcd->print("Moi quet the...");
  }

  mfrc522.PICC_HaltA();
  mfrc522.PCD_StopCrypto1();
}
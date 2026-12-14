#pragma once

// Override locally in config.local.h; never commit credentials.
#if __has_include("config.local.h")
#include "config.local.h"
#endif
#ifndef WIFI_SSID
#define WIFI_SSID "NORMIENEKO"
#endif
#ifndef WIFI_PASSWORD
#define WIFI_PASSWORD "876543211"
#endif
#ifndef MQTT_URL
#define MQTT_URL "mqtt://192.168.137.1:18883"
#endif
#ifndef MQTT_USERNAME
#define MQTT_USERNAME "mqttuser"
#endif
#ifndef MQTT_PASSWORD
#define MQTT_PASSWORD "1234"
#endif
#ifndef MQTT_TOPIC_PREFIX
#define MQTT_TOPIC_PREFIX "pbl4"
#endif
#ifndef MQTT_DEVICE_ID
// Empty generates a stable UUID from the chip MAC; set to the backend's device UUID if provisioned.
#define MQTT_DEVICE_ID ""
#endif
#ifndef MQTT_CA_CERT
#define MQTT_CA_CERT ""
#endif
// Only mqtts:// needs an NTP source before TLS can verify the broker certificate.
#ifndef MQTT_TLS_NTP_SERVER
#define MQTT_TLS_NTP_SERVER "pool.ntp.org"
#endif
#ifndef ENTRY_OPEN_LIMIT_PIN
#define ENTRY_OPEN_LIMIT_PIN -1
#endif
#ifndef ENTRY_CLOSED_LIMIT_PIN
#define ENTRY_CLOSED_LIMIT_PIN -1
#endif
#ifndef EXIT_OPEN_LIMIT_PIN
#define EXIT_OPEN_LIMIT_PIN -1
#endif
#ifndef EXIT_CLOSED_LIMIT_PIN
#define EXIT_CLOSED_LIMIT_PIN -1
#endif
#ifndef EMERGENCY_STOP_PIN
#define EMERGENCY_STOP_PIN -1
#endif
#ifndef ENTRY_OBSTACLE_PIN
#define ENTRY_OBSTACLE_PIN -1
#endif
#ifndef EXIT_OBSTACLE_PIN
#define EXIT_OBSTACLE_PIN -1
#endif
// Servo target angles in degrees. Calibrate with the barrier arm disconnected.
#ifndef ENTRY_SERVO_OPEN_ANGLE
#define ENTRY_SERVO_OPEN_ANGLE 180
#endif
#ifndef ENTRY_SERVO_CLOSED_ANGLE
#define ENTRY_SERVO_CLOSED_ANGLE 90
#endif
#ifndef EXIT_SERVO_OPEN_ANGLE
#define EXIT_SERVO_OPEN_ANGLE 180
#endif
#ifndef EXIT_SERVO_CLOSED_ANGLE
#define EXIT_SERVO_CLOSED_ANGLE 90
#endif
// GPIO34 is input-only on ESP32. Set -1 to disable sound.
#ifndef BUZZER_PIN
#define BUZZER_PIN 27
#endif
// Passive piezo/speaker with a driver: PWM tone. Set 0 for an active buzzer.
#ifndef BUZZER_TONE_HZ
#define BUZZER_TONE_HZ 2400
#endif
// Arduino Uno EXIT bridge, UART2 at 9600 8N1. POST needs both RX and TX wired.
#ifndef EXIT_UART_RX_PIN
#define EXIT_UART_RX_PIN 16
#endif
#ifndef EXIT_UART_TX_PIN
#define EXIT_UART_TX_PIN 17
#endif
// All configured inputs are active LOW and require external pull-ups.
// Slots are {stable ID, GPIO}; gate trigger/safety inputs are NOT parking slots.
#ifndef PARKING_SLOTS
#define PARKING_SLOTS {nullptr, -1}
#endif
#ifndef MOVEMENT_TIMEOUT_MS
#define MOVEMENT_TIMEOUT_MS 5000
#endif
// ---------------------------------------------------------------------------
// BENCH-TEST MODE (CHỈ DÙNG KHI TEST SERVO TRÊN BÀN, KHÔNG CÓ CẢM BIẾN AN TOÀN)
// Bật 1 để bỏ qua yêu cầu công tắc hành trình / cảm biến chướng ngại / E-stop:
// barrier sẽ quét servo theo thời gian rồi tự báo OPEN/CLOSED.
// KHÔNG ĐƯỢC BẬT KHI LẮP VÀO BARRIER THẬT NGOÀI HIỆN TRƯỜNG.
#ifndef BARRIER_BENCH_TEST
#define BARRIER_BENCH_TEST 1
#endif
#ifndef BARRIER_BENCH_SWEEP_MS
#define BARRIER_BENCH_SWEEP_MS 1200
#endif

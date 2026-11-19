#pragma once

// Override locally in config.local.h; never commit credentials.
#if __has_include("config.local.h")
#include "config.local.h"
#endif
#ifndef WIFI_SSID
#define WIFI_SSID ""
#endif
#ifndef WIFI_PASSWORD
#define WIFI_PASSWORD ""
#endif
#ifndef MQTT_URL
#define MQTT_URL "mqtt://192.168.1.100:1883"
#endif
#ifndef MQTT_USERNAME
#define MQTT_USERNAME ""
#endif
#ifndef MQTT_PASSWORD
#define MQTT_PASSWORD ""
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
#ifndef BUZZER_PIN
#define BUZZER_PIN -1
#endif
// All configured inputs are active LOW (MH-Sensor-Series Flying Fish LOW = vehicle/obstacle detected).
// Slots are {stable ID, GPIO}; pins 32, 33, 34, 35 map to A01, A02, B01, B02.
#ifndef PARKING_SLOTS
#define PARKING_SLOTS {"A01", 32}, {"A02", 33}, {"B01", 34}, {"B02", 35}
#endif
#ifndef MOVEMENT_TIMEOUT_MS
#define MOVEMENT_TIMEOUT_MS 5000
#endif

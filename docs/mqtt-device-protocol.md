# MQTT Device Protocol / Giao thức MQTT thiết bị

This document is the implementation contract for the parking controller ESP32
and the API MQTT adapter. The controller owns the hardware safety loop; the
backend owns authorization, parking assignment, and history.

Tài liệu này là hợp đồng triển khai giữa ESP32 controller và MQTT adapter của
API. ESP32 chịu trách nhiệm vòng điều khiển an toàn phần cứng; backend chịu
trách nhiệm xác thực, gán chỗ đỗ và lưu lịch sử.

## 1. Transport / Kết nối

The broker is separate from the HTTP API. The API connects using `MQTT_URL`,
and the ESP32 connects using the same broker URL. Use TLS (`mqtts://`) and
per-device credentials outside a trusted development LAN.

Broker tách riêng với HTTP API. API dùng `MQTT_URL`, ESP32 dùng cùng broker.
Ngoài mạng LAN phát triển, phải dùng TLS (`mqtts://`) và tài khoản riêng cho
từng thiết bị.

API environment:

```text
INTEGRATION_MODE=mqtt
MQTT_URL=mqtt://127.0.0.1:1883
MQTT_USERNAME=pbl4-api
MQTT_PASSWORD=<secret>
MQTT_TOPIC_PREFIX=pbl4
```

The current API adapter reconnects every five seconds, uses QoS 1 for commands,
and waits for a command ACK up to `timeoutMs` (default 30 seconds).

Adapter hiện tại tự reconnect sau 5 giây, dùng QoS 1 cho command và chờ ACK
theo `timeoutMs` (mặc định 30 giây).

## 2. Topic layout / Cấu trúc topic

Replace `{deviceId}` with the controller UUID:

```text
pbl4/device/{deviceId}/registration
pbl4/device/{deviceId}/state
pbl4/device/{deviceId}/events
pbl4/device/{deviceId}/commands
pbl4/device/{deviceId}/command-ack
pbl4/device/{deviceId}/availability
```

| Topic | Direction | QoS | Retained |
|---|---|---:|---:|
| `registration` | ESP32 -> API | 1 | yes |
| `state` | ESP32 -> API | 1 | yes |
| `events` | ESP32 -> API | 1 | no |
| `commands` | API -> ESP32 | 1 | no |
| `command-ack` | ESP32 -> API | 1 | no |
| `availability` | both/LWT | 1 | yes |

The ESP32 must publish `availability=online` after MQTT connect and configure
the broker Last Will as `availability=offline`.

ESP32 phải publish `availability=online` sau khi kết nối MQTT và cấu hình Last
Will của broker là `availability=offline`.

## 3. Registration / Đăng ký controller

Publish retained on `registration` after every MQTT connection and whenever the
hardware configuration changes:

```json
{
  "deviceId": "11111111-1111-4111-8111-111111111111",
  "firmwareVersion": "1.0.0",
  "sensorCount": 4,
  "slots": [
    { "id": "A-01", "sensorId": "gpio-13", "occupied": false },
    { "id": "A-02", "sensorId": "gpio-14", "occupied": true }
  ],
  "barriers": ["ENTRY", "EXIT"],
  "rfid": { "shared": true },
  "display": { "type": "LCD1602" }
}
```

`slots[].id` is the stable parking-space identifier. `sensorId` identifies the
physical input. The backend must not infer a slot from array position.
`barriers` always contains zero, one, or both of `ENTRY` and `EXIT`. There is
one shared RFID reader, so `rfid.shared` is always `true`.

`slots[].id` là mã chỗ đỗ ổn định; backend không được suy luận chỗ từ vị trí
trong mảng. `sensorId` là mã cảm biến vật lý. `barriers` có thể có `ENTRY`,
`EXIT`, hoặc cả hai. Chỉ có một RFID dùng chung nên `rfid.shared` luôn là `true`.

## 4. State and slot management / State và quản lý sensor

Publish retained state whenever a sensor is debounced or a barrier changes:

```json
{
  "deviceId": "11111111-1111-4111-8111-111111111111",
  "online": true,
  "slots": [
    { "id": "A-01", "sensorId": "gpio-13", "occupied": true },
    { "id": "A-02", "sensorId": "gpio-14", "occupied": false }
  ],
  "barriers": [
    { "type": "ENTRY", "status": "CLOSED" },
    { "type": "EXIT", "status": "OPEN" }
  ]
}
```

The parking-management UI may assign a physical sensor to a parking-space
record using `sensorId`; the ESP32 continues to report the stable `id` and
does not receive database IDs unless explicitly configured.

Giao diện quản lý bãi có thể gán `sensorId` vào bản ghi chỗ đỗ. ESP32 tiếp tục
gửi `id` ổn định và không cần biết ID database, trừ khi có cấu hình riêng.

## 5. Events / Sự kiện

All events include a unique `eventId`; the backend must deduplicate it.

Mọi event có `eventId` duy nhất; backend phải chống xử lý trùng.

RFID (one shared reader):

```json
{
  "eventId": "rfid-event-uuid",
  "deviceId": "11111111-1111-4111-8111-111111111111",
  "type": "rfid.read",
  "occurredAt": "2026-10-22T15:30:00.000Z",
  "payload": { "uid": "A1B2C3D4", "direction": "ENTRY" }
}
```

`direction` is determined by the active gate workflow (`ENTRY` or `EXIT`),
not by the RFID reader. If unknown, omit it and let the backend resolve it.

`direction` do workflow của barrier quyết định, không phải RFID reader. Nếu
chưa biết hướng thì bỏ field để backend xử lý.

Sensor event:

```json
{
  "eventId": "sensor-event-uuid",
  "deviceId": "11111111-1111-4111-8111-111111111111",
  "type": "vehicle.presence",
  "occurredAt": "2026-10-22T15:30:02.000Z",
  "payload": { "slotId": "A-01", "sensorId": "gpio-13", "occupied": true }
}
```

Barrier status event:

```json
{
  "eventId": "barrier-event-uuid",
  "deviceId": "11111111-1111-4111-8111-111111111111",
  "type": "barrier.status",
  "occurredAt": "2026-10-22T15:30:04.000Z",
  "payload": { "barrier": "ENTRY", "status": "OPEN" }
}
```

## 6. Commands / Lệnh

API publishes:

```json
{
  "commandId": "22222222-2222-4222-8222-222222222222",
  "deviceId": "11111111-1111-4111-8111-111111111111",
  "type": "barrier.open",
  "payload": { "barrier": "ENTRY" },
  "expiresAt": "2026-10-22T15:30:10.000Z"
}
```

Supported commands:

```text
barrier.open       payload: { barrier: "ENTRY" | "EXIT" }
barrier.close      payload: { barrier: "ENTRY" | "EXIT" }
barrier.status     payload: { barrier?: "ENTRY" | "EXIT" }
display.show_message
                   payload: { line1: string, line2: string, durationMs?: number }
buzzer.beep        payload: { count?: number, durationMs?: number }
```

LCD 1602 messages must be limited to 16 characters per line. The ESP32 must
truncate by characters and never write unchecked strings to the LCD.

LCD 1602 mỗi dòng tối đa 16 ký tự. ESP32 phải cắt chuỗi theo giới hạn này.

ACK:

```json
{
  "commandId": "22222222-2222-4222-8222-222222222222",
  "deviceId": "11111111-1111-4111-8111-111111111111",
  "status": "ACCEPTED",
  "message": "ENTRY barrier opening"
}
```

Use `ACCEPTED` when the command passed validation and started, `COMPLETED`
after the limit switch confirms completion, `REJECTED` for an unsafe/invalid
request, and `ERROR` for a hardware fault. Duplicate `commandId` must return
the original result without repeating the physical action.

## 7. ESP32 safety rules / Quy tắc an toàn ESP32

1. Never drive a barrier motor directly from a GPIO.
2. `ENTRY` and `EXIT` are independent; never activate open and close together.
3. Require limit switches and a movement timeout.
4. Stop and report `FAULT` on timeout, obstacle, or contradictory switches.
5. Hardware emergency stop must work without MQTT.
6. On reboot, outputs are OFF and barriers are reported `UNKNOWN` until sensed.
7. Debounce parking sensors for 100–300 ms.
8. Queue no more than one physical barrier command per barrier.

1. Không nối motor trực tiếp vào GPIO.
2. `ENTRY` và `EXIT` độc lập; không bật mở và đóng cùng lúc.
3. Phải có limit switch và timeout chuyển động.
4. Dừng và báo `FAULT` khi timeout, gặp vật cản hoặc switch mâu thuẫn.
5. Nút dừng khẩn phải hoạt động ngay cả khi mất MQTT.
6. Sau reboot, output phải OFF và barrier là `UNKNOWN` cho tới khi đọc được.
7. Debounce sensor chỗ đỗ 100–300 ms.
8. Mỗi barrier chỉ xử lý tối đa một command vật lý tại một thời điểm.

## 8. Controller firmware setup / Cấu hình firmware

The PlatformIO project is `embedded/esp32-controller`. Build with
`pio run --project-dir embedded\esp32-controller`, then upload with the same
command plus `--target upload`. Serial output is 115200 baud.

Create the git-ignored `embedded/esp32-controller/include/config.local.h`
using the options in `include/config.h`. For example:

```cpp
#pragma once
#define WIFI_SSID "your-2.4GHz-network"
#define WIFI_PASSWORD "your-password"
#define MQTT_URL "mqtt://192.168.1.100:1883"
#define MQTT_USERNAME "device-user"
#define MQTT_PASSWORD "device-password"
#define MQTT_TOPIC_PREFIX "pbl4"
#define MQTT_DEVICE_ID "11111111-1111-4111-8111-111111111111"
// For mqtts://, also define MQTT_CA_CERT as the broker CA PEM string.
// Optional real parking sensor (active LOW with external pull-up):
#define PARKING_SLOTS {"A-01", 34}
```

Use the broker's LAN address, not `127.0.0.1`. Set the device UUID to the
backend's provisioned UUID; otherwise the firmware generates a stable UUID
from its MAC and prints it on Serial. The interactive `test-mqtt.ts` script
is a simulator, not a controller test runner: stop it when using the same
UUID on the real device. The controller replaces the legacy `parking/cmd/*`
and `parking/events/*` topics entirely.

Native ESP-MQTT and cJSON bundled with the ESP32 platform supply QoS 1,
JSON parsing, reconnect, and verified TLS; PubSubClient is not used. Every
connect republishes registration, state, online availability, and cached ACKs.
SNTP must synchronize UTC before commands can execute or events can be emitted;
`expiresAt` must be UTC ISO-8601 with seconds and optional three-digit milliseconds.

Configure `ENTRY_OPEN_LIMIT_PIN`, `ENTRY_CLOSED_LIMIT_PIN`,
`EXIT_OPEN_LIMIT_PIN`, `EXIT_CLOSED_LIMIT_PIN`, `ENTRY_OBSTACLE_PIN`,
`EXIT_OBSTACLE_PIN`, and `EMERGENCY_STOP_PIN` for the actual wiring.
All default to `-1` (absent). A barrier rejects movement until both limits,
its obstacle input, and the emergency-stop input are configured. Inputs are
active LOW and need external pull-ups (especially GPIO34–39). GPIO overlaps,
flash pins, and invalid pins halt startup. Emergency stop must independently
cut actuator power: stopping servo PWM in software is not a mechanical stop.
PWM is off on boot and after completion/fault. Faults latch until reboot and
must be inspected before restart. Movement times out after 5 seconds by default
(`MOVEMENT_TIMEOUT_MS`). There is no automatic closing or Serial movement bypass.

Parking inputs are explicitly mapped with `PARKING_SLOTS` and debounced for
200 ms; none are configured by default. Gate IR inputs are not parking slots.
The existing two LCD2004 modules retain their I2C addresses (0x27/0x26) but
expose a compatible 16-character, two-line display on both screens. Other rows
are unused. Unsupported Unicode characters become one `?` per code point,
never partial UTF-8 bytes. Display duration defaults to 5000 ms (1–60000).
`BUZZER_PIN` configures an active buzzer; without it, beep commands are rejected.
Beep count is 1–10 and pulse duration is 1–2000 ms, defaulting to 1/100 ms.
RFID direction is omitted because the shared reader cannot determine a gate.

The command journal keeps 32 results in NVS across reconnects/reboots. Duplicate
IDs replay their latest ACK without repeating an action. Pending commands
interrupted by reboot become `ERROR`. Results can be reclaimed only after
expiry, when a replay is no longer executable; a full journal rejects new
commands. Changing NVS/erasing flash clears this protection. The native QoS 1
outbox is RAM-only and bounded at approximately 32 KiB: offline events are not
persisted; the latest retained state is republished on reconnection. Add durable
event storage if lossless offline history is required. Boot assertions exercise
UUID, timestamp validation, and character-safe LCD truncation.

Barrier positions may be `UNKNOWN` until a limit is sensed; the API state
validator accepts this status. Missing hardware is never simulated as a
successful physical operation.

## 9. API implementation status / Trạng thái triển khai API

`apps/api/src/integrations/devices/gateway.ts` contains `MqttDeviceGateway`.
Set `INTEGRATION_MODE=mqtt` to enable it; the default remains `mock`.
The adapter validates registration, state, events, and ACKs, caches the latest
device snapshot, publishes QoS 1 commands, and resolves command ACKs.

File `apps/api/src/integrations/devices/gateway.ts` đã có
`MqttDeviceGateway`. Đặt `INTEGRATION_MODE=mqtt` để bật; mặc định vẫn là
`mock`. Adapter validate registration/state/event/ACK, cache snapshot mới nhất,
publish command QoS 1 và chờ ACK.

Production integration should additionally persist registration, slot mappings,
events, and state transitions into the existing `devices`, `deviceEvents`,
`gates`, and `parkingSpaces` tables. Do not treat the in-memory snapshot as
durable history.

Khi đưa production, cần persist registration, mapping sensor-slot, event và
state transition vào các bảng hiện có. Snapshot trong memory không thay thế
lịch sử database.

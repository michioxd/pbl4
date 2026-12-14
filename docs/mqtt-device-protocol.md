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
pbl4/device/{deviceId}/time-request
pbl4/device/{deviceId}/time-response
```

| Topic | Direction | QoS | Retained |
|---|---|---:|---:|
| `registration` | ESP32 -> API | 1 | yes |
| `state` | ESP32 -> API | 1 | yes |
| `events` | ESP32 -> API | 1 | no |
| `commands` | API -> ESP32 | 1 | no |
| `command-ack` | ESP32 -> API | 1 | no |
| `availability` | both/LWT | 1 | yes |
| `time-request` | ESP32 -> API | 1 | no |
| `time-response` | API -> ESP32 | 1 | no |

The ESP32 announces `availability=online`, registration and state only after
it has a usable UTC clock. Its broker Last Will remains `availability=offline`.

After subscribing, the ESP32 sends a fresh 32-character lowercase hex nonce
in `time-request`. The API replies on `time-response` with
`{"nonce":"<same nonce>","epochMs":<server UTC milliseconds>}`. The ESP32 ignores
retained, unmatched, and late replies. It retries every 1.5 seconds until it
gets a usable sample, samples again every minute and on MQTT reconnect, and
keeps its running clock if a later sample is missed. After the initial sync,
corrections never step the clock backwards. With broker ACLs, let the
controller write `time-request` and read `time-response` for its own UUID;
only the API should publish replies.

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
  "rfid": { "readers": ["ENTRY", "EXIT"] },
  "display": { "type": "LCD1602" }
}
```

`slots[].id` is the stable parking-space identifier. `sensorId` identifies the
physical input. The backend must not infer a slot from array position.
`barriers` lists the configured barriers. `rfid.readers` lists the directions
served by the RFID readers. This controller declares both `ENTRY` and `EXIT`.

`slots[].id` là mã chỗ đỗ ổn định; backend không được suy luận chỗ từ vị trí
trong mảng. `sensorId` là mã cảm biến vật lý. `barriers` liệt kê các barrier;
`rfid.readers` liệt kê các hướng có đầu đọc. Controller này đăng ký cả
`ENTRY` và `EXIT`.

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

RFID (one reader per direction / mỗi hướng có một đầu đọc):

```json
{
  "eventId": "rfid-event-uuid",
  "deviceId": "11111111-1111-4111-8111-111111111111",
  "type": "rfid.read",
  "occurredAt": "2026-10-22T15:30:00.000Z",
  "payload": { "uid": "A1B2C3D4", "direction": "ENTRY" }
}
```

`direction` is required: the ESP32 sets `ENTRY` for its SPI reader and `EXIT`
for the Arduino Uno UART bridge. Both report uppercase hexadecimal `uid`
without separators, preserving leading zeroes.

Bắt buộc có `direction`: ESP32 gửi `ENTRY` cho đầu đọc SPI và `EXIT` cho
đầu đọc qua UART của Arduino Uno. Cả hai gửi `uid` dạng hex in hoa, không
có dấu phân cách và giữ các số `0` ở đầu.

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

### Quy trình vào/ra bãi / Parking workflow

Vehicle detection and a card scan are required for both members and visitors
at both gates. At entry, an unregistered UID identifies a visitor. At exit,
the detected plate and scanned UID must both match the active session. Debit
the member's wallet if it can cover the fee. A visitor, or a member with an
insufficient or missing wallet, must pay cash and wait for staff confirmation
before the exit barrier is opened. There are no physical visitor buttons.

Ở cả hai cổng, hệ thống cần nhận diện xe và quét thẻ cho mọi lượt của thành
viên lẫn khách. Khi vào, UID chưa đăng ký được xử lý như khách. Khi ra, biển
số nhận diện và UID quét phải cùng khớp phiên gửi xe đang mở. Nếu ví thành
viên đủ tiền thì trừ phí trong ví. Khách và thành viên không có ví hoặc ví
không đủ tiền phải trả tiền mặt và chờ nhân viên xác nhận trước khi mở barrier
ra. Không dùng nút bấm vật lý cho khách.

Nếu dùng một ESP32 cho cả hai làn, đăng ký thiết bị qua MQTT bằng UUID mặc
định sinh từ MAC hoặc UUID chưa gán cổng (`devices.gate_id = NULL`). Không
dùng UUID của thiết bị đã gán riêng cho một làn. Camera mỗi làn vẫn phải
được gán cổng tương ứng.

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
ping              payload: {}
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
request, and `ERROR` for a hardware fault. Duplicate journaled `commandId`s
return the stored ACK without repeating the physical action. `ping` and
`barrier.status` are answered from current state without using the journal.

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

The PlatformIO project is `embedded/esp32-controller`. From the repo root:

```sh
pio run --project-dir embedded/esp32-controller
pio run --project-dir embedded/esp32-controller --target upload
pio device monitor --project-dir embedded/esp32-controller --baud 115200
```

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
Update and restart the API before flashing the ESP32; both must use the same
MQTT broker and topic prefix. With `mqtt://` on a trusted demo LAN, the ESP32
uses the API host's clock through MQTT; no Internet, public NTP or additional
port is required. Set the API host's clock accurately before the demo.
For `mqtts://`, set `MQTT_TLS_NTP_SERVER` to a reachable NTP server (a LAN IP
works offline); TLS needs UTC before it can verify the broker certificate.

LCD `DONG BO GIO` means the broker is reachable but the device is waiting
for a valid API clock response; check that the updated API is running in MQTT
mode. `DONG BO GIO TLS` means it is waiting for the configured NTP server
before TLS can connect. `DANG DOI SERVER` means time is ready and the LCD is
waiting for the backend welcome message. Before clock sync, timed commands and
events are not executed/emitted; `expiresAt` must be UTC ISO-8601 with seconds
and optional three-digit milliseconds.

Set `BARRIER_BENCH_TEST` to `0` in `config.local.h` before connecting real
actuators. The existing default `1` is for an isolated bench servo only: it
moves servos at boot and uses a timed sweep instead of the in-motion safety
loop below. Never use this mode on an installed barrier.

Configure `ENTRY_OPEN_LIMIT_PIN`, `ENTRY_CLOSED_LIMIT_PIN`,
`EXIT_OPEN_LIMIT_PIN`, `EXIT_CLOSED_LIMIT_PIN`, `ENTRY_OBSTACLE_PIN`,
`EXIT_OBSTACLE_PIN`, and `EMERGENCY_STOP_PIN` for the actual wiring.
All default to `-1` (absent). A barrier rejects movement until both limits,
its obstacle input, and the emergency-stop input are configured. Inputs are
active LOW and need external pull-ups (especially GPIO34–39). GPIO overlaps,
flash pins, and invalid pins halt startup. Emergency stop must independently
cut actuator power: stopping servo PWM in software is not a mechanical stop.
PWM is off until the startup safety check permits closing, and after completion
or fault. Faults latch until reboot and must be inspected before restart.
Movement times out after 5 seconds by default (`MOVEMENT_TIMEOUT_MS`). There
is no controller-side automatic closing after an open command or serial bypass.

The servo signal pins are GPIO13 (ENTRY) and GPIO14 (EXIT). Power both servos
from a separate supply sized for the hardware, with ground shared with the ESP32.
Default servo angles (open / closed): ENTRY `0° / 90°`, EXIT `90° / 0°`.
If the horn mounting differs, disconnect the barrier arm before calibrating.
Override `ENTRY_SERVO_OPEN_ANGLE`, `ENTRY_SERVO_CLOSED_ANGLE`,
`EXIT_SERVO_OPEN_ANGLE`, or `EXIT_SERVO_CLOSED_ANGLE` in `config.local.h`
with angles in the range 0–180°. The startup check uses the same positions.

Parking inputs are explicitly mapped with `PARKING_SLOTS` and debounced for
200 ms; none are configured by default. Gate IR inputs are not parking slots.
The two LCDs use I²C addresses 0x27 (ENTRY) and 0x26 (EXIT), with shared SDA
on GPIO25 and SCL on GPIO26. The firmware uses 16 characters and two rows on
each display. For 5 V backpacks, use a bidirectional I²C level shifter; do
not pull the ESP32-side bus up to 5 V. Unsupported Unicode becomes `?`,
never partial UTF-8 bytes. Display duration defaults to 5000 ms (1–60000).
`BUZZER_PIN` defaults to **GPIO27**. GPIO34 is input-only on this ESP32.
Connect the sound module's input to GPIO27 and share GND. Use a suitable
driver for a bare speaker; do not connect a low-impedance speaker directly
to a GPIO. `BUZZER_TONE_HZ` defaults to 2400 Hz for a passive sounder; set it
to `0` for an active-high buzzer, or set `BUZZER_PIN=-1` to disable sounds.

The controller plays 1 short beep at startup, 2 after POST, 3 on a read from
either RFID lane, and 4 the first time Wi-Fi and MQTT are ready. An open/close
command that starts barrier movement queues one 500 ms beep. Bench motion
during POST is silent. The sound queue is shared with `buzzer.beep`;
that command takes 1–10 beeps of 1–2000 ms, defaulting to 1 beep of 100 ms.

### RFID wiring / Đấu dây RFID

| Signal | ENTRY RC522 → ESP32 | EXIT RC522 → Uno |
|---|---|---|
| SDA (SPI SS/CS) | GPIO5 | D10 |
| SCK | GPIO18 | D13 |
| MOSI | GPIO23 | D11 |
| MISO | GPIO19 | D12 |
| RST | GPIO4 | D9 |
| VCC | 3.3 V | 3.3 V |
| GND | Common ground | Common ground |

Both RC522 modules use **3.3 V**, never 5 V. On a 5 V Uno, shift the D10
(SS), D13 (SCK), D11 (MOSI), and D9 (RST) outputs down to 3.3 V. The RC522's
MISO runs toward the Uno; use a 3.3 V-to-5 V buffer if the receiving hardware
does not recognize a 3.3 V HIGH. Connect the Uno, ESP32 and both readers to a
common ground.

POST requires **both UART wires** and a shared ground:

| From | To | Electrical note |
|---|---|---|
| Uno D1/TX | ESP32 GPIO16/UART2 RX | Shift 5 V down to 3.3 V |
| ESP32 GPIO17/UART2 TX | Uno D0/RX | Use level-compatible signals; do not drive D0 from two transmitters |

Disconnect external wiring from Uno D0/D1 when uploading or testing via USB
Serial Monitor. On ESP32 boards that reserve GPIO16/17 for PSRAM, override
`EXIT_UART_RX_PIN` and `EXIT_UART_TX_PIN` in `config.local.h` with free GPIOs
(TX must support output). Do not reuse GPIO1/GPIO3 (USB console).

Uno uses ASCII at **9600 baud, 8N1**. Scanning starts automatically and cannot
be disabled by UART commands. A scan produces `CARD UID=00AB12CD\r\n`.
The Uno uses 1 MHz SPI, checks the RC522 version every 500 ms and retries a
hardware reset via D9 every second while the reader is unresponsive. Two
consecutive `0x00`/`0xFF` reads trigger recovery; scanning resumes on recovery.
The ESP32 ignores unsolicited diagnostics during normal scanning and suppresses
consecutive reads of the same UID within two seconds per reader.

| Uno command (LF or CRLF) | Response |
|---|---|
| `PING` | `OK PONG` |
| `STATUS` | `OK RC522 VERSION=0xNN SCAN=ON` (`NN` is the latest sampled version, two hex digits) |
| Unrecognized command | `ERR UNKNOWN_COMMAND` |
| Line exceeding 32 bytes before LF (including any CR) | `ERR LINE_TOO_LONG` |

The Uno firmware is a PlatformIO project in `embedded/arduino-uno-exit-gate`:

```sh
pio run -d embedded/arduino-uno-exit-gate
pio run -d embedded/arduino-uno-exit-gate -t upload --upload-port COM3
pio device monitor -d embedded/arduino-uno-exit-gate --port COM3 --baud 9600
```

Replace `COM3` with the Uno's port. For a bench check, open its USB serial
monitor at 9600 baud with line endings enabled, send `PING` and `STATUS`, then
scan a card without sending an enable command. A persistent `0xFF`/`0x00`
after recovery indicates an unresolved SPI or power issue; verify 3.3 V at
the reader, common GND and level shifting on the Uno outputs. Reconnect the
bridge, then subscribe to the device event topic once MQTT and UTC are ready:

```sh
mosquitto_sub -h 192.168.1.100 -p 1883 -q 1 -t pbl4/device/11111111-1111-4111-8111-111111111111/events
```

The ESP32 USB console (115200 baud) logs `[RFID] ENTRY UID=…` or
`[RFID] EXIT UID=…` for each scan that passes the reader's duplicate filter,
even when MQTT is offline or the clock has not synchronized.

Scan the same card at each reader and verify two `rfid.read` events with the
same `uid` and different `direction` values. The controller's parser assertions
run at boot; there is no separate PlatformIO test suite.

### Power-on self-check / Kiểm tra khi khởi động

The controller prints per-component results on the USB console at 115200 baud.
Each responding LCD shows `CHECKING HW` / `PLEASE WAIT...` during POST. An I²C
ACK verifies the backpack responds, not that its characters are readable.
POST sends `PING` and `STATUS` on UART2 and waits up to two seconds for both
replies. `OK PONG` confirms the bridge; the separate `STATUS` response reports
the Uno RC522 firmware version. The Uno also prints that version at boot on
its 9600-baud console, without needing any command from the ESP32.

For RC522 ENTRY, POST reads the version register directly over SPI; for EXIT
it uses the version reported by the Uno. `0x88`, `0x90`, `0x91`, and `0x92`
are recognized. `0x00`/`0xFF` report `FAIL` (check SPI and 3.3 V power). An
unknown version or missing EXIT response reports `UNVERIFIED`. A readable
version does not test the RF antenna or confirm that a card can be read.

The onboard D2 LED (GPIO2) blinks at 10 Hz during startup/POST, 5 Hz without
Wi-Fi, and about 3 Hz when Wi-Fi is connected but MQTT is not ready. It stays
on while both links are ready and resumes blinking if either link drops.

At boot, POST processes ENTRY then EXIT before starting Wi-Fi. Field mode
(`BARRIER_BENCH_TEST=0`) only closes and skips movement if already at the
closed limit. It requires both limits, obstacle detection and E-stop.
In bench mode, POST commands CLOSE → OPEN → CLOSE, waiting up to
`BARRIER_BENCH_SWEEP_MS` per movement. Without limit switches, it logs
`UNVERIFIED` because physical movement cannot be confirmed. In either mode,
POST stops and sets `FAULT` on unsafe input or if a configured limit is not
reached in time.

### Controller storage / Lưu trạng thái controller

The command journal keeps 32 results in NVS across reconnects/reboots. Duplicate
IDs replay their latest ACK without repeating an action. Pending commands
interrupted by reboot become `ERROR`. Results can be reclaimed only after
expiry, when a replay is no longer executable; an in-progress command keeps
its slot until it finishes. Of the 32 slots, 8 are reserved for barrier
open/close, so LCD and buzzer commands cannot fill them. When all eligible
slots are occupied, send a new command after a slot expires. Changing NVS or
erasing flash clears replay protection. The native QoS 1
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

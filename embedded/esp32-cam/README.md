# ESP32-CAM HTTP MJPEG

One PlatformIO firmware for the AI-Thinker ESP32-CAM carrier with PSRAM. The
camera driver detects the ribbon sensor at boot and selects the image profile:
OV2640 (`0x26`, CV-OV26) or OV3660 (`0x3660`). The firmware does not detect a
different carrier pinout. Power off before swapping cameras.

## Configure, build, and flash

1. Copy `include/network_config.h` to `include/local_config.h` (gitignored).
   Set the 2.4 GHz Wi-Fi SSID and password there. Leave the password empty for
   an open network. Wi-Fi is configured from the header, not stored by the
   firmware. Never commit real credentials.
2. Static IPv4 is on by default: `192.168.137.233/24`, gateway and DNS
   `192.168.137.1`, matching the camera relay example. Choose an unused address
   outside the DHCP pool, and use a different one for each camera. Set
   `useStaticIp = false` for DHCP.
3. Set resolution, JPEG quality, exposure target, brightness, contrast,
   saturation, and orientation in `include/camera_config.h`. Defaults are
   **800×600 (SVGA)**, JPEG quality `24`, automatic exposure/gain/white balance,
   and brightness `+1` for both sensors. The OV3660 profile flips the image
   vertically and adds modest sharpening; the OV2640 driver does not provide
   software sharpness control.

From this directory, using [PlatformIO Core](https://docs.platformio.org/en/latest/core/installation/index.html):

```sh
pio run
pio run -t upload --upload-port COM3
pio device monitor -p COM3 -b 115200
```

Replace `COM3` with your adapter port. UART prints the stream URL when HTTP
starts and reports the sensor model, PID, and resolution when a JPEG is ready.
Use a stable 5 V supply and 3.3 V UART logic with common
ground. For manual flashing, hold GPIO0 low during reset to enter the bootloader;
release it and reset after uploading. The GPIO4 flash stays off.

The red GPIO33 LED blinks while a detected camera is waiting for Wi-Fi. It
stays on when the camera and HTTP server are ready, with or without a viewer.
It stays off if camera initialization or server setup failed.

## HTTP

| GET route | Response |
| --- | --- |
| `http://CAMERA_IP:81/stream` | Multipart MJPEG, one viewer at a time |
| `http://CAMERA_IP:81/capture` | One native JPEG, also available during streaming |
| `http://CAMERA_IP:81/status` | Sensor, resolution, active viewer count, RSSI, and free memory |

If initialization fails or a frame capture times out, `/stream` shows the
embedded `cam-error.jpg` once per second while the camera retries in the
background. Once frames return, the same stream resumes live video. `/status`
reports `camera_ready: no` and `/capture` returns HTTP 503 during recovery.

`/stream` returns HTTP 503 with `Stream in use` if another viewer already owns
it, or `Cannot start stream` if the server cannot open a session. Close direct
stream viewers before starting the relay; `/capture` works alongside it.

Point the relay's `source_url` at `/stream`. There is no RTSP, WebUI, or access
point. HTTP is plaintext and unauthenticated; keep it on a trusted LAN and do
not forward port 81. The relay must reconnect after a Wi-Fi outage.

If `/status` times out, check UART for `Wi-Fi disconnected` after the `MJPEG:`
line. If the link stays up, check that the camera address is on the hotspot
subnet. Test `http://CAMERA_IP:81/status` from the hotspot host first.
To isolate static addressing from Wi-Fi association, temporarily set
`useStaticIp = false`, flash again, and test the DHCP address printed on UART.
Use that same address in the relay's `source_url`; a previous static IP or DHCP
lease may point to a different device.

A brownout log can flag a power-related reset, but its absence does not rule
out brief voltage dips.
Measure between the carrier's `5V` and `GND` pins while streaming to check power.
The relay can copy the multipart JPEG without encoding it again.

## Tune image quality

- Check `/capture` at the camera's actual mounting distance and adjust lens
  focus first. For moving plates, use steady external light instead of longer
  exposure or high gain, which can add blur or JPEG noise.
- Lower `jpegQuality` for less compression; raise it if frames are too large
  for the Wi-Fi link, JPEG buffer, or relay (`max_jpeg_bytes`). If the OV2640
  drops frames at XGA, try `FRAMESIZE_SVGA` (800×600) or a lower `xclkHz`.
  Persistent colored bands on `/capture` warrant checking the ribbon and power.
- Hardware smoke check: `python test/smoke.py http://CAMERA_IP:81`. See
  [test/README](test/README) for checks to repeat with both sensors.

Carrier pins follow the `esp32cam-rtsp` AI-Thinker reference; sensor setup uses
the [Espressif camera driver](https://github.com/espressif/esp32-camera).
[Espressif’s CameraWebServer example](https://github.com/espressif/arduino-esp32/blob/3.3.12/libraries/ESP32/examples/Camera/CameraWebServer/CameraWebServer.ino)
also applies the OV3660 vertical flip after reading the PID.

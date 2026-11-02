# Camera relay

The relay pulls an ESP32 HTTP MJPEG URL and publishes JPEG frames over authenticated
WebSocket feeds. The browser keeps its canvas preview; ESP32 does not push data
into the relay and `/ingest` is no longer exposed.

## ESP32 mode

```powershell
$env:RELAY_CONFIG = ".\relay.toml"
cargo run
```

## Webcam demo mode

Install FFmpeg and make sure `ffmpeg.exe` is available on `PATH`. List DirectShow
devices first:

```powershell
ffmpeg -list_devices true -f dshow -i dummy
```

Start the relay using the exact device name shown by FFmpeg:

```powershell
cargo run
```

Configure both fixed cameras in `relay.toml`:

```toml
[cameras.camera-entry]
live_token = "your-random-token-at-least-16-chars"
source_url = "http://192.168.1.101:81/stream"

[cameras.camera-exit]
live_token = "your-random-token-at-least-16-chars"
source_url = "http://192.168.1.102:81/stream"
```

Replace the example URLs with the full actual MJPEG URLs (including port and path).
FFmpeg pulls each source once per relay, independent of browser connections.
HTTP MJPEG sources use `-c:v copy`: original JPEG bytes, resolution and source frame
cadence are preserved without decoding, resizing or re-encoding. Local webcam demo
mode still encodes MJPEG at 10 FPS. Preview uses WebSocket only; the WebRTC offer
endpoint and WebRTC/RTP dependencies have been removed.
If a stream ends or produces no valid frame for five seconds, the relay shows
seven-color SMPTE dummy bars while retrying the source every five seconds.
The first valid frame switches preview back to the source automatically, without
reopening the browser WebSocket. FFmpeg is required for dummy generation.

Choose independently for each camera:

```toml
# Local webcam (source_url is not needed):
mode = "camera"
device = "HD Webcam"

# Or an HTTP MJPEG source (device is not needed):
# mode = "source_url"
# source_url = "http://192.168.1.102:81/stream"
```

`device` must be the exact DirectShow webcam name. Legacy `demo`/`esp32` mode
names remain accepted.

The API uses `CAMERA_MODE=rust`, `CAMERA_RELAY_URL`, and `CAMERA_RELAY_TOKEN`
matching `live_token`. Browser preview uses
`ws://127.0.0.1:8080/feed/camera-entry/live?token=...` (or `camera-exit`).
The binary feed format remains the 28-byte JPR1 header followed by JPEG bytes.

AI clients can request `GET /feeds/entry` or `GET /feeds/exit` with
`Authorization: Bearer <ai_token>` for a multipart MJPEG stream. Each part
contains the latest JPEG (without the JPR1 header); slower clients skip older
frames. HTTP and WebSocket subscribers share the per-camera subscriber limit.
Set a distinct `ai_token` of 16–256 printable ASCII characters for each camera;
leaving it unset/empty preserves existing configurations but disables that
camera's AI feed with HTTP 503 (including its WebSocket AI feed). The HTTP
endpoint does not accept tokens in the URL. Streaming ends on relay shutdown.

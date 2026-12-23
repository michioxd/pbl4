# Camera relay

The relay pulls an HTTP MJPEG or RTSP camera URL, or captures a local webcam.
It publishes JPEG frames over authenticated WebSocket and HTTP MJPEG feeds.
The browser keeps its canvas preview; cameras do not push data into the relay
and `/ingest` is no longer exposed.

## Run the relay

```powershell
$env:RELAY_CONFIG = ".\relay.toml"
cargo run
```

## Webcam setup

Install FFmpeg and make sure `ffmpeg.exe` is available on `PATH`. List DirectShow
devices first:

```powershell
ffmpeg -list_devices true -f dshow -i dummy
```

Use the exact device name shown by FFmpeg in the camera configuration below.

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
Run only one relay per ESP32 and close direct camera previews: the firmware serves
one stream at a time. A second reader can receive HTTP 503 (`Stream in use`).
HTTP MJPEG input uses the multipart demuxer and forwards original JPEG packets
without decoding, resizing or re-encoding.
Startup has a 15-second first-frame deadline. The gap between complete JPEGs
can be up to ten seconds for HTTP MJPEG, or five for RTSP and local webcams.
EOF, pipe errors and deadline expiry are distinguished
from FFmpeg exits. Run `cargo test raw_mjpeg_copy_preserves_frames -- --ignored`
with FFmpeg on PATH to check byte-for-byte JPEG passthrough.
If direct HTTP also stalls, relay/muxer changes cannot restore the missing frames:
check ESP32 Serial capture/send timings, Wi-Fi signal and power, and other readers.
HTTP MJPEG preserves source resolution and frame cadence. Local webcams encode
MJPEG at 10 FPS. RTSP pulls the first video stream over TCP and FFmpeg encodes it
as JPEG at `max_fps`; audio is ignored. Browser preview uses WebSocket only;
the WebRTC offer endpoint and WebRTC/RTP dependencies have been removed.
The relay shows the embedded `assets/no.png` until the first valid camera frame.
FFmpeg encodes it as a centered, aspect-ratio-preserving JPEG on a black 1280×720
canvas. No PNG file is needed at runtime. If the source stalls or closes, the
viewer keeps the last frame for three seconds, then shows the no-signal image
if no new frame has arrived. Stopped sources are retried every second. The first
valid frame takes priority again without reopening the viewer connection.

Choose independently for each camera:

```toml
# Local webcam (source_url is not needed):
mode = "camera"
device = "HD Webcam"

# Or an HTTP MJPEG source (device is not needed):
# mode = "source_url"
# source_url = "http://192.168.1.102:81/stream"

# Or an RTSP source (device is not needed):
# mode = "source_url"
# source_url = "rtsp://192.168.1.102:554/stream"
```

`device` must be the exact DirectShow webcam name. Legacy `demo`/`esp32` mode
names remain accepted.

RTSP cameras can use `rtsp://user:password@host:554/path`; percent-encode
reserved characters in credentials. Keep credential-bearing configs private:
the URL is passed in FFmpeg's process arguments. Use RTSP on a trusted network.
If encoded frames exceed `max_jpeg_bytes`, choose a lower-resolution camera
substream or raise that limit and `max_message_bytes` together.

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

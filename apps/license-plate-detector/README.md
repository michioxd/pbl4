# Dual-camera plate detector

The Rust Axum camera relay owns camera connections and FFmpeg ingestion. This process only reads its authenticated HTTP MJPEG feeds, loads the reference YOLOv5 detector/OCR once, and broadcasts recognized plates. It does not open devices or contact the original cameras.

## Required external components

The supplied `webui.example.py` is the reference (there is no `webui.py` in this checkout). Its Python requirements are unpinned; this project locks Python 3.12, PyTorch 2.5.1/torchvision 0.20.1 and NumPy 1.26 for legacy YOLOv5 compatibility. Flask/aiortc are not needed by the detector.

These files must exist before inference can start:

- `model/LP_detector_nano_61.pt` and `model/LP_ocr_nano_62.pt` (present locally).
- `yolov5/hubconf.py` plus the **original model-compatible YOLOv5 repository**.
- `function/helper.py`, `function/utils_rotate.py` and their original supporting modules.

**The YOLOv5 and function directories are not tracked in this checkout.** A local YOLOv5 directory may already exist, but the original `function` helpers must also be supplied. Obtain the exact versions used with these weights from the model/project owner; do not substitute an unrelated detector or arbitrary current YOLO implementation. `YOLOV5_DIR` and `OCR_HELPERS_DIR` can point to existing external directories (`OCR_HELPERS_DIR` contains `function`). Only load trusted local code/weights: Torch Hub executes Python and these legacy weights use pickle. Real recognition cannot be validated until those components are supplied.

## Install and run (PowerShell)

```powershell
Set-Location apps\license-plate-detector
uv sync --locked --extra cpu
# CPU deployment (use the CUDA instructions below for NVIDIA GPUs):
$env:DETECTOR_DEVICE = 'cpu'
$env:ENTRY_FEED_TOKEN = '<same ai_token as Rust camera-entry>'
$env:EXIT_FEED_TOKEN = '<same ai_token as Rust camera-exit>'
uv run --extra cpu detector.py
```

For NVIDIA GPU execution, select the locked CUDA 12.4 wheels for both installation and execution:

```powershell
uv sync --locked --extra cuda
$env:DETECTOR_DEVICE = '0'
# Set ENTRY_FEED_TOKEN and EXIT_FEED_TOKEN as above before starting the service.
uv run --extra cuda detector.py
```

Keep `--extra cuda` on subsequent `uv run` commands so dependency synchronization retains the CUDA wheels. The `cpu` and `cuda` extras are mutually exclusive. Install an NVIDIA driver compatible with CUDA 12.4; a separate CUDA toolkit is not needed. Both detector and OCR models run on the selected device using one inference executor and `torch.inference_mode()`; WebSocket I/O and independent capture threads stay responsive during inference. GPU errors are fatal at startup rather than silently falling back to CPU.

To verify both local models execute on GPU without camera feeds or OCR helpers:

```powershell
uv run --extra cuda python tests\cuda_smoke.py
```

This runs a blank frame through each model and asserts CUDA placement and output shape. It verifies GPU execution, not recognition accuracy or end-to-end OCR.

Start the relay separately per [camera instructions](../camera/README.md), from `apps\camera`: configure its two existing camera sources and independent nonempty `ai_token` values in your ignored `relay.toml`, then `cargo run`. The example relay listens on port 8080, matching the detector's default feed URLs. Never commit actual tokens. The existing live/JPR1 WebSocket endpoints are unchanged.

## Configuration

Environment variables are read at startup. To load the ignored local `.env`, run `uv run --env-file .env --extra cuda detector.py` from this directory, or use the **Plate detector: CUDA** VS Code task. The local file should set `DETECTOR_DEVICE`, `ENTRY_FEED_URL`, `EXIT_FEED_URL`, `ENTRY_FEED_TOKEN`, and `EXIT_FEED_TOKEN`; tokens must match the corresponding relay `ai_token`. Do not commit it.

| Variable | Default / meaning |
| --- | --- |
| `ENTRY_FEED_URL` | `http://127.0.0.1:8080/feeds/entry` |
| `EXIT_FEED_URL` | `http://127.0.0.1:8080/feeds/exit` |
| `ENTRY_FEED_TOKEN`, `EXIT_FEED_TOKEN` | Empty; set to relay AI bearer tokens |
| `DETECTOR_HOST`, `DETECTOR_PORT` | `127.0.0.1`, `8765` |
| `YOLOV5_DIR`, `OCR_HELPERS_DIR` | Local `yolov5` directory, project root |
| `DETECTION_MODEL`, `OCR_MODEL` | Nano weights listed above; full weights may be selected explicitly |
| `DETECTOR_DEVICE` | `0` (CUDA); `cpu` is supported |
| `DETECTION_CONFIDENCE`, `OCR_CONFIDENCE` | `0.25`, `0.60` |
| `DETECTION_IMAGE_SIZE` | `640` |
| `OCR_CACHE_SECONDS` | `0.5`, IoU > 0.5 reuse, including failed OCR |
| `DEDUP_ABSENCE_SECONDS` | `2`, recognized plate must be absent this long before another event |
| `FRAME_INTERVAL_SECONDS` | `0.1`, pause between fair entry/exit processing rounds |
| `FEED_TIMEOUT_SECONDS`, `RECONNECT_SECONDS` | `5`, `2` |

Cache timestamps never slide forward on cache hits, and reconnects clear that camera's OCR cache. Dedup keys contain camera and normalized text; an observed plate refreshes its presence on every successful inference (including OCR cache hits). An outage/recognition gap longer than the absence threshold permits a new event. This is an absence-based policy, not physical vehicle identity tracking; increase the threshold if OCR flicker causes repeats. Readers retain only one decoded frame each; slow WebSocket clients retain at most 16 events and lose oldest events on overflow. No replay/durable delivery is promised. Use TLS/reverse-proxy access control before exposing this localhost-default service outside a trusted network.

## WebSocket contract and API

Connect to `ws://127.0.0.1:8765/ws/detections`. Each message is JSON:

```json
{"schemaVersion":1,"type":"license_plate_detected","eventId":"40258d63-bff5-44f3-85ae-121a67b161a8","camera":"entry","plate":"30A-12345","bbox":{"x1":100,"y1":120,"x2":300,"y2":200},"frame":{"width":1920,"height":1080},"confidence":0.95,"timestamp":"2026-10-23T00:00:00Z"}
```

Bounds are integer pixel coordinates in the original decoded frame (`x2`, `y2` exclusive). Confidence comes from the YOLO detector; OCR confidence is omitted because `helper.read_plate` returns text, not a meaningful calibrated score. Timestamp is UTC when the relay JPEG was decoded, **not a sensor capture timestamp**. No event is emitted for unknown/invalid plates. Normalization matches the reference: trim, uppercase, two nonzero-leading province digits, one/two letters, four/five digits, insert hyphen if absent. OCR uses the same four deskew attempts and 0.60 default OCR threshold.

For RFID-driven parking decisions, connect to `ws://127.0.0.1:8765/ws/recognize`, send
`{"requestId":"<uuid>","camera":"entry"}` or `"exit"`, and wait for a response. The detector
waits for a frame received after the request, runs the higher-resolution path without the
realtime OCR cache, rejects zero or multiple plates, and returns either `recognized` with a
fresh detection and bounded JPEG snapshot or an explicit error status. Realtime detections are
therefore safe for overlays only; they are not parking evidence.

Set `DETECTOR_WS_URL=ws://127.0.0.1:8765/ws/detections` in `apps/api` configuration to enable its optional reconnecting consumer; see [API integration](../api/README.md). Its wire schema is separate from the existing UUID-camera domain event. The consumer does not invent DB camera mappings, persist detections, or trigger parking/barrier actions.

`GET http://127.0.0.1:8765/healthz` returns readiness, per-feed connectivity, last inference timestamps and errors. Feed failure does not stop the other reader. Startup errors (missing models/helpers, unavailable CUDA, bind failure) are fatal with logs. Individual crop, frame and client failures are recoverable. Ctrl+C/SIGTERM stops HTTP readers, closes WebSockets and releases models; HTTP readers have bounded network timeouts. A stuck native GPU call cannot safely be forcibly interrupted in-process.

## Verification

```powershell
uv run --group dev ruff check detector.py lpd tests
uv run --group dev ruff format --check detector.py lpd tests
uv run python -m unittest discover -s tests -v
```

Tests cover normalization, box JSON, camera identity, bounded/expiring dedup and OCR caches, inference adapter calls, authenticated reconnecting MJPEG capture, multiple WebSocket clients, health and backpressure, without requiring weights/GPU.

For each real camera independently, with the relay running:

```powershell
curl.exe --max-time 3 -H "Authorization: Bearer $env:ENTRY_FEED_TOKEN" http://127.0.0.1:8080/feeds/entry -o entry.mjpeg
curl.exe --max-time 3 -H "Authorization: Bearer $env:EXIT_FEED_TOKEN" http://127.0.0.1:8080/feeds/exit -o exit.mjpeg
# curl timeout 28 is expected for these deliberately continuous streams.
Remove-Item entry.mjpeg,exit.mjpeg
uv run python -m websockets ws://127.0.0.1:8765/ws/detections
```

Show a known plate to entry then exit; verify camera labels and pixel bounds, no per-frame repeats, and a new event after removing the plate longer than the absence threshold. Disconnect one source and check the other still emits; reconnect and check recovery. Start API with the URL above and verify connection/validation logs. Real dual-camera/GPU end-to-end validation requires the missing helper/repository components and running camera sources; unit/integration fixtures are not a substitute.

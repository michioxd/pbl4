import base64
import json
import logging
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import socket
import sys
import tempfile
import threading
import time
from typing import Any
from urllib.parse import parse_qs, urlparse
import urllib.request

# Tránh lỗi ghi cache ultralytics và matplotlib
_tmp_dir = os.path.join(tempfile.gettempdir(), "pbl4_cache")
os.makedirs(_tmp_dir, exist_ok=True)
os.environ["YOLO_CONFIG_DIR"] = _tmp_dir
os.environ["MPLCONFIGDIR"] = _tmp_dir
os.environ["YOLOv5_AUTOINSTALL"] = "false"
os.environ["ULTRALYTICS_AUTOINSTALL"] = "0"
try:
    import ultralytics.utils.checks as _checks
    _checks.check_requirements = lambda *args, **kwargs: True
except Exception:
    pass


try:
    import cv2
    import numpy as np
    HAS_AI = True
except Exception as e:
    cv2 = None
    np = None
    HAS_AI = False
    print(f"[ERROR] Không thể nạp OpenCV/NumPy: {e}")


def normalize_stream_url(raw_url: str) -> str:
    """Chuẩn hóa URL ESP32-CAM."""
    url = (raw_url or "").strip()
    if not url:
        return ""
    if not url.startswith("http://") and not url.startswith("https://"):
        url = "http://" + url
    parts = url.split("/", 3)
    host_port = parts[2] if len(parts) > 2 else ""
    path = "/" + parts[3] if len(parts) > 3 else ""
    if ":" not in host_port and path in ("", "/"):
        return f"http://{host_port}:81/stream"
    if host_port.endswith(":81") and path in ("", "/"):
        return f"http://{host_port}/stream"
    return url


try:
    from api_client import ParkingApiClient
except Exception:
    ParkingApiClient = None

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
LOGGER = logging.getLogger("detector-server")

DEFAULT_ENTRY_CAMERA_ID = "40000000-0000-0000-0000-000000000001"
DEFAULT_EXIT_CAMERA_ID = "40000000-0000-0000-0000-000000000002"

recognizer: Any = None
_recognizer_init_lock = threading.Lock()
_recognizer_loading: bool = False
_recognizer_error: str | None = None


def get_recognizer() -> Any:
    """Nạp lazy và an toàn cho PlateRecognizer (YOLOv5 & OCR)."""
    global recognizer, _recognizer_loading, _recognizer_error
    if recognizer is not None:
        return recognizer
    with _recognizer_init_lock:
        if recognizer is not None:
            return recognizer
        _recognizer_loading = True
        try:
            from recognizer import PlateRecognizer as PR
            LOGGER.info("Đang nạp mô hình YOLOv5 & OCR nhận diện biển số...")
            rec = PR()
            recognizer = rec
            _recognizer_error = None
            LOGGER.info("✔ Mô hình YOLOv5 đã nạp thành công và sẵn sàng nhận diện thực tế!")
            return recognizer
        except Exception as err:
            _recognizer_error = str(err)
            LOGGER.error("Lỗi nạp mô hình PyTorch: %s", err)
            return None
        finally:
            _recognizer_loading = False


class StreamWorker:
    """
    Duy trì DUY NHẤT 1 kết nối HTTP MJPEG keep-alive tới một ESP32-CAM và phân phối
    lại raw JPEG frame (zero-decode) cho nhiều tab trình duyệt + AI /detect cùng lúc.
    """

    def __init__(self, stream_url: str):
        self.stream_url = stream_url
        self._cond = threading.Condition()
        self._stop_event = threading.Event()
        self._latest_jpeg: bytes | None = None
        self._frame_seq: int = 0
        self._decoded_seq: int = -1
        self._decoded_bgr: Any = None
        self._decode_lock = threading.Lock()
        self._connected: bool = False
        self._error: str | None = None
        self._last_frame_ts: float = 0.0
        self._last_access_ts: float = time.monotonic()
        self._fps: float = 0.0
        self._fps_window_start: float = time.monotonic()
        self._fps_window_frames: int = 0
        self._subscribers: int = 0
        self._pinned_cameras: set[str] = set()
        self._thread = threading.Thread(target=self._run_loop, daemon=True)
        self._thread.start()

    def touch(self):
        self._last_access_ts = time.monotonic()

    def add_subscriber(self):
        with self._cond:
            self._subscribers += 1
            self._last_access_ts = time.monotonic()

    def remove_subscriber(self):
        with self._cond:
            self._subscribers = max(0, self._subscribers - 1)
            self._last_access_ts = time.monotonic()

    def pin_camera(self, camera_id: str):
        with self._cond:
            self._pinned_cameras.add(camera_id)
            self._last_access_ts = time.monotonic()

    def unpin_camera(self, camera_id: str):
        with self._cond:
            self._pinned_cameras.discard(camera_id)

    def should_reap(self, idle_seconds: float = 35.0) -> bool:
        with self._cond:
            if self._subscribers > 0 or self._pinned_cameras:
                return False
            return (time.monotonic() - self._last_access_ts) > idle_seconds

    def stop(self):
        self._stop_event.set()
        with self._cond:
            self._cond.notify_all()

    def wait_next_frame(self, last_seq: int, timeout: float = 2.0) -> tuple[int, bytes | None]:
        deadline = time.monotonic() + timeout
        with self._cond:
            while not self._stop_event.is_set() and self._frame_seq == last_seq:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return self._frame_seq, None
                self._cond.wait(timeout=remaining)
            return self._frame_seq, self._latest_jpeg

    def get_latest_jpeg(self) -> bytes | None:
        self.touch()
        with self._cond:
            return self._latest_jpeg

    def get_latest_bgr(self) -> Any:
        if not cv2 or not np:
            return None
        self.touch()
        with self._cond:
            seq = self._frame_seq
            jpg = self._latest_jpeg
        if jpg is None:
            return None
        with self._decode_lock:
            if self._decoded_seq == seq and self._decoded_bgr is not None:
                return self._decoded_bgr.copy()
            arr = np.frombuffer(jpg, np.uint8)
            frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if frame is not None:
                self._decoded_seq = seq
                self._decoded_bgr = frame
                return frame.copy()
            return None

    def snapshot_status(self) -> dict[str, Any]:
        with self._cond:
            age = (time.time() - self._last_frame_ts) if self._last_frame_ts else None
            return {
                "stream_url": self.stream_url,
                "connected": self._connected,
                "error": self._error,
                "fps": round(self._fps, 1),
                "subscribers": self._subscribers,
                "frame_seq": self._frame_seq,
                "last_frame_age_s": round(age, 2) if age is not None else None,
            }

    def _publish_jpeg(self, jpg: bytes):
        now_mono = time.monotonic()
        with self._cond:
            self._latest_jpeg = jpg
            self._frame_seq += 1
            self._connected = True
            self._error = None
            self._last_frame_ts = time.time()
            self._fps_window_frames += 1
            elapsed = now_mono - self._fps_window_start
            if elapsed >= 1.0:
                inst_fps = self._fps_window_frames / elapsed
                self._fps = inst_fps if self._fps <= 0.0 else (0.35 * self._fps + 0.65 * inst_fps)
                self._fps_window_frames = 0
                self._fps_window_start = now_mono
            self._cond.notify_all()

    def _run_loop(self):
        backoff = 0.35
        while not self._stop_event.is_set():
            try:
                req = urllib.request.Request(
                    self.stream_url,
                    headers={"User-Agent": "PBL4-StreamHub/3.0", "Connection": "keep-alive"},
                )
                with urllib.request.urlopen(req, timeout=6.0) as upstream:
                    raw_sock = getattr(getattr(upstream, "fp", None), "raw", None)
                    sock_obj = getattr(raw_sock, "_sock", None)
                    if sock_obj is not None:
                        try:
                            sock_obj.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                            sock_obj.settimeout(4.0)
                        except Exception:
                            pass

                    backoff = 0.35
                    buf = bytearray()
                    with self._cond:
                        self._connected = True
                        self._error = None

                    while not self._stop_event.is_set():
                        chunk = upstream.read(8192)
                        if not chunk:
                            raise ConnectionError("ESP32-CAM closed stream")
                        buf.extend(chunk)
                        if len(buf) > 512 * 1024:
                            last_soi = buf.rfind(b"\xff\xd8")
                            if last_soi > 0:
                                del buf[:last_soi]
                            else:
                                buf.clear()

                        latest_jpg = None
                        s = buf.find(b"\xff\xd8")
                        e = buf.find(b"\xff\xd9", s + 2) if s != -1 else -1
                        while s != -1 and e != -1:
                            candidate = bytes(buf[s : e + 2])
                            del buf[: e + 2]
                            if len(candidate) > 128:
                                latest_jpg = candidate
                            s = buf.find(b"\xff\xd8")
                            e = buf.find(b"\xff\xd9", s + 2) if s != -1 else -1

                        if latest_jpg is not None:
                            self._publish_jpeg(latest_jpg)
            except Exception as err:
                if self._stop_event.is_set():
                    break
                with self._cond:
                    self._connected = False
                    self._error = str(err)
                    self._fps = 0.0
                time.sleep(backoff)
                backoff = min(2.5, backoff * 1.5)


class CameraStreamHub:
    """Quản lý đa luồng ESP32-CAM (Cổng vào + Cổng ra + bất kỳ camera nào)."""

    def __init__(self):
        self._lock = threading.Lock()
        self._workers: dict[str, StreamWorker] = {}
        self._camera_urls: dict[str, str] = {}

    def get_or_create_worker(self, stream_url: str, camera_id: str | None = None) -> StreamWorker:
        norm = normalize_stream_url(stream_url)
        with self._lock:
            if camera_id:
                old_url = self._camera_urls.get(camera_id)
                if old_url and old_url != norm and old_url in self._workers:
                    self._workers[old_url].unpin_camera(camera_id)
                self._camera_urls[camera_id] = norm
            worker = self._workers.get(norm)
            if worker is None:
                worker = StreamWorker(norm)
                self._workers[norm] = worker
            else:
                worker.touch()
            return worker

    def set_camera_stream(self, camera_id: str, stream_url: str, pin: bool = True) -> str:
        norm = normalize_stream_url(stream_url)
        with self._lock:
            old_url = self._camera_urls.get(camera_id)
            if old_url and old_url != norm and old_url in self._workers:
                self._workers[old_url].unpin_camera(camera_id)
            if not norm:
                self._camera_urls.pop(camera_id, None)
                return ""
            self._camera_urls[camera_id] = norm
            worker = self._workers.get(norm)
            if worker is None:
                worker = StreamWorker(norm)
                self._workers[norm] = worker
            if pin:
                worker.pin_camera(camera_id)
            else:
                worker.touch()
            return norm

    def get_worker_for(self, camera_id: str | None = None, stream_url: str = "") -> StreamWorker | None:
        norm = normalize_stream_url(stream_url) if stream_url else ""
        with self._lock:
            if norm and norm in self._workers:
                return self._workers[norm]
            if camera_id:
                mapped = self._camera_urls.get(camera_id)
                if mapped and mapped in self._workers:
                    return self._workers[mapped]
            return None

    def get_camera_url(self, camera_id: str) -> str:
        with self._lock:
            return self._camera_urls.get(camera_id, "")

    def reap_idle(self):
        with self._lock:
            to_stop = [url for url, w in self._workers.items() if w.should_reap()]
            for url in to_stop:
                worker = self._workers.pop(url)
                worker.stop()
                for cid, mapped in list(self._camera_urls.items()):
                    if mapped == url:
                        del self._camera_urls[cid]

    def snapshot_all(self) -> dict[str, Any]:
        with self._lock:
            return {url: w.snapshot_status() for url, w in self._workers.items()}

    def stop_all(self):
        with self._lock:
            for worker in self._workers.values():
                worker.stop()
            self._workers.clear()
            self._camera_urls.clear()


api_client: Any = None
current_camera_id = DEFAULT_ENTRY_CAMERA_ID
stream_lock = threading.Lock()
stream_hub = CameraStreamHub()
recent_sent: dict[str, float] = {}
camera_states: dict[str, dict[str, Any]] = {}
camera_states_lock = threading.Lock()


def _update_camera_state(camera_id: str, item: dict[str, Any]):
    with camera_states_lock:
        camera_states[camera_id] = {
            "latest_plate": item["plate"],
            "latest_confidence": item["confidence"],
            "latest_bbox": item["normalized_bbox"],
            "latest_detection_ts": time.time(),
        }


def fetch_single_esp32_frame(stream_url: str) -> Any:
    """
    Lấy nhanh 1 frame từ ESP32-CAM (ưu tiên cổng 80 /capture để không xung đột với :81/stream,
    hoặc đọc 1 frame đầu tiên từ luồng MJPEG).
    """
    if not cv2 or not np or not stream_url:
        return None
    norm_url = normalize_stream_url(stream_url)
    candidates = []
    try:
        parts = norm_url.split("/", 3)
        scheme = parts[0]
        host = parts[2].split(":")[0]
        candidates.append(f"{scheme}//{host}/capture")
        candidates.append(norm_url)
    except Exception:
        candidates.append(norm_url)

    for url in candidates:
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "PBL4-AI-Detector/3.0"})
            with urllib.request.urlopen(req, timeout=2.5) as resp:
                ctype = resp.headers.get("Content-Type", "").lower()
                if "image/jpeg" in ctype and "multipart" not in ctype:
                    jpg = resp.read()
                    arr = np.frombuffer(jpg, np.uint8)
                    frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
                    if frame is not None:
                        return frame
                else:
                    buf = bytearray()
                    deadline = time.monotonic() + 2.0
                    while time.monotonic() < deadline:
                        chunk = resp.read(4096)
                        if not chunk:
                            break
                        buf.extend(chunk)
                        s = buf.find(b"\xff\xd8")
                        e = buf.find(b"\xff\xd9", s + 2) if s != -1 else -1
                        if s != -1 and e != -1:
                            jpg = bytes(buf[s : e + 2])
                            arr = np.frombuffer(jpg, np.uint8)
                            frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
                            if frame is not None:
                                return frame
        except Exception:
            continue
    return None


def _build_camera_status(camera_id: str, rec: Any) -> dict[str, Any]:
    now = time.time()
    with camera_states_lock:
        cstate = dict(camera_states.get(camera_id, {}))

    if not cstate and camera_id == current_camera_id and rec is not None:
        cstate = {
            "latest_plate": getattr(rec, "latest_plate", None),
            "latest_confidence": getattr(rec, "latest_confidence", 0.0),
            "latest_bbox": getattr(rec, "latest_bbox", None),
            "latest_detection_ts": getattr(rec, "latest_detection_ts", 0.0),
        }

    latest_plate = cstate.get("latest_plate")
    latest_conf = cstate.get("latest_confidence", 0.0)
    latest_bbox = cstate.get("latest_bbox")
    latest_ts = cstate.get("latest_detection_ts", 0.0)
    is_fresh = (now - latest_ts) < 6.0 if latest_ts else False

    last_detections = []
    if is_fresh and latest_plate and latest_bbox:
        last_detections.append({
            "plate": latest_plate,
            "confidence": latest_conf,
            "normalized_bbox": latest_bbox,
            "timestamp": latest_ts,
        })

    worker = stream_hub.get_worker_for(camera_id=camera_id)
    worker_info = worker.snapshot_status() if worker else None
    return {
        "camera_id": camera_id,
        "stream_url": (worker_info["stream_url"] if worker_info else stream_hub.get_camera_url(camera_id)),
        "stream_connected": bool(worker_info["connected"]) if worker_info else False,
        "stream_error": worker_info["error"] if worker_info else None,
        "fps": worker_info["fps"] if worker_info else 0.0,
        "latest_plate": latest_plate if is_fresh else None,
        "latest_confidence": latest_conf if is_fresh else 0.0,
        "latest_bbox": latest_bbox if is_fresh else None,
        "last_detections": last_detections,
    }


class DetectorRequestHandler(BaseHTTPRequestHandler):
    def _enable_nodelay(self):
        try:
            self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        except Exception:
            pass

    def _send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, x-requested-with")
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")

    def do_OPTIONS(self):
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/")
        query = parse_qs(parsed.query)

        if path in ("", "/health", "/status"):
            rec = recognizer
            if rec is None and not _recognizer_loading:
                threading.Thread(target=get_recognizer, daemon=True).start()

            req_camera_id = query.get("camera_id", [current_camera_id])[0] or current_camera_id
            primary = _build_camera_status(req_camera_id, rec)
            all_camera_ids = {DEFAULT_ENTRY_CAMERA_ID, DEFAULT_EXIT_CAMERA_ID, current_camera_id, req_camera_id}
            with camera_states_lock:
                all_camera_ids.update(camera_states.keys())
            cameras_map = {cid: _build_camera_status(cid, rec) for cid in sorted(all_camera_ids)}

            rec_stream_url = getattr(rec, "_stream_url", "") if rec else ""
            rec_connected = bool(getattr(rec, "stream_connected", False)) if rec else False

            res = {
                "status": "online" if (rec is not None or _recognizer_loading) else "degraded",
                "ai_engine": "yolov5" if rec is not None else ("loading" if _recognizer_loading else "offline"),
                "ai_error": _recognizer_error,
                "stream_url": primary["stream_url"] or rec_stream_url,
                "stream_active": bool(
                    primary["stream_connected"]
                    or (rec and getattr(rec, "_thread", None) and rec._thread.is_alive())
                ),
                "stream_connected": bool(primary["stream_connected"] or rec_connected),
                "stream_error": primary["stream_error"] or (getattr(rec, "stream_error", None) if rec else None),
                "fps": primary["fps"],
                "latest_plate": primary["latest_plate"],
                "latest_confidence": primary["latest_confidence"],
                "latest_bbox": primary["latest_bbox"],
                "last_detections": primary["last_detections"],
                "camera_id": req_camera_id,
                "cameras": cameras_map,
                "hub_streams": stream_hub.snapshot_all(),
            }
            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            self.wfile.write(json.dumps(res, ensure_ascii=False).encode("utf-8"))

        elif path == "/stream_proxy":
            raw_url = query.get("url", [""])[0]
            camera_id = query.get("camera_id", [""])[0].strip() or None
            target_url = normalize_stream_url(raw_url)
            if not target_url:
                self.send_error(400, "Missing url parameter")
                return

            self._enable_nodelay()
            worker = stream_hub.get_or_create_worker(target_url, camera_id=camera_id)
            worker.add_subscriber()

            try:
                self.send_response(200)
                self._send_cors_headers()
                self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
                self.send_header("X-Accel-Buffering", "no")
                self.end_headers()

                last_seq = -1
                latest_jpg = worker.get_latest_jpeg()
                if latest_jpg is not None:
                    last_seq = worker._frame_seq
                    self.wfile.write(
                        b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
                        + str(len(latest_jpg)).encode("ascii")
                        + b"\r\n\r\n"
                        + latest_jpg
                        + b"\r\n"
                    )
                    self.wfile.flush()

                while not worker._stop_event.is_set():
                    seq, jpg = worker.wait_next_frame(last_seq, timeout=3.0)
                    if jpg is not None and seq != last_seq:
                        last_seq = seq
                        header = (
                            f"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: {len(jpg)}\r\n\r\n"
                        ).encode("ascii")
                        self.wfile.write(header)
                        self.wfile.write(jpg)
                        self.wfile.write(b"\r\n")
                        self.wfile.flush()
            except (ConnectionResetError, BrokenPipeError, OSError):
                pass
            except Exception as err:
                LOGGER.warning("Lỗi stream_proxy (%s): %s", target_url, err)
            finally:
                worker.remove_subscriber()

        elif path == "/mjpeg":
            camera_id = query.get("camera_id", [current_camera_id])[0] or current_camera_id
            worker = stream_hub.get_worker_for(camera_id=camera_id)
            if worker is None and (not recognizer or not hasattr(recognizer, "mjpeg_frame")):
                self.send_error(503, "Camera stream chua san sang")
                return

            self._enable_nodelay()
            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()

            try:
                if worker is not None:
                    worker.add_subscriber()
                    last_seq = -1
                    try:
                        while not worker._stop_event.is_set():
                            seq, jpg = worker.wait_next_frame(last_seq, timeout=3.0)
                            if jpg is not None and seq != last_seq:
                                last_seq = seq
                                self.wfile.write(
                                    f"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: {len(jpg)}\r\n\r\n".encode("ascii")
                                )
                                self.wfile.write(jpg)
                                self.wfile.write(b"\r\n")
                                self.wfile.flush()
                    finally:
                        worker.remove_subscriber()
                else:
                    last_sent_frame: bytes | None = None
                    while True:
                        frame = recognizer.mjpeg_frame()
                        if frame and frame is not last_sent_frame:
                            last_sent_frame = frame
                            self.wfile.write(b"--frame\r\n")
                            self.wfile.write(b"Content-Type: image/jpeg\r\n")
                            self.wfile.write(f"Content-Length: {len(frame)}\r\n\r\n".encode("ascii"))
                            self.wfile.write(frame)
                            self.wfile.write(b"\r\n")
                            self.wfile.flush()
                        time.sleep(0.03)
            except (ConnectionResetError, BrokenPipeError, OSError):
                pass
        else:
            self.send_error(404, "Not Found")

    def do_POST(self):
        global recognizer, api_client, current_camera_id
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/")

        length = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(length) if length > 0 else b""

        if path == "/detect":
            try:
                ingest = True
                camera_id = current_camera_id
                stream_url = ""
                frame = None

                content_type = self.headers.get("Content-Type", "")
                if "application/json" in content_type and body:
                    payload = json.loads(body.decode("utf-8"))
                    img_data = payload.get("image", "")
                    ingest = payload.get("ingest", True)
                    camera_id = payload.get("camera_id", current_camera_id) or current_camera_id
                    stream_url = str(payload.get("stream_url", "")).strip()

                    if cv2 and np and img_data:
                        if img_data.startswith("data:image"):
                            img_data = img_data.split(",", 1)[1]
                        raw_bytes = base64.b64decode(img_data)
                        nparr = np.frombuffer(raw_bytes, np.uint8)
                        frame = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
                elif cv2 and np and body:
                    nparr = np.frombuffer(body, np.uint8)
                    frame = cv2.imdecode(nparr, cv2.IMREAD_COLOR)

                rec = get_recognizer()

                # Dự phòng 1: Lấy frame mới nhất đã cache từ StreamHub (không chặn luồng MJPEG, không tốn TCP connect)
                worker = stream_hub.get_worker_for(camera_id=camera_id, stream_url=stream_url)
                if frame is None and worker is not None:
                    frame = worker.get_latest_bgr()

                # Dự phòng 2: Lấy từ recognizer nền nếu không có worker riêng hoặc trùng camera mặc định
                if frame is None and rec is not None and not stream_url:
                    frame = rec.get_latest_raw_frame()

                # Dự phòng 3: Lấy trực tiếp 1 frame từ ESP32-CAM (/capture hoặc stream_url)
                if frame is None and stream_url:
                    frame = fetch_single_esp32_frame(stream_url)

                results = []
                if rec and frame is not None:
                    raw_results = rec.detect_plates(frame)
                    for item in raw_results:
                        results.append({
                            "plate": item["plate"],
                            "confidence": item["confidence"],
                            "bbox": list(item["bbox"]),
                            "normalized_bbox": item["normalized_bbox"],
                        })
                        _update_camera_state(camera_id, item)
                        if camera_id == current_camera_id:
                            with rec._lock:
                                rec.latest_plate = item["plate"]
                                rec.latest_confidence = item["confidence"]
                                rec.latest_bbox = item["normalized_bbox"]
                                rec.latest_detection_ts = time.time()

                if results:
                    for item in results:
                        LOGGER.info(
                            "🎯 [%s] Nhận diện THẬT: %s (%.2f%%)",
                            camera_id[-4:],
                            item["plate"],
                            item["confidence"] * 100,
                        )
                        if ingest and api_client:
                            def _send_ingest(
                                p=item["plate"],
                                c=item["confidence"],
                                b=item["normalized_bbox"],
                                cid=camera_id,
                            ):
                                try:
                                    api_client.ingest_detection(
                                        plate_number=p,
                                        confidence=c,
                                        bounding_box=b,
                                        camera_id=cid,
                                    )
                                except Exception as err:
                                    LOGGER.warning("Chưa gửi được API: %s", err)
                            threading.Thread(target=_send_ingest, daemon=True).start()

                self.send_response(200)
                self._send_cors_headers()
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(
                    json.dumps(
                        {
                            "success": True,
                            "camera_id": camera_id,
                            "has_frame": frame is not None,
                            "fps": worker.snapshot_status()["fps"] if worker else 0.0,
                            "ai_ready": rec is not None,
                            "error": _recognizer_error if rec is None else None,
                            "plates": results,
                        },
                        ensure_ascii=False,
                    ).encode("utf-8")
                )

            except Exception as e:
                LOGGER.exception("Lỗi xử lý /detect: %s", e)
                self.send_response(500)
                self._send_cors_headers()
                self.end_headers()
                self.wfile.write(json.dumps({"error": str(e)}).encode("utf-8"))

        elif path == "/switch":
            try:
                payload = json.loads(body.decode("utf-8"))
                raw_stream = str(payload.get("stream", "")).strip()
                camera_id = payload.get("camera_id", current_camera_id) or current_camera_id
                current_camera_id = camera_id

                with stream_lock:
                    new_stream = stream_hub.set_camera_stream(camera_id, raw_stream, pin=bool(raw_stream))
                    if recognizer:
                        recognizer.stop()
                        recognizer._stream_url = new_stream

                self.send_response(200)
                self._send_cors_headers()
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(
                    json.dumps(
                        {
                            "success": True,
                            "camera_id": camera_id,
                            "stream": new_stream,
                            "active": bool(new_stream),
                        }
                    ).encode("utf-8")
                )
            except Exception as e:
                LOGGER.exception("Lỗi /switch: %s", e)
                self.send_response(500)
                self._send_cors_headers()
                self.end_headers()
                self.wfile.write(json.dumps({"error": str(e)}).encode("utf-8"))
        else:
            self.send_error(404, "Not Found")

    def log_message(self, format, *args):
        if args and any(p in str(args[0]) for p in ("/mjpeg", "/stream_proxy", "/health", "/status")):
            return
        super().log_message(format, *args)


class DetectorHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def _background_startup(initial_stream: str = ""):
    """Nạp mô hình YOLOv5 và kết nối Backend trong luồng nền để không chặn cổng HTTP 8000."""
    global api_client
    if initial_stream:
        stream_hub.set_camera_stream(DEFAULT_ENTRY_CAMERA_ID, initial_stream, pin=True)

    rec = get_recognizer()
    if rec is None:
        LOGGER.warning("Chưa nạp được mô hình AI lúc khởi động: %s", _recognizer_error)

    if ParkingApiClient:
        api_client = ParkingApiClient()
        for _ in range(5):
            if api_client.login():
                break
            time.sleep(2.0)


def _hub_reaper_loop(stop_event: threading.Event):
    while not stop_event.wait(10.0):
        stream_hub.reap_idle()


def run_server(port: int = 8000, stream: str = ""):
    server = DetectorHTTPServer(("0.0.0.0", port), DetectorRequestHandler)
    LOGGER.info("🟢 AI Detector Server ĐANG CHẠY tại http://127.0.0.1:%d", port)

    stop_event = threading.Event()
    threading.Thread(target=_background_startup, args=(stream,), daemon=True).start()
    threading.Thread(target=_hub_reaper_loop, args=(stop_event,), daemon=True).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        LOGGER.info("Đang tắt server...")
        stop_event.set()
        stream_hub.stop_all()
        if recognizer:
            recognizer.stop()
        server.server_close()


if __name__ == "__main__":
    stream_arg = sys.argv[1] if len(sys.argv) > 1 else ""
    port_arg = int(sys.argv[2]) if len(sys.argv) > 2 else 8000
    run_server(port=port_arg, stream=stream_arg)

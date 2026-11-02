import base64
import json
import logging
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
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


api_client: Any = None
current_camera_id = "40000000-0000-0000-0000-000000000001"
stream_lock = threading.Lock()
recent_sent: dict[str, float] = {}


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
            req = urllib.request.Request(url, headers={"User-Agent": "PBL4-AI-Detector/2.0"})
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


class DetectorRequestHandler(BaseHTTPRequestHandler):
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

            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()

            latest_plate = getattr(rec, "latest_plate", None) if rec else None
            latest_conf = getattr(rec, "latest_confidence", 0.0) if rec else 0.0
            latest_bbox = getattr(rec, "latest_bbox", None) if rec else None
            latest_ts = getattr(rec, "latest_detection_ts", 0.0) if rec else 0.0
            is_fresh = (time.time() - latest_ts) < 6.0 if latest_ts else False

            last_detections = []
            if is_fresh and latest_plate and latest_bbox:
                last_detections.append({
                    "plate": latest_plate,
                    "confidence": latest_conf,
                    "normalized_bbox": latest_bbox,
                    "timestamp": latest_ts,
                })

            res = {
                "status": "online" if (rec is not None or _recognizer_loading) else "degraded",
                "ai_engine": "yolov5" if rec is not None else ("loading" if _recognizer_loading else "offline"),
                "ai_error": _recognizer_error,
                "stream_url": getattr(rec, "_stream_url", "") if rec else "",
                "stream_active": bool(
                    rec and getattr(rec, "_thread", None) and rec._thread.is_alive()
                ),
                "stream_connected": bool(getattr(rec, "stream_connected", False)) if rec else False,
                "stream_error": getattr(rec, "stream_error", None) if rec else None,
                "latest_plate": latest_plate if is_fresh else None,
                "latest_confidence": latest_conf if is_fresh else 0.0,
                "latest_bbox": latest_bbox if is_fresh else None,
                "last_detections": last_detections,
                "camera_id": current_camera_id,
            }
            self.wfile.write(json.dumps(res, ensure_ascii=False).encode("utf-8"))

        elif path == "/stream_proxy":
            raw_url = query.get("url", [""])[0]
            target_url = normalize_stream_url(raw_url)
            if not target_url:
                self.send_error(400, "Missing url parameter")
                return

            try:
                req = urllib.request.Request(
                    target_url,
                    headers={"User-Agent": "PBL4-MJPEG-Proxy/2.0", "Connection": "keep-alive"},
                )
                with urllib.request.urlopen(req, timeout=8.0) as upstream:
                    self.send_response(200)
                    self._send_cors_headers()
                    ctype = upstream.headers.get(
                        "Content-Type", "multipart/x-mixed-replace;boundary=123456789000000000000987654321"
                    )
                    self.send_header("Content-Type", ctype)
                    self.end_headers()

                    buf = bytearray()
                    while True:
                        chunk = upstream.read(4096)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        self.wfile.flush()

                        if recognizer is not None and cv2 is not None and np is not None:
                            buf.extend(chunk)
                            if len(buf) > 262144:
                                last_soi = buf.rfind(b"\xff\xd8")
                                if last_soi > 0:
                                    del buf[:last_soi]
                                else:
                                    buf.clear()
                            s = buf.find(b"\xff\xd8")
                            e = buf.find(b"\xff\xd9", s + 2) if s != -1 else -1
                            latest_jpg = None
                            while s != -1 and e != -1:
                                latest_jpg = bytes(buf[s : e + 2])
                                del buf[: e + 2]
                                s = buf.find(b"\xff\xd8")
                                e = buf.find(b"\xff\xd9", s + 2) if s != -1 else -1
                            if latest_jpg:
                                arr = np.frombuffer(latest_jpg, np.uint8)
                                decoded = cv2.imdecode(arr, cv2.IMREAD_COLOR)
                                if decoded is not None:
                                    recognizer._publish_raw_jpeg(latest_jpg, decoded)
                                    recognizer.stream_connected = True
            except (ConnectionResetError, BrokenPipeError):
                pass
            except Exception as err:
                LOGGER.warning("Lỗi stream_proxy (%s): %s", target_url, err)
                try:
                    self.send_error(502, f"Cannot connect to ESP32-CAM: {err}")
                except Exception:
                    pass

        elif path == "/mjpeg":
            if not recognizer or not hasattr(recognizer, "mjpeg_frame"):
                self.send_error(503, "Camera stream chua san sang")
                return
            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
            self.end_headers()

            try:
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
            except (ConnectionResetError, BrokenPipeError):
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
                    camera_id = payload.get("camera_id", current_camera_id)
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

                # Dự phòng 1: Lấy frame mới nhất đã cache từ stream_proxy hoặc background recognizer
                if frame is None and rec is not None:
                    frame = rec.get_latest_raw_frame()

                # Dự phòng 2: Lấy trực tiếp 1 frame từ ESP32-CAM (/capture hoặc stream_url)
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
                        with rec._lock:
                            rec.latest_plate = item["plate"]
                            rec.latest_confidence = item["confidence"]
                            rec.latest_bbox = item["normalized_bbox"]
                            rec.latest_detection_ts = time.time()

                if results:
                    for item in results:
                        LOGGER.info("🎯 Nhận diện THẬT: %s (%.2f%%)", item["plate"], item["confidence"] * 100)
                        if ingest and api_client:
                            def _send_ingest(p=item["plate"], c=item["confidence"], b=item["normalized_bbox"], cid=camera_id):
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
                            "has_frame": frame is not None,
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
                new_stream = normalize_stream_url(raw_stream) if raw_stream else ""
                camera_id = payload.get("camera_id", current_camera_id)
                current_camera_id = camera_id

                with stream_lock:
                    if recognizer:
                        recognizer.stop()
                        recognizer._stream_url = new_stream

                self.send_response(200)
                self._send_cors_headers()
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(
                    json.dumps({"success": True, "stream": new_stream, "active": bool(new_stream)}).encode("utf-8")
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
        if any(p in args[0] for p in ("/mjpeg", "/stream_proxy", "/health", "/status")):
            return
        super().log_message(format, *args)


def _background_startup():
    """Nạp mô hình YOLOv5 và kết nối Backend trong luồng nền để không chặn cổng HTTP 8000."""
    global api_client
    rec = get_recognizer()
    if rec is None:
        LOGGER.warning("Chưa nạp được mô hình AI lúc khởi động: %s", _recognizer_error)

    if ParkingApiClient:
        api_client = ParkingApiClient()
        for _ in range(5):
            if api_client.login():
                break
            time.sleep(2.0)


def run_server(port: int = 8000, stream: str = ""):
    ThreadingHTTPServer.allow_reuse_address = True
    server = ThreadingHTTPServer(("0.0.0.0", port), DetectorRequestHandler)
    LOGGER.info("🟢 AI Detector Server ĐANG CHẠY tại http://127.0.0.1:%d", port)

    # Khởi chạy nạp mô hình YOLOv5 ngay trong luồng nền để cổng 8000 phản hồi tức thì
    threading.Thread(target=_background_startup, daemon=True).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        LOGGER.info("Đang tắt server...")
        if recognizer:
            recognizer.stop()
        server.server_close()


if __name__ == "__main__":
    stream_arg = sys.argv[1] if len(sys.argv) > 1 else ""
    port_arg = int(sys.argv[2]) if len(sys.argv) > 2 else 8000
    run_server(port=port_arg, stream=stream_arg)

import base64
import json
import logging
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys
import threading
import time
from typing import Any
from urllib.parse import parse_qs, urlparse

# Tránh lỗi ghi cache ultralytics và matplotlib
os.environ["YOLO_CONFIG_DIR"] = "/tmp/Ultralytics"
os.environ["MPLCONFIGDIR"] = "/tmp/matplotlib"

try:
    import cv2
    import numpy as np
    from recognizer import PlateRecognizer
    HAS_AI = True
except Exception as e:
    cv2 = None
    np = None
    PlateRecognizer = None
    HAS_AI = False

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
api_client: Any = None
current_camera_id = "40000000-0000-0000-0000-000000000001"
stream_lock = threading.Lock()
recent_sent: dict[str, float] = {}


def on_stream_plate(plate: str, confidence: float, crop: bytes | None):
    """Callback khi stream liên tục phát hiện biển số."""
    global api_client, current_camera_id, recent_sent, recognizer
    now = time.monotonic()
    if now - recent_sent.get(plate, 0.0) < 5.0:
        return
    recent_sent[plate] = now
    LOGGER.info("🚗 Stream phát hiện biển số: %s (độ tin cậy: %.2f)", plate, confidence)
    if api_client:
        bbox = getattr(recognizer, "latest_bbox", None) if recognizer else None
        try:
            api_client.ingest_detection(
                plate_number=plate,
                confidence=confidence,
                bounding_box=bbox,
                camera_id=current_camera_id,
            )
        except Exception:
            pass


class DetectorRequestHandler(BaseHTTPRequestHandler):
    def _send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, x-requested-with")

    def do_OPTIONS(self):
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/")

        if path in ("", "/health", "/status"):
            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            res = {
                "status": "online",
                "ai_engine": "yolov5" if (recognizer is not None) else "offline",
                "stream_url": getattr(recognizer, "_stream_url", "") if recognizer else "",
                "stream_active": bool(recognizer and getattr(recognizer, "_thread", None) and recognizer._thread.is_alive()),
                "latest_plate": getattr(recognizer, "latest_plate", None) if recognizer else None,
                "latest_confidence": getattr(recognizer, "latest_confidence", 0.0) if recognizer else 0.0,
                "camera_id": current_camera_id,
            }
            self.wfile.write(json.dumps(res, ensure_ascii=False).encode("utf-8"))

        elif path == "/mjpeg":
            if not recognizer or not hasattr(recognizer, "mjpeg_frame"):
                self.send_error(503, "Camera stream chua san sang")
                return
            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
            self.end_headers()

            try:
                while True:
                    frame = recognizer.mjpeg_frame()
                    if frame:
                        self.wfile.write(b"--frame\r\n")
                        self.wfile.write(b"Content-Type: image/jpeg\r\n\r\n")
                        self.wfile.write(frame)
                        self.wfile.write(b"\r\n")
                    time.sleep(0.04)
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
                frame = None

                content_type = self.headers.get("Content-Type", "")
                if "application/json" in content_type:
                    payload = json.loads(body.decode("utf-8"))
                    img_data = payload.get("image", "")
                    ingest = payload.get("ingest", True)
                    camera_id = payload.get("camera_id", current_camera_id)

                    if cv2 and np and img_data:
                        if img_data.startswith("data:image"):
                            img_data = img_data.split(",", 1)[1]
                        raw_bytes = base64.b64decode(img_data)
                        nparr = np.frombuffer(raw_bytes, np.uint8)
                        frame = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
                elif cv2 and np and body:
                    nparr = np.frombuffer(body, np.uint8)
                    frame = cv2.imdecode(nparr, cv2.IMREAD_COLOR)

                results = []
                if recognizer and frame is not None:
                    # Chạy nhận diện YOLOv5 + OCR thực tế trên frame
                    raw_results = recognizer.detect_plates(frame)
                    for item in raw_results:
                        results.append({
                            "plate": item["plate"],
                            "confidence": item["confidence"],
                            "bbox": item["bbox"],
                            "normalized_bbox": item["normalized_bbox"],
                        })

                if results:
                    for item in results:
                        LOGGER.info("🎯 Nhận diện THẬT: %s (%.2f%%)", item["plate"], item["confidence"] * 100)
                        if ingest and api_client:
                            try:
                                api_client.ingest_detection(
                                    plate_number=item["plate"],
                                    confidence=item["confidence"],
                                    bounding_box=item["normalized_bbox"],
                                    camera_id=camera_id,
                                )
                            except Exception as e:
                                LOGGER.warning("Chưa gửi được API: %s", e)

                self.send_response(200)
                self._send_cors_headers()
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(
                    json.dumps({"success": True, "plates": results}, ensure_ascii=False).encode("utf-8")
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
                new_stream = payload.get("stream", "")
                fps = float(payload.get("fps", 3.0))
                camera_id = payload.get("camera_id", current_camera_id)
                current_camera_id = camera_id

                with stream_lock:
                    if recognizer:
                        recognizer.stop()
                        if new_stream:
                            LOGGER.info("Chuyển nguồn camera sang: %s (FPS=%.1f)", new_stream, fps)
                            recognizer.start(
                                stream_url=new_stream,
                                fps=fps,
                                event_callback=on_stream_plate,
                            )
                        else:
                            LOGGER.info("Đã dừng stream camera.")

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
        if "/mjpeg" in args[0] or "/health" in args[0] or "/status" in args[0]:
            return
        super().log_message(format, *args)


def run_server(port: int = 8000, stream: str = ""):
    global recognizer, api_client

    if HAS_AI and PlateRecognizer:
        try:
            LOGGER.info("Đang nạp mô hình YOLOv5 & OCR nhận diện biển số...")
            recognizer = PlateRecognizer()
            LOGGER.info("✔ Mô hình YOLOv5 đã nạp thành công và sẵn sàng nhận diện thực tế!")
            if stream:
                recognizer.start(stream_url=stream, fps=3.0, event_callback=on_stream_plate)
        except Exception as e:
            LOGGER.error("Lỗi nạp mô hình PyTorch: %s", e)
            recognizer = None
    else:
        LOGGER.error("Lỗi: Không tìm thấy thư viện OpenCV/PyTorch trong môi trường Python!")

    if ParkingApiClient:
        try:
            api_client = ParkingApiClient()
            api_client.login()
        except Exception as e:
            LOGGER.warning("Chưa kết nối Backend: %s", e)

    ThreadingHTTPServer.allow_reuse_address = True
    server = ThreadingHTTPServer(("0.0.0.0", port), DetectorRequestHandler)
    LOGGER.info("🟢 AI Detector Server ĐANG CHẠY tại http://localhost:%d", port)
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

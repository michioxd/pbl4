from collections import Counter, defaultdict, deque
import logging
from pathlib import Path
import re
import threading
import time
from typing import Any, Callable
import urllib.request
import urllib.error

# Vo hieu hoa tu dong tai package cua YOLOv5 / Ultralytics
import os
import tempfile
_tmp_pbl = os.path.join(tempfile.gettempdir(), "pbl4_cache")
os.makedirs(_tmp_pbl, exist_ok=True)
os.environ["YOLO_CONFIG_DIR"] = _tmp_pbl
os.environ["MPLCONFIGDIR"] = _tmp_pbl
os.environ["YOLOv5_AUTOINSTALL"] = "false"
os.environ["ULTRALYTICS_AUTOINSTALL"] = "0"
try:
    import ultralytics.utils.checks as _checks
    _checks.check_requirements = lambda *args, **kwargs: True
except Exception:
    pass

import cv2
import numpy as np

from function import helper, utils_rotate


LOGGER = logging.getLogger(__name__)
_recognizer: "PlateRecognizer | None" = None
_recognizer_lock = threading.Lock()


def normalize_plate(value: str) -> str:
    """Chuẩn hóa chuỗi biển số: viết hoa, chỉ giữ chữ số, loại bỏ gạch ngang thừa."""
    value = value.upper().strip()
    value = re.sub(r"[^A-Z0-9-]", "", value)
    return re.sub(r"-+", "-", value).strip("-")


def normalize_stream_url(raw_url: str) -> str:
    """Chuẩn hóa URL ESP32-CAM nếu người dùng chỉ nhập IP hoặc thiếu /stream."""
    url = raw_url.strip()
    if not url or url.isdigit():
        return url
    if not url.startswith(("http://", "https://", "rtsp://")):
        url = "http://" + url
    # Nếu chỉ nhập http://192.168.x.x mà không có path -> mặc định :81/stream của ESP32-CAM
    if url.startswith("http://") or url.startswith("https://"):
        parts = url.split("/", 3)
        if len(parts) == 3 or (len(parts) == 4 and parts[3] == ""):
            host_port = parts[2]
            if ":" not in host_port:
                return f"{parts[0]}//{host_port}:81/stream"
            return f"{parts[0]}//{host_port}/stream"
    return url


class PlateRecognizer:
    """Worker giữ stream video (ESP32-CAM / Webcam), frame mới nhất, nhận diện biển số YOLOv5 + OCR."""

    def __init__(self, detector_path: str = "", ocr_path: str = "") -> None:
        import torch

        root = Path(__file__).resolve().parent

        detector_file = Path(detector_path) if detector_path else (root / "model" / "LP_detector_nano_61.pt")
        if not detector_file.is_absolute():
            detector_file = root / detector_file
        if not detector_file.exists():
            detector_file = root / "model" / "LP_detector.pt"

        ocr_file = Path(ocr_path) if ocr_path else (root / "model" / "LP_ocr_nano_62.pt")
        if not ocr_file.is_absolute():
            ocr_file = root / ocr_file
        if not ocr_file.exists():
            ocr_file = root / "model" / "LP_ocr.pt"

        yolov5_local = root / "yolov5"
        hub_source = "local" if (yolov5_local / "hubconf.py").exists() else "github"
        hub_repo = str(yolov5_local) if hub_source == "local" else "ultralytics/yolov5"

        LOGGER.info("Loading detector model: %s", detector_file)
        self.detector = torch.hub.load(
            hub_repo, "custom", path=str(detector_file), source=hub_source
        )
        self.detector.conf = 0.20
        LOGGER.info("Loading OCR model: %s", ocr_file)
        self.ocr = torch.hub.load(
            hub_repo, "custom", path=str(ocr_file), source=hub_source
        )
        self.ocr.conf = 0.40

        self.latest_frame: bytes | None = None
        self.latest_raw_frame: Any = None
        self.latest_crop: bytes | None = None
        self.latest_plate: str | None = None
        self.latest_confidence = 0.0
        self.latest_bbox: dict[str, Any] | None = None
        self.latest_detection_ts = 0.0
        self.stream_connected = False
        self.stream_error: str | None = None

        self._votes: dict[str, deque[float]] = defaultdict(lambda: deque(maxlen=10))
        self._lock = threading.RLock()
        self._infer_lock = threading.Lock()
        self._stop = threading.Event()
        self._wake = threading.Condition(self._lock)
        self._thread: threading.Thread | None = None
        self._stream_url = ""
        self._fps = 3.0
        self._plates_dir = root / "static" / "plates"
        self._event_callback: Callable[..., None] | None = None

    def start(
        self,
        stream_url: str,
        fps: float = 3.0,
        plates_dir: Path | None = None,
        event_callback: Callable[..., None] | None = None,
    ) -> None:
        """Bắt đầu thread đọc stream video và nhận diện liên tục."""
        if self._thread and self._thread.is_alive():
            self.stop()
        self._stream_url = normalize_stream_url(stream_url)
        self._fps = max(0.5, fps)
        if plates_dir is not None:
            self._plates_dir = plates_dir
        self._event_callback = event_callback
        self._stop.clear()
        self.stream_error = None
        self._thread = threading.Thread(target=self._run, name="plate-stream", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        """Dừng luồng nhận diện."""
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=2.5)
        self.stream_connected = False

    def _run(self) -> None:
        if self._stream_url.startswith(("http://", "https://")):
            self._run_http_esp32_stream()
        else:
            self._run_opencv_capture()

    def _candidate_esp32_urls(self, primary_url: str) -> list[str]:
        """Tạo danh sách các URL dự phòng phổ biến của ESP32-CAM (:81/stream, /stream, /capture)."""
        urls = [primary_url]
        try:
            parts = primary_url.split("/", 3)
            scheme = parts[0]
            host_port = parts[2]
            host = host_port.split(":")[0]
            candidates = [
                f"{scheme}//{host}:81/stream",
                f"{scheme}//{host}/stream",
                f"{scheme}//{host}/capture",
                f"{scheme}//{host}:81/capture",
            ]
            for c in candidates:
                if c not in urls:
                    urls.append(c)
        except Exception:
            pass
        return urls

    def _run_http_esp32_stream(self) -> None:
        """
        Đọc trực tiếp luồng MJPEG / Snapshot từ ESP32-CAM qua HTTP socket.
        Tránh hoàn toàn lỗi treo hoặc trễ buffer của cv2.VideoCapture với ESP32-CAM.
        """
        next_detection = 0.0
        candidates = self._candidate_esp32_urls(self._stream_url)
        cand_idx = 0

        while not self._stop.is_set():
            target_url = candidates[cand_idx % len(candidates)]
            try:
                LOGGER.info("Đang kết nối luồng ESP32-CAM tại: %s", target_url)
                req = urllib.request.Request(
                    target_url,
                    headers={
                        "User-Agent": "PBL4-AI-Detector/2.0",
                        "Accept": "multipart/x-mixed-replace,image/jpeg,*/*",
                        "Connection": "keep-alive",
                    },
                )
                with urllib.request.urlopen(req, timeout=6.0) as resp:
                    self.stream_connected = True
                    self.stream_error = None
                    content_type = resp.headers.get("Content-Type", "").lower()

                    # Trường hợp 1: Endpoint trả về 1 ảnh tĩnh (/capture hoặc /jpg)
                    if "image/jpeg" in content_type and "multipart" not in content_type:
                        jpg_bytes = resp.read()
                        frame = self._decode_jpeg(jpg_bytes)
                        if frame is not None:
                            self._publish_raw_jpeg(jpg_bytes, frame)
                            now = time.monotonic()
                            if now >= next_detection:
                                next_detection = now + 1.0 / self._fps
                                self._process_frame(frame)
                        time.sleep(0.08)
                        continue

                    # Trường hợp 2: Luồng MJPEG liên tục (multipart/x-mixed-replace)
                    buf = bytearray()
                    while not self._stop.is_set():
                        chunk = resp.read(4096)
                        if not chunk:
                            break
                        buf.extend(chunk)

                        # Giới hạn buffer không vượt quá 512KB để luôn lấy frame mới nhất, không bị trễ
                        if len(buf) > 524288:
                            last_soi = buf.rfind(b"\xff\xd8")
                            if last_soi > 0:
                                del buf[:last_soi]
                            else:
                                buf.clear()

                        # Tìm cặp marker JPEG SOI (\xff\xd8) và EOI (\xff\xd9) mới nhất
                        start = buf.find(b"\xff\xd8")
                        end = buf.find(b"\xff\xd9", start + 2) if start != -1 else -1

                        latest_jpg: bytes | None = None
                        while start != -1 and end != -1:
                            latest_jpg = bytes(buf[start : end + 2])
                            del buf[: end + 2]
                            start = buf.find(b"\xff\xd8")
                            end = buf.find(b"\xff\xd9", start + 2) if start != -1 else -1

                        if latest_jpg:
                            frame = self._decode_jpeg(latest_jpg)
                            if frame is not None:
                                self._publish_raw_jpeg(latest_jpg, frame)
                                now = time.monotonic()
                                if now >= next_detection:
                                    next_detection = now + 1.0 / self._fps
                                    self._process_frame(frame)

            except Exception as err:
                self.stream_connected = False
                self.stream_error = f"Không kết nối được {target_url}: {err}"
                LOGGER.warning("Lỗi kết nối ESP32-CAM (%s): %s", target_url, err)
                cand_idx += 1
                time.sleep(1.0)

    def _decode_jpeg(self, jpg_bytes: bytes) -> Any:
        if not jpg_bytes:
            return None
        nparr = np.frombuffer(jpg_bytes, np.uint8)
        return cv2.imdecode(nparr, cv2.IMREAD_COLOR)

    def _publish_raw_jpeg(self, jpg_bytes: bytes, frame: Any) -> None:
        with self._lock:
            self.latest_frame = jpg_bytes
            self.latest_raw_frame = frame

    def _run_opencv_capture(self) -> None:
        capture = None
        next_detection = 0.0
        while not self._stop.is_set():
            if capture is None or not capture.isOpened():
                if capture is not None:
                    capture.release()
                stream_target: Any = self._stream_url
                if isinstance(self._stream_url, str) and self._stream_url.isdigit():
                    stream_target = int(self._stream_url)
                capture = cv2.VideoCapture(stream_target)
                time.sleep(0.1)
                continue

            ok, frame = capture.read()
            if not ok:
                self.stream_connected = False
                capture.release()
                capture = None
                time.sleep(0.2)
                continue

            self.stream_connected = True
            self.stream_error = None
            now = time.monotonic()
            self._publish_frame(frame)
            if now < next_detection:
                continue

            next_detection = now + 1.0 / self._fps
            self._process_frame(frame)

        if capture is not None:
            capture.release()

    def _publish_frame(self, frame: Any) -> None:
        encoded, image = cv2.imencode(".jpg", frame)
        if encoded:
            with self._lock:
                self.latest_frame = image.tobytes()
                self.latest_raw_frame = frame

    def detect_plates(self, frame: Any) -> list[dict[str, Any]]:
        """
        Nhận diện biển số từ frame bằng YOLOv5 + OCR và trả về danh sách chi tiết.
        Sử dụng lock để đảm bảo an toàn khi gọi đồng thời từ luồng stream và HTTP /detect.
        """
        if frame is None:
            return []

        with self._infer_lock:
            orig_h, orig_w = frame.shape[:2]
            proc_frame = frame
            scale_x, scale_y = 1.0, 1.0
            if orig_w > 640:
                new_w = 640
                new_h = int(orig_h * 640 / orig_w)
                proc_frame = cv2.resize(frame, (new_w, new_h))
                scale_x = orig_w / new_w
                scale_y = orig_h / new_h

            detections = self.detector(proc_frame, size=640).pandas().xyxy[0].values.tolist()
            results: list[dict[str, Any]] = []

            for detection in detections:
                px1, py1, px2, py2 = map(int, detection[:4])
                x1 = max(0, int(px1 * scale_x))
                y1 = max(0, int(py1 * scale_y))
                x2 = min(orig_w, int(px2 * scale_x))
                y2 = min(orig_h, int(py2 * scale_y))

                crop = frame[y1:y2, x1:x2]
                if crop.size == 0:
                    continue

                plate = ""
                for change_cons in range(2):
                    for center_thres in range(2):
                        candidate = normalize_plate(
                            helper.read_plate(
                                self.ocr,
                                utils_rotate.deskew(crop, change_cons, center_thres),
                            )
                        )
                        if candidate and candidate != "UNKNOWN" and len(candidate) >= 4:
                            plate = candidate
                            break
                    if plate:
                        break

                # Thử đọc trực tiếp từ crop gốc (hiệu quả cao khi nhận diện từ màn hình điện thoại)
                if not plate:
                    candidate = normalize_plate(helper.read_plate(self.ocr, crop))
                    if candidate and candidate != "UNKNOWN" and len(candidate) >= 4:
                        plate = candidate

                # Bỏ qua nếu không đọc được ký tự biển số hợp lệ (tránh báo ảo khi không có biển số)
                if not plate or len(plate) < 4:
                    continue

                confidence = float(detection[4]) if len(detection) > 4 else 1.0
                crop_ok, crop_image = cv2.imencode(".jpg", crop)
                crop_bytes = crop_image.tobytes() if crop_ok else b""

                norm_x = round(max(0.0, min(1.0, x1 / orig_w)), 4)
                norm_y = round(max(0.0, min(1.0, y1 / orig_h)), 4)
                norm_w = round(max(0.001, min(1.0 - norm_x, (x2 - x1) / orig_w)), 4)
                norm_h = round(max(0.001, min(1.0 - norm_y, (y2 - y1) / orig_h)), 4)

                results.append({
                    "plate": plate,
                    "confidence": confidence,
                    "crop_bytes": crop_bytes,
                    "bbox": (x1, y1, x2, y2),
                    "normalized_bbox": {
                        "x": norm_x,
                        "y": norm_y,
                        "width": norm_w,
                        "height": norm_h,
                        "coordinateSpace": "normalized",
                    },
                })
            return results

    def recognize_frame(self, frame: Any) -> list[tuple[str, float]]:
        """Nhận diện tất cả biển số trong một frame, trả về danh sách (plate, confidence)."""
        plates = self.detect_plates(frame)
        return [(item["plate"], item["confidence"]) for item in plates]

    def _process_frame(self, frame: Any) -> None:
        detected = self.detect_plates(frame)
        with self._lock:
            for item in detected:
                plate = item["plate"]
                confidence = item["confidence"]
                crop = item["crop_bytes"]
                self._votes[plate].append(confidence)
                self.latest_plate = plate
                self.latest_confidence = sum(self._votes[plate]) / len(self._votes[plate])
                self.latest_crop = crop
                self.latest_bbox = item["normalized_bbox"]
                self.latest_detection_ts = time.time()

                if crop:
                    self._plates_dir.mkdir(parents=True, exist_ok=True)
                    (self._plates_dir / f"{plate}.jpg").write_bytes(crop)

                self._wake.notify_all()
                callback = self._event_callback
                if callback:
                    try:
                        callback(plate, self.latest_confidence, crop)
                    except Exception as err:
                        LOGGER.warning("Callback error: %s", err)

    def result(self, timeout: float) -> tuple[str | None, float]:
        """Chờ kết quả nhận diện biển số gần nhất đến khi timeout."""
        deadline = time.monotonic() + timeout
        with self._wake:
            while not self.latest_plate and time.monotonic() < deadline:
                self._wake.wait(timeout=max(0.01, deadline - time.monotonic()))
            return self.latest_plate, self.latest_confidence

    def mjpeg_frame(self) -> bytes | None:
        """Lấy JPEG frame mới nhất cho live streaming."""
        with self._lock:
            return self.latest_frame

    def get_latest_raw_frame(self) -> Any:
        """Lấy numpy frame mới nhất từ luồng ESP32-CAM."""
        with self._lock:
            return self.latest_raw_frame.copy() if self.latest_raw_frame is not None else None


def initialize(
    detector_path: str = "",
    ocr_path: str = "",
    stream_url: str = "",
    detect_fps: float = 3.0,
    plates_dir: Path | None = None,
    event_callback: Callable[..., None] | None = None,
) -> PlateRecognizer:
    """Khởi tạo recognizer toàn cục (singleton)."""
    global _recognizer
    with _recognizer_lock:
        if _recognizer is None:
            _recognizer = PlateRecognizer(detector_path, ocr_path)
        if stream_url:
            _recognizer.start(
                stream_url, detect_fps, plates_dir, event_callback,
            )
    return _recognizer


def set_recognizer_for_testing(recognizer: PlateRecognizer | Any | None) -> None:
    global _recognizer
    with _recognizer_lock:
        _recognizer = recognizer


def recognize(stream_url: str, n_frames: int = 8, timeout: float = 5.0) -> tuple[str | None, float]:
    """Hàm tiện ích nhận diện từ stream: đọc n_frames và lấy biển số có số phiếu cao nhất."""
    current = _recognizer
    if current is None:
        raise RuntimeError("Recognizer has not been initialized")
    if hasattr(current, "result") and getattr(current, "_thread", None):
        return current.result(timeout)

    stream_target: Any = stream_url
    if isinstance(stream_url, str) and stream_url.isdigit():
        stream_target = int(stream_url)

    capture = cv2.VideoCapture(stream_target)
    deadline = time.monotonic() + timeout
    votes: list[tuple[str, float]] = []
    frames_read = 0
    try:
        while frames_read < n_frames and time.monotonic() < deadline:
            ok, frame = capture.read()
            if not ok:
                capture.release()
                time.sleep(0.05)
                capture = cv2.VideoCapture(stream_target)
                continue
            frames_read += 1
            votes.extend(current.recognize_frame(frame))

        if not votes:
            return None, 0.0

        counts = Counter(plate for plate, _ in votes)
        plate, count = counts.most_common(1)[0]
        return plate, sum(score for item, score in votes if item == plate) / count
    finally:
        capture.release()

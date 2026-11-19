from collections import Counter, defaultdict, deque
from contextlib import nullcontext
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

        torch.set_num_threads(min(4, max(2, (os.cpu_count() or 4) // 2)))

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
        self.detector.eval()
        LOGGER.info("Loading OCR model: %s", ocr_file)
        self.ocr = torch.hub.load(
            hub_repo, "custom", path=str(ocr_file), source=hub_source
        )
        self.ocr.conf = 0.40
        self.ocr.eval()
        self._fast_tilt_cycle = 0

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

    @staticmethod
    def _extract_det_rows(out: Any) -> list[Any]:
        xyxy = getattr(out, "xyxy", None)
        if xyxy is not None and len(xyxy) > 0 and hasattr(xyxy[0], "detach"):
            return xyxy[0].detach().cpu().tolist()
        return out.pandas().xyxy[0].values.tolist()

    def _ocr_crop(self, crop: Any, *, fast: bool = False) -> tuple[str, float]:
        """Đọc biển số trên crop qua biến thể lazy (dừng sớm ngay khi đủ độ tin cậy)."""
        if crop is None or crop.size == 0:
            return "", 0.0

        best_plate = ""
        best_score = -1.0
        best_ocr_conf = 0.0
        fallback_plate = ""
        fallback_conf = 0.0

        for _, variant in utils_rotate.iter_plate_variants(crop, fast=fast):
            raw, ocr_conf = helper.read_plate_detailed(self.ocr, variant)
            candidate = normalize_plate(raw)
            if not candidate or candidate == "UNKNOWN":
                continue
            alnum_len = len(candidate.replace("-", ""))
            if alnum_len >= 6 and not fallback_plate:
                fallback_plate = candidate
                fallback_conf = ocr_conf if ocr_conf > 0 else 0.50
            if alnum_len < 7:
                continue
            score = helper.score_plate_candidate(candidate, ocr_conf)
            if score <= 0:
                continue
            if score > best_score:
                best_score = score
                best_plate = candidate
                best_ocr_conf = ocr_conf
            # Dừng sớm nếu đã đọc được biển chuẩn VN 8-9 ký tự với độ tin cậy cao
            if alnum_len >= 8 and ocr_conf >= 0.72:
                break
            if fast and alnum_len >= 7 and ocr_conf >= 0.65:
                break

        if best_plate:
            return best_plate, best_ocr_conf
        if fallback_plate:
            return fallback_plate, fallback_conf
        return "", 0.0

    def _detect_on_frame(
        self, src_frame: Any, infer_size: int = 640, min_conf: float = 0.0
    ) -> tuple[list[Any], float, float]:
        sh, sw = src_frame.shape[:2]
        proc = src_frame
        sx, sy = 1.0, 1.0
        if sw > infer_size:
            nw = infer_size
            nh = max(1, int(sh * infer_size / sw))
            proc = cv2.resize(src_frame, (nw, nh))
            sx = sw / nw
            sy = sh / nh
        dets = self._extract_det_rows(self.detector(proc, size=infer_size))
        if min_conf > 0.0:
            dets = [d for d in dets if len(d) <= 4 or float(d[4]) >= min_conf]
        return dets, sx, sy

    def _collect_plates_from_detections(
        self,
        det_list: list[Any],
        rot_mat: Any,
        src_frame: Any,
        sx: float,
        sy: float,
        orig_w: int,
        orig_h: int,
        *,
        fast: bool = False,
    ) -> list[dict[str, Any]]:
        sh, sw = src_frame.shape[:2]
        collected: list[dict[str, Any]] = []
        top_dets = sorted(
            det_list,
            key=lambda d: float(d[4]) if len(d) > 4 else 1.0,
            reverse=True,
        )[:3]
        for detection in top_dets:
            px1, py1, px2, py2 = map(int, detection[:4])
            sx1 = max(0, int(px1 * sx))
            sy1 = max(0, int(py1 * sy))
            sx2 = min(sw, int(px2 * sx))
            sy2 = min(sh, int(py2 * sy))
            if sx2 <= sx1 or sy2 <= sy1:
                continue

            # Mở rộng vùng đệm quanh biển số để giữ đủ viền và góc khi xoay/nắn phối cảnh
            pad_w = max(6, int((sx2 - sx1) * 0.14))
            pad_h = max(6, int((sy2 - sy1) * 0.20))
            crop = src_frame[max(0, sy1 - pad_h) : min(sh, sy2 + pad_h), max(0, sx1 - pad_w) : min(sw, sx2 + pad_w)]
            if crop.size == 0:
                continue

            plate, ocr_conf = self._ocr_crop(crop, fast=fast)
            if not plate or len(plate.replace("-", "")) < 6:
                continue

            if rot_mat is not None:
                x1, y1, x2, y2 = utils_rotate.unrotate_bbox((sx1, sy1, sx2, sy2), rot_mat, orig_w, orig_h)
            else:
                x1, y1, x2, y2 = sx1, sy1, sx2, sy2

            det_conf = float(detection[4]) if len(detection) > 4 else 1.0
            confidence = round(min(1.0, (det_conf * 0.45 + ocr_conf * 0.55) if ocr_conf > 0 else det_conf), 4)
            crop_ok, crop_image = cv2.imencode(".jpg", crop)
            crop_bytes = crop_image.tobytes() if crop_ok else b""

            norm_x = round(max(0.0, min(1.0, x1 / orig_w)), 4)
            norm_y = round(max(0.0, min(1.0, y1 / orig_h)), 4)
            norm_w = round(max(0.001, min(1.0 - norm_x, (x2 - x1) / orig_w)), 4)
            norm_h = round(max(0.001, min(1.0 - norm_y, (y2 - y1) / orig_h)), 4)

            collected.append({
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
        return collected

    def detect_plates(self, frame: Any, *, fast: bool = False) -> list[dict[str, Any]]:
        """
        Nhận diện biển số từ frame bằng YOLOv5 + OCR (chống nghiêng/méo phối cảnh).
        Khi fast=True (chế độ quét tự động), ưu tiên độ trễ thấp (size=416, giảm quét góc xoay).
        """
        if frame is None:
            return []

        infer_ctx = nullcontext()
        try:
            import torch
            infer_ctx = torch.inference_mode()
        except Exception:
            pass

        infer_size = 416 if fast else 640
        min_conf = 0.30 if fast else 0.0

        with self._infer_lock, infer_ctx:
            orig_h, orig_w = frame.shape[:2]
            detections, scale_x, scale_y = self._detect_on_frame(
                frame, infer_size=infer_size, min_conf=min_conf
            )
            if detections:
                results = self._collect_plates_from_detections(
                    detections, None, frame, scale_x, scale_y, orig_w, orig_h, fast=fast
                )
                if results:
                    return results

            if fast:
                cycle = getattr(self, "_fast_tilt_cycle", 0) + 1
                self._fast_tilt_cycle = cycle
                if cycle % 3 != 0:
                    return []
                angle = (-25, 25, -45, 45)[(cycle // 3) % 4]
                rot_frame, rot_mat = utils_rotate.rotate_image_with_matrix(frame, angle, expand=True)
                r_dets, rsx, rsy = self._detect_on_frame(rot_frame, infer_size=416, min_conf=0.32)
                if not r_dets:
                    return []
                return self._collect_plates_from_detections(
                    r_dets, rot_mat, rot_frame, rsx, rsy, orig_w, orig_h, fast=True
                )

            # Nếu ảnh gốc 0° không bắt được biển hoặc OCR trượt do góc quá nghiêng, quét khung xoay +-25°, +-45°
            for angle in (-25, 25, -45, 45):
                rot_frame, rot_mat = utils_rotate.rotate_image_with_matrix(frame, angle, expand=True)
                r_dets, rsx, rsy = self._detect_on_frame(rot_frame, infer_size=640)
                if not r_dets:
                    continue
                results = self._collect_plates_from_detections(
                    r_dets, rot_mat, rot_frame, rsx, rsy, orig_w, orig_h, fast=False
                )
                if results:
                    return results

            return []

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

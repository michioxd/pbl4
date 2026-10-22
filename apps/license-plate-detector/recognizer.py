from collections import Counter, defaultdict, deque
import logging
from pathlib import Path
import re
import threading
import time
from typing import Any, Callable

import cv2

from function import helper, utils_rotate


LOGGER = logging.getLogger(__name__)
_recognizer: "PlateRecognizer | None" = None
_recognizer_lock = threading.Lock()


def normalize_plate(value: str) -> str:
    """Chuẩn hóa chuỗi biển số: viết hoa, chỉ giữ chữ số, loại bỏ gạch ngang thừa."""
    value = value.upper().strip()
    value = re.sub(r"[^A-Z0-9-]", "", value)
    return re.sub(r"-+", "-", value).strip("-")


class PlateRecognizer:
    """Worker giữ stream video, frame mới nhất, nhận diện biển số và bỏ phiếu (voting)."""

    def __init__(self, detector_path: str = "", ocr_path: str = "") -> None:
        import torch

        # Đường dẫn gốc trỏ đúng về apps/license-plate-detector/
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

        LOGGER.info("Loading detector model: %s", detector_file)
        self.detector = torch.hub.load(
            str(root / "yolov5"), "custom", path=str(detector_file), source="local"
        )
        self.detector.conf = 0.20
        LOGGER.info("Loading OCR model: %s", ocr_file)
        self.ocr = torch.hub.load(
            str(root / "yolov5"), "custom", path=str(ocr_file), source="local"
        )
        self.ocr.conf = 0.40

        self.latest_frame: bytes | None = None
        self.latest_crop: bytes | None = None
        self.latest_plate: str | None = None
        self.latest_confidence = 0.0
        self.latest_bbox: dict[str, Any] | None = None

        self._votes: dict[str, deque[float]] = defaultdict(lambda: deque(maxlen=10))
        self._lock = threading.RLock()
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
            return
        self._stream_url = stream_url
        self._fps = max(0.5, fps)
        if plates_dir is not None:
            self._plates_dir = plates_dir
        self._event_callback = event_callback
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="plate-stream", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        """Dừng luồng nhận diện."""
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=2)

    def _run(self) -> None:
        capture = None
        next_detection = 0.0
        while not self._stop.is_set():
            if capture is None or not capture.isOpened():
                if capture is not None:
                    capture.release()
                # Hỗ trợ cả webcam index (số) và URL string
                stream_target: Any = self._stream_url
                if isinstance(self._stream_url, str) and self._stream_url.isdigit():
                    stream_target = int(self._stream_url)
                capture = cv2.VideoCapture(stream_target)
                time.sleep(0.1)
                continue

            ok, frame = capture.read()
            if not ok:
                capture.release()
                capture = None
                time.sleep(0.1)
                continue

            now = time.monotonic()
            if now < next_detection:
                self._publish_frame(frame)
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

    def detect_plates(self, frame: Any) -> list[dict[str, Any]]:
        """
        Nhận diện biển số từ frame và trả về danh sách chi tiết:
        [
            {
                "plate": str,
                "confidence": float,
                "crop_bytes": bytes,
                "bbox": (x1, y1, x2, y2),
                "normalized_bbox": {"x": float, "y": float, "width": float, "height": float, "coordinateSpace": "normalized"}
            }
        ]
        """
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
                    if candidate and candidate != "UNKNOWN":
                        plate = candidate
                        break
                if plate:
                    break

            confidence = float(detection[4]) if len(detection) > 4 else 1.0
            display_plate = plate if plate else "BIEN-SO"

            crop_ok, crop_image = cv2.imencode(".jpg", crop)
            crop_bytes = crop_image.tobytes() if crop_ok else b""

            norm_x = round(max(0.0, min(1.0, x1 / orig_w)), 4)
            norm_y = round(max(0.0, min(1.0, y1 / orig_h)), 4)
            norm_w = round(max(0.001, min(1.0 - norm_x, (x2 - x1) / orig_w)), 4)
            norm_h = round(max(0.001, min(1.0 - norm_y, (y2 - y1) / orig_h)), 4)

            results.append({
                "plate": display_plate,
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
        display_frame = frame.copy()

        for item in detected:
            x1, y1, x2, y2 = item["bbox"]
            plate = item["plate"]
            cv2.rectangle(display_frame, (x1, y1), (x2, y2), (30, 220, 100), 2)
            cv2.putText(
                display_frame,
                plate,
                (x1, max(20, y1 - 8)),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.7,
                (30, 220, 100),
                2,
            )

        encoded, image = cv2.imencode(".jpg", display_frame)
        with self._lock:
            if encoded:
                self.latest_frame = image.tobytes()
            for item in detected:
                plate = item["plate"]
                confidence = item["confidence"]
                crop = item["crop_bytes"]
                self._votes[plate].append(confidence)
                self.latest_plate = plate
                self.latest_confidence = sum(self._votes[plate]) / len(self._votes[plate])
                self.latest_crop = crop
                self.latest_bbox = item["normalized_bbox"]

                if crop:
                    self._plates_dir.mkdir(parents=True, exist_ok=True)
                    (self._plates_dir / f"{plate}.jpg").write_bytes(crop)

                self._wake.notify_all()
                callback = self._event_callback
                if callback:
                    try:
                        # Hỗ trợ truyền dict chi tiết hoặc tham số riêng lẻ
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

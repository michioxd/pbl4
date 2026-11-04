import math
import os
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]


def number(name, default, minimum, maximum):
    value = float(os.getenv(name, str(default)))
    if not math.isfinite(value) or not minimum <= value <= maximum:
        raise ValueError(f"{name} must be between {minimum} and {maximum}")
    return value


@dataclass(frozen=True)
class Config:
    feeds: dict
    tokens: dict
    host: str
    port: int
    yolov5: Path
    helpers: Path
    detector_model: Path
    ocr_model: Path
    device: str
    detection_confidence: float
    ocr_confidence: float
    image_size: int
    recognition_image_size: int
    recognition_timeout: float
    cache_seconds: float
    absence_seconds: float
    frame_interval: float
    feed_timeout: float
    reconnect_seconds: float

    @classmethod
    def load(cls):
        feeds, tokens = {}, {}
        for camera in ("entry", "exit"):
            prefix = camera.upper()
            value = os.getenv(f"{prefix}_FEED_URL", f"http://127.0.0.1:8080/feeds/{camera}")
            url = urlsplit(value)
            if (
                url.scheme not in ("http", "https")
                or not url.hostname
                or url.username
                or url.password
            ):
                raise ValueError(
                    f"{prefix}_FEED_URL must be an HTTP(S) relay URL without credentials"
                )
            feeds[camera] = value
            tokens[camera] = os.getenv(f"{prefix}_FEED_TOKEN", "")
        return cls(
            feeds,
            tokens,
            os.getenv("DETECTOR_HOST", "127.0.0.1"),
            int(number("DETECTOR_PORT", 8765, 1, 65535)),
            Path(os.getenv("YOLOV5_DIR", str(ROOT / "yolov5"))),
            Path(os.getenv("OCR_HELPERS_DIR", str(ROOT))),
            Path(os.getenv("DETECTION_MODEL", str(ROOT / "model/LP_detector_nano_61.pt"))),
            Path(os.getenv("OCR_MODEL", str(ROOT / "model/LP_ocr_nano_62.pt"))),
            os.getenv("DETECTOR_DEVICE", "0"),
            number("DETECTION_CONFIDENCE", 0.25, 0, 1),
            number("OCR_CONFIDENCE", 0.60, 0, 1),
            int(number("DETECTION_IMAGE_SIZE", 640, 32, 4096)),
            int(number("RECOGNITION_IMAGE_SIZE", 640, 32, 4096)),
            number("RECOGNITION_TIMEOUT_SECONDS", 5, 0.1, 60),
            number("OCR_CACHE_SECONDS", 0.5, 0.01, 10),
            number("DEDUP_ABSENCE_SECONDS", 2, 0.1, 300),
            number("FRAME_INTERVAL_SECONDS", 0.02, 0.01, 60),
            number("FEED_TIMEOUT_SECONDS", 5, 0.1, 60),
            number("RECONNECT_SECONDS", 2, 0.1, 60),
        )

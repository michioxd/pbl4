import base64
import logging
import sys

import cv2

from .events import recent_plate, valid_plate

LOG = logging.getLogger(__name__)
MAX_CROP = 256 * 1024


class Engine:
    def __init__(self, config):
        for path in (
            config.yolov5 / "hubconf.py",
            config.helpers / "function/helper.py",
            config.helpers / "function/utils_rotate.py",
            config.detector_model,
            config.ocr_model,
        ):
            if not path.is_file():
                raise RuntimeError(f"Missing required model/component: {path}; see README.md")
        sys.path.insert(0, str(config.helpers))
        import torch

        from function import helper, utils_rotate

        if config.device != "cpu" and not torch.cuda.is_available():
            raise RuntimeError(
                "CUDA unavailable. Run uv sync --extra cuda and uv run --extra cuda detector.py "
                "with a compatible NVIDIA driver, or set DETECTOR_DEVICE=cpu"
            )
        LOG.info("PyTorch %s (CUDA runtime %s)", torch.__version__, torch.version.cuda)
        self.torch, self.helper, self.rotate = torch, helper, utils_rotate
        self.config = config
        LOG.info("Loading trusted local YOLOv5 models on %s", config.device)
        self.detector = torch.hub.load(
            str(config.yolov5),
            "custom",
            path=str(config.detector_model),
            source="local",
            device=config.device,
        )
        self.ocr = torch.hub.load(
            str(config.yolov5),
            "custom",
            path=str(config.ocr_model),
            source="local",
            device=config.device,
        )
        self.detector.conf = config.detection_confidence
        self.ocr.conf = config.ocr_confidence
        self.detector.eval()
        self.ocr.eval()
        self.cache = {"entry": [], "exit": []}
        self.generations = {}

    def detect(self, camera, sample, *, on_demand=False):
        frame, timestamp, now, generation = sample
        if self.generations.get(camera) != generation:
            self.cache[camera] = []
            self.generations[camera] = generation
        cfg = self.config
        recent = [item for item in self.cache[camera] if now - item[2] < cfg.cache_seconds]
        height, width = frame.shape[:2]
        found = []
        with self.torch.inference_mode():
            boxes = (
                self.detector(
                    frame, size=cfg.recognition_image_size if on_demand else cfg.image_size
                )
                .xyxy[0]
                .detach()
                .cpu()
                .tolist()
            )
            for box in boxes:
                x1, y1, x2, y2 = map(int, box[:4])
                bounds = (max(0, x1), max(0, y1), min(width, x2), min(height, y2))
                x1, y1, x2, y2 = bounds
                if x2 <= x1 or y2 <= y1:
                    continue
                cached = recent_plate(bounds, recent, now, cfg.cache_seconds)
                plate = cached if not on_demand else None
                if plate is None:
                    pad_w = int((x2 - x1) * 0.06)
                    pad_h = int((y2 - y1) * 0.06)
                    cx1 = max(0, x1 - pad_w)
                    cy1 = max(0, y1 - pad_h)
                    cx2 = min(width, x2 + pad_w)
                    cy2 = min(height, y2 + pad_h)
                    crop = frame[cy1:cy2, cx1:cx2].copy()
                    try:
                        for cc in range(2):
                            for ct in range(2):
                                raw = self.helper.read_plate(
                                    self.ocr, self.rotate.deskew(crop, cc, ct)
                                )
                                plate = valid_plate(raw)
                                if plate:
                                    break
                            if plate:
                                break
                    except Exception:
                        LOG.exception("%s OCR failed for one crop", camera)
                        if on_demand:
                            raise
                    if cached and cached != "unknown" and (plate is None or len(cached) > len(plate)):
                        plate = cached
                    recent.append((bounds, plate or "unknown", now))
                if plate and plate != "unknown":
                    crop = None if on_demand else self._crop_jpeg(frame, bounds)
                    found.append(
                        (plate, bounds, (width, height), timestamp, float(box[4]), crop)
                    )
        # Original timestamps are retained: an overlap never extends the OCR cache indefinitely.
        if not on_demand:
            self.cache[camera] = recent
        return found

    def _crop_jpeg(self, frame, bounds):
        """Encode the detected plate region as a small JPEG (or None if it fails/overflows)."""
        x1, y1, x2, y2 = bounds
        height, width = frame.shape[:2]
        pad_w = int((x2 - x1) * 0.10)
        pad_h = int((y2 - y1) * 0.25)
        cx1 = max(0, x1 - pad_w)
        cy1 = max(0, y1 - pad_h)
        cx2 = min(width, x2 + pad_w)
        cy2 = min(height, y2 + pad_h)
        crop = frame[cy1:cy2, cx1:cx2]
        ok, jpeg = cv2.imencode(".jpg", crop, [cv2.IMWRITE_JPEG_QUALITY, 85])
        if not ok or len(jpeg) > MAX_CROP:
            return None
        return base64.b64encode(jpeg).decode("ascii")

    def close(self):
        self.detector = self.ocr = None
        if self.torch.cuda.is_available():
            self.torch.cuda.empty_cache()

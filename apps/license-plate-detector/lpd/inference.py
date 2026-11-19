import inspect
import logging
import sys

from .events import recent_plate, valid_plate

LOG = logging.getLogger(__name__)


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

    def _read_crop_plate(self, crop, *, fast: bool = False) -> str | None:
        """Đọc biển số trên ảnh crop với đa góc xoay, nắn phối cảnh và sửa lỗi OCR."""
        has_variants = callable(getattr(self.rotate, "generate_plate_variants", None))
        read_detailed = getattr(self.helper, "read_plate_detailed", None)
        use_detailed = inspect.isfunction(read_detailed)
        score_fn = getattr(self.helper, "score_plate_candidate", None)

        if has_variants:
            best_plate = None
            best_score = -1.0
            for _, variant in self.rotate.generate_plate_variants(crop, fast=fast):
                if use_detailed:
                    raw, ocr_conf = read_detailed(self.ocr, variant)
                else:
                    raw, ocr_conf = self.helper.read_plate(self.ocr, variant), 0.75
                plate = valid_plate(raw)
                if not plate:
                    continue
                score = (
                    score_fn(plate, ocr_conf)
                    if inspect.isfunction(score_fn)
                    else (ocr_conf + (0.15 if len(plate) >= 9 else 0.05))
                )
                if score > best_score:
                    best_score = score
                    best_plate = plate
                # Thoát sớm nếu đọc được biển chuẩn 8-9 ký tự có độ tin cậy cao
                if len(plate.replace("-", "")) >= 8 and ocr_conf >= 0.72:
                    return plate
            return best_plate

        for cc in range(2):
            for ct in range(2):
                raw = self.helper.read_plate(self.ocr, self.rotate.deskew(crop, cc, ct))
                plate = valid_plate(raw)
                if plate:
                    return plate
        return None

    def _detect_boxes_with_tilt_fallback(self, frame, infer_size: int, *, on_demand: bool):
        """Phát hiện khung biển số trên ảnh gốc; nếu không thấy, thử xoay khung hình ở các góc nghiêng."""
        height, width = frame.shape[:2]
        boxes = self.detector(frame, size=infer_size).xyxy[0].detach().cpu().tolist()
        if boxes or height < 32 or width < 32:
            return [(box, None, frame) for box in boxes]

        rotate_with_mat = getattr(self.rotate, "rotate_image_with_matrix", None)
        if not callable(rotate_with_mat):
            return []

        angles = (-25, 25, -45, 45) if on_demand else (-25, 25)
        for angle in angles:
            rot_frame, rot_mat = rotate_with_mat(frame, angle, expand=True)
            rot_boxes = self.detector(rot_frame, size=infer_size).xyxy[0].detach().cpu().tolist()
            if rot_boxes:
                return [(box, rot_mat, rot_frame) for box in rot_boxes]
        return []

    def detect(self, camera, sample, *, on_demand=False):
        frame, timestamp, now, generation = sample
        if self.generations.get(camera) != generation:
            self.cache[camera] = []
            self.generations[camera] = generation
        cfg = self.config
        recent = [item for item in self.cache[camera] if now - item[2] < cfg.cache_seconds]
        height, width = frame.shape[:2]
        found = []
        infer_size = getattr(cfg, "recognition_image_size", cfg.image_size) if on_demand else cfg.image_size
        unrotate_fn = getattr(self.rotate, "unrotate_bbox", None)

        with self.torch.inference_mode():
            candidates = self._detect_boxes_with_tilt_fallback(frame, infer_size, on_demand=on_demand)
            for box, rot_mat, src_frame in candidates:
                sx1, sy1, sx2, sy2 = map(int, box[:4])
                sh, sw = src_frame.shape[:2]
                sx1, sy1, sx2, sy2 = max(0, sx1), max(0, sy1), min(sw, sx2), min(sh, sy2)
                if sx2 <= sx1 or sy2 <= sy1:
                    continue

                if rot_mat is not None and callable(unrotate_fn):
                    bounds = unrotate_fn((sx1, sy1, sx2, sy2), rot_mat, width, height)
                else:
                    bounds = (sx1, sy1, sx2, sy2)

                cached = recent_plate(bounds, recent, now, cfg.cache_seconds)
                plate = cached if not on_demand else None
                if plate is None:
                    # Mở rộng vùng đệm khi cắt để không mất ký tự ở biển số nghiêng
                    pad_w = max(4, int((sx2 - sx1) * 0.14))
                    pad_h = max(4, int((sy2 - sy1) * 0.20))
                    cx1 = max(0, sx1 - pad_w)
                    cy1 = max(0, sy1 - pad_h)
                    cx2 = min(sw, sx2 + pad_w)
                    cy2 = min(sh, sy2 + pad_h)
                    crop = src_frame[cy1:cy2, cx1:cx2].copy()
                    try:
                        plate = self._read_crop_plate(crop, fast=not on_demand)
                    except Exception:
                        LOG.exception("%s OCR failed for one crop", camera)
                        if on_demand:
                            raise
                    if cached and cached != "unknown" and (plate is None or len(cached) > len(plate)):
                        plate = cached
                    recent.append((bounds, plate or "unknown", now))
                if plate and plate != "unknown":
                    found.append((plate, bounds, (width, height), timestamp, float(box[4])))
        # Original timestamps are retained: an overlap never extends the OCR cache indefinitely.
        if not on_demand:
            self.cache[camera] = recent
        return found

    def close(self):
        self.detector = self.ocr = None
        if self.torch.cuda.is_available():
            self.torch.cuda.empty_cache()

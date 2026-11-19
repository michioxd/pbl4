import math
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import cv2
import numpy as np

DETECTOR_ROOT = Path(__file__).resolve().parents[1]
if str(DETECTOR_ROOT) not in sys.path:
    sys.path.insert(0, str(DETECTOR_ROOT))

from function import helper, utils_rotate
from lpd.inference import Engine


def _make_tilted_plate_image(angle_deg: float, w: int = 320, h: int = 180) -> np.ndarray:
    """Tạo ảnh biển số giả lập có viền rõ và nghiêng theo angle_deg."""
    canvas = np.full((h, w, 3), 60, dtype=np.uint8)
    plate = np.full((80, 180, 3), 240, dtype=np.uint8)
    cv2.rectangle(plate, (2, 2), (177, 77), (15, 15, 15), 3)
    cv2.putText(plate, "43A-56789", (12, 50), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (10, 10, 10), 2)

    rot, _ = utils_rotate.rotate_image_with_matrix(plate, angle_deg, expand=True)
    rh, rw = rot.shape[:2]
    if rh < h and rw < w:
        y0 = (h - rh) // 2
        x0 = (w - rw) // 2
        canvas[y0 : y0 + rh, x0 : x0 + rw] = rot
        return canvas
    return rot


def _rotate_points(pts: list[tuple[float, float, str, float]], angle_deg: float):
    rad = math.radians(angle_deg)
    cos_a, sin_a = math.cos(rad), math.sin(rad)
    cx, cy = 100.0, 60.0
    out = []
    for x, y, ch, conf in pts:
        dx, dy = x - cx, y - cy
        rx = cx + dx * cos_a - dy * sin_a
        ry = cy + dx * sin_a + dy * cos_a
        out.append((rx, ry, 24.0, ch, conf))
    return out


class TestSkewAndPerspectiveUtils(unittest.TestCase):
    def test_compute_skew_safe_on_blank_image(self):
        blank = np.zeros((48, 120, 3), dtype=np.uint8)
        angle = utils_rotate.compute_skew(blank)
        self.assertEqual(angle, 0.0)

    def test_compute_skew_and_deskew_tilted_plates(self):
        for true_angle in (-35.0, -18.0, 22.0, 38.0):
            img = _make_tilted_plate_image(true_angle)
            # Đọc ảnh sau khi xoay: đường ngang nghiêng bằng -true_angle trong hệ trục ảnh
            est = utils_rotate.compute_skew(img)
            self.assertAlmostEqual(est, -true_angle, delta=7.0, msg=f"angle={true_angle}, est={est}")
            deskewed = utils_rotate.deskew(img)
            residual = utils_rotate.compute_skew(deskewed)
            self.assertLessEqual(abs(residual), 6.0, msg=f"residual={residual} after deskew for {true_angle}")

    def test_rotate_expand_preserves_corners_and_unrotate_bbox(self):
        img = np.zeros((100, 200, 3), dtype=np.uint8)
        cv2.rectangle(img, (40, 30), (160, 70), (255, 255, 255), -1)
        rotated, mat = utils_rotate.rotate_image_with_matrix(img, -30.0, expand=True)
        self.assertGreater(rotated.shape[0], 100)
        ys, xs = np.where(rotated[:, :, 0] > 200)
        rot_box = (int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max()))
        ox1, oy1, ox2, oy2 = utils_rotate.unrotate_bbox(rot_box, mat, 200, 100)
        self.assertGreaterEqual(ox1, 0)
        self.assertGreaterEqual(oy1, 0)
        self.assertLessEqual(ox2, 200)
        self.assertLessEqual(oy2, 100)
        self.assertLessEqual(ox1, 45)
        self.assertGreaterEqual(ox2, 155)

    def test_rectify_perspective_oblique_trapezoid(self):
        canvas = np.full((220, 360, 3), 30, dtype=np.uint8)
        trapezoid = np.array([[75, 45], [280, 60], [315, 165], [45, 150]], dtype=np.int32)
        cv2.fillPoly(canvas, [trapezoid], (235, 235, 235))
        cv2.polylines(canvas, [trapezoid], True, (255, 255, 255), 3)
        rectified = utils_rotate.rectify_perspective(canvas)
        self.assertIsNotNone(rectified)
        self.assertGreaterEqual(rectified.shape[1], 100)
        self.assertGreaterEqual(rectified.shape[0], 40)

    def test_generate_plate_variants_produces_multiple_candidates(self):
        img = _make_tilted_plate_image(20.0, w=240, h=140)
        variants = utils_rotate.generate_plate_variants(img, fast=False)
        self.assertGreaterEqual(len(variants), 4)
        for tag, v in variants:
            self.assertIsInstance(tag, str)
            self.assertGreater(v.shape[0], 0)
            self.assertGreaterEqual(v.shape[1], 240)


class TestVietnamesePlateHelperAndRotationInvariantSplit(unittest.TestCase):
    def test_linear_equation_vertical_no_zero_division(self):
        a, b = helper.linear_equation(10, 20, 10, 50)
        self.assertEqual(a, 0.0)
        self.assertEqual(b, 20.0)

    def test_correct_vietnamese_plate_fixes_common_ocr_confusions(self):
        self.assertEqual(helper.correct_vietnamese_plate("Z9A-I234S"), "29A-12345")
        self.assertEqual(helper.correct_vietnamese_plate("59P2-O1234"), "59P2-01234")
        self.assertEqual(helper.correct_vietnamese_plate("308-12345"), "30B-12345")
        self.assertTrue(helper.is_valid_vietnamese_plate("43C-12345"))
        self.assertFalse(helper.is_valid_vietnamese_plate("unknown"))

    def test_rotation_invariant_two_line_split(self):
        # 43D1 trên, 12345 dưới
        base = [
            (40, 35, "4", 0.95),
            (60, 35, "3", 0.95),
            (80, 35, "D", 0.95),
            (100, 35, "1", 0.95),
            (35, 80, "1", 0.94),
            (55, 80, "2", 0.94),
            (75, 80, "3", 0.94),
            (95, 80, "4", 0.94),
            (115, 80, "5", 0.94),
        ]
        for angle in (0, -28, 32, 42, -40):
            pts = _rotate_points(base, angle)
            raw = helper._split_lines_rotation_invariant(pts)
            corrected = helper.correct_vietnamese_plate(raw)
            self.assertEqual(corrected, "43D1-12345", msg=f"angle={angle}, raw={raw}")

    def test_rotation_invariant_one_line_split(self):
        base = [
            (20, 60, "3", 0.95),
            (40, 60, "0", 0.95),
            (60, 60, "A", 0.95),
            (85, 60, "1", 0.94),
            (105, 60, "2", 0.94),
            (125, 60, "3", 0.94),
            (145, 60, "4", 0.94),
            (165, 60, "5", 0.94),
        ]
        for angle in (0, -24, 34, -40):
            pts = _rotate_points(base, angle)
            raw = helper._split_lines_rotation_invariant(pts)
            corrected = helper.correct_vietnamese_plate(raw)
            self.assertEqual(corrected, "30A-12345", msg=f"angle={angle}, raw={raw}")

    def test_read_plate_detailed_dedups_overlapping_chars_and_validates(self):
        # Giả lập kết quả OCR nghiêng 32 độ kèm 1 box trùng đè
        pts = _rotate_points(
            [
                (40, 35, "5", 0.92),
                (60, 35, "9", 0.93),
                (80, 35, "P", 0.91),
                (100, 35, "1", 0.94),
                (35, 80, "6", 0.90),
                (55, 80, "7", 0.92),
                (75, 80, "8", 0.91),
                (95, 80, "9", 0.93),
                (115, 80, "0", 0.95),
            ],
            32.0,
        )
        rows = []
        for x, y, h, ch, conf in pts:
            rows.append([x - 8, y - 12, x + 8, y + 12, conf, 0, ch])
        # Box trùng ở vị trí gần hệt ký tự đầu nhưng conf thấp hơn -> phải bị _char_nms loại bỏ
        x0, y0, _, ch0, _ = pts[0]
        rows.append([x0 - 8, y0 - 12, x0 + 8, y0 + 12, 0.55, 0, "8"])

        fake_ocr = MagicMock()
        fake_ocr.return_value = SimpleNamespace(pandas=lambda: SimpleNamespace(xyxy=[_FakeDf(rows)]))
        plate, conf = helper.read_plate_detailed(fake_ocr, np.zeros((160, 220, 3), dtype=np.uint8))
        self.assertEqual(plate, "59P1-67890")
        self.assertGreater(conf, 0.85)


class _FakeDf:
    def __init__(self, rows):
        self._rows = rows

    @property
    def values(self):
        return np.array(self._rows, dtype=object)

    def to_numpy(self):
        return self.values


class _FakeTensor:
    def __init__(self, rows):
        self._rows = rows

    def detach(self):
        return self

    def cpu(self):
        return self

    def tolist(self):
        return self._rows


class TestInferenceTiltedFallback(unittest.TestCase):
    def test_engine_detects_tilted_plate_via_rotated_fallback(self):
        from contextlib import nullcontext

        engine = Engine.__new__(Engine)
        engine.config = SimpleNamespace(cache_seconds=0.5, image_size=640)
        engine.cache = {"entry": [], "exit": []}
        engine.generations = {}
        engine.torch = SimpleNamespace(inference_mode=nullcontext)

        call_count = 0

        def detector(rgb, size=640):
            nonlocal call_count
            call_count += 1
            if call_count == 1:
                return SimpleNamespace(xyxy=[_FakeTensor([])])
            return SimpleNamespace(xyxy=[_FakeTensor([[120, 90, 260, 150, 0.91, 0]])])

        engine.detector = detector
        engine.ocr = MagicMock()
        engine.rotate = utils_rotate
        engine.helper = SimpleNamespace(
            read_plate=lambda ocr, crop: "30A-12345",
            read_plate_detailed=lambda ocr, crop: ("30A-12345", 0.92),
            is_valid_vietnamese_plate=helper.is_valid_vietnamese_plate,
            score_plate_candidate=helper.score_plate_candidate,
        )

        frame = np.full((240, 360, 3), 128, dtype=np.uint8)
        detections = engine.detect("entry", (frame, "now", 1.0, 1), on_demand=True)
        self.assertEqual(len(detections), 1)
        plate, box, frame_shape, ts, conf = detections[0]
        self.assertEqual(plate, "30A-12345")
        self.assertEqual(frame_shape, (360, 240))
        self.assertEqual(ts, "now")
        self.assertGreater(conf, 0.8)
        x1, y1, x2, y2 = box
        self.assertGreaterEqual(x1, 0)
        self.assertGreaterEqual(y1, 0)
        self.assertLessEqual(x2, 360)
        self.assertLessEqual(y2, 240)
        self.assertLess(x1, x2)
        self.assertLess(y1, y2)

    def test_plate_recognizer_detects_tilted_plate_and_maps_normalized_bbox(self):
        import threading
        from recognizer import PlateRecognizer

        rec = PlateRecognizer.__new__(PlateRecognizer)
        rec._infer_lock = threading.Lock()
        rec.ocr = MagicMock()

        call_count = 0

        def detector(proc, size=640):
            nonlocal call_count
            call_count += 1
            rows = [] if call_count == 1 else [[100, 80, 260, 140, 0.89, 0, "plate"]]
            return SimpleNamespace(pandas=lambda: SimpleNamespace(xyxy=[_FakeDf(rows)]))

        rec.detector = detector
        rec._ocr_crop = lambda crop, fast=False: ("43A-56789", 0.91)

        frame = np.full((240, 360, 3), 120, dtype=np.uint8)
        results = rec.detect_plates(frame)
        self.assertEqual(len(results), 1)
        item = results[0]
        self.assertEqual(item["plate"], "43A-56789")
        nb = item["normalized_bbox"]
        self.assertGreaterEqual(nb["x"], 0.0)
        self.assertGreaterEqual(nb["y"], 0.0)
        self.assertLessEqual(nb["x"] + nb["width"], 1.001)
        self.assertLessEqual(nb["y"] + nb["height"], 1.001)


class TestDualCameraStreamHub(unittest.TestCase):
    def test_stream_hub_isolates_entry_and_exit_and_decodes_lazily(self):
        import threading
        import time
        import server

        hub = server.CameraStreamHub()

        def make_offline_worker(url: str):
            w = server.StreamWorker.__new__(server.StreamWorker)
            w.stream_url = url
            w._cond = threading.Condition()
            w._stop_event = threading.Event()
            w._stop_event.set()
            w._latest_jpeg = None
            w._frame_seq = 0
            w._decoded_seq = -1
            w._decoded_bgr = None
            w._decode_lock = threading.Lock()
            w._connected = False
            w._error = None
            w._last_frame_ts = 0.0
            w._last_access_ts = time.monotonic()
            w._fps = 0.0
            w._fps_window_start = time.monotonic()
            w._fps_window_frames = 0
            w._subscribers = 0
            w._pinned_cameras = set()
            return w

        w_entry = make_offline_worker("http://192.168.1.50:81/stream")
        w_exit = make_offline_worker("http://192.168.1.51:81/stream")
        hub._workers[w_entry.stream_url] = w_entry
        hub._workers[w_exit.stream_url] = w_exit
        hub._camera_urls[server.DEFAULT_ENTRY_CAMERA_ID] = w_entry.stream_url
        hub._camera_urls[server.DEFAULT_EXIT_CAMERA_ID] = w_exit.stream_url

        img1 = np.full((60, 80, 3), (0, 255, 0), dtype=np.uint8)
        img2 = np.full((60, 80, 3), (255, 0, 0), dtype=np.uint8)
        _, jpg1 = cv2.imencode(".jpg", img1)
        _, jpg2 = cv2.imencode(".jpg", img2)

        w_entry._publish_jpeg(jpg1.tobytes())
        w_exit._publish_jpeg(jpg2.tobytes())

        f1 = hub.get_worker_for(camera_id=server.DEFAULT_ENTRY_CAMERA_ID).get_latest_bgr()
        f2 = hub.get_worker_for(camera_id=server.DEFAULT_EXIT_CAMERA_ID).get_latest_bgr()
        self.assertIsNotNone(f1)
        self.assertIsNotNone(f2)
        self.assertGreater(int(f1[30, 40, 1]), 200)
        self.assertGreater(int(f2[30, 40, 0]), 200)
        hub.stop_all()


if __name__ == "__main__":
    unittest.main()

import asyncio
import json
import sys
import threading
import unittest
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from lpd.events import Deduplicator, event, recent_plate, valid_plate


class EventTests(unittest.TestCase):
    def test_normalization_matches_reference(self):
        for raw, expected in [
            (" 30a12345 ", "30A-12345"),
            ("29ab1234", "29AB-1234"),
            ("30A-12345", "30A-12345"),
        ]:
            self.assertEqual(valid_plate(raw), expected)
        for raw in (None, "unknown", "", "00A12345", "30A123", "30A.12345"):
            self.assertIsNone(valid_plate(raw))

    def test_event_geometry_identity_optional_confidence(self):
        for camera in ("entry", "exit"):
            message = event(
                camera, "30a12345", (1, 2, 20, 30), (100, 50), "2026-10-22T17:00:00Z", 0.9
            )
            decoded = json.loads(json.dumps(message, allow_nan=False))
            self.assertEqual(decoded["camera"], camera)
            self.assertEqual(decoded["bbox"], {"x1": 1, "y1": 2, "x2": 20, "y2": 30})
            self.assertEqual(decoded["frame"], {"width": 100, "height": 50})
            self.assertEqual(decoded["plate"], "30A-12345")
            datetime.fromisoformat(decoded["timestamp"])
            self.assertNotIn("ocrConfidence", decoded)
        self.assertNotIn("confidence", event("entry", "30A12345", (0, 0, 1, 1), (1, 1), "now"))
        for camera, box in [
            ("other", (0, 0, 1, 1)),
            ("entry", (1, 1, 0, 0)),
            ("entry", (0, 0, 101, 1)),
        ]:
            with self.assertRaises(ValueError):
                event(camera, "30A12345", box, (100, 100), "now")

    def test_dedup_independent_cameras_departure_and_bounded_state(self):
        dedup = Deduplicator(2)
        self.assertEqual(dedup.update("entry", ["A"], 0), {"A"})
        self.assertEqual(dedup.update("exit", ["A"], 0), {"A"})
        self.assertEqual(dedup.update("entry", ["A"], 1), set())
        self.assertEqual(dedup.update("entry", ["A"], 2.9), set())
        dedup.update("entry", [], 5)
        self.assertEqual(dedup.seen, {})
        self.assertEqual(dedup.update("entry", ["A"], 5.1), {"A"})

    def test_cache_expires_including_unknown(self):
        box = (0, 0, 10, 10)
        cache = [(box, "unknown", 1)]
        self.assertEqual(recent_plate(box, cache, 1.2, 0.5), "unknown")
        self.assertIsNone(recent_plate(box, cache, 1.5, 0.5))
        self.assertIsNone(recent_plate((20, 20, 30, 30), cache, 1.2, 0.5))


class TransportTests(unittest.IsolatedAsyncioTestCase):
    async def test_broadcast_clients_disconnect_health_and_backpressure(self):
        from websockets.asyncio.client import connect
        from websockets.asyncio.server import serve

        from lpd.transport import Broadcast

        hub = Broadcast(lambda: {"ready": True})
        async with serve(
            hub.handler, "127.0.0.1", 0, process_request=hub.process_request
        ) as server:
            port = server.sockets[0].getsockname()[1]
            url = f"ws://127.0.0.1:{port}/ws/detections"
            async with connect(url) as first, connect(url) as second:
                hub.publish({"camera": "entry"})
                for client in (first, second):
                    self.assertEqual(
                        json.loads(await asyncio.wait_for(client.recv(), 2)), {"camera": "entry"}
                    )
            async with connect(url) as client:
                hub.publish({"camera": "exit"})
                self.assertEqual(json.loads(await client.recv()), {"camera": "exit"})
            import requests

            response = await asyncio.to_thread(
                requests.get, f"http://127.0.0.1:{port}/healthz", timeout=2
            )
            self.assertEqual(response.json(), {"ready": True})
        queue = asyncio.Queue(maxsize=16)
        hub.clients.add(queue)
        for n in range(100):
            hub.publish({"n": n})
        self.assertEqual(queue.qsize(), 16)
        self.assertEqual(json.loads(queue.get_nowait()), {"n": 84})


class FeedTests(unittest.TestCase):
    def test_relay_reader_uses_auth_recovers_and_keeps_latest(self):
        import cv2
        import numpy as np

        from lpd.feeds import Feed

        _, jpeg = cv2.imencode(".jpg", np.zeros((12, 16, 3), dtype=np.uint8))
        connected = threading.Event()
        requests_seen = []

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_GET(self):
                requests_seen.append(self.headers.get("Authorization"))
                if len(requests_seen) == 1:
                    self.send_error(503)
                    return
                self.send_response(200)
                self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
                self.end_headers()
                part = b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + jpeg.tobytes() + b"\r\n"
                self.wfile.write(part * 20)
                self.wfile.flush()
                connected.set()
                release.wait(3)

        release = threading.Event()
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        feed = Feed(
            "entry", f"http://127.0.0.1:{server.server_port}/feeds/entry", "secret", 1, 0.01
        )
        try:
            feed.thread.start()
            self.assertTrue(connected.wait(3))
            # Synchronize on the replace-only slot, not an arbitrary timing sleep.
            import time

            deadline = time.monotonic() + 2
            sample = None
            while sample is None and time.monotonic() < deadline:
                sample = feed.take()
                time.sleep(0.01)
            self.assertIsNotNone(sample)
            self.assertEqual(sample[0].shape, (12, 16, 3))
            self.assertTrue(all(value == "Bearer secret" for value in requests_seen))
        finally:
            release.set()
            feed.close()
            server.shutdown()
            server.server_close()
            thread.join(2)
        self.assertFalse(feed.thread.is_alive())

    def test_inference_reuses_models_and_isolates_cache(self):
        import numpy as np

        from lpd.inference import Engine

        class Tensor:
            def detach(self):
                return self

            def cpu(self):
                return self

            def tolist(self):
                return [[0, 0, 10, 10, 0.9, 0]]

        class Model:
            def __call__(self, frame, size):
                return SimpleNamespace(xyxy=[Tensor()])

        from contextlib import nullcontext

        engine = Engine.__new__(Engine)
        engine.config = SimpleNamespace(cache_seconds=0.5, image_size=640)
        engine.cache = {"entry": [], "exit": []}
        engine.generations = {}
        engine.detector = Model()
        engine.ocr = object()
        engine.torch = SimpleNamespace(inference_mode=nullcontext)
        engine.rotate = SimpleNamespace(deskew=lambda crop, cc, ct: crop)
        frame = np.zeros((10, 10, 3), dtype=np.uint8)
        with patch.object(engine, "helper", create=True) as helper:
            helper.read_plate.return_value = "30a12345"
            self.assertEqual(engine.detect("entry", (frame, "now", 1, 1))[0][0], "30A-12345")
            engine.detect("entry", (frame, "now", 1.1, 1))
            self.assertEqual(helper.read_plate.call_count, 1)
            engine.detect("exit", (frame, "now", 1.1, 1))
            engine.detect("entry", (frame, "now", 1.6, 1))
            engine.detect("entry", (frame, "now", 1.7, 2))
            self.assertEqual(helper.read_plate.call_count, 4)


if __name__ == "__main__":
    unittest.main()

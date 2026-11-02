import logging
from datetime import UTC, datetime
from threading import Event, Lock, Thread
from time import monotonic

import cv2
import numpy as np
import requests

LOG = logging.getLogger(__name__)
MAX_JPEG = 16 * 1024 * 1024


class Feed:
    """One reader and one replace-only frame slot per relay feed."""

    def __init__(self, camera, url, token, timeout, reconnect):
        self.camera, self.url, self.token = camera, url, token
        self.timeout, self.reconnect = timeout, reconnect
        self.stop = Event()
        self.lock = Lock()
        self.latest = None
        self.capture = None
        self.connected = False
        self.generation = 0
        self.thread = Thread(target=self.run, name=f"feed-{camera}", daemon=True)

    def take(self):
        with self.lock:
            frame, self.latest = self.latest, None
        if frame is not None and monotonic() - frame[2] < self.timeout:
            return frame
        return None

    def after(self, received):
        with self.lock:
            sample = self.capture
        return sample if sample is not None and sample[2] > received else None

    def status(self):
        with self.lock:
            return {"connected": self.connected}

    def run(self):
        headers = {"Authorization": f"Bearer {self.token}"} if self.token else {}
        with requests.Session() as session:
            while not self.stop.is_set():
                try:
                    with session.get(
                        self.url, headers=headers, stream=True, timeout=(self.timeout, self.timeout)
                    ) as response:
                        response.raise_for_status()
                        if "multipart/x-mixed-replace" not in response.headers.get(
                            "Content-Type", ""
                        ):
                            raise ValueError("Relay did not return MJPEG")
                        LOG.info("%s feed connected", self.camera)
                        self.generation += 1
                        buffer = bytearray()
                        deadline = monotonic() + self.timeout
                        for chunk in response.iter_content(4096):
                            if self.stop.is_set():
                                return
                            if monotonic() > deadline:
                                raise TimeoutError("No complete JPEG received")
                            buffer.extend(chunk)
                            while True:
                                start = buffer.find(b"\xff\xd8")
                                if start < 0:
                                    if len(buffer) > MAX_JPEG:
                                        raise ValueError("Oversized MJPEG headers")
                                    break
                                end = buffer.find(b"\xff\xd9", start + 2)
                                if end < 0:
                                    if len(buffer) > MAX_JPEG:
                                        raise ValueError("Oversized JPEG")
                                    break
                                jpeg = bytes(buffer[start : end + 2])
                                del buffer[: end + 2]
                                if len(jpeg) > MAX_JPEG:
                                    raise ValueError("Oversized JPEG")
                                frame = cv2.imdecode(
                                    np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR
                                )
                                if frame is None or not frame.size:
                                    continue
                                now = monotonic()
                                timestamp = datetime.now(UTC).isoformat().replace("+00:00", "Z")
                                with self.lock:
                                    self.latest = self.capture = (
                                        frame,
                                        timestamp,
                                        now,
                                        self.generation,
                                    )
                                    self.connected = True
                                deadline = now + self.timeout
                        raise ConnectionError("Relay stream ended")
                except (requests.RequestException, ValueError, OSError, cv2.error) as exc:
                    # URLs may carry secrets in query parameters; never log them.
                    LOG.warning(
                        "%s feed unavailable (%s); retrying", self.camera, type(exc).__name__
                    )
                finally:
                    with self.lock:
                        self.connected = False
                        self.latest = self.capture = None
                self.stop.wait(self.reconnect)

    def close(self):
        self.stop.set()
        if self.thread.ident is not None:
            self.thread.join(timeout=self.timeout * 2 + 1)
        if self.thread.is_alive():
            LOG.warning("%s reader still closing its timed HTTP request", self.camera)

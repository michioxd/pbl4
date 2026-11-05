import asyncio
import base64
import json
import logging
from http import HTTPStatus
from time import monotonic
from uuid import UUID

import cv2
from websockets.exceptions import ConnectionClosed

from .events import event

LOG = logging.getLogger(__name__)
MAX_SNAPSHOT = 2 * 1024 * 1024


async def recognize(socket, feeds, engine, executor, timeout):
    loop = asyncio.get_running_loop()
    async for raw in socket:
        received = monotonic()
        request_id = None
        try:
            request = json.loads(raw)
            if not isinstance(request, dict) or set(request) != {"requestId", "camera"}:
                raise ValueError("invalid_request")
            request_id = request["requestId"]
            if not isinstance(request_id, str) or str(UUID(request_id)) != request_id:
                raise ValueError("invalid_request")
            camera = request["camera"]
            if camera not in ("entry", "exit"):
                raise ValueError("invalid_request")
            deadline = received + timeout
            sample = None
            while monotonic() < deadline:
                sample = feeds[camera].after(received)
                if sample is not None:
                    break
                await asyncio.sleep(min(0.02, max(0, deadline - monotonic())))
            if sample is None:
                raise TimeoutError
            remaining = deadline - monotonic()
            if remaining <= 0:
                raise TimeoutError
            found = await asyncio.wait_for(
                loop.run_in_executor(
                    executor,
                    lambda camera=camera, sample=sample: engine.detect(
                        camera, sample, on_demand=True
                    ),
                ),
                remaining,
            )
            if len(found) != 1:
                result = {"status": "no_plate" if not found else "ambiguous"}
            else:
                plate, box, size, timestamp, confidence, _crop = found[0]
                ok, jpeg = await asyncio.wait_for(
                    loop.run_in_executor(
                        executor,
                        lambda sample=sample: cv2.imencode(
                            ".jpg", sample[0], [cv2.IMWRITE_JPEG_QUALITY, 85]
                        ),
                    ),
                    max(0, deadline - monotonic()),
                )
                if not ok or len(jpeg) > MAX_SNAPSHOT:
                    raise ValueError("snapshot_unavailable")
                detection = event(camera, plate, box, size, timestamp, confidence)
                result = {
                    "status": "recognized",
                    "detection": detection,
                    "snapshot": {
                        "mimeType": "image/jpeg",
                        "base64": base64.b64encode(jpeg).decode("ascii"),
                    },
                }
        except (ValueError, TypeError, json.JSONDecodeError) as exc:
            result = {
                "status": "error",
                "error": str(exc)
                if str(exc) in ("invalid_request", "snapshot_unavailable")
                else "invalid_request",
            }
        except TimeoutError:
            result = {"status": "error", "error": "timeout"}
        except Exception:
            LOG.exception("On-demand recognition failed")
            result = {"status": "error", "error": "inference_failed"}
        await socket.send(json.dumps({"requestId": request_id, **result}, allow_nan=False))


class Broadcast:
    def __init__(self, status):
        self.clients = set()
        self.status = status

    def publish(self, event):
        message = json.dumps(event, allow_nan=False)
        for queue in self.clients:
            if queue.full():
                queue.get_nowait()
            queue.put_nowait(message)

    async def handler(self, socket):
        queue = asyncio.Queue(maxsize=16)
        self.clients.add(queue)
        LOG.info("WebSocket connected (%d clients)", len(self.clients))

        async def send():
            while True:
                message = await queue.get()
                await asyncio.wait_for(socket.send(message), timeout=5)

        sender = asyncio.create_task(send())
        closed = asyncio.create_task(socket.wait_closed())
        try:
            done, _ = await asyncio.wait((sender, closed), return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()
        except (ConnectionClosed, TimeoutError, OSError) as exc:
            LOG.warning("WebSocket disconnected (%s)", type(exc).__name__)
        finally:
            self.clients.remove(queue)
            sender.cancel()
            closed.cancel()
            await asyncio.gather(sender, closed, return_exceptions=True)
            await socket.close()
            LOG.info("WebSocket disconnected (%d clients)", len(self.clients))

    def process_request(self, connection, request):
        if request.path == "/healthz":
            response = connection.respond(HTTPStatus.OK, json.dumps(self.status()) + "\n")
            response.headers["Content-Type"] = "application/json"
            return response
        if request.path not in ("/ws/detections", "/ws/recognize"):
            return connection.respond(HTTPStatus.NOT_FOUND, "Not found\n")
        return None

import asyncio
import logging
import signal
from concurrent.futures import ThreadPoolExecutor

from websockets.asyncio.server import serve

from .config import Config
from .events import event
from .feeds import Feed
from .inference import Engine
from .transport import Broadcast, recognize

LOG = logging.getLogger(__name__)


async def run():
    config = Config.load()
    # A single inference executor owns both models; capture and WebSockets never wait on GPU work.
    executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="inference")
    loop = asyncio.get_running_loop()
    engine = None
    feeds = {}
    stop = asyncio.Event()
    installed = []
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            previous = signal.getsignal(sig)
            signal.signal(sig, lambda *_: loop.call_soon_threadsafe(stop.set))
            installed.append((sig, previous))
        except ValueError:
            pass
    status = {"ready": False, "lastInference": {}, "errors": {}}
    try:
        engine = await loop.run_in_executor(executor, Engine, config)
        feeds = {
            camera: Feed(
                camera, url, config.tokens[camera], config.feed_timeout, config.reconnect_seconds
            )
            for camera, url in config.feeds.items()
        }
        hub = Broadcast(lambda: {**status, "feeds": {c: f.status() for c, f in feeds.items()}})

        async def handler(socket):
            if socket.request.path == "/ws/recognize":
                await recognize(socket, feeds, engine, executor, config.feed_timeout)
            else:
                await hub.handler(socket)

        async with serve(
            handler,
            config.host,
            config.port,
            process_request=hub.process_request,
            max_size=1024,
            max_queue=1,
            write_limit=32768,
            close_timeout=2,
        ):
            for feed in feeds.values():
                feed.thread.start()
            status["ready"] = True
            LOG.info("Detector listening on %s:%d /ws/detections", config.host, config.port)
            while not stop.is_set():
                for camera, feed in feeds.items():
                    if stop.is_set():
                        break
                    sample = feed.take()
                    if sample is None:
                        continue
                    try:
                        found = await loop.run_in_executor(executor, engine.detect, camera, sample)
                        # Publish all positions every frame for live overlay
                        for plate, box, size, timestamp, confidence, crop in found:
                            hub.publish(event(camera, plate, box, size, timestamp, confidence, crop))
                        status["lastInference"][camera] = sample[1]
                        status["errors"].pop(camera, None)
                    except Exception as exc:
                        LOG.exception("%s inference failed; continuing other feed", camera)
                        status["errors"][camera] = type(exc).__name__
                try:
                    await asyncio.wait_for(stop.wait(), config.frame_interval)
                except TimeoutError:
                    pass
    finally:
        status["ready"] = False
        await asyncio.gather(*(asyncio.to_thread(feed.close) for feed in feeds.values()))
        if engine is not None:
            await loop.run_in_executor(executor, engine.close)
        executor.shutdown(wait=True, cancel_futures=True)
        for sig, previous in installed:
            signal.signal(sig, previous)

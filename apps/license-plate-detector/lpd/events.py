import re
from uuid import uuid4

PLATE = re.compile(r"[1-9][0-9][A-Z]{1,2}-?[0-9]{4,5}\Z")


def valid_plate(value):
    if not isinstance(value, str):
        return None
    value = value.strip().upper()
    if not PLATE.fullmatch(value):
        return None
    if "-" not in value:
        prefix = 4 if value[3].isalpha() else 3
        value = value[:prefix] + "-" + value[prefix:]
    return value


def event(camera, plate, box, size, timestamp, confidence=None, crop=None):
    width, height = size
    x1, y1, x2, y2 = box
    if camera not in ("entry", "exit") or valid_plate(plate) is None:
        raise ValueError("Invalid camera or plate")
    if not (0 <= x1 < x2 <= width and 0 <= y1 < y2 <= height):
        raise ValueError("Invalid bounding box")
    result = {
        "schemaVersion": 1,
        "type": "license_plate_detected",
        "eventId": str(uuid4()),
        "camera": camera,
        "plate": valid_plate(plate),
        "bbox": dict(zip(("x1", "y1", "x2", "y2"), box)),
        "frame": {"width": width, "height": height},
        "timestamp": timestamp,
    }
    if confidence is not None:
        if not 0 <= confidence <= 1:
            raise ValueError("Invalid detection confidence")
        result["confidence"] = confidence
    if crop:
        result["crop"] = crop
    return result


# ponytail: absence-based identity; add vehicle tracking if OCR gaps cause repeat events.
class Deduplicator:
    def __init__(self, absence_seconds):
        self.absence_seconds = absence_seconds
        self.seen = {}

    def update(self, camera, plates, now):
        self.seen = {
            key: stamp for key, stamp in self.seen.items() if now - stamp < self.absence_seconds
        }
        fresh = set()
        for plate in plates:
            key = (camera, plate)
            if key not in self.seen:
                fresh.add(plate)
            self.seen[key] = now
        return fresh


def recent_plate(box, cached, now, ttl):
    for old_box, plate, stamp in cached:
        if now - stamp >= ttl:
            continue
        left, top = max(box[0], old_box[0]), max(box[1], old_box[1])
        right, bottom = min(box[2], old_box[2]), min(box[3], old_box[3])
        overlap = max(0, right - left) * max(0, bottom - top)
        area = (box[2] - box[0]) * (box[3] - box[1])
        old_area = (old_box[2] - old_box[0]) * (old_box[3] - old_box[1])
        if overlap > (area + old_area - overlap) * 0.5:
            return plate
    return None

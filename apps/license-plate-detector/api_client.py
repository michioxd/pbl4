import logging
import uuid
from datetime import datetime, timezone
from typing import Any, Optional
import requests

LOGGER = logging.getLogger(__name__)


class ParkingApiClient:
    """Client giao tiếp với hệ thống backend apps/api qua HTTP / tRPC."""

    def __init__(
        self,
        base_url: str = "http://localhost:3000",
        username: str = "operator",
        password: str = "operator123456",
        camera_id: str = "40000000-0000-0000-0000-000000000001",
    ):
        self.base_url = base_url.rstrip("/")
        self.username = username
        self.password = password
        self.camera_id = camera_id
        self.session = requests.Session()
        self.logged_in = False

    def login(self) -> bool:
        """Đăng nhập lấy session cookie từ backend."""
        login_url = f"{self.base_url}/trpc/auth.login"
        payload = {
            "username": self.username,
            "password": self.password,
        }
        try:
            res = self.session.post(
                login_url,
                json=payload,
                headers={"Content-Type": "application/json", "x-trpc-source": "detector"},
                timeout=5.0,
            )
            if res.status_code == 200:
                self.logged_in = True
                LOGGER.info("Đăng nhập backend thành công với user '%s'", self.username)
                return True
            else:
                LOGGER.warning(
                    "Đăng nhập backend thất bại (HTTP %d): %s", res.status_code, res.text
                )
                return False
        except requests.RequestException as e:
            LOGGER.warning("Không thể kết nối đến backend (%s): %s", self.base_url, e)
            self.logged_in = False
            return False

    def ingest_detection(
        self,
        plate_number: str,
        confidence: float,
        bounding_box: Optional[dict[str, Any]] = None,
        camera_id: Optional[str] = None,
        snapshot_url: Optional[str] = None,
    ) -> Optional[dict[str, Any]]:
        """Gửi sự kiện phát hiện biển số lên endpoint gates.ingest của backend."""
        if not self.logged_in:
            self.login()

        target_camera = camera_id or self.camera_id
        ingest_url = f"{self.base_url}/trpc/gates.ingest"

        # Đảm bảo bounding box đúng schema của backend
        valid_bbox = None
        if bounding_box and isinstance(bounding_box, dict):
            bx = max(0.0, min(1.0, float(bounding_box.get("x", 0))))
            by = max(0.0, min(1.0, float(bounding_box.get("y", 0))))
            bw = max(0.001, min(1.0 - bx, float(bounding_box.get("width", 0.1))))
            bh = max(0.001, min(1.0 - by, float(bounding_box.get("height", 0.1))))
            valid_bbox = {
                "x": round(bx, 4),
                "y": round(by, 4),
                "width": round(bw, 4),
                "height": round(bh, 4),
                "coordinateSpace": "normalized",
            }

        payload: dict[str, Any] = {
            "schemaVersion": 1,
            "eventId": str(uuid.uuid4()),
            "cameraId": target_camera,
            "capturedAt": datetime.now(timezone.utc).isoformat(),
            "plateNumber": plate_number,
            "confidence": round(max(0.0, min(1.0, float(confidence))), 4),
            "boundingBox": valid_bbox,
        }
        if snapshot_url:
            payload["snapshotUrl"] = snapshot_url

        try:
            res = self.session.post(
                ingest_url,
                json=payload,
                headers={"Content-Type": "application/json", "x-trpc-source": "detector"},
                timeout=5.0,
            )

            # Nếu bị hết hạn session (401), thử login lại và gửi lại 1 lần
            if res.status_code == 401 or (res.status_code == 200 and "UNAUTHORIZED" in res.text):
                LOGGER.info("Session hết hạn, đang tự động đăng nhập lại...")
                if self.login():
                    res = self.session.post(
                        ingest_url,
                        json=payload,
                        headers={"Content-Type": "application/json", "x-trpc-source": "detector"},
                        timeout=5.0,
                    )

            if res.status_code == 200:
                data = res.json()
                LOGGER.info(
                    "Đã đẩy biển số [%s] lên backend thành công (conf=%.2f)",
                    plate_number,
                    confidence,
                )
                return data
            else:
                LOGGER.warning("Gửi biển số thất bại (HTTP %d): %s", res.status_code, res.text)
                return None
        except requests.RequestException as e:
            LOGGER.warning("Lỗi mạng khi gửi biển số đến backend: %s", e)
            return None


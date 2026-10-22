import argparse
import logging
from pathlib import Path
import sys
import time

import cv2

from api_client import ParkingApiClient
from recognizer import PlateRecognizer, normalize_plate

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
LOGGER = logging.getLogger("main")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Module Nhận diện Biển số xe cho Smart Parking System"
    )
    parser.add_argument(
        "--stream",
        type=str,
        default="",
        help="URL stream camera (ESP32-CAM HTTP stream, RTSP) hoặc webcam index (ví dụ: '0')",
    )
    parser.add_argument(
        "--image",
        type=str,
        default="",
        help="Đường dẫn đến 1 ảnh tĩnh để test nhận diện trực tiếp",
    )
    parser.add_argument(
        "--detector-model",
        type=str,
        default="",
        help="Đường dẫn tới model phát hiện biển số (.pt)",
    )
    parser.add_argument(
        "--ocr-model",
        type=str,
        default="",
        help="Đường dẫn tới model OCR đọc chữ số (.pt)",
    )
    parser.add_argument(
        "--api-url",
        type=str,
        default="http://localhost:3000",
        help="URL máy chủ backend apps/api",
    )
    parser.add_argument(
        "--camera-id",
        type=str,
        default="40000000-0000-0000-0000-000000000001",
        help="ID camera tương ứng trong cơ sở dữ liệu",
    )
    parser.add_argument(
        "--username",
        type=str,
        default="operator",
        help="Username nhân viên vận hành để đăng nhập backend",
    )
    parser.add_argument(
        "--password",
        type=str,
        default="operator123456",
        help="Password tài khoản vận hành",
    )
    parser.add_argument(
        "--fps",
        type=float,
        default=3.0,
        help="Số khung hình xử lý mỗi giây (FPS)",
    )
    parser.add_argument(
        "--cooldown",
        type=float,
        default=5.0,
        help="Thời gian giãn cách (giây) tránh gửi liên tục cùng 1 biển số",
    )
    parser.add_argument(
        "--no-api",
        action="store_true",
        help="Chạy offline, không gửi dữ liệu sang backend",
    )
    return parser.parse_args()


def run_image_test(recognizer: PlateRecognizer, image_path: str, api_client: ParkingApiClient | None):
    p = Path(image_path)
    if not p.exists():
        LOGGER.error("Không tìm thấy file ảnh: %s", image_path)
        sys.exit(1)

    frame = cv2.imread(str(p))
    if frame is None:
        LOGGER.error("Không thể đọc định dạng ảnh từ: %s", image_path)
        sys.exit(1)

    LOGGER.info("Đang xử lý ảnh: %s...", p.name)
    results = recognizer.detect_plates(frame)

    if not results:
        LOGGER.warning("Không phát hiện được biển số nào trong ảnh.")
        return

    for item in results:
        plate = item["plate"]
        conf = item["confidence"]
        bbox = item["bbox"]
        LOGGER.info("🎯 Tìm thấy biển số: %s (Độ tin cậy: %.2f%%) tại bbox: %s", plate, conf * 100, bbox)

        if api_client:
            api_client.ingest_detection(
                plate_number=plate,
                confidence=conf,
                bounding_box=item["normalized_bbox"],
            )


def run_stream(recognizer: PlateRecognizer, stream_url: str, fps: float, cooldown: float, api_client: ParkingApiClient | None):
    LOGGER.info("Bắt đầu giám sát stream: %s (FPS=%.1f)", stream_url, fps)
    recent_sent: dict[str, float] = {}

    def on_plate_detected(plate: str, confidence: float, crop: bytes | None):
        now = time.monotonic()
        last_sent = recent_sent.get(plate, 0.0)

        # Giãn cách gửi dữ liệu để không spam backend
        if now - last_sent < cooldown:
            return

        recent_sent[plate] = now
        LOGGER.info("🚗 Phát hiện xe biển số: %s (conf=%.2f)", plate, confidence)

        if api_client:
            api_client.ingest_detection(
                plate_number=plate,
                confidence=confidence,
                bounding_box=recognizer.latest_bbox,
            )

    recognizer.start(
        stream_url=stream_url,
        fps=fps,
        event_callback=on_plate_detected,
    )

    LOGGER.info("Hệ thống nhận diện đang hoạt động. Nhấn Ctrl+C để dừng.")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        LOGGER.info("Đang dừng dịch vụ...")
        recognizer.stop()
        LOGGER.info("Đã dừng an toàn.")


def main():
    args = parse_args()

    # Khởi tạo API Client nếu không bật cờ --no-api
    api_client = None
    if not args.no_api:
        api_client = ParkingApiClient(
            base_url=args.api_url,
            username=args.username,
            password=args.password,
            camera_id=args.camera_id,
        )
        LOGGER.info("Đang kết nối tới Backend API tại %s...", args.api_url)
        api_client.login()

    LOGGER.info("Đang tải các mô hình nhận diện...")
    recognizer = PlateRecognizer(
        detector_path=args.detector_model,
        ocr_path=args.ocr_model,
    )

    if args.image:
        run_image_test(recognizer, args.image, api_client)
    elif args.stream:
        run_stream(recognizer, args.stream, args.fps, args.cooldown, api_client)
    else:
        LOGGER.warning(
            "Chưa chỉ định nguồn video (--stream) hoặc ảnh (--image).\n"
            "Chạy thử với webcam: python main.py --stream 0\n"
            "Chạy thử với ảnh: python main.py --image path/to/car.jpg\n"
            "Xem hướng dẫn: python main.py --help"
        )


if __name__ == "__main__":
    main()


# License Plate Detector (ALPR / ANPR)

Module nhận diện biển số xe (Automatic License Plate Recognition) sử dụng **YOLOv5** và **PyTorch**, tối ưu hóa cho biển số xe Việt Nam (cả biển 1 dòng ô tô và biển 2 dòng xe máy), tích hợp trực tiếp với hệ thống quản lý bãi đỗ xe `apps/api`.

---

## 1. Cấu trúc thư mục

```
apps/license-plate-detector/
├── model/                  # Trọng số mô hình YOLOv5 (.pt)
│   ├── LP_detector.pt      # Model phát hiện vị trí biển số (chuẩn)
│   ├── LP_detector_nano_61.pt # Model phát hiện biển số (siêu nhẹ, tối ưu CPU)
│   ├── LP_ocr.pt           # Model OCR nhận diện ký tự (chuẩn)
│   └── LP_ocr_nano_62.pt   # Model OCR nhận diện ký tự (siêu nhẹ)
├── function/
│   ├── helper.py           # Phân loại biển 1 dòng/2 dòng, trích xuất text
│   └── utils_rotate.py     # Căn thẳng ảnh (deskew) và tối ưu độ tương phản
├── yolov5/                 # Thư viện YOLOv5 nội bộ
├── recognizer.py           # Core logic xử lý ảnh & nhận diện
├── api_client.py           # Client kết nối tRPC HTTP tới backend apps/api
├── main.py                 # Điểm chạy chính (CLI)
└── requirements.txt        # Thư viện phụ thuộc
```

---

## 2. Cài đặt môi trường

Sử dụng `uv` (khuyên dùng vì cài đặt rất nhanh) hoặc `python -m venv`:

### Cách 1: Sử dụng `uv`
```bash
cd apps/license-plate-detector
uv venv .venv
source .venv/bin/activate
uv pip install -r requirements.txt
```

### Cách 2: Sử dụng `pip` thông thường
```bash
cd apps/license-plate-detector
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

---

## 3. Hướng dẫn sử dụng

### A. Nhận diện từ Webcam máy tính (để test)
```bash
python main.py --stream 0
```

### B. Nhận diện từ Camera ESP32-CAM / IP Camera (RTSP hoặc HTTP Stream)
```bash
python main.py --stream http://192.168.1.50:81/stream
```

### C. Test nhanh với 1 file ảnh tĩnh
```bash
python main.py --image test_car.jpg
```

### D. Chạy offline (không gửi dữ liệu về backend)
Thêm cờ `--no-api`:
```bash
python main.py --stream 0 --no-api
```

---

## 4. Tích hợp với Backend `apps/api`

Khi nhận diện được biển số, `main.py` sẽ thông qua `api_client.py`:
1. Tự động đăng nhập vào backend bằng tài khoản nhân viên vận hành (`operator / operator123456`).
2. Gửi sự kiện biển số đã đọc qua tRPC mutation `gates.ingest` cùng toạ độ bounding box đã chuẩn hóa.
3. Backend tiếp nhận, đối chiếu biển số và mở barie cho xe vào/ra bãi.


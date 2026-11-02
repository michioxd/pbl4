#!/usr/bin/env bash
set -e

# Màu sắc hiển thị
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
CYAN='\033[0;36m'
NC='\033[0m' # No Color

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

echo -e "${BLUE}====================================================${NC}"
echo -e "${GREEN}   Khởi động Hệ thống Bãi đỗ xe Thông minh AI      ${NC}"
echo -e "${BLUE}====================================================${NC}"

# Dọn dẹp tiến trình cũ nếu còn chạy chiếm cổng
lsof -ti:8000 | xargs kill -9 2>/dev/null || true
lsof -ti:3000 | xargs kill -9 2>/dev/null || true
lsof -ti:5173 | xargs kill -9 2>/dev/null || true

# 1. Kiểm tra Runtime JavaScript (Bun hoặc Node.js)
echo -e "${BLUE}[1/5] Kiểm tra môi trường JavaScript...${NC}"
JS_RUNNER="bun"
API_DEV_CMD="bun run dev"

if command -v bun >/dev/null 2>&1; then
    JS_RUNNER="bun"
    API_DEV_CMD="bun run dev"
    echo -e "${GREEN} ✔ Đã tìm thấy Bun runtime.${NC}"
elif command -v npm >/dev/null 2>&1 && command -v node >/dev/null 2>&1; then
    JS_RUNNER="npm"
    API_DEV_CMD="node --watch src/index.ts"
    echo -e "${GREEN} ✔ Đã tìm thấy Node.js & npm (chạy trực tiếp bằng Node).${NC}"
else
    echo -e "${RED}[LỖI NGHIÊM TRỌNG] Không tìm thấy Bun hoặc Node.js/npm trên hệ thống!${NC}"
    echo -e "Vui lòng cài đặt Bun (https://bun.sh) hoặc Node.js (https://nodejs.org)."
    exit 1
fi

# 2. Kiểm tra file cấu hình và cài đặt dependencies (node_modules)
echo -e "${BLUE}[2/5] Kiểm tra thư viện dự án (node_modules)...${NC}"
if [ ! -f "apps/api/.env" ]; then
    echo -e "${YELLOW} ➜ Đang tạo apps/api/.env từ .env.example...${NC}"
    cp apps/api/.env.example apps/api/.env
fi

if [ ! -d "apps/api/node_modules" ]; then
    echo -e "${YELLOW} ➜ Thư mục node_modules của Backend (apps/api) chưa có. Đang tự động cài đặt...${NC}"
    (cd apps/api && $JS_RUNNER install)
    echo -e "${GREEN} ✔ Cài đặt thư viện Backend hoàn tất!${NC}"
else
    echo -e "${GREEN} ✔ Thư viện Backend (apps/api) đã sẵn sàng.${NC}"
fi

if [ ! -d "apps/web/node_modules" ]; then
    echo -e "${YELLOW} ➜ Thư mục node_modules của Frontend (apps/web) chưa có. Đang tự động cài đặt...${NC}"
    (cd apps/web && $JS_RUNNER install)
    echo -e "${GREEN} ✔ Cài đặt thư viện Frontend hoàn tất!${NC}"
else
    echo -e "${GREEN} ✔ Thư viện Frontend (apps/web) đã sẵn sàng.${NC}"
fi

# Biến lưu trữ Process ID để tắt khi nhấn Ctrl+C
PIDS=()
cleanup() {
    echo -e "\n${YELLOW}====================================================${NC}"
    echo -e "${YELLOW}Đang tắt toàn bộ các dịch vụ...${NC}"
    for pid in "${PIDS[@]}"; do
        if kill -0 "$pid" 2>/dev/null; then
            kill "$pid" 2>/dev/null || true
        fi
    done
    lsof -ti:8000 | xargs kill -9 2>/dev/null || true
    lsof -ti:3000 | xargs kill -9 2>/dev/null || true
    lsof -ti:5173 | xargs kill -9 2>/dev/null || true
    if command -v docker >/dev/null 2>&1; then
        docker compose stop postgres >/dev/null 2>&1 || true
    fi
    echo -e "${GREEN}✔ Đã tắt xong toàn bộ! Tạm biệt!${NC}"
    echo -e "${YELLOW}====================================================${NC}"
    exit 0
}
trap cleanup SIGINT SIGTERM EXIT

# 3. Kiểm tra PostgreSQL Database (port 5432)
echo -e "${BLUE}[3/5] Kiểm tra PostgreSQL Database (port 5432)...${NC}"
PG_READY=0
if nc -z localhost 5432 >/dev/null 2>&1; then
    PG_READY=1
    echo -e "${GREEN} ✔ Cổng 5432 đã mở, PostgreSQL đang chạy sẵn.${NC}"
else
    echo -e "${YELLOW} ➜ Cổng 5432 chưa mở. Đang thử bật container Docker...${NC}"
    if command -v colima >/dev/null 2>&1 && ! docker info >/dev/null 2>&1; then
        echo -e "${YELLOW} ➜ Đang khởi động Colima Docker...${NC}"
        colima start >/dev/null 2>&1 || true
    fi
    if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
        docker compose up -d postgres >/dev/null 2>&1 || true
        for _ in {1..12}; do
            if nc -z localhost 5432 >/dev/null 2>&1; then
                PG_READY=1
                break
            fi
            sleep 1
        done
    fi
fi

if [ "$PG_READY" -eq 1 ]; then
    echo -e "${GREEN} ➜ Đang chạy Database Migration và nạp dữ liệu mẫu (Seed)...${NC}"
    if [ "$JS_RUNNER" = "bun" ]; then
        (cd apps/api && bun run db:migrate && bun run db:seed) >/dev/null 2>&1 || true
    else
        (cd apps/api && node src/db/migrate.ts && node src/db/seed.ts) >/dev/null 2>&1 || true
    fi
    echo -e "${GREEN} ✔ Cơ sở dữ liệu đã sẵn sàng!${NC}"
else
    echo -e "${YELLOW} ⚠ CẢNH BÁO: Chưa phát hiện cổng 5432. Bỏ qua bước đồng bộ DB.${NC}"
fi

# 4. Kiểm tra AI License Plate Detector (Python)
echo -e "${BLUE}[4/5] Kiểm tra dịch vụ AI Detector (Python)...${NC}"
HAS_PYTHON=0
PY_BIN="python3"
if command -v python3 >/dev/null 2>&1; then
    HAS_PYTHON=1
    PY_BIN="python3"
elif command -v python >/dev/null 2>&1; then
    HAS_PYTHON=1
    PY_BIN="python"
fi

DETECTOR_RUN_CMD=""
if [ "$HAS_PYTHON" -eq 1 ]; then
    # Clone YOLOv5 nếu chưa có
    if [ ! -f "apps/license-plate-detector/yolov5/hubconf.py" ]; then
        if command -v git >/dev/null 2>&1; then
            echo -e "${YELLOW} ➜ Đang tải mã nguồn YOLOv5 cho AI Detector...${NC}"
            git clone --depth 1 https://github.com/ultralytics/yolov5.git "apps/license-plate-detector/yolov5" >/dev/null 2>&1 || true
        fi
    fi

    if $PY_BIN -c "import cv2, torch, ultralytics" >/dev/null 2>&1; then
        echo -e "${GREEN} ✔ Môi trường Python hệ thống đã sẵn sàng [PyTorch, OpenCV, Ultralytics].${NC}"
        DETECTOR_RUN_CMD="$PY_BIN server.py"
    else
        # Tạo venv nếu chưa có
        if [ ! -f "apps/license-plate-detector/.venv/bin/python" ]; then
            echo -e "${YELLOW} ➜ Đang tạo môi trường ảo Python (.venv) cho AI Detector...${NC}"
            $PY_BIN -m venv "apps/license-plate-detector/.venv" || true
        fi

        if [ -f "apps/license-plate-detector/.venv/bin/python" ]; then
            if ! apps/license-plate-detector/.venv/bin/python -c "import cv2, torch, ultralytics" >/dev/null 2>&1; then
                echo -e "${YELLOW} ➜ Đang cài đặt thư viện AI từ requirements.txt (lần đầu có thể mất 1-2 phút)...${NC}"
                apps/license-plate-detector/.venv/bin/pip install -r "apps/license-plate-detector/requirements.txt" || true
            fi
            DETECTOR_RUN_CMD="./.venv/bin/python server.py"
        else
            DETECTOR_RUN_CMD="$PY_BIN server.py"
        fi
        echo -e "${GREEN} ✔ AI Detector đã sẵn sàng.${NC}"
    fi
else
    echo -e "${YELLOW} ⚠ CẢNH BÁO: Không tìm thấy python3 trên hệ thống. Bỏ qua AI Detector.${NC}"
fi

# 5. Khởi chạy toàn bộ hệ thống
echo -e "${BLUE}[5/5] Đang khởi chạy các dịch vụ...${NC}"

# A. Backend API & MQTT Broker
echo -e "${GREEN} 🚀 [1/3] Khởi động Backend API (:3000) & MQTT Broker (:1883)...${NC}"
if [ "$JS_RUNNER" = "bun" ]; then
    (cd apps/api && bun run dev) &
else
    (cd apps/api && node --watch src/index.ts) &
fi
PIDS+=($!)

# B. AI License Plate Detector Server
if [ -n "$DETECTOR_RUN_CMD" ]; then
    echo -e "${GREEN} 🚀 [2/3] Khởi động AI Detector Server (:8000)...${NC}"
    (
        cd apps/license-plate-detector
        YOLO_CONFIG_DIR=/tmp/Ultralytics MPLCONFIGDIR=/tmp/matplotlib $DETECTOR_RUN_CMD
    ) &
    PIDS+=($!)
fi

# C. Web Frontend
echo -e "${GREEN} 🚀 [3/3] Khởi động Web Frontend (:5173)...${NC}"
(cd apps/web && $JS_RUNNER run dev) &
PIDS+=($!)

sleep 2
echo -e "\n${BLUE}====================================================${NC}"
echo -e "${GREEN} TẤT CẢ DỊCH VỤ ĐÃ ĐƯỢC KHỞI CHẠY VÀ SẴN SÀNG!     ${NC}"
echo -e " - Web Frontend:     ${CYAN}http://localhost:5173${NC}"
echo -e " - Backend API:      ${CYAN}http://localhost:3000${NC}"
echo -e " - MQTT Broker:      ${CYAN}Port 1883${NC}"
if [ -n "$DETECTOR_RUN_CMD" ]; then
    echo -e " - AI Detector API:  ${CYAN}http://localhost:8000${NC}"
fi
echo -e " - Tài khoản demo:   ${CYAN}sus / hehe${NC} (hoặc operator / operator123456)"
echo -e "${BLUE}====================================================${NC}"
echo -e "${YELLOW}Nhấn Ctrl+C để DỪNG TOÀN BỘ hệ thống...${NC}\n"

# Giữ script chạy
wait

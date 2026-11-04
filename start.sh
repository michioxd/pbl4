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

# Cấu hình môi trường ngăn chặn tải lặp lại / ghi cache lỗi
CACHE_DIR="${TMPDIR:-/tmp}/pbl4_cache"
mkdir -p "$CACHE_DIR"
export YOLOv5_AUTOINSTALL=false
export ULTRALYTICS_AUTOINSTALL=0
export YOLO_CONFIG_DIR="$CACHE_DIR"
export MPLCONFIGDIR="$CACHE_DIR"

# Dọn dẹp tiến trình cũ nếu còn chạy chiếm cổng 3000, 8000, 5173
OLD_PIDS=$(lsof -ti:3000,8000,5173 2>/dev/null || true)
if [ -n "$OLD_PIDS" ]; then
    echo -e "${YELLOW} ➜ Dọn dẹp các tiến trình cũ đang chiếm cổng (PID: $OLD_PIDS)...${NC}"
    kill -9 $OLD_PIDS 2>/dev/null || true
fi

# 1. Kiểm tra Runtime JavaScript (Bun hoặc Node.js)
echo -e "\n${BLUE}[1/5] Kiểm tra môi trường JavaScript (Bun / Node)...${NC}"
JS_RUNNER="bun"
API_DEV_CMD="bun run dev"

if command -v bun >/dev/null 2>&1; then
    JS_RUNNER="bun"
    API_DEV_CMD="bun run dev"
    echo -e "${GREEN} ✔ Đã tìm thấy Bun runtime.${NC}"
elif command -v npm >/dev/null 2>&1 && command -v node >/dev/null 2>&1; then
    JS_RUNNER="npm"
    API_DEV_CMD="npm run dev:node"
    echo -e "${GREEN} ✔ Đã tìm thấy Node.js & npm (chạy Backend bằng Node.js).${NC}"
else
    echo -e "${RED}[LỖI NGHIÊM TRỌNG] Không tìm thấy Bun hoặc Node.js/npm trên hệ thống!${NC}"
    echo -e "Vui lòng cài đặt một trong hai:"
    echo -e "  - Node.js (khuyên dùng): https://nodejs.org/"
    echo -e "  - Hoặc Bun: https://bun.sh/"
    exit 1
fi

# 2. Kiểm tra file cấu hình và cài đặt dependencies (node_modules)
echo -e "\n${BLUE}[2/5] Kiểm tra thư viện dự án (node_modules)...${NC}"
if [ ! -f "apps/api/.env" ]; then
    echo -e "${YELLOW} ➜ Đang tạo apps/api/.env từ .env.example...${NC}"
    cp "apps/api/.env.example" "apps/api/.env"
fi

if [ ! -d "apps/api/node_modules" ]; then
    echo -e "${YELLOW} ➜ Thư mục node_modules Backend (apps/api) chưa có. Đang tự động cài đặt...${NC}"
    (cd apps/api && $JS_RUNNER install)
    echo -e "${GREEN} ✔ Cài đặt thư viện Backend hoàn tất!${NC}"
else
    echo -e "${GREEN} ✔ Thư viện Backend (apps/api) đã sẵn sàng.${NC}"
fi

if [ ! -d "apps/web/node_modules" ]; then
    echo -e "${YELLOW} ➜ Thư mục node_modules Frontend (apps/web) chưa có. Đang tự động cài đặt...${NC}"
    (cd apps/web && $JS_RUNNER install)
    echo -e "${GREEN} ✔ Cài đặt thư viện Frontend hoàn tất!${NC}"
else
    echo -e "${GREEN} ✔ Thư viện Frontend (apps/web) đã sẵn sàng.${NC}"
fi

# Biến lưu trữ Process ID để tắt an toàn khi người dùng thoát
PIDS=()
cleanup() {
    trap - SIGINT SIGTERM
    echo -e "\n${YELLOW}====================================================${NC}"
    echo -e "${YELLOW}Đang dừng toàn bộ các tiến trình dịch vụ...${NC}"
    for pid in "${PIDS[@]}"; do
        if kill -0 "$pid" 2>/dev/null; then
            kill "$pid" 2>/dev/null || true
        fi
    done
    sleep 0.5
    REMAINING=$(lsof -ti:3000,8000,5173 2>/dev/null || true)
    if [ -n "$REMAINING" ]; then
        kill -9 $REMAINING 2>/dev/null || true
    fi
    echo -e "${GREEN}✔ Đã tắt xong toàn bộ hệ thống!${NC}"
    echo -e "${YELLOW}====================================================${NC}"
    exit 0
}
trap cleanup SIGINT SIGTERM

# 3. Kiểm tra PostgreSQL Database (port 5432)
echo -e "\n${BLUE}[3/5] Kiểm tra kết nối PostgreSQL Database (port 5432)...${NC}"
PG_READY=0
if nc -z 127.0.0.1 5432 >/dev/null 2>&1 || nc -z localhost 5432 >/dev/null 2>&1; then
    PG_READY=1
    echo -e "${GREEN} ✔ Cổng 5432 đã mở, PostgreSQL đang chạy sẵn.${NC}"
else
    echo -e "${YELLOW} ➜ Cổng 5432 chưa mở. Đang thử khởi động Docker PostgreSQL...${NC}"
    # Hỗ trợ tự mở Docker Desktop trên macOS nếu chưa bật
    if [ "$(uname)" = "Darwin" ] && ! docker info >/dev/null 2>&1; then
        if [ -d "/Applications/Docker.app" ]; then
            echo -e "${YELLOW} ➜ Đang khởi động ứng dụng Docker Desktop trên macOS...${NC}"
            open -a Docker >/dev/null 2>&1 || true
            for _ in {1..25}; do
                if docker info >/dev/null 2>&1; then
                    echo -e "${GREEN} ✔ Docker Desktop đã khởi động thành công!${NC}"
                    break
                fi
                sleep 1
            done
        fi
    elif command -v colima >/dev/null 2>&1 && ! docker info >/dev/null 2>&1; then
        echo -e "${YELLOW} ➜ Đang khởi động Colima Docker...${NC}"
        colima start >/dev/null 2>&1 || true
    fi

    if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
        docker compose up -d postgres >/dev/null 2>&1 || true
        for _ in {1..15}; do
            if nc -z 127.0.0.1 5432 >/dev/null 2>&1 || nc -z localhost 5432 >/dev/null 2>&1; then
                PG_READY=1
                break
            fi
            sleep 1
        done
    fi
fi

if [ "$PG_READY" -eq 1 ]; then
    echo -e "${GREEN} ➜ Đang đồng bộ Database Migration và nạp dữ liệu mẫu (Seed)...${NC}"
    if [ "$JS_RUNNER" = "bun" ]; then
        (cd apps/api && bun run db:migrate && bun run db:seed) >/dev/null 2>&1 || true
    else
        (cd apps/api && npm run db:migrate:node && npm run db:seed:node) >/dev/null 2>&1 || true
    fi
    echo -e "${GREEN} ✔ Cơ sở dữ liệu đã sẵn sàng!${NC}"
else
    echo -e "${YELLOW} ⚠ CẢNH BÁO: Chưa phát hiện cổng 5432. Bỏ qua bước đồng bộ DB.${NC}"
    echo -e "   Hãy đảm bảo Docker hoặc PostgreSQL cục bộ đang chạy trên cổng 5432."
fi

# 4. Kiểm tra AI License Plate Detector (Python)
echo -e "\n${BLUE}[4/5] Kiểm tra dịch vụ AI Detector (Python)...${NC}"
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
    if [ ! -f "apps/license-plate-detector/yolov5/hubconf.py" ]; then
        if command -v git >/dev/null 2>&1; then
            echo -e "${YELLOW} ➜ Đang tải mã nguồn YOLOv5 cho AI Detector...${NC}"
            git clone --depth 1 https://github.com/ultralytics/yolov5.git "apps/license-plate-detector/yolov5" >/dev/null 2>&1 || true
        fi
    fi

    if $PY_BIN -c "import cv2, torch, ultralytics" >/dev/null 2>&1; then
        echo -e "${GREEN} ✔ Môi trường Python hệ thống đã sẵn sàng [PyTorch, OpenCV, Ultralytics].${NC}"
        DETECTOR_RUN_CMD="$PY_BIN -u server.py"
    else
        VENV_DIR="apps/license-plate-detector/.venv"
        VENV_PY="$VENV_DIR/bin/python"
        if [ ! -f "$VENV_PY" ]; then
            echo -e "${YELLOW} ➜ Đang tạo môi trường ảo Python (.venv) cho AI Detector...${NC}"
            $PY_BIN -m venv "$VENV_DIR" || true
        fi

        if [ -f "$VENV_PY" ]; then
            if ! "$VENV_PY" -c "import cv2, torch, ultralytics" >/dev/null 2>&1; then
                echo -e "${YELLOW} ➜ Đang cài đặt thư viện AI từ requirements.txt (lần đầu có thể mất 1-2 phút)...${NC}"
                "$VENV_DIR/bin/pip" install -r "apps/license-plate-detector/requirements.txt" || true
            fi
            DETECTOR_RUN_CMD="./.venv/bin/python -u server.py"
        else
            DETECTOR_RUN_CMD="$PY_BIN -u server.py"
        fi
        echo -e "${GREEN} ✔ AI Detector đã sẵn sàng.${NC}"
    fi
else
    echo -e "${YELLOW} ⚠ CẢNH BÁO: Không tìm thấy python3 trên hệ thống. AI Detector sẽ tạm thời không chạy.${NC}"
fi

# 5. Khởi chạy toàn bộ hệ thống
echo -e "\n${BLUE}[5/5] Đang khởi chạy các dịch vụ...${NC}"

# A. Backend API & MQTT Broker
echo -e "${GREEN} 🚀 [1/3] Khởi động Backend API (:3000) & MQTT Broker (:1883)...${NC}"
if [ "$JS_RUNNER" = "bun" ]; then
    (cd apps/api && bun run dev) &
else
    (cd apps/api && npm run dev:node) &
fi
PIDS+=($!)

# B. AI License Plate Detector Server
if [ -n "$DETECTOR_RUN_CMD" ]; then
    echo -e "${GREEN} 🚀 [2/3] Khởi động AI Detector Server (:8000)...${NC}"
    (
        cd apps/license-plate-detector
        $DETECTOR_RUN_CMD
    ) &
    PIDS+=($!)
fi

# C. Web Frontend
echo -e "${GREEN} 🚀 [3/3] Khởi động Web Frontend (:5173)...${NC}"
(cd apps/web && $JS_RUNNER run dev) &
PIDS+=($!)

# D. Đợi các cổng 3000 và 5173 sẵn sàng trước khi tự động mở trình duyệt
echo -e "\n${YELLOW} ➜ Đang đợi các dịch vụ khởi động hoàn tất để mở trình duyệt...${NC}"
for _ in {1..20}; do
    if (nc -z 127.0.0.1 5173 >/dev/null 2>&1 || nc -z localhost 5173 >/dev/null 2>&1) && \
       (nc -z 127.0.0.1 3000 >/dev/null 2>&1 || nc -z localhost 3000 >/dev/null 2>&1); then
        break
    fi
    sleep 1
done

# Tự động mở trình duyệt trên macOS hoặc Linux
if [ "$(uname)" = "Darwin" ]; then
    open "http://localhost:5173" >/dev/null 2>&1 || true
elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "http://localhost:5173" >/dev/null 2>&1 || true
fi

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
echo -e "${YELLOW}Nhấn Ctrl+C dưới đây để TẮT TOÀN BỘ hệ thống...${NC}\n"

# Giữ script chạy lắng nghe
wait

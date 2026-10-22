#!/usr/bin/env bash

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

# Lấy địa chỉ IP LAN của máy để điền vào code ESP32
LAN_IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || echo "127.0.0.1")

# 1. Kiểm tra Bun / Node
JS_RUNNER="bun"
if command -v bun >/dev/null 2>&1; then
    JS_RUNNER="bun"
elif command -v npm >/dev/null 2>&1; then
    JS_RUNNER="npm"
else
    echo -e "${RED}[LỖI] Cần cài đặt bun hoặc node/npm để chạy!${NC}"
    exit 1
fi

# 2. Tạo .env nếu chưa có
if [ ! -f "apps/api/.env" ]; then
    echo -e "${YELLOW}[INFO] Đang tạo apps/api/.env từ .env.example...${NC}"
    cp apps/api/.env.example apps/api/.env
fi

# Biến lưu trữ Process ID để tắt khi nhấn Ctrl+C
PIDS=()
cleanup() {
    echo -e "\n${YELLOW}====================================================${NC}"
    echo -e "${YELLOW}Đang tắt các dịch vụ...${NC}"
    for pid in "${PIDS[@]}"; do
        if kill -0 "$pid" 2>/dev/null; then
            kill "$pid" 2>/dev/null || true
        fi
    done
    lsof -ti:8000 | xargs kill -9 2>/dev/null || true
    lsof -ti:3000 | xargs kill -9 2>/dev/null || true
    lsof -ti:5173 | xargs kill -9 2>/dev/null || true
    echo -e "${GREEN}✔ Đã tắt xong toàn bộ! Tạm biệt!${NC}"
    echo -e "${YELLOW}====================================================${NC}"
    exit 0
}
trap cleanup SIGINT SIGTERM EXIT

# 3. Khởi động Database & đồng bộ schema/seed
echo -e "${BLUE}🗄️  Đang kiểm tra PostgreSQL Database...${NC}"
if ! nc -z localhost 5432 >/dev/null 2>&1; then
    if command -v colima >/dev/null 2>&1 && ! docker info >/dev/null 2>&1; then
        echo -e "${YELLOW}[INFO] Đang bật Colima Docker...${NC}"
        colima start >/dev/null 2>&1 || true
    fi
    if docker info >/dev/null 2>&1; then
        docker compose up -d postgres >/dev/null 2>&1 || true
        for _ in {1..15}; do
            nc -z localhost 5432 >/dev/null 2>&1 && break
            sleep 1
        done
    fi
fi
(cd apps/api && $JS_RUNNER run db:migrate && $JS_RUNNER run db:seed) >/dev/null 2>&1 &

# 4. Khởi chạy Backend API + Embedded MQTT Broker (cổng 3000 & MQTT cổng 1883)
echo -e "${BLUE}🚀 [1/3] Đang khởi động Backend API (:3000) & MQTT Broker (:1883)...${NC}"
(cd apps/api && $JS_RUNNER run dev) &
PIDS+=($!)

# 5. Khởi chạy AI License Plate Detector Server (cổng 8000) - Dùng .venv với YOLOv5
echo -e "${BLUE}🚀 [2/3] Đang nạp mô hình AI YOLOv5 (http://localhost:8000)...${NC}"
(
    cd apps/license-plate-detector
    if [ -x "./.venv/bin/python" ]; then
        YOLO_CONFIG_DIR=/tmp/Ultralytics MPLCONFIGDIR=/tmp/matplotlib ./.venv/bin/python server.py
    else
        YOLO_CONFIG_DIR=/tmp/Ultralytics MPLCONFIGDIR=/tmp/matplotlib python3 server.py
    fi
) &
PIDS+=($!)

# 6. Khởi chạy Web Frontend (cổng 5173)
echo -e "${BLUE}🚀 [3/3] Đang khởi động Web Frontend (http://localhost:5173)...${NC}"
(cd apps/web && $JS_RUNNER run dev) &
PIDS+=($!)

# 7. Tự động mở trình duyệt Web
(
    sleep 2
    if command -v open >/dev/null 2>&1; then
        open "http://localhost:5173"
    fi
) &

echo -e "\n${GREEN}====================================================${NC}"
echo -e "${GREEN}🎉 TẤT CẢ DỊCH VỤ ĐÃ KHỞI CHẠY VÀ SẴN SÀNG!${NC}"
echo -e "   🌐 Web Dashboard:    ${BLUE}http://localhost:5173${NC}"
echo -e "   ⚙️  Backend API:      ${BLUE}http://localhost:3000${NC}"
echo -e "   📡 MQTT Broker ESP32:${CYAN}${LAN_IP}:1883${NC} (Điền IP này vào esp32-controller.ino)"
echo -e "   🚗 AI Detector API:  ${BLUE}http://localhost:8000${NC} (🟢 YOLOv5 Sẵn Sàng)"
echo -e "   🔑 Đăng nhập với:    ${CYAN}sus${NC} / mật khẩu: ${CYAN}hehe${NC}"
echo -e "   ${YELLOW}>>> Nhấn [Ctrl + C] bất kỳ lúc nào để DỪNG <<<${NC}"
echo -e "${GREEN}====================================================${NC}\n"

wait

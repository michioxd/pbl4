#!/usr/bin/env bash
set -euo pipefail

# Màu sắc hiển thị
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
CYAN='\033[0;36m'
NC='\033[0m'

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

ENABLE_DETECTOR=1
CHECK_ONLY=0
for arg in "$@"; do
    case "$arg" in
        --no-detector) ENABLE_DETECTOR=0 ;;
        --check) CHECK_ONLY=1 ;;
    esac
done

OS_NAME="$(uname -s)"

echo -e "${BLUE}=======================================================================${NC}"
echo -e "${GREEN}   PBL4 SMART PARKING SYSTEM - 1-CLICK LAUNCHER (${OS_NAME})         ${NC}"
echo -e "${BLUE}=======================================================================${NC}"

CACHE_DIR="${TMPDIR:-/tmp}/pbl4_cache"
mkdir -p "$CACHE_DIR"
export YOLOv5_AUTOINSTALL=false
export ULTRALYTICS_AUTOINSTALL=0
export YOLO_CONFIG_DIR="$CACHE_DIR"
export MPLCONFIGDIR="$CACHE_DIR"

kill_ports() {
    local ports=("3000" "8000" "5173")
    if command -v lsof >/dev/null 2>&1; then
        local pids
        pids="$(lsof -ti:3000,8000,5173 2>/dev/null || true)"
        if [ -n "$pids" ]; then
            echo -e "${YELLOW} ➜ Dọn dẹp tiến trình cũ chiếm cổng (PID: $pids)...${NC}"
            kill -9 $pids 2>/dev/null || true
        fi
    elif command -v fuser >/dev/null 2>&1; then
        for p in "${ports[@]}"; do
            fuser -k "${p}/tcp" >/dev/null 2>&1 || true
        done
    fi
}

port_is_open() {
    local host="$1"
    local port="$2"
    if command -v nc >/dev/null 2>&1; then
        nc -z "$host" "$port" >/dev/null 2>&1 && return 0
    fi
    (echo >/dev/tcp/"$host"/"$port") >/dev/null 2>&1 && return 0 || return 1
}

install_pkg() {
    local pkg_apt="$1"
    local pkg_brew="$2"
    if [ "$OS_NAME" = "Darwin" ] && command -v brew >/dev/null 2>&1; then
        echo -e "${YELLOW} ➜ Đang cài đặt ${pkg_brew} qua Homebrew...${NC}"
        brew install "$pkg_brew"
        return 0
    elif command -v apt-get >/dev/null 2>&1; then
        echo -e "${YELLOW} ➜ Đang cài đặt ${pkg_apt} qua apt-get...${NC}"
        sudo apt-get update -y && sudo apt-get install -y "$pkg_apt"
        return 0
    elif command -v dnf >/dev/null 2>&1; then
        echo -e "${YELLOW} ➜ Đang cài đặt ${pkg_apt} qua dnf...${NC}"
        sudo dnf install -y "$pkg_apt"
        return 0
    elif command -v pacman >/dev/null 2>&1; then
        echo -e "${YELLOW} ➜ Đang cài đặt ${pkg_apt} qua pacman...${NC}"
        sudo pacman -Sy --noconfirm "$pkg_apt"
        return 0
    fi
    return 1
}

if [ "$CHECK_ONLY" -eq 0 ]; then
    kill_ports
fi

# ------------------------------------------------------------------------
# [Step 1/6 - 15%] Kiểm tra & tự cài đặt Runtime (Bun / Node.js / Git)
# ------------------------------------------------------------------------
echo -e "\n${BLUE}[Step 1/6 - 15%] Kiểm tra môi trường JavaScript (Bun / Node.js >= 22) và Git...${NC}"
JS_RUNNER=""
API_DEV_CMD=""

detect_js_runtime() {
    if command -v bun >/dev/null 2>&1; then
        JS_RUNNER="bun"
        API_DEV_CMD="bun run dev"
        return 0
    fi
    if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
        local node_major
        node_major="$(node -e "console.log(parseInt(process.versions.node.split('.')[0], 10))" 2>/dev/null || echo 0)"
        if [ "$node_major" -ge 22 ]; then
            JS_RUNNER="npm"
            API_DEV_CMD="npm run dev:node"
            return 0
        fi
    fi
    return 1
}

if ! detect_js_runtime; then
    echo -e "${YELLOW} ➜ Chưa tìm thấy Bun hoặc Node.js >= 22. Đang thử tự cài đặt...${NC}"
    if ! install_pkg "nodejs npm" "node"; then
        if command -v curl >/dev/null 2>&1; then
            echo -e "${YELLOW} ➜ Đang tải & cài đặt Bun runtime qua curl...${NC}"
            curl -fsSL https://bun.sh/install | bash || true
            export BUN_INSTALL="${HOME}/.bun"
            export PATH="${BUN_INSTALL}/bin:${PATH}"
        fi
    fi
    if ! detect_js_runtime; then
        echo -e "${RED}[LỖI] Không thể tự động cài đặt Bun hoặc Node.js >= 22!${NC}"
        echo -e "Vui lòng cài Node.js 22+ (https://nodejs.org/) hoặc Bun (https://bun.sh/) rồi chạy lại ./start.sh."
        exit 1
    fi
fi

if [ "$JS_RUNNER" = "bun" ]; then
    echo -e "${GREEN} ✔ Sử dụng Bun runtime.${NC}"
else
    echo -e "${GREEN} ✔ Sử dụng Node.js v$(node -v) & npm.${NC}"
fi

if ! command -v git >/dev/null 2>&1; then
    install_pkg "git" "git" || true
fi

# ------------------------------------------------------------------------
# [Step 2/6 - 35%] Cài đặt Dependencies & Sinh TypeScript Contracts
# ------------------------------------------------------------------------
echo -e "\n${BLUE}[Step 2/6 - 35%] Kiểm tra cấu hình .env, node_modules và API contracts...${NC}"
if [ ! -f "apps/api/.env" ] && [ -f "apps/api/.env.example" ]; then
    echo -e "${YELLOW} ➜ Đang tạo apps/api/.env từ .env.example...${NC}"
    cp "apps/api/.env.example" "apps/api/.env"
fi

if [ ! -d "apps/api/node_modules" ]; then
    echo -e "${YELLOW} ➜ Đang cài đặt thư viện Backend (apps/api)...${NC}"
    (cd apps/api && $JS_RUNNER install)
fi
echo -e "${GREEN} ✔ Thư viện Backend (apps/api) đã sẵn sàng.${NC}"

if [ ! -d "apps/web/node_modules" ]; then
    echo -e "${YELLOW} ➜ Đang cài đặt thư viện Frontend (apps/web)...${NC}"
    (cd apps/web && $JS_RUNNER install)
fi
echo -e "${GREEN} ✔ Thư viện Frontend (apps/web) đã sẵn sàng.${NC}"

if [ ! -f "apps/api/contracts/trpc/router.d.ts" ]; then
    echo -e "${YELLOW} ➜ Đang biên dịch TypeScript API Contracts cho Web Frontend...${NC}"
    (cd apps/api && $JS_RUNNER run contracts)
fi
echo -e "${GREEN} ✔ API Contracts đã sẵn sàng.${NC}"

PIDS=()
cleanup() {
    trap - SIGINT SIGTERM
    echo -e "\n${YELLOW}====================================================${NC}"
    echo -e "${YELLOW}Đang dừng toàn bộ dịch vụ PBL4...${NC}"
    for pid in "${PIDS[@]:-}"; do
        if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
            kill "$pid" 2>/dev/null || true
        fi
    done
    sleep 0.5
    kill_ports
    echo -e "${GREEN}✔ Đã tắt xong toàn bộ hệ thống!${NC}"
    echo -e "${YELLOW}====================================================${NC}"
    exit 0
}
trap cleanup SIGINT SIGTERM

# ------------------------------------------------------------------------
# [Step 3/6 - 55%] Kiểm tra PostgreSQL (5432) & Migration / Seed
# ------------------------------------------------------------------------
echo -e "\n${BLUE}[Step 3/6 - 55%] Kiểm tra kết nối PostgreSQL Database (port 5432)...${NC}"
PG_READY=0
if port_is_open 127.0.0.1 5432 || port_is_open localhost 5432; then
    PG_READY=1
    echo -e "${GREEN} ✔ Cổng 5432 đang mở, PostgreSQL đã chạy sẵn.${NC}"
elif [ "$CHECK_ONLY" -eq 0 ]; then
    echo -e "${YELLOW} ➜ Cổng 5432 chưa mở. Đang thử khởi động PostgreSQL qua Docker...${NC}"
    if [ "$OS_NAME" = "Darwin" ] && command -v docker >/dev/null 2>&1 && ! docker info >/dev/null 2>&1; then
        if [ -d "/Applications/Docker.app" ]; then
            open -a Docker >/dev/null 2>&1 || true
            for _ in $(seq 1 25); do
                docker info >/dev/null 2>&1 && break
                sleep 1
            done
        elif command -v colima >/dev/null 2>&1; then
            colima start >/dev/null 2>&1 || true
        fi
    fi

    if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
        docker compose up -d postgres
        for _ in $(seq 1 20); do
            if port_is_open 127.0.0.1 5432 || port_is_open localhost 5432; then
                PG_READY=1
                break
            fi
            sleep 1
        done
    fi
fi

if [ "$PG_READY" -eq 1 ]; then
    if [ "$CHECK_ONLY" -eq 0 ]; then
        echo -e "${YELLOW} ➜ Đang đồng bộ Database Migration & nạp dữ liệu mẫu (Seed)...${NC}"
        if [ "$JS_RUNNER" = "bun" ]; then
            (cd apps/api && bun run db:migrate && (bun run db:seed || true)) || \
                echo -e "${YELLOW} ⚠ Không thể chạy migration tự động, vui lòng kiểm tra PostgreSQL.${NC}"
        else
            (cd apps/api && npm run db:migrate:node && (npm run db:seed:node || true)) || \
                echo -e "${YELLOW} ⚠ Không thể chạy migration tự động, vui lòng kiểm tra PostgreSQL.${NC}"
        fi
        echo -e "${GREEN} ✔ Cơ sở dữ liệu đã sẵn sàng!${NC}"
    fi
else
    echo -e "${YELLOW} ⚠ CẢNH BÁO: Chưa mở được cổng 5432. Bỏ qua bước Migration/Seed.${NC}"
fi

# ------------------------------------------------------------------------
# [Step 4/6 - 75%] Kiểm tra & tự cài đặt AI Detector (Python + YOLOv5)
# ------------------------------------------------------------------------
echo -e "\n${BLUE}[Step 4/6 - 75%] Kiểm tra & chuẩn bị AI License Plate Detector...${NC}"
DETECTOR_RUN_CMD=""
if [ "$ENABLE_DETECTOR" -eq 1 ]; then
    PY_BIN=""
    for cand in python3 python; do
        if command -v "$cand" >/dev/null 2>&1; then
            if "$cand" -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)" >/dev/null 2>&1; then
                PY_BIN="$cand"
                break
            fi
        fi
    done

    if [ -z "$PY_BIN" ]; then
        install_pkg "python3 python3-venv python3-pip" "python@3.12" || true
        for cand in python3 python; do
            if command -v "$cand" >/dev/null 2>&1; then
                PY_BIN="$cand"
                break
            fi
        done
    fi

    if [ -n "$PY_BIN" ]; then
        echo -e "${GREEN} ✔ Python sẵn sàng: ${PY_BIN}${NC}"
        if [ ! -f "apps/license-plate-detector/yolov5/hubconf.py" ]; then
            echo -e "${YELLOW} ➜ Đang tải mã nguồn YOLOv5...${NC}"
            if command -v git >/dev/null 2>&1; then
                git clone --depth 1 --progress https://github.com/ultralytics/yolov5.git "apps/license-plate-detector/yolov5" || true
            elif command -v curl >/dev/null 2>&1; then
                curl -fL "https://github.com/ultralytics/yolov5/archive/refs/heads/master.zip" -o "/tmp/yolov5_master.zip" && \
                    "$PY_BIN" -m zipfile -e "/tmp/yolov5_master.zip" "apps/license-plate-detector/" && \
                    mv "apps/license-plate-detector/yolov5-master" "apps/license-plate-detector/yolov5" && \
                    rm -f "/tmp/yolov5_master.zip" || true
            fi
        else
            echo -e "${GREEN} ✔ Mã nguồn YOLOv5 đã sẵn sàng.${NC}"
        fi

        VENV_DIR="apps/license-plate-detector/.venv"
        VENV_PY="${VENV_DIR}/bin/python"
        if [ ! -x "$VENV_PY" ]; then
            echo -e "${YELLOW} ➜ Đang tạo môi trường ảo Python (.venv)...${NC}"
            "$PY_BIN" -m venv "$VENV_DIR" || true
        fi

        TARGET_PY="$PY_BIN"
        if [ -x "$VENV_PY" ]; then
            TARGET_PY="$VENV_PY"
        fi

        if ! "$TARGET_PY" -c "import cv2, torch, torchvision, PIL, numpy, scipy, yaml, pandas, requests, tqdm" >/dev/null 2>&1; then
            echo -e "${YELLOW} ➜ Đang cài đặt thư viện AI từ requirements.txt (hiển thị tiến trình)...${NC}"
            if command -v uv >/dev/null 2>&1; then
                uv pip install --python "$TARGET_PY" -r "apps/license-plate-detector/requirements.txt" || true
            else
                "$TARGET_PY" -m pip install --upgrade pip || true
                "$TARGET_PY" -m pip install -r "apps/license-plate-detector/requirements.txt" || true
            fi
        fi

        if "$TARGET_PY" -c "import cv2, torch, torchvision, PIL, numpy, scipy, yaml, pandas" >/dev/null 2>&1; then
            if [ -x "$VENV_PY" ]; then
                DETECTOR_RUN_CMD="./.venv/bin/python -u server.py"
            else
                DETECTOR_RUN_CMD="${PY_BIN} -u server.py"
            fi
            echo -e "${GREEN} ✔ AI Detector (PyTorch, OpenCV, YOLOv5) đã sẵn sàng!${NC}"
        else
            echo -e "${YELLOW} ⚠ Thư viện AI chưa đầy đủ; AI Detector sẽ tạm thời không bật.${NC}"
        fi
    else
        echo -e "${YELLOW} ⚠ Không tìm thấy Python 3.10+. AI Detector tạm thời không bật.${NC}"
    fi
else
    echo -e "${YELLOW} ➜ Bỏ qua AI Detector (--no-detector).${NC}"
fi

# ------------------------------------------------------------------------
# [Step 5/6 - 90%] Phát hiện LAN IPv4 thực tế cho ESP32 / Camera
# ------------------------------------------------------------------------
echo -e "\n${BLUE}[Step 5/6 - 90%] Phát hiện địa chỉ IP mạng LAN...${NC}"
LAN_IP="127.0.0.1"
if [ "$OS_NAME" = "Darwin" ]; then
    for iface in en0 en1; do
        cand="$(ipconfig getifaddr "$iface" 2>/dev/null || true)"
        if [ -n "$cand" ]; then
            LAN_IP="$cand"
            break
        fi
    done
elif command -v ip >/dev/null 2>&1; then
    LAN_IP="$(ip route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") {print $(i+1); exit}}' || true)"
fi
if [ -z "$LAN_IP" ] && command -v hostname >/dev/null 2>&1; then
    LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || echo "127.0.0.1")"
fi
LAN_IP="${LAN_IP:-127.0.0.1}"
echo -e "${GREEN} ✔ IP LAN máy chủ: ${LAN_IP}${NC}"

if [ "$CHECK_ONLY" -eq 1 ]; then
    echo -e "\n${GREEN}[CHECK COMPLETE - 100%] Môi trường đã được kiểm tra thành công.${NC}"
    exit 0
fi

# ------------------------------------------------------------------------
# [Step 6/6 - 100%] Khởi chạy toàn bộ dịch vụ
# ------------------------------------------------------------------------
echo -e "\n${BLUE}[Step 6/6 - 100%] Đang khởi chạy toàn bộ dịch vụ PBL4...${NC}"

echo -e "${GREEN} 🚀 [1/3] Khởi động Backend API (:3000) & MQTT Broker (:1883)...${NC}"
if [ "$JS_RUNNER" = "bun" ]; then
    (cd apps/api && bun run dev) &
else
    (cd apps/api && npm run dev:node) &
fi
PIDS+=($!)

if [ -n "$DETECTOR_RUN_CMD" ]; then
    echo -e "${GREEN} 🚀 [2/3] Khởi động AI Detector Server (:8000)...${NC}"
    (
        cd apps/license-plate-detector
        $DETECTOR_RUN_CMD
    ) &
    PIDS+=($!)
fi

echo -e "${GREEN} 🚀 [3/3] Khởi động Web Frontend (:5173)...${NC}"
(cd apps/web && $JS_RUNNER run dev) &
PIDS+=($!)

echo -e "${YELLOW} ➜ Đang đợi các cổng 3000 và 5173 sẵn sàng...${NC}"
for _ in $(seq 1 20); do
    if (port_is_open 127.0.0.1 5173 || port_is_open localhost 5173) && \
       (port_is_open 127.0.0.1 3000 || port_is_open localhost 3000); then
        break
    fi
    sleep 1
done

if [ "$OS_NAME" = "Darwin" ]; then
    open "http://localhost:5173" >/dev/null 2>&1 || true
elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "http://localhost:5173" >/dev/null 2>&1 || true
fi

echo -e "\n${BLUE}=======================================================================${NC}"
echo -e "${GREEN} TẤT CẢ DỊCH VỤ ĐÃ SẴN SÀNG (100%)!${NC}"
echo -e " - Web Frontend (Local):  ${CYAN}http://localhost:5173${NC}"
echo -e " - Web Frontend (LAN):    ${CYAN}http://${LAN_IP}:5173${NC}"
echo -e " - Backend API:           ${CYAN}http://localhost:3000${NC}"
echo -e " - MQTT Broker (ESP32):   ${CYAN}${LAN_IP}:1883${NC} (điền vào MQTT_SERVER ESP32)"
if [ -n "$DETECTOR_RUN_CMD" ]; then
    echo -e " - AI Detector API:       ${CYAN}http://localhost:8000${NC}"
fi
echo -e " - Tài khoản demo:"
echo -e "     * Admin:      ${CYAN}admin / admin12345678${NC} (hoặc ${CYAN}sus / hehe${NC})"
echo -e "     * Nhân viên:  ${CYAN}operator / operator123456${NC}"
echo -e "     * Khách hàng: ${CYAN}customer / customer123456${NC}"
echo -e "${BLUE}=======================================================================${NC}"
echo -e "${YELLOW}Nhấn Ctrl+C dưới đây để TẮT TOÀN BỘ hệ thống...${NC}\n"

wait

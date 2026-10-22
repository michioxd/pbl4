@echo off
chcp 65001 >nul
echo ====================================================
echo    Khởi động Trọn gói Hệ thống Bãi đỗ xe AI (MQTT)
echo ====================================================

:: 1. Kiểm tra Bun / NPM
set "JS_CMD=bun"
where bun >nul 2>nul
if %errorlevel% neq 0 (
    where npm >nul 2>nul
    if %errorlevel% neq 0 (
        echo [LỖI] Cần cài đặt bun hoặc node/npm để chạy!
        pause
        exit /b 1
    ) else (
        set "JS_CMD=npm"
    )
)
echo [1/4] Runtime: %JS_CMD%

:: 2. Tạo .env nếu chưa có
if not exist "apps\api\.env" (
    echo [2/4] Đang tạo apps\api\.env từ .env.example...
    copy "apps\api\.env.example" "apps\api\.env" >nul
)

:: 3. Tự động bật PostgreSQL và nạp dữ liệu
where docker >nul 2>nul
if %errorlevel% equ 0 (
    echo ➜ Khởi chạy container PostgreSQL qua Docker Compose...
    docker compose up -d postgres >nul 2>nul
    timeout /t 2 >nul
)
cd apps\api && %JS_CMD% run db:migrate >nul 2>nul && %JS_CMD% run db:seed >nul 2>nul && cd ..\..

:: 4. Khởi chạy Backend + MQTT Broker, AI Detector và Web Frontend
echo [3/4] Đang mở Backend API (:3000) va MQTT Broker (:1883)...
start "PBL4 - Backend API & MQTT" cmd /k "cd apps\api && %JS_CMD% run dev"

timeout /t 1 >nul

echo [4/4] Đang mở AI License Plate Detector (cổng 8000)...
if exist "apps\license-plate-detector\.venv\Scripts\python.exe" (
    start "PBL4 - AI Detector" cmd /k "cd apps\license-plate-detector && .venv\Scripts\python.exe server.py"
) else (
    start "PBL4 - AI Detector" cmd /k "cd apps\license-plate-detector && python server.py"
)

timeout /t 1 >nul

echo Đang mở Web Frontend (cổng 5173)...
start "PBL4 - Web Frontend" cmd /k "cd apps\web && %JS_CMD% run dev"

timeout /t 2 >nul
start http://localhost:5173

echo.
echo ====================================================
echo  TẤT CẢ DỊCH VỤ ĐÃ KHỞY CHẠY VÀ SẴN SÀNG!
echo  - Web Frontend:     http://localhost:5173
echo  - Backend API:      http://localhost:3000
echo  - MQTT Broker:      Port 1883 (Xem IP LAN tren giao dien Web)
echo  - AI Detector API:  http://localhost:8000 (🟢 Luôn Bật)
echo  - Tài khoản:        sus / hehe
echo ====================================================
echo Nhấn một phím bất kỳ dưới đây để TẮT TOÀN BỘ hệ thống...
pause >nul

docker compose stop postgres >nul 2>nul
taskkill /fi "windowtitle eq PBL4 - Backend API*" /f >nul 2>nul
taskkill /fi "windowtitle eq PBL4 - Web Frontend*" /f >nul 2>nul
taskkill /fi "windowtitle eq PBL4 - AI Detector*" /f >nul 2>nul
echo Đã tắt toàn bộ dịch vụ!

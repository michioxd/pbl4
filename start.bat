@echo off
setlocal
chcp 65001 >nul
title PBL4 - Smart Parking System Launcher

echo ====================================================
echo    Khoi dong Tron goi He thong Bai do xe AI (MQTT)
echo ====================================================
echo.

cd /d "%~dp0"

REM Don dep cac tien trinh cu neu con chay chiem cong 3000, 8000, 5173
taskkill /fi "windowtitle eq PBL4 -*" /t /f >nul 2>nul
for /f "tokens=5" %%a in ('netstat -aon ^| findstr "LISTENING" ^| findstr /R ":3000 :8000 :5173"') do (
    if not "%%a"=="0" taskkill /F /T /PID %%a >nul 2>nul
)

REM 1. Kiem tra moi truong JavaScript Runtime (Bun hoac Node.js)
echo [1/5] Kiem tra moi truong JavaScript [Bun / Node]...
where bun >nul 2>nul
if %errorlevel% equ 0 goto :runtime_bun

where node >nul 2>nul
if %errorlevel% equ 0 goto :runtime_node

echo [LOI] Khong tim thay Bun hoac Node.js tren may tinh!
echo Vui long cai dat mot trong hai:
echo   - Node.js [khuyen dung]: https://nodejs.org/
echo   - Hoac Bun: https://bun.sh/
echo Sau khi cai dat xong, hay mo lai file start.bat.
echo.
pause
exit /b 1

:runtime_bun
set "JS_CMD=bun"
set "API_DEV_CMD=bun run dev"
echo  [*] Da tim thay Bun runtime.
goto :runtime_ready

:runtime_node
set "JS_CMD=npm"
set "API_DEV_CMD=node --watch src/index.ts"
echo  [*] Da tim thay Node.js va npm [chay Backend bang Node.js].
goto :runtime_ready

:runtime_ready

REM 2. Tu dong kiem tra va cai dat dependencies (node_modules)
echo.
echo [2/5] Kiem tra thu vien du an [node_modules]...
if not exist "apps\api\.env" (
    echo  [*] Dang tao apps\api\.env tu .env.example...
    copy "apps\api\.env.example" "apps\api\.env" >nul
)

if exist "apps\api\node_modules" goto :api_modules_ok
echo  [*] Thu vien Backend [apps\api] chua duoc cai dat. Dang tu dong cai dat...
cd apps\api
if "%JS_CMD%"=="bun" call bun install
if "%JS_CMD%"=="npm" call npm install
cd /d "%~dp0"
echo  [OK] Cai dat thu vien Backend hoan tat!
:api_modules_ok
echo  [OK] Thu vien Backend [apps\api] da san sang.

if exist "apps\web\node_modules" goto :web_modules_ok
echo  [*] Thu vien Frontend [apps\web] chua duoc cai dat. Dang tu dong cai dat...
cd apps\web
if "%JS_CMD%"=="bun" call bun install
if "%JS_CMD%"=="npm" call npm install
cd /d "%~dp0"
echo  [OK] Cai dat thu vien Frontend hoan tat!
:web_modules_ok
echo  [OK] Thu vien Frontend [apps\web] da san sang.

REM 3. Kiem tra va khoi dong PostgreSQL Database
echo.
echo [3/5] Kiem tra ket noi PostgreSQL Database [port 5432]...
set "PG_READY=0"
netstat -ano | findstr "LISTENING" | findstr ":5432 " >nul 2>nul
if %errorlevel% equ 0 (
    set "PG_READY=1"
    echo  [OK] Cong 5432 da mo [LISTENING], PostgreSQL dang chay san.
    goto :pg_check_done
)

echo  [*] Cong 5432 chua mo. Dang kiem tra Docker de khoi dong PostgreSQL...
call :start_docker_postgres

:pg_check_done
if "%PG_READY%"=="1" goto :pg_sync
echo  [CANH BAO] Chua ket noi duoc cong 5432. Bo qua buoc dong bo DB.
echo    Hay dam bao Docker Desktop hoac PostgreSQL cuc bo dang chay tren cong 5432.
goto :detector_check

:pg_sync
echo  [*] Dang dong bo Database Migration va nap du lieu mau [Seed]...
cd apps\api
if "%JS_CMD%"=="bun" (
    call bun run db:migrate
    call bun run db:seed >nul 2>nul
) else (
    call node src/db/migrate.ts
    call node src/db/seed.ts >nul 2>nul
)
cd /d "%~dp0"
echo  [OK] Co so du lieu da san sang!

:detector_check
REM 4. Kiem tra va chuan bi AI License Plate Detector (Python)
echo.
echo [4/5] Kiem tra dich vu AI Detector [Python]...
set YOLOv5_AUTOINSTALL=false
set ULTRALYTICS_AUTOINSTALL=0
set "PY_CMD="
where python >nul 2>nul
if %errorlevel% equ 0 set "PY_CMD=python"
if not defined PY_CMD (
    where py >nul 2>nul
    if %errorlevel% equ 0 set "PY_CMD=py"
)

if defined PY_CMD goto :python_found
echo  [CANH BAO] May tinh chua cai Python. AI License Plate Detector se tam thoi khong chay.
echo    Ban co the cai dat Python 3.10+ tu: https://www.python.org/downloads/
set "DETECTOR_CMD="
goto :services_start

:python_found
if exist "apps\license-plate-detector\yolov5\hubconf.py" goto :yolo_ok
where git >nul 2>nul
if %errorlevel% equ 0 (
    echo  [*] Dang tai ma nguon YOLOv5 cho AI Detector...
    git clone --depth 1 https://github.com/ultralytics/yolov5.git "apps\license-plate-detector\yolov5" >nul 2>nul
)
:yolo_ok

%PY_CMD% -c "import cv2, torch, ultralytics" >nul 2>nul
if %errorlevel% equ 0 (
    echo  [*] Moi truong Python he thong da san sang [PyTorch, OpenCV, Ultralytics].
    set "DETECTOR_CMD=%PY_CMD% -u server.py"
    goto :detector_ready
)

if not exist "apps\license-plate-detector\.venv\Scripts\python.exe" (
    echo  [*] Dang tao moi truong ao Python .venv cho AI Detector...
    call %PY_CMD% -m venv "apps\license-plate-detector\.venv"
)

"apps\license-plate-detector\.venv\Scripts\python.exe" -c "import cv2, torch, ultralytics" >nul 2>nul
if %errorlevel% neq 0 (
    echo  [*] Dang cai dat thu vien AI tu requirements.txt [lan dau mat 1-2 phut]...
    call "apps\license-plate-detector\.venv\Scripts\pip.exe" install -r "apps\license-plate-detector\requirements.txt"
)

set "DETECTOR_CMD=.venv\Scripts\python.exe -u server.py"

:detector_ready
echo  [OK] AI Detector da san sang.

:services_start
REM 5. Khoi chay toan bo he thong
echo.
echo [5/5] Dang khoi chay cac dich vu...

REM A. Backend API & MQTT
echo  [*] Mo Backend API [:3000] va MQTT Broker [:1883]...
start "PBL4 - Backend API" cmd /k "cd /d "%~dp0apps\api" && %API_DEV_CMD%"

REM B. AI Detector
if defined DETECTOR_CMD (
    echo  [*] Mo AI License Plate Detector [:8000]...
    start "PBL4 - AI Detector" cmd /k "cd /d "%~dp0apps\license-plate-detector" && %DETECTOR_CMD%"
)

REM C. Web Frontend
echo  [*] Mo Web Frontend [:5173]...
start "PBL4 - Web Frontend" cmd /k "cd /d "%~dp0apps\web" && %JS_CMD% run dev"

REM D. Doi cac cong 3000 va 5173 san sang truoc khi mo trinh duyet
echo  [*] Dang doi cac dich vu khoi dong hoan tat...
for /L %%i in (1,1,10) do (
    netstat -ano | findstr "LISTENING" | findstr ":3000 " >nul 2>nul
    if not errorlevel 1 (
        netstat -ano | findstr "LISTENING" | findstr ":5173 " >nul 2>nul
        if not errorlevel 1 goto :open_browser
    )
    timeout /t 1 >nul
)

:open_browser
start http://localhost:5173

echo.
echo ====================================================
echo  TAT CA DICH VU DA DUOC KHOI CHAY!
echo  - Web Frontend:     http://localhost:5173
echo  - Backend API:      http://localhost:3000
echo  - MQTT Broker:      Port 1883
if defined DETECTOR_CMD (
echo  - AI Detector API:  http://localhost:8000
)
echo  - Tai khoan demo:   sus / hehe [hoac operator / operator123456]
echo ====================================================
echo.
echo Nhan mot phim bat ky duoi day de TAT TOAN BO he thong...
pause >nul

echo Dang dung cac tien trinh...
taskkill /fi "windowtitle eq PBL4 -*" /t /f >nul 2>nul
for /f "tokens=5" %%a in ('netstat -aon ^| findstr "LISTENING" ^| findstr /R ":3000 :8000 :5173"') do (
    if not "%%a"=="0" taskkill /F /T /PID %%a >nul 2>nul
)
echo Da tat toan bo dich vu!
exit /b 0

REM ---------------- Subroutines ----------------
:start_docker_postgres
where docker >nul 2>nul
if %errorlevel% neq 0 exit /b 0

docker info >nul 2>nul
if %errorlevel% neq 0 (
    if exist "C:\Program Files\Docker\Docker\Docker Desktop.exe" (
        echo  [*] Dang bat Docker Desktop...
        start "" "C:\Program Files\Docker\Docker\Docker Desktop.exe"
        echo  [*] Vui long doi Docker Desktop khoi dong [khoang 10-15s]...
        for /L %%d in (1,1,20) do (
            docker info >nul 2>nul
            if not errorlevel 1 goto :docker_ready
            timeout /t 1 >nul
        )
    )
)

:docker_ready
docker info >nul 2>nul
if %errorlevel% neq 0 exit /b 0

echo  [*] Khoi chay container PostgreSQL qua Docker Compose...
docker compose up -d postgres >nul 2>nul

for /L %%i in (1,1,15) do (
    netstat -ano | findstr "LISTENING" | findstr ":5432 " >nul 2>nul
    if not errorlevel 1 (
        set "PG_READY=1"
        exit /b 0
    )
    timeout /t 1 >nul
)
exit /b 0

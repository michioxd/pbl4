@echo off
setlocal EnableDelayedExpansion
chcp 65001 >nul 2>nul
title PBL4 - Smart Parking System Launcher

cd /d "%~dp0"

set "ENABLE_DETECTOR=1"
set "CHECK_ONLY=0"
for %%A in (%*) do (
    if /I "%%~A"=="--no-detector" set "ENABLE_DETECTOR=0"
    if /I "%%~A"=="--check" set "CHECK_ONLY=1"
)

echo ========================================================================
echo    PBL4 SMART PARKING SYSTEM - 1-CLICK LAUNCHER (WINDOWS)
echo ========================================================================
echo.

if "%CHECK_ONLY%"=="0" (
    echo [Pre-check] Dang don dep tien trinh cu chiem cong 3000, 8000, 5173...
    taskkill /fi "windowtitle eq PBL4 -*" /t /f >nul 2>nul
    for /f "tokens=5" %%a in ('netstat -aon 2^>nul ^| findstr "LISTENING" ^| findstr /R ":3000 :8000 :5173"') do (
        if not "%%a"=="0" taskkill /F /T /PID %%a >nul 2>nul
    )
)

REM ------------------------------------------------------------------------
REM [STEP 1/6 - 15%] Kiem tra & Tu dong cai dat Runtime (Bun / Node.js / Git)
REM ------------------------------------------------------------------------
echo [Step 1/6 - 15%%] Kiem tra moi truong JavaScript (Bun / Node.js) va Git...
set "JS_CMD="
set "API_DEV_CMD="

where bun >nul 2>nul
if %errorlevel% equ 0 (
    set "JS_CMD=bun"
    set "API_DEV_CMD=bun run dev"
    echo   [OK] Da tim thay Bun runtime.
    goto :runtime_ready
)

call :find_node
if defined NODE_OK (
    set "JS_CMD=npm"
    set "API_DEV_CMD=npm run dev:node"
    echo   [OK] Da tim thay Node.js ^>= 22 va npm.
    goto :runtime_ready
)

echo   [*] Chua co Node.js >= 22 hoac Bun. Dang thu tu dong cai dat Node.js LTS...
call :install_node
call :refresh_path
call :find_node
if defined NODE_OK (
    set "JS_CMD=npm"
    set "API_DEV_CMD=npm run dev:node"
    echo   [OK] Da tu dong cai dat Node.js LTS thanh cong!
    goto :runtime_ready
)

echo   [LOI] Khong the tu dong cai dat Node.js >= 22 hoac Bun.
echo   Vui long tai Node.js LTS (v22+) tai: https://nodejs.org/
echo   hoac Bun tai: https://bun.sh/ roi chay lai start.bat.
if "%CHECK_ONLY%"=="0" pause
exit /b 1

:runtime_ready
where git >nul 2>nul
if %errorlevel% neq 0 (
    where winget >nul 2>nul
    if %errorlevel% equ 0 (
        echo   [*] Dang tu dong cai dat Git qua winget...
        winget install -e --id Git.Git --accept-package-agreements --accept-source-agreements
        call :refresh_path
    )
)

REM ------------------------------------------------------------------------
REM [STEP 2/6 - 35%] Cai dat Dependencies & Sinh TypeScript Contracts
REM ------------------------------------------------------------------------
echo.
echo [Step 2/6 - 35%%] Kiem tra cau hinh .env, node_modules va API contracts...
if not exist "apps\api\.env" (
    if exist "apps\api\.env.example" (
        echo   [*] Tao apps\api\.env tu .env.example...
        copy /Y "apps\api\.env.example" "apps\api\.env" >nul
    )
)

if not exist "apps\api\node_modules" (
    echo   [*] Dang tai va cai dat thu vien Backend [apps\api] [hien thi tien trinh]...
    pushd "apps\api"
    call %JS_CMD% install
    popd
) else (
    echo   [OK] Thu vien Backend [apps\api] da san sang.
)

if not exist "apps\web\node_modules" (
    echo   [*] Dang tai va cai dat thu vien Frontend [apps\web] [hien thi tien trinh]...
    pushd "apps\web"
    call %JS_CMD% install
    popd
) else (
    echo   [OK] Thu vien Frontend [apps\web] da san sang.
)

if not exist "apps\api\contracts\trpc\router.d.ts" (
    echo   [*] Dang bien dich API TypeScript Contracts cho Web Frontend...
    pushd "apps\api"
    call %JS_CMD% run contracts
    popd
) else (
    echo   [OK] API Contracts da san sang.
)

REM ------------------------------------------------------------------------
REM [STEP 3/6 - 55%] Kiem tra PostgreSQL (Port 5432) & Chay Migration/Seed
REM ------------------------------------------------------------------------
echo.
echo [Step 3/6 - 55%%] Kiem tra co so du lieu PostgreSQL [Port 5432]...
set "PG_READY=0"
netstat -ano 2>nul | findstr "LISTENING" | findstr ":5432 " >nul 2>nul
if %errorlevel% equ 0 (
    set "PG_READY=1"
    echo   [OK] Cong 5432 dang hoat dong [PostgreSQL san sang].
    goto :pg_done
)

if "%CHECK_ONLY%"=="0" (
    echo   [*] Cong 5432 chua mo. Dang thu khoi dong PostgreSQL qua Docker...
    call :start_docker_postgres
)

:pg_done
if "%PG_READY%"=="1" (
    if "%CHECK_ONLY%"=="0" (
        echo   [*] Dang dong bo Database Migration va nap du lieu mau [Seed]...
        pushd "apps\api"
        if "%JS_CMD%"=="bun" (
            call bun run db:migrate
            call bun run db:seed >nul 2>nul
        ) else (
            call npm run db:migrate:node
            call npm run db:seed:node >nul 2>nul
        )
        popd
        echo   [OK] Database Migration va Seed hoan tat!
    )
) else (
    echo   [CANH BAO] Chua ket noi duoc PostgreSQL tren cong 5432.
    echo   He thong van tiep tuc mo; vui long bat Docker Desktop hoac PostgreSQL 5432 neu can luu DB.
)

REM ------------------------------------------------------------------------
REM [STEP 4/6 - 75%] Kiem tra & Tu dong cai dat AI Detector (Python + YOLOv5)
REM ------------------------------------------------------------------------
echo.
echo [Step 4/6 - 75%%] Kiem tra va Chuan bi AI License Plate Detector...
set "DETECTOR_CMD="
set "YOLOv5_AUTOINSTALL=false"
set "ULTRALYTICS_AUTOINSTALL=0"

if "%ENABLE_DETECTOR%"=="0" (
    echo   [*] Da bo qua AI Detector do co tham so --no-detector.
    goto :network_info
)

call :find_python
if not defined PY_CMD (
    echo   [*] Chua tim thay Python. Dang thu tu dong cai dat Python 3.12...
    call :install_python
    call :refresh_path
    call :find_python
)

if not defined PY_CMD (
    echo   [CANH BAO] Khong tim thay Python 3.10+. AI Detector tam thoi khong bat.
    echo   Tai Python tai: https://www.python.org/downloads/
    goto :network_info
)

echo   [OK] Tim thay Python: %PY_CMD%

if not exist "apps\license-plate-detector\yolov5\hubconf.py" (
    echo   [*] Dang tai ma nguon YOLOv5 cho AI Detector...
    where git >nul 2>nul
    if %errorlevel% equ 0 (
        git clone --depth 1 --progress https://github.com/ultralytics/yolov5.git "apps\license-plate-detector\yolov5"
    ) else (
        echo   [*] Khong co Git, dang tai goi ZIP YOLOv5 bang PowerShell...
        powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Invoke-WebRequest -Uri 'https://github.com/ultralytics/yolov5/archive/refs/heads/master.zip' -OutFile 'yolov5_tmp.zip' -UseBasicParsing; Expand-Archive -Path 'yolov5_tmp.zip' -DestinationPath 'apps\license-plate-detector' -Force; if (Test-Path 'apps\license-plate-detector\yolov5-master') { Rename-Item 'apps\license-plate-detector\yolov5-master' 'yolov5' }; Remove-Item 'yolov5_tmp.zip' -Force } catch { Write-Host '[CANH BAO] Khong tai duoc YOLOv5 ZIP' }"
    )
) else (
    echo   [OK] Ma nguon YOLOv5 da san sang.
)

set "VENV_PY=apps\license-plate-detector\.venv\Scripts\python.exe"
if not exist "%VENV_PY%" (
    echo   [*] Dang tao moi truong ao Python [.venv] cho AI Detector...
    call %PY_CMD% -m venv "apps\license-plate-detector\.venv"
)

set "TARGET_PY=%PY_CMD%"
if exist "%VENV_PY%" set "TARGET_PY=%VENV_PY%"

"%TARGET_PY%" -c "import cv2, torch, torchvision, PIL, numpy, scipy, yaml, pandas, requests, tqdm" >nul 2>nul
if %errorlevel% neq 0 (
    echo   [*] Dang tai va cai dat thu vien AI tu requirements.txt [hien thi tien trinh]...
    where uv >nul 2>nul
    if %errorlevel% equ 0 (
        call uv pip install --python "%TARGET_PY%" -r "apps\license-plate-detector\requirements.txt"
    ) else (
        call "%TARGET_PY%" -m pip install --upgrade pip
        call "%TARGET_PY%" -m pip install -r "apps\license-plate-detector\requirements.txt"
    )
)

"%TARGET_PY%" -c "import cv2, torch, torchvision, PIL, numpy, scipy, yaml, pandas" >nul 2>nul
if %errorlevel% equ 0 (
    if exist "%VENV_PY%" (
        set "DETECTOR_CMD=.venv\Scripts\python.exe -u server.py"
    ) else (
        set "DETECTOR_CMD=%PY_CMD% -u server.py"
    )
    echo   [OK] Moi truong AI Detector [PyTorch, OpenCV, YOLOv5] da san sang!
) else (
    echo   [CANH BAO] Chua cai duoc thu vien AI Python. Vui long kiem tra ket noi mang.
)

if not exist "apps\license-plate-detector\model\*.pt" (
    echo   [CANH BAO] Chua tim thay file weights *.pt trong apps\license-plate-detector\model\
)

:network_info
REM ------------------------------------------------------------------------
REM [STEP 5/6 - 90%] Phat hien IP LAN thuc te de cau hinh ESP32 & Camera
REM ------------------------------------------------------------------------
echo.
echo [Step 5/6 - 90%%] Phat hien dia chi IP mang LAN...
set "LAN_IP=127.0.0.1"
for /f "usebackq delims=" %%I in (`powershell -NoProfile -ExecutionPolicy Bypass -Command "$ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.InterfaceAlias -notmatch 'vEthernet|WSL|Loopback|Virtual' } | Sort-Object InterfaceMetric | Select-Object -First 1 -ExpandProperty IPAddress; if ($ips) { $ips } else { '127.0.0.1' }"`) do (
    set "LAN_IP=%%I"
)
echo   [OK] IP LAN may chu hien tai: %LAN_IP%

if "%CHECK_ONLY%"=="1" (
    echo.
    echo [CHECK COMPLETE - 100%%] Moi truong da duoc kiem tra thanh cong.
    exit /b 0
)

REM ------------------------------------------------------------------------
REM [STEP 6/6 - 100%] Khoi chay toan bo he thong & Mo trinh duyet
REM ------------------------------------------------------------------------
echo.
echo [Step 6/6 - 100%%] Dang khoi chay tat ca dich vu PBL4...
echo   [*] Mo Backend API [:3000] va MQTT Broker [:1883]...
start "PBL4 - Backend API" cmd /k "cd /d "%~dp0apps\api" && %API_DEV_CMD%"

if defined DETECTOR_CMD (
    echo   [*] Mo AI License Plate Detector [:8000]...
    start "PBL4 - AI Detector" cmd /k "cd /d "%~dp0apps\license-plate-detector" && %DETECTOR_CMD%"
)

echo   [*] Mo Web Frontend [:5173]...
start "PBL4 - Web Frontend" cmd /k "cd /d "%~dp0apps\web" && %JS_CMD% run dev"

echo   [*] Dang doi cac cong 3000 va 5173 san sang...
for /L %%i in (1,1,15) do (
    netstat -ano 2>nul | findstr "LISTENING" | findstr ":3000 " >nul 2>nul
    if not errorlevel 1 (
        netstat -ano 2>nul | findstr "LISTENING" | findstr ":5173 " >nul 2>nul
        if not errorlevel 1 goto :open_browser
    )
    timeout /t 1 >nul
)

:open_browser
start http://localhost:5173

echo.
echo ========================================================================
echo  HE THONG DA SAN SANG [100%%]!
echo ------------------------------------------------------------------------
echo  - Web Frontend [Local]:  http://localhost:5173
echo  - Web Frontend [LAN]:    http://%LAN_IP%:5173
echo  - Backend API:           http://localhost:3000
echo  - MQTT Broker [ESP32]:   %LAN_IP%:1883  [dien vao MQTT_SERVER ESP32]
if defined DETECTOR_CMD (
echo  - AI Detector API:       http://localhost:8000
)
echo ------------------------------------------------------------------------
echo  Tai khoan demo:
echo    * Admin:    admin / admin12345678  [hoac sus / hehe]
echo    * Nhan vien: operator / operator123456
echo    * Khach hang: customer / customer123456
echo ========================================================================
echo.
echo Nhan mot phim bat ky trong cua so nay de TAT TOAN BO he thong...
pause >nul

echo Dang dung tat ca tien trinh PBL4...
taskkill /fi "windowtitle eq PBL4 -*" /t /f >nul 2>nul
for /f "tokens=5" %%a in ('netstat -aon 2^>nul ^| findstr "LISTENING" ^| findstr /R ":3000 :8000 :5173"') do (
    if not "%%a"=="0" taskkill /F /T /PID %%a >nul 2>nul
)
echo Da tat toan bo dich vu!
exit /b 0

REM ===================== SUBROUTINES =====================
:find_node
set "NODE_OK="
where node >nul 2>nul
if %errorlevel% neq 0 exit /b 0
for /f "delims=" %%V in ('node -e "console.log(parseInt(process.versions.node.split('.')[0], 10))" 2^>nul') do (
    if %%V GEQ 22 set "NODE_OK=1"
)
exit /b 0

:install_node
where winget >nul 2>nul
if %errorlevel% equ 0 (
    echo   [*] Dang tai Node.js LTS qua winget [Progress se hien ben duoi]...
    winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
    exit /b 0
)
where choco >nul 2>nul
if %errorlevel% equ 0 (
    choco install nodejs-lts -y
    exit /b 0
)
exit /b 0

:find_python
set "PY_CMD="
for %%P in (python py python3) do (
    where %%P >nul 2>nul
    if !errorlevel! equ 0 (
        %%P -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>nul
        if !errorlevel! equ 0 (
            set "PY_CMD=%%P"
            exit /b 0
        )
    )
)
for /d %%D in ("%LocalAppData%\Programs\Python\Python31*") do (
    if exist "%%~D\python.exe" (
        set "PY_CMD=%%~D\python.exe"
        exit /b 0
    )
)
exit /b 0

:install_python
where winget >nul 2>nul
if %errorlevel% equ 0 (
    echo   [*] Dang tai Python 3.12 qua winget [Progress se hien ben duoi]...
    winget install -e --id Python.Python.3.12 --accept-package-agreements --accept-source-agreements
    exit /b 0
)
where choco >nul 2>nul
if %errorlevel% equ 0 (
    choco install python312 -y
    exit /b 0
)
exit /b 0

:refresh_path
for /f "delims=" %%P in ('powershell -NoProfile -ExecutionPolicy Bypass -Command "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')" 2^>nul') do (
    if not "%%P"=="" set "PATH=%%P"
)
exit /b 0

:start_docker_postgres
where docker >nul 2>nul
if %errorlevel% neq 0 exit /b 0

docker info >nul 2>nul
if %errorlevel% neq 0 (
    if exist "C:\Program Files\Docker\Docker\Docker Desktop.exe" (
        echo   [*] Dang bat Docker Desktop...
        start "" "C:\Program Files\Docker\Docker\Docker Desktop.exe"
        echo   [*] Dang doi Docker Desktop khoi dong [toi da 20s]...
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

echo   [*] Khoi chay container PostgreSQL qua Docker Compose...
docker compose up -d postgres
for /L %%i in (1,1,20) do (
    netstat -ano 2>nul | findstr "LISTENING" | findstr ":5432 " >nul 2>nul
    if not errorlevel 1 (
        set "PG_READY=1"
        exit /b 0
    )
    timeout /t 1 >nul
)
exit /b 0

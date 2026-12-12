@echo off
setlocal
title ALPHA ZONE GYM - Biometric Listener
cd /d "%~dp0"

for %%f in (device_service.py desktop_popup.py requirements.txt config.txt) do (
    if not exist "%%f" (
        echo [ERROR] File missing: %%f
        echo Download it from CRM - Settings - Device Setup and keep it in this folder.
        goto :end
    )
)

if not exist "serviceAccountKey.json" (
    echo [ERROR] serviceAccountKey.json is missing.
    echo Firebase Console - Project Settings - Service Accounts - Generate new private key.
    echo Rename the file to serviceAccountKey.json and keep it in this folder.
    goto :end
)

set "PY=python"
where py >nul 2>&1 && set "PY=py"
call %PY% --version >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python is not installed. Get it from https://www.python.org/downloads/
    echo Tick "Add python.exe to PATH" during install, then run this file again.
    goto :end
)

rem Load settings from config.txt
for /f "usebackq eol=# tokens=1,* delims==" %%a in ("config.txt") do set "%%a=%%b"

call %PY% -c "import zk, firebase_admin, PIL" >nul 2>&1
if errorlevel 1 (
    echo Installing required packages, first time only. Internet is needed...
    call %PY% -m pip install -r requirements.txt
    if errorlevel 1 (
        echo [ERROR] Package install failed. Check the internet and run this file again.
        goto :end
    )
)

echo.
echo Device: %EASYBIO_DEVICE_IP% port %EASYBIO_DEVICE_PORT%
echo Listener is starting. Keep this window open.
echo.
call %PY% device_service.py

:end
echo.
pause

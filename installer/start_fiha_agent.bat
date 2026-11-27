@echo off
setlocal
title Fiha Local Windows Desktop Agent

cd /d "%~dp0\.."

where python >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python 3.12+ is required. Download from https://www.python.org/downloads/
    echo Make sure "Add Python to PATH" is checked during installation.
    pause
    exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
    echo [1/3] Creating isolated Python virtual environment...
    python -m venv .venv
)

echo [2/3] Installing / verifying Fiha Desktop Agent dependencies...
".venv\Scripts\python.exe" -m pip install --upgrade pip >nul
".venv\Scripts\python.exe" -m pip install -r installer\requirements.txt

if not exist ".venv\.playwright_ready" (
    echo [3/3] Preparing Playwright Chromium engine...
    ".venv\Scripts\python.exe" -m playwright install chromium
    echo ready > ".venv\.playwright_ready"
)

echo.
echo Starting Fiha Local Desktop Agent on 127.0.0.1:8765...
echo Keep this window open while using Fiha. Press Ctrl+C to stop.
echo.
".venv\Scripts\python.exe" desktop-agent\main.py
pause

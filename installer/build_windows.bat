@echo off
setlocal
title Build Fiha Desktop Agent Windows Executable

cd /d "%~dp0\.."

if not exist ".venv\Scripts\python.exe" (
    python -m venv .venv
)

".venv\Scripts\python.exe" -m pip install -r installer\requirements.txt

echo Packaging FihaDesktopAgent.exe with PyInstaller...
".venv\Scripts\pyinstaller.exe" ^
    --noconfirm ^
    --onefile ^
    --name FihaDesktopAgent ^
    --paths desktop-agent ^
    --add-data "desktop-agent\agent-config.json;." ^
    desktop-agent\main.py

echo.
echo Build complete! Executable created at: dist\FihaDesktopAgent.exe
pause

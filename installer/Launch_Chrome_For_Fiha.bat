@echo off
setlocal
title Launch Google Chrome for Fiha (Existing Session Mode)

set CHROME_EXE="C:\Program Files\Google\Chrome\Application\chrome.exe"
if not exist %CHROME_EXE% (
    set CHROME_EXE="C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
)
if not exist %CHROME_EXE% (
    set CHROME_EXE="%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
)

if not exist %CHROME_EXE% (
    echo [ERROR] Google Chrome executable not found in standard locations.
    pause
    exit /b 1
)

echo Starting Google Chrome with local DevTools bridge on 127.0.0.1:9222...
echo Your existing logged-in Chrome profile will stay intact.
echo (Note: Close existing Chrome windows first if port 9222 does not bind.)
start "" %CHROME_EXE% --remote-debugging-port=9222 --remote-debugging-address=127.0.0.1
exit /b 0

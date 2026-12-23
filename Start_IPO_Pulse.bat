@echo off
title IPO Pulse Server (Keep Open for Mobile Access)
echo ===================================================
echo   IPO Pulse — RHP Summarizer ^& Live GMP Suite
echo   PC Link:     http://127.0.0.1:5001
echo   Mobile Link: http://192.168.103.62:5001 (same Wi-Fi)
echo   Note: Keep this window open (you can close Antigravity!)
echo ===================================================
echo.
cd /d "%~dp0"
if exist "C:\Users\smit1\AppData\Local\Python\bin\python.exe" (
    "C:\Users\smit1\AppData\Local\Python\bin\python.exe" app.py
) else (
    python app.py
)
pause

@echo off
rem Dashy.exe starts it with no black window. If antivirus removed it, the console below does the same job.
if not exist "%~dp0Dashy.exe" goto console
start "" "%~dp0Dashy.exe" %*
exit /b
:console
title Dashy
cd /d "%~dp0agent"
echo Starting Dashy...
echo.
echo If Windows Firewall asks, tick "Private networks" and click Allow access.
echo A browser tab with a QR code will open. Scan it with the Dashy app.
echo Keep this window open while you use the app.
echo.
"%~dp0node.exe" --experimental-strip-types --disable-warning=ExperimentalWarning src\main.ts %*
if /i "%~1"=="--startup" if "%errorlevel%"=="0" exit /b
echo.
echo Dashy stopped. Press any key to close.
pause >nul

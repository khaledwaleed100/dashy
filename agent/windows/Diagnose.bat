@echo off
title Rabtix diagnostics
cd /d "%~dp0agent"
echo Play a song (in Anghami or any player) first, then press a key.
pause >nul
"%~dp0node.exe" --experimental-strip-types --disable-warning=ExperimentalWarning src\diagnose.ts
echo.
echo Press any key to close.
pause >nul

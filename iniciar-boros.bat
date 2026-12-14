@echo off
cd /d "%~dp0"
if "%PORT%"=="" set PORT=3000
start "BOROS servidor" /min cmd /k node server.js
timeout /t 2 /nobreak >nul
start "" http://localhost:%PORT%
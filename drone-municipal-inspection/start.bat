@echo off
setlocal
cd /d "%~dp0"

set "KXZA_NODE=D:\node\node.exe"
set "KXZA_PORT=4173"
set "KXZA_HOST=127.0.0.1"
set "NPM_CONFIG_CACHE=%~dp0.cache\npm"
set "TEMP=%~dp0.cache\temp"
set "TMP=%~dp0.cache\temp"

if not exist "%NPM_CONFIG_CACHE%" mkdir "%NPM_CONFIG_CACHE%"
if not exist "%TEMP%" mkdir "%TEMP%"

if not exist "%KXZA_NODE%" (
  echo [ERROR] Node.js not found at:
  echo %KXZA_NODE%
  echo Please install Node.js on drive D and update start.bat.
  pause
  exit /b 1
)

echo Starting Kongxun Cheng'an frontend and local authentication service...
echo URL: http://%KXZA_HOST%:%KXZA_PORT%
echo All runtime caches are kept on drive D.
echo.

start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Milliseconds 900; Start-Process 'http://%KXZA_HOST%:%KXZA_PORT%'"
"%KXZA_NODE%" server.mjs

endlocal

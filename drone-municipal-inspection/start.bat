@echo off
setlocal
cd /d "%~dp0"

set "NPM_CONFIG_CACHE=%~dp0.cache\npm"
set "TEMP=%~dp0.cache\temp"
set "TMP=%~dp0.cache\temp"

if not exist "%NPM_CONFIG_CACHE%" mkdir "%NPM_CONFIG_CACHE%"
if not exist "%TEMP%" mkdir "%TEMP%"

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-kxza.ps1"
set "KXZA_EXIT_CODE=%ERRORLEVEL%"

if not "%KXZA_EXIT_CODE%"=="0" (
  echo.
  echo Startup failed. Review the error above.
  pause
)

endlocal & exit /b %KXZA_EXIT_CODE%

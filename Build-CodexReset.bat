@echo off
setlocal
cd /d "%~dp0"

set "WINDOWS_POWERSHELL=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not exist "%WINDOWS_POWERSHELL%" (
  echo [ERROR] Windows PowerShell 5.1 was not found.
  pause
  exit /b 1
)

echo Building Codex Reset installer...
"%WINDOWS_POWERSHELL%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\build-windows-installer.ps1"
if errorlevel 1 (
  echo.
  echo [ERROR] Build failed. Review the messages above.
  pause
  exit /b 1
)

echo.
echo [OK] Installer generated:
echo %~dp0dist\CodexReset-Setup.exe
pause
exit /b 0

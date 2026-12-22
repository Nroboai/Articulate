@echo off
setlocal
cd /d "%~dp0desktop" || exit /b 1
if /i "%~1"=="--electron" goto electron
if /i "%~1"=="--browser" goto browser
if exist "src-tauri\target\release\articulate.exe" (
  start "" "src-tauri\target\release\articulate.exe"
  exit /b
)
echo Native build unavailable. Opening the separate Electron library.
:electron
if not exist "node_modules\electron\dist\electron.exe" goto browser
start "" "node_modules\electron\dist\electron.exe" "electron\main.cjs"
exit /b
:browser
call "%~dp0Start-Articulate.cmd"

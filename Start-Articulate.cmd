@echo off
setlocal
cd /d "%~dp0desktop"
if errorlevel 1 exit /b 1
where.exe node.exe >nul 2>nul
if errorlevel 1 (
 echo Node.js 24 or later is required to run Articulate.
 pause
 exit /b 1
)
set "PORT=4317"
echo Articulate runs only on this PC. Keep this window open.
echo Press Ctrl+C here to stop after saving your takes.
node.exe server.cjs --open
if errorlevel 1 pause

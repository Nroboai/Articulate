@echo off
setlocal
cd /d "%~dp0desktop"
if errorlevel 1 exit /b 1
set "npm_config_update_notifier=false"
set "npm_config_cache=%~dp0offline\npm"
if exist node_modules goto test
call npm.cmd ci --offline --ignore-scripts --no-audit --no-fund --logs-max=0 --cache "%npm_config_cache%"
if errorlevel 1 goto failed
:test
node.exe cycle.cjs
if errorlevel 1 goto failed
echo Review complete. See NEXT.md.
pause
exit /b 0
:failed
echo Review stopped. See NEXT.md and the error above.
pause
exit /b 1

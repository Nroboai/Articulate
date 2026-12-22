@echo off
setlocal
cd /d "%~dp0"
if errorlevel 1 exit /b 1
where.exe agy.exe >nul 2>nul
if errorlevel 1 (
 echo Open docs\reports\GEMINI.md in Antigravity for the review assignment.
 pause
 exit /b 1
)
echo This optional review uses your signed-in Antigravity account.
agy.exe --sandbox --mode plan --effort low --print-timeout 10m --print "Read docs\reports\GEMINI.md in the current folder and carry out its read-only Articulate review. Do not modify any files or use real recordings. Report evidence for the Codex lead."
if errorlevel 1 echo Antigravity did not complete the review. Check sign-in and service availability.
pause

@echo off
setlocal
pushd "%~dp0" || goto failed

if defined MOTION_NODE goto configured
where node.exe >nul 2>&1 && goto pathNode
call :findInstalledNode
if defined MOTION_NODE goto configured
where fnm.exe >nul 2>&1 && goto checkFnm
echo Node.js was not found. Install Node.js 22.12 or newer from https://nodejs.org/en/download and run start.bat again.
goto failed

:checkFnm
fnm.exe exec -- node --version >nul && goto fnmNode
echo fnm could not start Node.js. Check the output above and select a working Node.js version in fnm.
goto failed

:configured
if not exist "%MOTION_NODE%" goto invalidNode
"%MOTION_NODE%" scripts\start-windows.mjs
goto finished

:invalidNode
echo MOTION_NODE points to a file that does not exist. Set it to the full path to node.exe or clear it.
goto failed

:pathNode
node.exe scripts\start-windows.mjs
goto finished

:fnmNode
fnm.exe exec -- node scripts\start-windows.mjs

:finished
if errorlevel 1 goto failed
popd
exit /b 0

:failed
echo.
echo MotionAI-lite launcher stopped with an error.
pause
exit /b 1

:findInstalledNode
if exist "%ProgramFiles%\nodejs\node.exe" set "MOTION_NODE=%ProgramFiles%\nodejs\node.exe"
if not defined MOTION_NODE if defined ProgramW6432 if exist "%ProgramW6432%\nodejs\node.exe" set "MOTION_NODE=%ProgramW6432%\nodejs\node.exe"
exit /b 0

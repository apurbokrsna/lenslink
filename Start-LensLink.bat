@echo off
setlocal
cd /d "%~dp0"
title LensLink

where node >nul 2>nul
if errorlevel 1 goto no_node

if exist "node_modules\ws\package.json" goto run
echo Installing LensLink's local dependencies ^(first run only^)...
call npm install --no-audit --no-fund
if errorlevel 1 goto install_failed

:run
node server\index.js
if errorlevel 1 pause
exit /b 0

:no_node
echo.
echo LensLink needs Node.js 20 or newer.
echo Install it from https://nodejs.org and then run this file again.
echo.
pause
exit /b 1

:install_failed
echo.
echo Could not install LensLink's dependencies.
echo Check your internet connection and try again.
echo.
pause
exit /b 1

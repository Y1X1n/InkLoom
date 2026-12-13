@echo off
setlocal
chcp 65001 >nul
where node.exe >nul 2>&1
if errorlevel 1 (
  echo InkLoom requires Node.js 22.13.0 or newer. Install Node.js, then try again.
  pause
  exit /b 1
)
node.exe "%~dp0start.mjs" --open
if errorlevel 1 (
  pause
  exit /b 1
)

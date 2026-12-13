@echo off
setlocal
chcp 65001 >nul
where node.exe >nul 2>&1
if errorlevel 1 (
  echo InkLoom requires Node.js 22.13.0 or newer.
  pause
  exit /b 1
)
node.exe "%~dp0scripts\start-ai.mjs" --open
if errorlevel 1 (
  pause
  exit /b 1
)

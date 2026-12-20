@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title Tarkov PvE Guide
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Node.js 22 or newer is required.
  pause
  exit /b 1
)
echo Keep this window open while using the guide.
echo http://127.0.0.1:43127/
node.exe server.mjs --open
if errorlevel 1 pause

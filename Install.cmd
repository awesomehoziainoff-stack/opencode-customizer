@echo off
chcp 65001 >nul
title OpenCode Customizer - Install
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\install.ps1" -Action install
echo.
pause

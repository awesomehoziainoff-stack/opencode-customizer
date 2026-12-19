@echo off
chcp 65001 >nul
title OpenCode Customizer - Uninstall
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\install.ps1" -Action uninstall
echo.
pause

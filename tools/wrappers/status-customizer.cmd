@echo off
chcp 65001 >nul
title OpenCode Customizer - Status
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\oc-manage.ps1" status %*
echo.
pause

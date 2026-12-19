@echo off
chcp 65001 >nul
title OpenCode Customizer - Apply
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\oc-manage.ps1" apply %*
echo.
pause

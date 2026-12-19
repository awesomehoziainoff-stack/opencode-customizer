@echo off
chcp 65001 >nul
title OpenCode Customizer - Uninstall
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\oc-manage.ps1" uninstall %*
echo.
pause

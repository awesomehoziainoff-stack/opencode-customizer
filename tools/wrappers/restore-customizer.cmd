@echo off
chcp 65001 >nul
title OpenCode Customizer - Restore
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\oc-manage.ps1" restore %*
echo.
pause

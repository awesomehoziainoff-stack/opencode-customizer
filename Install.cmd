@echo off
chcp 65001 >nul
title OpenCode Customizer - Install
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\oc-manage.ps1" install %*
echo.
pause

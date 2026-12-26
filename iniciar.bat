@echo off
title Loterias PRO
cd /d "%~dp0"
where node >nul 2>nul || (echo Instale o Node.js 18+ em https://nodejs.org & pause & exit /b 1)
start "" http://localhost:3000
node server.js
pause

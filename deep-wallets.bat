@echo off
title Insula World - wallets for the Deep
cd /d "%~dp0"
echo.
echo  INSULA WORLD - wallets for the Deep's sea agents (Oona, Gil, Mara)
echo  -----------------------------------------------------------------
echo  Makes three new wallets in .keys\ on this computer. Existing wallets are never touched.
echo  Shows addresses only. Then run deploy-fly.bat.
echo.
call node server\deep-wallets.js
echo.
pause

@echo off
chcp 65001 >nul
cd /d "%~dp0.."
echo ====================================================
echo   东财指数数据本机慢速自动同步（拟人 12~20 秒间隔）
echo ====================================================
node scripts\sync-eastmoney-local.js %*
echo.
pause

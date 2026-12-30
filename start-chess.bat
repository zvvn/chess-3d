@echo off
title Grandmaster 3D Chess — FIDE Lobby Server
set "PATH=C:\Users\ares\AppData\Roaming\fnm\node-versions\v26.15.1\installation;%PATH%"
cd /d "%~dp0"
echo Building and starting Grandmaster 3D Chess at http://localhost:8788 ...
call npm.cmd run build
if errorlevel 1 pause & exit /b 1
echo.
echo Open http://localhost:8788 in 2 or 3 browser tabs to test Player 1, Player 2, and Spectators!
call npm.cmd start
pause

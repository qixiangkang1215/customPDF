@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
if exist "%NVM_HOME%\installs\v22.23.5\node.exe" set "PATH=%NVM_HOME%\installs\v22.23.5;%PATH%"
node server\index.mjs
if errorlevel 1 pause

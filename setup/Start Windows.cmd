@echo off
setlocal
cd /d "%~dp0"
if exist "app\setup\server.cjs" cd /d "app\setup"
if not exist server.cjs goto unpack
if not exist "..\install.cjs" goto unpack
call :testnode
if not errorlevel 1 goto ready
echo Living Context needs Node.js 18 or newer to open setup.
where winget.exe >nul 2>nul
if errorlevel 1 goto manual
choice /C YN /M "Install Node.js LTS using Windows Package Manager"
if errorlevel 2 exit /b 0
winget.exe install --exact --id OpenJS.NodeJS.LTS --source winget --interactive
set "PATH=%ProgramFiles%\nodejs;%PATH%"
call :testnode
if errorlevel 1 goto manual
:ready
node.exe server.cjs
if errorlevel 1 pause
exit /b
:testnode
node.exe -e "process.exit(Number(process.versions.node.split('.')[0]) >= 18 ? 0 : 1)" >nul 2>nul
exit /b %errorlevel%
:manual
echo Install Node.js LTS at https://nodejs.org/en/download and reopen this file.
choice /C YN /M "Open the official download page"
if errorlevel 2 exit /b 0
start "" "https://nodejs.org/en/download"
exit /b
:unpack
echo Extract the entire download first. Keep this launcher in the setup folder.
pause
exit /b 1

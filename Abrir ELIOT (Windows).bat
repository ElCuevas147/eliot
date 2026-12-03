@echo off
chcp 65001 >nul
title ELIOT
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Falta Node.js. Descargalo gratis ^(version LTS^) desde https://nodejs.org y vuelve a abrir este archivo.
  start "" "https://nodejs.org"
  pause
  exit /b 1
)
for /f %%v in ('node -p "process.versions.node.split('.').map(Number).reduce((a,v,i)=>i==0?v*1000:i==1?a+v:a,0)"') do set NODEV=%%v
if %NODEV% LSS 22013 (
  echo Tu Node.js es demasiado antiguo. Instala la version LTS desde https://nodejs.org
  start "" "https://nodejs.org"
  pause
  exit /b 1
)
node --no-warnings server/index.js --open
pause

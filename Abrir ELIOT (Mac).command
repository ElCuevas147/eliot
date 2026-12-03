#!/bin/bash
# Doble clic para abrir ELIOT en un Mac.
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Falta Node.js. Descárgalo gratis (versión LTS) desde https://nodejs.org y vuelve a abrir este archivo."
  open "https://nodejs.org"; read -p "Pulsa Enter para cerrar"; exit 1
fi
MAJOR=$(node -p "process.versions.node.split('.').map(Number).reduce((a,v,i)=>i==0?v*1000:i==1?a+v:a,0)")
if [ "$MAJOR" -lt 22013 ]; then
  echo "Tu Node.js es demasiado antiguo ($(node -v)). Instala la versión LTS desde https://nodejs.org"
  open "https://nodejs.org"; read -p "Pulsa Enter para cerrar"; exit 1
fi
node --no-warnings server/index.js --open

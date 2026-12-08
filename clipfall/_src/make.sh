#!/bin/bash
# app.js / index.html / cad.js を作り直す。  使い方:  cd clipfall/_src && npm install && bash make.sh
set -e
cd "$(dirname "$0")"
npx esbuild main.js --bundle --format=iife --minify --target=es2020 --outfile=../app.js --log-level=warning
python3 - <<'PY'
import json
cad=open('cad.html',encoding='utf-8').read()
open('../cad.js','w',encoding='utf-8').write('window.__CAD_HTML='+json.dumps(cad,ensure_ascii=False)+';\n')
t=open('template.html',encoding='utf-8').read()
t=t.replace('<!--CAD_SCRIPT-->','<script src="cad.js"></script>').replace('<!--KINDS_SCRIPTS-->','<script src="kinds/index.js"></script>').replace('<!--APP_SCRIPT-->','<script src="app.js"></script>')
open('../index.html','w',encoding='utf-8').write(t)
PY
cp cad.html ../cad.html
echo done

set -e
cd /home/claude/build
BUILD=$(TZ=Asia/Tokyo date "+%m/%d %H:%M")
npx esbuild src/main.js --define:__BUILD__="\"$BUILD\""  --bundle --format=iife --minify --target=es2020 --outfile=dist.js --log-level=warning
python3 - <<'PY'
import json,re,os,shutil
B='/home/claude/build'
app=open(B+'/dist.js',encoding='utf-8').read()
tpl=open(B+'/src/template.html',encoding='utf-8').read()
cad=open(B+'/src/cad.html',encoding='utf-8').read()
idx=open(B+'/kinds/index.js',encoding='utf-8').read()
files=re.search(r"var files = \[(.*?)\]",idx).group(1)
names=[x.strip().strip("'\"") for x in files.split(',') if x.strip()]
esc=lambda s:s.replace('</script','<\\/script')
cadjs='window.__CAD_HTML='+json.dumps(cad,ensure_ascii=False)+';\n'
# ① 1ファイル版(アーティファクト用・どこでも開ける)
kinds_inline='\n'.join('<script>\n'+esc(open(f'{B}/kinds/{n}.js',encoding='utf-8').read())+'\n</script>' for n in names)
one=tpl.replace('<!--CAD_SCRIPT-->','<script>'+esc(cadjs)+'</script>').replace('<!--KINDS_SCRIPTS-->',kinds_inline).replace('<!--APP_SCRIPT-->','<script>\n'+esc(app)+'\n</script>')
open(B+'/paperclip.html','w',encoding='utf-8').write(one)
# ② フォルダ版(GitHub用): 画面・本体・投入物・作図を別ファイルに
site=B+'/site/clipfall'
shutil.rmtree(B+'/site',ignore_errors=True); os.makedirs(site+'/kinds')
multi=tpl.replace('<!--CAD_SCRIPT-->','<script src="cad.js"></script>').replace('<!--KINDS_SCRIPTS-->','<script src="kinds/index.js"></script>').replace('<!--APP_SCRIPT-->','<script src="app.js"></script>')
open(site+'/index.html','w',encoding='utf-8').write(multi)
open(site+'/app.js','w',encoding='utf-8').write(app)
open(site+'/cad.js','w',encoding='utf-8').write(cadjs)
shutil.copy(B+'/src/cad.html',site+'/cad.html')
for f in os.listdir(B+'/kinds'): shutil.copy(B+'/kinds/'+f,site+'/kinds/'+f)
PY
ls -la paperclip.html site/clipfall site/clipfall/kinds

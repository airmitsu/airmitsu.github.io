(function(){
'use strict';
var MAXSIDE=3000, MAXPIX=12e6;
var $=function(id){return document.getElementById(id)};
var shots=[];      // 撮った写真(canvas)
var quads=[];      // 写真ごとの紙の四隅
var strips=[];     // 四隅で歪みを直した紙
var joints=[];     // joints[i]: i+1枚目を i枚目に重ねる変換
var result=null, cur=0;

function show(id){document.querySelectorAll('section').forEach(function(s){s.classList.toggle('on',s.id===id)});}
function busy(fn){$('busy').style.display='flex';setTimeout(function(){try{fn()}catch(e){alert('処理に失敗しました: '+e.message)}$('busy').style.display='none'},60);}
function canvas(w,h){var c=document.createElement('canvas');c.width=w;c.height=h;return c;}
function scaled(src,w,h,max){var k=Math.min(1,max/Math.max(w,h)),c=canvas(Math.round(w*k),Math.round(h*k));c.getContext('2d').drawImage(src,0,0,c.width,c.height);return c;}
function data(c){return c.getContext('2d').getImageData(0,0,c.width,c.height);}
function toCanvas(img){var c=canvas(img.width,img.height);c.getContext('2d').putImageData(new ImageData(img.data,img.width,img.height),0,0);return c;}

// ---- 撮影(端末の標準カメラで1枚ずつ) ----
function refresh(){
  var t=$('thumbs');t.innerHTML='';
  shots.forEach(function(c,n){
    var f=document.createElement('figure'),i=new Image();i.src=scaled(c,c.width,c.height,320).toDataURL('image/jpeg',0.7);
    f.appendChild(i);f.appendChild(document.createTextNode((n+1)+'枚目'));t.appendChild(f);
  });
  t.scrollTop=t.scrollHeight;
  $('undo').disabled=$('next').disabled=!shots.length;
  $('shotLabel').textContent=shots.length?'続きを撮る':'撮る';
  $('shootNote').textContent=shots.length?'前の写真の下の方が、次の写真の上に入るように':'';
}
function add(src,w,h){var c=scaled(src,w,h,MAXSIDE);c.info=w+'×'+h;shots.push(c);quads.length=found.length=shots.length-1;refresh();}
$('undo').onclick=function(){shots.pop();quads.length=found.length=Math.min(quads.length,shots.length);refresh();};
function load(files){
  var list=Array.prototype.slice.call(files);
  (function step(){
    var f=list.shift();if(!f)return;
    var img=new Image(),url=URL.createObjectURL(f);
    img.onload=function(){add(img,img.naturalWidth,img.naturalHeight);URL.revokeObjectURL(url);step();};
    img.onerror=function(){alert('読み込めない画像がありました');step();};
    img.src=url;
  })();
}
['native','pick'].forEach(function(id){$(id).onchange=function(){load(this.files);this.value='';};});

// ---- 紙の四隅の確認(写真ごとの歪み直し) ----
function ready(fn){
  $('busy').style.display='flex';
  var n=0;(function wait(){
    var cv=window.cv;
    if(cv&&cv.Mat){busy(fn);return;}
    if(cv&&cv.then){cv.then(function(m){delete m.then;window.cv=m;busy(fn);});return;}
    if(++n>600){$('busy').style.display='none';alert('画像処理の部品を読み込めませんでした。通信できる場所で開き直してください');return;}
    setTimeout(wait,100);
  })();
}
var cv_=$('cropView'),view=null,grab=-1,ck=1,pad=30,qi=0,found=[],queue=[];
// 紙の端を自動で探す
function detect(i){
  if(quads[i])return;
  var v=shots[i],small=scaled(v,v.width,v.height,700),k=v.width/small.width,r=Core.paperQuad(data(small));
  quads[i]=r.quad.map(function(p){return [Math.min(v.width-1,p[0]*k),Math.min(v.height-1,p[1]*k)]});
  found[i]=r.found;
}
function openQuad(i){
  qi=i;view=shots[i];detect(i);
  show('cropSec');
  $('cropTitle').textContent='紙の端の確認 '+(i+1)+'/'+shots.length;
  $('cropNote').textContent=(found[i]?'黄色の枠を、紙の左右の端にぴったり合わせる':'⚠ 紙の端が見つかりません。四隅の丸を紙の角に合わせてください')+'（'+view.info+'）';
  drawCrop();
}
function drawCrop(){
  var x=cv_.getContext('2d');ck=1;
  cv_.width=view.width+pad*2;cv_.height=view.height+pad*2;
  var q=quads[qi].map(function(p){return [p[0]+pad,p[1]+pad]});
  x.drawImage(view,pad,pad);
  var lw=cv_.width/(cv_.getBoundingClientRect().width||cv_.width);
  x.strokeStyle='#ffd60a';x.lineWidth=2*lw;x.beginPath();q.forEach(function(p,i){i?x.lineTo(p[0],p[1]):x.moveTo(p[0],p[1])});x.closePath();x.stroke();
  q.forEach(function(p){x.beginPath();x.arc(p[0],p[1],13*lw,0,7);x.fillStyle='rgba(255,214,10,.35)';x.fill();x.stroke();});
  if(grab>=0){ // 指で隠れるので拡大表示
    var r=60*lw,g=q[grab],mx=g[0]<cv_.width/2?cv_.width-r*2:0,m=quads[qi][grab];
    x.save();x.beginPath();x.rect(mx,0,r*2,r*2);x.fillStyle='#000';x.fill();x.clip();
    x.drawImage(view,m[0]-r/3,m[1]-r/3,r/1.5,r/1.5,mx,0,r*2,r*2);
    x.beginPath();x.moveTo(mx+r-20*lw,r);x.lineTo(mx+r+20*lw,r);x.moveTo(mx+r,r-20*lw);x.lineTo(mx+r,r+20*lw);x.stroke();x.restore();
  }
}
function pos(el,e){var r=el.getBoundingClientRect();return [(e.clientX-r.left)*el.width/r.width,(e.clientY-r.top)*el.height/r.height];}
cv_.onpointerdown=function(e){
  var p=pos(cv_,e),best=1e18;
  quads[qi].forEach(function(q,i){var d=Math.hypot(q[0]+pad-p[0],q[1]+pad-p[1]);if(d<best){best=d;grab=i;}});
  cv_.setPointerCapture(e.pointerId);drawCrop();
};
cv_.onpointermove=function(e){
  if(grab<0)return;var p=pos(cv_,e);
  quads[qi][grab]=[Math.max(0,Math.min(view.width-1,p[0]-pad)),Math.max(0,Math.min(view.height-1,p[1]-pad))];drawCrop();
};
cv_.onpointerup=cv_.onpointercancel=function(){grab=-1;drawCrop();};
$('cropAll').onclick=function(){quads[qi]=[[0,0],[view.width-1,0],[view.width-1,view.height-1],[0,view.height-1]];drawCrop();};
// queue: 端が見つからなかった写真だけを順に直す。空なら全部の写真を順に確認
$('cropBack').onclick=function(){if(!queue.length&&qi)openQuad(qi-1);else{queue=[];show('shoot');}};
$('cropOk').onclick=function(){
  if(queue.length){queue.shift();if(queue.length){openQuad(queue[0]);return;}}
  else if(qi<shots.length-1){openQuad(qi+1);return;}
  busy(buildJoints);
};
// まず自動で補正してつなぐ。だめな所があれば直す画面へ
$('next').onclick=function(){ready(function(){
  shots.forEach(function(c,i){detect(i)});
  queue=[];shots.forEach(function(c,i){if(!found[i])queue.push(i)});
  if(queue.length){openQuad(queue[0]);return;}
  buildJoints();
});};
// 原因を調べるために、撮った写真そのものを保存・共有する
$('saveShots').onclick=function(){
  var files=shots.map(function(c,i){
    var b=atob(c.toDataURL('image/jpeg',0.92).split(',')[1]),a=new Uint8Array(b.length);
    for(var j=0;j<b.length;j++)a[j]=b.charCodeAt(j);
    return new File([a],'shot'+(i+1)+'.jpg',{type:'image/jpeg'});
  });
  if(navigator.canShare&&navigator.canShare({files:files}))navigator.share({files:files}).catch(function(){});
  else files.forEach(function(f){var a=document.createElement('a');a.href=URL.createObjectURL(f);a.download=f.name;document.body.appendChild(a);a.click();a.remove();});
};

// ---- つなぎ ----
function buildJoints(){
  strips=shots.map(function(c,i){return Core.level(Core.rectify(data(c),quads[i]))});
  joints=[];
  for(var i=0;i<strips.length-1;i++){
    var m=Core.match(strips[i],strips[i+1]);
    joints.push({H:m?m.H:[1,0,0,0,1,strips[i].height*0.7,0,0,1],ok:!!m,s:0,a:toCanvas(strips[i]),b:toCanvas(strips[i+1])});
  }
  var bad=joints.findIndex(function(j){return !j.ok});cur=bad<0?0:bad;
  if(bad<0){makeSheet();return;}
  show('join');drawJoint();
}
// 手直し分(大きさ)を加えた変換
function jointH(j){
  var k=1+j.s/1000,cx=j.b.width/2,cy=j.b.height*0.15;
  return Core.mul(j.H,[k,0,cx-k*cx,0,k,cy-k*cy,0,0,1]);
}
var jv=$('joinView');
// つなぎ目の周りを大きく表示する
function drawJoint(){
  var j=joints[cur],a=j.a,b=j.b,H=jointH(j),W=a.width;
  var seam=Core.ap(H,W/2,0)[1],top=Math.max(0,seam-W*0.25);
  jv.width=W;jv.height=Math.round(W*1.1);
  var x=jv.getContext('2d');
  x.drawImage(a,0,-top);
  x.globalAlpha=0.5;
  var nx=4,ny=Math.ceil(b.height/150);
  for(var i=0;i<nx;i++)for(var k=0;k<ny;k++){
    var du=b.width/nx,dv=b.height/ny,u=du*i,v=dv*k;
    var p=Core.ap(H,u,v),q=Core.ap(H,u+du,v),r=Core.ap(H,u,v+dv);
    if(p[1]-top>jv.height)continue;
    x.setTransform((q[0]-p[0])/du,(q[1]-p[1])/du,(r[0]-p[0])/dv,(r[1]-p[1])/dv,p[0],p[1]-top);
    x.drawImage(b,u,v,du,dv,0,0,du+1,dv+1);
  }
  x.setTransform(1,0,0,1,0,0);x.globalAlpha=1;
  $('jScale').value=j.s;
  $('joinNote').textContent='つなぎ目 '+(cur+1)+'/'+joints.length+'　'+(j.ok?'自動で合わせました。文字が二重なら指でずらす':'⚠ 自動で合いません。重なる文字を指で合わせてください');
  $('jPrev').disabled=cur===0;$('jNext').disabled=cur===joints.length-1;
}
var drag=null;
jv.onpointerdown=function(e){drag=pos(jv,e);jv.setPointerCapture(e.pointerId);};
jv.onpointermove=function(e){
  if(!drag)return;var p=pos(jv,e),j=joints[cur];
  j.H=Core.mul([1,0,p[0]-drag[0],0,1,p[1]-drag[1],0,0,1],j.H);drag=p;drawJoint();
};
jv.onpointerup=jv.onpointercancel=function(){drag=null;};
$('jScale').oninput=function(){joints[cur].s=+this.value;drawJoint();};
$('jPrev').onclick=function(){cur--;drawJoint();};
$('jNext').onclick=function(){cur++;drawJoint();};
$('joinBack').onclick=function(){queue=[];openQuad(0);};
$('joinOk').onclick=function(){busy(makeSheet);};
function makeSheet(){
  result=toCanvas(Core.compose(strips,joints.map(jointH),MAXPIX));
  if(!$('fname').value){var d=new Date();$('fname').value='領収書_'+d.getFullYear()+String(d.getMonth()+1).padStart(2,'0')+String(d.getDate()).padStart(2,'0');}
  show('done');drawResult();
}

// ---- 仕上げ ----
var pdf=null;
function drawResult(){
  var p=$('preview');p.width=result.width;p.height=result.height;p.getContext('2d').drawImage(result,0,0);
  buildPdf();
}
// 楽楽精算の添付上限(5MB)に収める
function buildPdf(){
  var c=result,q=0.92,url,bytes;
  for(;;){
    url=c.toDataURL('image/jpeg',q);bytes=atob(url.split(',')[1]);
    if(bytes.length<4.8e6)break;
    if(q>0.7)q-=0.08;else c=scaled(c,c.width,c.height,Math.max(c.width,c.height)*0.85);
  }
  var a=new Uint8Array(bytes.length);for(var i=0;i<a.length;i++)a[i]=bytes.charCodeAt(i);
  pdf=Core.makePdf(a,c.width,c.height,300);
  $('sizeNote').textContent=c.width+'×'+c.height+'画素　'+(pdf.length/1048576).toFixed(2)+'MB';
}
function rotate(dir){
  var c=canvas(result.height,result.width),x=c.getContext('2d');
  x.translate(c.width/2,c.height/2);x.rotate(dir*Math.PI/2);x.drawImage(result,-result.width/2,-result.height/2);
  result=c;drawResult();
}
$('rotL').onclick=function(){busy(function(){rotate(-1)});};
$('rotR').onclick=function(){busy(function(){rotate(1)});};
function file(){
  var n=$('fname').value.replace(/\.pdf$/i,'').replace(/[\\\/:*?"<>|]/g,'_').trim()||'領収書';
  return new File([pdf],n+'.pdf',{type:'application/pdf'});
}
function download(){
  var f=file(),a=document.createElement('a');a.href=URL.createObjectURL(f);a.download=f.name;
  document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(a.href)},60000);
}
$('dl').onclick=download;
$('share').onclick=function(){
  var f=file();
  if(navigator.canShare&&navigator.canShare({files:[f]}))navigator.share({files:[f]}).catch(function(e){if(e.name!=='AbortError')download();});
  else download();
};
$('doneBack').onclick=function(){queue=[];if(joints.length){show('join');drawJoint();}else openQuad(0);};
$('restart').onclick=function(){shots=[];quads=[];found=[];queue=[];strips=[];joints=[];view=result=pdf=null;$('fname').value='';refresh();show('shoot');};

refresh();
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js');
})();

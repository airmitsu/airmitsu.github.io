(function(){
'use strict';
var MAXSIDE=2200, WORK=900, MAXPIX=12e6;
var $=function(id){return document.getElementById(id)};
var shots=[];      // 撮った写真(canvas)
var joints=[];     // joints[i]: i+1枚目を i枚目に重ねる変換 {H(作業サイズ), ok, s, r}
var sheet=null, quad=null, result=null, cur=0;

function show(id){document.querySelectorAll('section').forEach(function(s){s.classList.toggle('on',s.id===id)});}
function busy(fn){$('busy').style.display='flex';setTimeout(function(){try{fn()}catch(e){alert('処理に失敗しました: '+e.message)}$('busy').style.display='none'},60);}
function canvas(w,h){var c=document.createElement('canvas');c.width=w;c.height=h;return c;}
function scaled(src,w,h,max){var k=Math.min(1,max/Math.max(w,h)),c=canvas(Math.round(w*k),Math.round(h*k));c.getContext('2d').drawImage(src,0,0,c.width,c.height);return c;}
function data(c){return c.getContext('2d').getImageData(0,0,c.width,c.height);}
function make(w,h){return new ImageData(w,h);}
function toCanvas(img){var c=canvas(img.width,img.height);c.getContext('2d').putImageData(img,0,0);return c;}

// ---- 撮影 ----
var video=$('video'), stream=null;
var zoom=2, digital=2;   // 2倍が初期値: 紙から離して撮れるのでピントが合う
function startCamera(){
  if(!navigator.mediaDevices){$('shootNote').textContent='このブラウザではカメラを使えません。「端末のカメラ」から撮ってください';return;}
  var size={width:{ideal:3840},height:{ideal:2160}};
  function open(extra){return navigator.mediaDevices.getUserMedia({audio:false,video:Object.assign({},size,extra)});}
  open({facingMode:'environment'}).then(function(s){
    // 近くでも自動でレンズが切り替わる複合カメラがあれば使う(主にiPhone)
    return navigator.mediaDevices.enumerateDevices().then(function(list){
      var best=list.filter(function(d){return d.kind==='videoinput'&&/トリプル|デュアル広角|Triple|Dual Wide/i.test(d.label)})[0];
      if(!best||s.getVideoTracks()[0].label===best.label)return s;
      s.getTracks().forEach(function(t){t.stop()});
      return open({deviceId:{exact:best.deviceId}}).catch(function(){return open({facingMode:'environment'})});
    });
  }).then(function(s){
    stream=s;video.srcObject=s;video.play();setupTrack();
  }).catch(function(){$('shootNote').textContent='カメラが使えません。「端末のカメラ」から撮ってください';});
}
function track(){return stream&&stream.getVideoTracks()[0];}
function caps(){var t=track();return t&&t.getCapabilities?t.getCapabilities():{};}
function setupTrack(){
  var c=caps();
  if(c.focusMode&&c.focusMode.indexOf('continuous')>=0)track().applyConstraints({advanced:[{focusMode:'continuous'}]}).catch(function(){});
  setZoom(zoom);
}
function setZoom(z){
  zoom=z;var c=caps(),min=c.zoom?c.zoom.min:1;
  // 複合カメラは最小値が「超広角」なので、その値を基準に広角の2倍を指定する
  var lens=/トリプル|デュアル広角|Triple|Dual Wide/i.test((track()||{}).label||'')?2:1;
  var target=Math.max(min,z*lens);
  function soft(){digital=z;apply();}
  function apply(){video.style.transform='scale('+digital+')';$('zoom').textContent=z+'倍';}
  if(c.zoom&&c.zoom.max>=target){track().applyConstraints({advanced:[{zoom:target}]}).then(function(){digital=1;apply();},soft);}
  else soft();
}
$('zoom').onclick=function(){setZoom(zoom===2?1:2);};
// 映像の縦横比に合わせて枠を決める(見えている範囲=撮れる範囲)
function fit(){
  var box=$('camBox'),st=box.parentNode,w=video.videoWidth,h=video.videoHeight;
  if(!w)return;var k=Math.min(st.clientWidth/w,st.clientHeight/h);
  box.style.width=w*k+'px';box.style.height=h*k+'px';drawGhost();
}
video.addEventListener('loadedmetadata',fit);video.addEventListener('resize',fit);addEventListener('resize',fit);
function drawGhost(){
  var g=$('ghost'),p=shots[shots.length-1];
  var mark=$('mark');
  if(!p||!video.videoWidth){g.hidden=mark.hidden=true;return;}
  mark.hidden=false;mark.style.top=(g.parentNode.clientHeight*0.3)+'px';
  // 前の写真の下30%を画面の上に重ねる。文字だけを赤くして、今の映像の黒い文字と区別する
  var h=Math.round(p.height*0.3),w=p.width;g.width=w;g.height=h;
  var x=g.getContext('2d');x.drawImage(p,0,p.height-h,w,h,0,0,w,h);
  var img=x.getImageData(0,0,w,h),d=img.data;
  var sm=canvas(Math.max(1,w>>5),Math.max(1,h>>5));sm.getContext('2d').drawImage(g,0,0,sm.width,sm.height);
  var big=canvas(w,h);big.getContext('2d').drawImage(sm,0,0,w,h);
  var bg=data(big).data;
  for(var i=0;i<d.length;i+=4){
    var ink=(bg[i]+bg[i+1]+bg[i+2]-d[i]-d[i+1]-d[i+2])/3>18;
    d[i]=ink?255:255;d[i+1]=ink?20:214;d[i+2]=ink?20:10;d[i+3]=ink?215:45;
  }
  x.putImageData(img,0,0);
  g.hidden=false;
}
function refresh(){
  var t=$('thumbs');t.innerHTML='';
  shots.forEach(function(c){var i=new Image();i.src=scaled(c,c.width,c.height,160).toDataURL('image/jpeg',0.7);t.appendChild(i);});
  t.scrollTop=t.scrollHeight;
  $('undo').disabled=$('next').disabled=!shots.length;
  $('shootNote').textContent=shots.length?shots.length+'枚。赤い文字を、映っている文字に重ねて撮る':'上の端から撮る。紙から少し離すとピントが合います';
  drawGhost();
}
function add(src,w,h){shots.push(scaled(src,w,h,MAXSIDE));joints.length=Math.max(0,shots.length-2);refresh();}
// 今の映像(拡大分を切り抜いた画面と同じ範囲)
function grabFrame(){
  var w=Math.round(video.videoWidth/digital),h=Math.round(video.videoHeight/digital),c=canvas(w,h);
  c.getContext('2d').drawImage(video,(video.videoWidth-w)/2,(video.videoHeight-h)/2,w,h,0,0,w,h);
  return c;
}
function sharpness(c){
  var w=Math.min(400,c.width),h=Math.min(400,c.height),d=c.getContext('2d').getImageData((c.width-w)/2,(c.height-h)/2,w,h).data,s=0;
  for(var i=0;i<d.length-8;i+=4){var v=d[i+1]-d[i+5];s+=v*v;}
  return s;
}
// 短い間に5コマ取り、一番くっきりしたものを使う
$('shutter').onclick=function(){
  if(!video.videoWidth)return;
  var btn=this,best=null,score=-1,n=0;btn.disabled=true;
  (function step(){
    var c=grabFrame(),s=sharpness(c);if(s>score){score=s;best=c;}
    if(++n<5)setTimeout(step,90);else{btn.disabled=false;add(best,best.width,best.height);}
  })();
};
$('undo').onclick=function(){shots.pop();joints.length=Math.max(0,shots.length-1);refresh();};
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

// ---- つなぎ ----
function workScale(c){return Math.min(1,WORK/Math.max(c.width,c.height));}
function buildJoints(){
  for(var i=0;i<shots.length-1;i++){
    if(joints[i])continue;
    var a=scaled(shots[i],shots[i].width,shots[i].height,WORK),b=scaled(shots[i+1],shots[i+1].width,shots[i+1].height,WORK);
    var m=Core.matchDown(data(a),data(b));
    joints[i]={H:m?m.H:[1,0,0,0,1,a.height*0.7,0,0,1],ok:!!m,s:0,r:0,a:a,b:b};
  }
}
// 手直し分(大きさ・傾き)を加えた変換
function jointH(j){
  var k=1+j.s/1000,t=j.r/1000,c=Math.cos(t)*k,s=Math.sin(t)*k,cx=j.b.width/2,cy=j.b.height*0.15;
  return Core.mul(j.H,[c,-s,cx-c*cx+s*cy,s,c,cy-s*cx-c*cy,0,0,1]);
}
var jv=$('joinView'),jg;
function drawJoint(){
  var j=joints[cur],a=j.a,b=j.b,H=jointH(j);
  jg={w:a.width*1.2,h:a.height+b.height*0.8};
  jv.width=jg.w;jv.height=jg.h;
  var x=jv.getContext('2d'),ox=a.width*0.1;
  x.drawImage(a,ox,0);
  // 射影の分は細い短冊に分けて描く
  x.globalAlpha=0.5;
  var n=12;
  for(var i=0;i<n;i++)for(var k=0;k<n;k++){
    var u0=b.width*i/n,v0=b.height*k/n,du=b.width/n,dv=b.height/n;
    var p=Core.ap(H,u0,v0),q=Core.ap(H,u0+du,v0),r=Core.ap(H,u0,v0+dv);
    x.setTransform((q[0]-p[0])/du,(q[1]-p[1])/du,(r[0]-p[0])/dv,(r[1]-p[1])/dv,p[0]+ox,p[1]);
    x.drawImage(b,u0,v0,du,dv,0,0,du+1,dv+1);
  }
  x.setTransform(1,0,0,1,0,0);x.globalAlpha=1;
  $('jScale').value=j.s;$('jRot').value=j.r;
  $('joinNote').textContent='つなぎ目 '+(cur+1)+'/'+joints.length+'　'+(j.ok?'自動で合わせました。文字が二重なら指でずらす':'⚠ 自動で合いません。重なる文字を指で合わせてください');
  $('jPrev').disabled=cur===0;$('jNext').disabled=cur===joints.length-1;
}
var drag=null;
function pos(cv,e){var r=cv.getBoundingClientRect();return [(e.clientX-r.left)*cv.width/r.width,(e.clientY-r.top)*cv.height/r.height];}
jv.onpointerdown=function(e){drag=pos(jv,e);jv.setPointerCapture(e.pointerId);};
jv.onpointermove=function(e){
  if(!drag)return;var p=pos(jv,e),j=joints[cur];
  j.H=Core.mul([1,0,p[0]-drag[0],0,1,p[1]-drag[1],0,0,1],j.H);drag=p;drawJoint();
};
jv.onpointerup=jv.onpointercancel=function(){drag=null;};
$('jScale').oninput=function(){joints[cur].s=+this.value;drawJoint();};
$('jRot').oninput=function(){joints[cur].r=+this.value;drawJoint();};
$('jPrev').onclick=function(){cur--;drawJoint();};
$('jNext').onclick=function(){cur++;drawJoint();};
$('next').onclick=function(){
  busy(function(){
    buildJoints();
    if(!joints.length){makeSheet();return;}
    var bad=joints.findIndex(function(j){return !j.ok});cur=bad<0?0:bad;
    show('join');drawJoint();
  });
};
$('joinBack').onclick=function(){show('shoot');fit();};
$('joinOk').onclick=function(){busy(makeSheet);};

function makeSheet(){
  var imgs=shots.map(data);
  // 作業サイズの変換を実寸に直す
  var steps=joints.map(function(j,i){
    var ka=workScale(shots[i]),kb=workScale(shots[i+1]);
    return Core.mul(Core.mul([1/ka,0,0,0,1/ka,0,0,0,1],jointH(j)),[kb,0,0,0,kb,0,0,0,1]);
  });
  sheet=toCanvas(Core.composeDown(imgs,steps,MAXPIX,make));
  var small=scaled(sheet,sheet.width,sheet.height,600),k=sheet.width/small.width;
  quad=Core.findQuad(data(small)).map(function(p){return [Math.min(sheet.width-1,p[0]*k),Math.min(sheet.height-1,p[1]*k)]});
  show('cropSec');drawCrop();
}

// ---- 切り出し ----
var cv=$('cropView'),view=null,grab=-1,ck=1,pad=40;
function drawCrop(){
  if(!view){view=scaled(sheet,sheet.width,sheet.height,1400);}
  ck=view.width/sheet.width;cv.width=view.width+pad*2;cv.height=view.height+pad*2;
  var x=cv.getContext('2d'),q=quad.map(function(p){return [p[0]*ck+pad,p[1]*ck+pad]});
  x.drawImage(view,pad,pad);
  var lw=cv.width/(cv.getBoundingClientRect().width||cv.width);
  x.strokeStyle='#ffd60a';x.lineWidth=2*lw;x.beginPath();q.forEach(function(p,i){i?x.lineTo(p[0],p[1]):x.moveTo(p[0],p[1])});x.closePath();x.stroke();
  q.forEach(function(p){x.beginPath();x.arc(p[0],p[1],11*lw,0,7);x.fillStyle='rgba(255,214,10,.45)';x.fill();x.stroke();});
  if(grab>=0){ // 指で隠れるので拡大表示
    var r=60*lw,g=q[grab],mx=g[0]<cv.width/2?cv.width-r*2:0;
    x.save();x.fillStyle='#000';x.fillRect(mx,0,r*2,r*2);x.beginPath();x.rect(mx,0,r*2,r*2);x.clip();
    x.drawImage(sheet,quad[grab][0]-r/ck/3,quad[grab][1]-r/ck/3,r/ck/1.5,r/ck/1.5,mx,0,r*2,r*2);
    x.beginPath();x.moveTo(mx+r-20*lw,r);x.lineTo(mx+r+20*lw,r);x.moveTo(mx+r,r-20*lw);x.lineTo(mx+r,r+20*lw);x.stroke();x.restore();
  }
}
cv.onpointerdown=function(e){
  var p=pos(cv,e),best=1e18;
  quad.forEach(function(q,i){var d=Math.hypot(q[0]*ck+pad-p[0],q[1]*ck+pad-p[1]);if(d<best){best=d;grab=i;}});
  cv.setPointerCapture(e.pointerId);drawCrop();
};
cv.onpointermove=function(e){
  if(grab<0)return;var p=pos(cv,e);
  quad[grab]=[Math.max(0,Math.min(sheet.width-1,(p[0]-pad)/ck)),Math.max(0,Math.min(sheet.height-1,(p[1]-pad)/ck))];drawCrop();
};
cv.onpointerup=cv.onpointercancel=function(){grab=-1;drawCrop();};
$('cropAll').onclick=function(){quad=[[0,0],[sheet.width-1,0],[sheet.width-1,sheet.height-1],[0,sheet.height-1]];drawCrop();};
$('cropBack').onclick=function(){view=null;if(joints.length){show('join');drawJoint();}else{show('shoot');fit();}};
$('cropOk').onclick=function(){busy(function(){
  result=toCanvas(Core.crop(data(sheet),quad,9000,make));
  if(!$('fname').value){var d=new Date();$('fname').value='領収書_'+d.getFullYear()+String(d.getMonth()+1).padStart(2,'0')+String(d.getDate()).padStart(2,'0');}
  show('done');drawResult();
});};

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
$('doneBack').onclick=function(){show('cropSec');drawCrop();};
$('restart').onclick=function(){shots=[];joints=[];sheet=view=result=pdf=null;$('fname').value='';refresh();show('shoot');fit();};

startCamera();refresh();
document.addEventListener('visibilitychange',function(){
  if(!document.hidden&&stream&&stream.getVideoTracks()[0].readyState!=='live')startCamera();
});
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js');
})();

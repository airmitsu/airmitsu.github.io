// 画像処理の本体(画像は {data:RGBA, width, height})
(function(root){
'use strict';
function toGray(img){
  var w=img.width,h=img.height,d=img.data,g=new Float32Array(w*h);
  for(var i=0,j=0;i<g.length;i++,j+=4)g[i]=0.299*d[j]+0.587*d[j+1]+0.114*d[j+2];
  return {d:g,w:w,h:h};
}
function blur(g){
  var w=g.w,h=g.h,a=g.d,t=new Float32Array(w*h),o=new Float32Array(w*h),x,y,i;
  for(y=0;y<h;y++)for(x=0;x<w;x++){i=y*w+x;t[i]=(a[x>0?i-1:i]+2*a[i]+a[x<w-1?i+1:i])/4;}
  for(y=0;y<h;y++)for(x=0;x<w;x++){i=y*w+x;o[i]=(t[y>0?i-w:i]+2*t[i]+t[y<h-1?i+w:i])/4;}
  return {d:o,w:w,h:h};
}
// 特徴点(Harris)。升目ごとに強い順で拾い、偏りを防ぐ
function corners(g){
  var w=g.w,h=g.h,a=g.d,n=w*h,xx=new Float32Array(n),yy=new Float32Array(n),xy=new Float32Array(n),x,y,i;
  for(y=1;y<h-1;y++)for(x=1;x<w-1;x++){i=y*w+x;var gx=a[i+1]-a[i-1],gy=a[i+w]-a[i-w];xx[i]=gx*gx;yy[i]=gy*gy;xy[i]=gx*gy;}
  var R=new Float32Array(n);
  for(y=18;y<h-18;y++)for(x=18;x<w-18;x++){
    i=y*w+x;var A=0,B=0,C=0;
    for(var v=-2;v<=2;v++)for(var u=-2;u<=2;u++){var k=i+v*w+u;A+=xx[k];B+=yy[k];C+=xy[k];}
    R[i]=A*B-C*C-0.05*(A+B)*(A+B);
  }
  var cell=40,out=[];
  for(var cy=18;cy<h-18;cy+=cell)for(var cx=18;cx<w-18;cx+=cell){
    var list=[];
    for(y=cy;y<Math.min(cy+cell,h-18);y++)for(x=cx;x<Math.min(cx+cell,w-18);x++){
      i=y*w+x;var r=R[i];
      if(r>1e5&&r>=R[i-1]&&r>R[i+1]&&r>=R[i-w]&&r>R[i+w])list.push([r,x,y]);
    }
    list.sort(function(p,q){return q[0]-p[0]});
    for(var m=0;m<Math.min(6,list.length);m++)out.push({x:list[m][1],y:list[m][2]});
  }
  return out;
}
function describe(g,p){
  var v=new Float32Array(144),s=0,i=0,x,y;
  for(y=0;y<12;y++)for(x=0;x<12;x++){var q=g.d[(p.y+y*3-16)*g.w+(p.x+x*3-16)];v[i++]=q;s+=q;}
  s/=144;var e=0;for(i=0;i<144;i++){v[i]-=s;e+=v[i]*v[i];}
  e=Math.sqrt(e)||1;for(i=0;i<144;i++)v[i]/=e;
  return v;
}
function solve(M,b){
  var n=b.length,i,j,k;
  for(i=0;i<n;i++){
    var p=i;for(k=i+1;k<n;k++)if(Math.abs(M[k][i])>Math.abs(M[p][i]))p=k;
    var t=M[i];M[i]=M[p];M[p]=t;var s=b[i];b[i]=b[p];b[p]=s;
    if(Math.abs(M[i][i])<1e-12)return null;
    for(k=i+1;k<n;k++){var f=M[k][i]/M[i][i];for(j=i;j<n;j++)M[k][j]-=f*M[i][j];b[k]-=f*b[i];}
  }
  var x=new Array(n);
  for(i=n-1;i>=0;i--){var r=b[i];for(j=i+1;j<n;j++)r-=M[i][j]*x[j];x[i]=r/M[i][i];}
  return x;
}
// 対応点(src→dst)から射影変換を最小二乗で求める(座標は正規化して計算)
function fitH(pairs,sc){
  var M=[],b=[],i,j,k;for(i=0;i<8;i++){M.push([0,0,0,0,0,0,0,0]);b.push(0);}
  pairs.forEach(function(p){
    var x=p[0]/sc,y=p[1]/sc,X=p[2]/sc,Y=p[3]/sc;
    [[[x,y,1,0,0,0,-x*X,-y*X],X],[[0,0,0,x,y,1,-x*Y,-y*Y],Y]].forEach(function(r){
      for(j=0;j<8;j++){for(k=0;k<8;k++)M[j][k]+=r[0][j]*r[0][k];b[j]+=r[0][j]*r[1];}
    });
  });
  var h=solve(M,b);if(!h)return null;
  return [h[0],h[1],h[2]*sc,h[3],h[4],h[5]*sc,h[6]/sc,h[7]/sc,1];
}
function ap(H,x,y){var z=H[6]*x+H[7]*y+H[8];return [(H[0]*x+H[1]*y+H[2])/z,(H[3]*x+H[4]*y+H[5])/z];}
function mul(A,B){var C=[],i,j;for(i=0;i<3;i++)for(j=0;j<3;j++)C[i*3+j]=A[i*3]*B[j]+A[i*3+1]*B[3+j]+A[i*3+2]*B[6+j];return C.map(function(v){return v/C[8]});}
function inv(m){
  var a=m[0],b=m[1],c=m[2],d=m[3],e=m[4],f=m[5],g=m[6],h=m[7],i=m[8];
  var A=e*i-f*h,B=f*g-d*i,C=d*h-e*g,det=a*A+b*B+c*C;
  return [A/det,(c*h-b*i)/det,(b*f-c*e)/det,B/det,(a*i-c*g)/det,(c*d-a*f)/det,C/det,(b*g-a*h)/det,(a*e-b*d)/det];
}
function similarity(p){
  var n=p.length,mx=0,my=0,MX=0,MY=0;
  p.forEach(function(q){mx+=q[0];my+=q[1];MX+=q[2];MY+=q[3];});mx/=n;my/=n;MX/=n;MY/=n;
  var a=0,b=0,d=0;
  p.forEach(function(q){var x=q[0]-mx,y=q[1]-my,X=q[2]-MX,Y=q[3]-MY;a+=x*X+y*Y;b+=x*Y-y*X;d+=x*x+y*y;});
  if(d<1)return null;a/=d;b/=d;
  return [a,-b,MX-a*mx+b*my,b,a,MY-b*mx-a*my,0,0,1];
}
// 変換後の重なり部分の相関(1に近いほど一致)
function agreement(ga,gb,H){
  var n=0,a=0,b=0,aa=0,bb=0,ab=0;
  for(var y=4;y<gb.h-4;y+=3)for(var x=4;x<gb.w-4;x+=3){
    var p=ap(H,x,y),u=Math.round(p[0]),v=Math.round(p[1]);
    if(u<0||v<0||u>=ga.w||v>=ga.h)continue;
    var i=ga.d[v*ga.w+u],j=gb.d[y*gb.w+x];n++;a+=i;b+=j;aa+=i*i;bb+=j*j;ab+=i*j;
  }
  if(n<200)return 0;
  return (ab/n-a/n*b/n)/Math.sqrt((aa/n-a*a/n/n)*(bb/n-b*b/n/n)||1);
}
// B(右側の写真)の座標を A(左側の写真)の座標へ移す変換。見つからなければ null
function match(imgA,imgB){
  var ga=blur(toGray(imgA)),gb=blur(toGray(imgB));
  var ka=corners(ga).filter(function(p){return p.x>ga.w*0.2}),kb=corners(gb).filter(function(p){return p.x<gb.w*0.8});
  var da=ka.map(function(p){return describe(ga,p)}),db=kb.map(function(p){return describe(gb,p)});
  var bestA=ka.map(function(){return [-2,-1]}),cand=[];
  db.forEach(function(v,j){
    var s1=-2,s2=-2,bi=-1;
    for(var i=0;i<da.length;i++){
      var u=da[i],s=0;for(var k=0;k<144;k++)s+=u[k]*v[k];
      if(s>bestA[i][0])bestA[i]=[s,j];
      // 右へ動かして撮る前提: B の点は A では同じか右側にある
      if(ka[i].x-kb[j].x<gb.w*0.02||Math.abs(ka[i].y-kb[j].y)>gb.h*0.3)continue;
      if(s>s1){s2=s1;s1=s;bi=i;}else if(s>s2)s2=s;
    }
    if(bi>=0&&s1>0.6&&(1-s1)<0.92*(1-s2))cand.push({j:j,i:bi,s:s1});
  });
  var P=cand.map(function(c){return [kb[c.j].x,kb[c.j].y,ka[c.i].x,ka[c.i].y]});
  if(P.length<6)return null;
  var seed=1;function rnd(n){seed=(seed*48271)%2147483647;return seed%n;}
  function inliers(H,th){return P.filter(function(q){var r=ap(H,q[0],q[1]);return Math.hypot(r[0]-q[2],r[1]-q[3])<th});}
  var best=[];
  for(var it=0;it<3000;it++){
    var p=P[rnd(P.length)],q=P[rnd(P.length)];
    if(Math.hypot(p[0]-q[0],p[1]-q[1])<20)continue;
    var H=similarity([p,q]);if(!H)continue;
    var sc=Math.hypot(H[0],H[3]);
    if(sc<0.8||sc>1.25||Math.abs(Math.atan2(H[3],H[0]))>0.26)continue;
    var inl=inliers(H,6);if(inl.length>best.length)best=inl;
  }
  if(best.length<6)return null;
  var S=similarity(best);best=inliers(S,6);S=similarity(best)||S;
  var res=S,n=best.length;
  // 点が十分に広がっていれば、傾きの違いも直せる射影変換に切り替える
  var H2=best.length>=20?fitH(best,gb.w):null;
  if(H2){
    var inl2=inliers(H2,3);
    var ys=inl2.map(function(q){return q[1]}),xs=inl2.map(function(q){return q[0]});
    var spread=(Math.max.apply(0,ys)-Math.min.apply(0,ys))>gb.h*0.4&&(Math.max.apply(0,xs)-Math.min.apply(0,xs))>gb.w*0.2;
    var near=[[0,0],[gb.w,0],[gb.w,gb.h],[0,gb.h]].every(function(c){var a=ap(S,c[0],c[1]),b=ap(H2,c[0],c[1]);return Math.hypot(a[0]-b[0],a[1]-b[1])<gb.w*0.08});
    var rms=function(H){return Math.sqrt(best.reduce(function(t,q){var r=ap(H,q[0],q[1]);return t+Math.pow(r[0]-q[2],2)+Math.pow(r[1]-q[3],2)},0)/best.length)};
    if(spread&&near&&inl2.length>=best.length*0.9&&rms(H2)<rms(S)*0.7){res=H2;n=inl2.length;}
  }
  var score=agreement(ga,gb,res);
  if(n<10||score<0.5)return null;
  return {H:res,count:n,score:score};
}
// out の各画素を Hinv で src に戻して取り込む(双一次補間)。alphaFn は重ねる強さ
function warp(out,src,Hinv,box,alphaFn,gain){
  var sw=src.width,sh=src.height,s=src.data,d=out.data,W=out.width;
  var x0=Math.max(0,Math.floor(box[0])),y0=Math.max(0,Math.floor(box[1])),x1=Math.min(W,Math.ceil(box[2])),y1=Math.min(out.height,Math.ceil(box[3]));
  gain=gain||1;
  for(var y=y0;y<y1;y++)for(var x=x0;x<x1;x++){
    var z=Hinv[6]*x+Hinv[7]*y+Hinv[8],u=(Hinv[0]*x+Hinv[1]*y+Hinv[2])/z,v=(Hinv[3]*x+Hinv[4]*y+Hinv[5])/z;
    if(u<0||v<0||u>sw-1||v>sh-1)continue;
    var o=(y*W+x)*4,al=1;
    if(alphaFn&&d[o+3]){al=alphaFn(x,y);if(al<=0)continue;}
    var ui=u|0,vi=v|0,fu=u-ui,fv=v-vi,p=(vi*sw+ui)*4,px=ui<sw-1?4:0,py=vi<sh-1?sw*4:0;
    for(var c=0;c<3;c++){
      var val=((s[p+c]*(1-fu)+s[p+px+c]*fu)*(1-fv)+(s[p+py+c]*(1-fu)+s[p+py+px+c]*fu)*fv)*gain;
      d[o+c]=al>=1?val:d[o+c]*(1-al)+val*al;
    }
    d[o+3]=255;
  }
}
// 写真を左から順につなぐ。steps[i] は i+1枚目→i枚目 の変換
function compose(imgs,steps,maxPixels,make){
  var T=[[1,0,0,0,1,0,0,0,1]],i;
  for(i=1;i<imgs.length;i++)T.push(mul(T[i-1],steps[i-1]));
  var boxes=imgs.map(function(im,k){
    var c=[[0,0],[im.width-1,0],[im.width-1,im.height-1],[0,im.height-1]].map(function(p){return ap(T[k],p[0],p[1])});
    var xs=c.map(function(p){return p[0]}),ys=c.map(function(p){return p[1]});
    return [Math.min.apply(0,xs),Math.min.apply(0,ys),Math.max.apply(0,xs),Math.max.apply(0,ys)];
  });
  var minX=Math.min.apply(0,boxes.map(function(b){return b[0]})),minY=Math.min.apply(0,boxes.map(function(b){return b[1]}));
  var maxX=Math.max.apply(0,boxes.map(function(b){return b[2]})),maxY=Math.max.apply(0,boxes.map(function(b){return b[3]}));
  var w=maxX-minX,h=maxY-minY,k=Math.min(1,Math.sqrt(maxPixels/(w*h)));
  var out=make(Math.max(1,Math.round(w*k)),Math.max(1,Math.round(h*k)));
  var G=[k,0,-minX*k,0,k,-minY*k,0,0,1];
  imgs.forEach(function(im,n){
    var box=boxes[n].map(function(v,j){return (v-(j%2?minY:minX))*k});
    var fn=null,gain=1;
    if(n){
      // つなぎ目は重なりの中央。そこから短い幅でなじませる
      var seam=((boxes[n-1][2]-minX)*k+box[0])/2,f=Math.max(6,out.width*0.004);
      fn=function(x){return (x-seam)/f+0.5};
      var Hi=inv(mul(G,T[n])),a=0,b=0;
      for(var y=2;y<out.height;y+=12)for(var x=Math.max(0,seam-60|0);x<Math.min(out.width,seam+60);x+=6){
        var q=ap(Hi,x,y),o=(y*out.width+x)*4;
        if(!out.data[o+3]||q[0]<0||q[1]<0||q[0]>im.width-1||q[1]>im.height-1)continue;
        var p=((q[1]|0)*im.width+(q[0]|0))*4;
        a+=out.data[o]+out.data[o+1]+out.data[o+2];b+=im.data[p]+im.data[p+1]+im.data[p+2];
      }
      if(b>0)gain=Math.max(0.85,Math.min(1.18,a/b));
    }
    warp(out,im,inv(mul(G,T[n])),[box[0],box[1],box[2]+1,box[3]+1],fn,gain);
  });
  return out;
}
// 紙の四隅の候補: 明るい領域の最大のかたまり。小さい画像を渡す
function findQuad(img){
  var w=img.width,h=img.height,g=toGray(img).d,hist=new Array(256).fill(0),total=0,sum=0,i;
  for(i=0;i<w*h;i++)if(img.data[i*4+3]>200){var v=g[i]|0;hist[v]++;total++;sum+=v;}
  var wb=0,sb=0,best=0,th=128;
  for(i=0;i<256;i++){wb+=hist[i];if(!wb||wb===total)continue;sb+=i*hist[i];var d=sb/wb-(sum-sb)/(total-wb),s=wb*(total-wb)*d*d;if(s>best){best=s;th=i;}}
  var seen=new Uint8Array(w*h),stack=new Int32Array(w*h),top=null;
  function on(k){return img.data[k*4+3]>200&&g[k]>th;}
  for(var st=0;st<w*h;st++){
    if(seen[st]||!on(st))continue;
    var sp=0,n=0,c=[[1e9],[-1e9],[-1e9],[1e9]];stack[sp++]=st;seen[st]=1;
    while(sp){
      var k=stack[--sp],x=k%w,y=(k/w)|0,a=x+y,b=x-y;n++;
      if(a<c[0][0])c[0]=[a,x,y];if(b>c[1][0])c[1]=[b,x,y];if(a>c[2][0])c[2]=[a,x,y];if(b<c[3][0])c[3]=[b,x,y];
      var nb=[x>0?k-1:-1,x<w-1?k+1:-1,y>0?k-w:-1,y<h-1?k+w:-1];
      for(var q=0;q<4;q++){var m=nb[q];if(m>=0&&!seen[m]&&on(m)){seen[m]=1;stack[sp++]=m;}}
    }
    if(!top||n>top.n)top={n:n,c:c};
  }
  if(!top||top.n<total*0.15)return [[0,0],[w-1,0],[w-1,h-1],[0,h-1]];
  return top.c.map(function(e){return [e[1],e[2]]});
}
// 四隅(左上,右上,右下,左下)を長方形に起こす
function crop(src,quad,maxSide,make){
  function len(a,b){return Math.hypot(quad[a][0]-quad[b][0],quad[a][1]-quad[b][1]);}
  var w=(len(0,1)+len(3,2))/2,h=(len(0,3)+len(1,2))/2,k=Math.min(1,maxSide/Math.max(w,h));
  w=Math.max(8,Math.round(w*k));h=Math.max(8,Math.round(h*k));
  var rect=[[0,0],[w-1,0],[w-1,h-1],[0,h-1]];
  var Hinv=fitH(rect.map(function(p,i){return [p[0],p[1],quad[i][0],quad[i][1]]}),Math.max(w,h));
  var out=make(w,h);out.data.fill(255);
  warp(out,src,Hinv,[0,0,w,h]);
  return out;
}
// JPEG 1枚を余白なしの1ページPDFにする
function makePdf(jpeg,w,h,dpi){
  var pw=(w*72/dpi).toFixed(2),ph=(h*72/dpi).toFixed(2),enc=new TextEncoder(),parts=[],pos=0,off=[];
  function put(x){var b=typeof x==='string'?enc.encode(x):x;parts.push(b);pos+=b.length;}
  function obj(n,body){off[n]=pos;put(n+' 0 obj\n'+body);}
  put('%PDF-1.4\n');
  obj(1,'<</Type/Catalog/Pages 2 0 R>>\nendobj\n');
  obj(2,'<</Type/Pages/Kids[3 0 R]/Count 1>>\nendobj\n');
  obj(3,'<</Type/Page/Parent 2 0 R/MediaBox[0 0 '+pw+' '+ph+']/Resources<</XObject<</I 4 0 R>>>>/Contents 5 0 R>>\nendobj\n');
  obj(4,'<</Type/XObject/Subtype/Image/Width '+w+'/Height '+h+'/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length '+jpeg.length+'>>\nstream\n');
  put(jpeg);put('\nendstream\nendobj\n');
  var c='q '+pw+' 0 0 '+ph+' 0 0 cm /I Do Q';
  obj(5,'<</Length '+c.length+'>>\nstream\n'+c+'\nendstream\nendobj\n');
  var xref=pos,t='xref\n0 6\n0000000000 65535 f \n';
  for(var i=1;i<=5;i++)t+=String(off[i]).padStart(10,'0')+' 00000 n \n';
  put(t+'trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n'+xref+'\n%%EOF\n');
  var all=new Uint8Array(pos),p=0;parts.forEach(function(b){all.set(b,p);p+=b.length;});
  return all;
}
// ---- 上から下に撮るとき: 90度寝かせて「左から右」として処理し、最後に起こす ----
function turn(img,cw,make){
  var w=img.width,h=img.height,out=make(h,w);
  var s=new Uint32Array(img.data.buffer,img.data.byteOffset,w*h),d=new Uint32Array(out.data.buffer,out.data.byteOffset,w*h);
  for(var y=0;y<h;y++)for(var x=0;x<w;x++)d[cw?x*h+(h-1-y):(w-1-x)*h+y]=s[y*w+x];
  return out;
}
function lay(width){return [0,1,0,-1,0,width-1,0,0,1];} // 立てた座標 → 寝かせた座標
function plain(w,h){return {data:new Uint8ClampedArray(w*h*4),width:w,height:h};}
// B(下の写真)の座標を A(上の写真)の座標へ移す変換
function matchDown(a,b){
  var m=match(turn(a,false,plain),turn(b,false,plain));
  if(m)m.H=mul(mul(inv(lay(a.width)),m.H),lay(b.width));
  return m;
}
function composeDown(imgs,steps,maxPixels,make){
  var r=imgs.map(function(im){return turn(im,false,make)});
  var st=steps.map(function(H,i){return mul(mul(lay(imgs[i].width),H),inv(lay(imgs[i+1].width)))});
  return turn(compose(r,st,maxPixels,make),true,make);
}
var api={matchDown:matchDown,composeDown:composeDown,match:match,compose:compose,findQuad:findQuad,crop:crop,makePdf:makePdf,ap:ap,mul:mul};
if(typeof module!=='undefined')module.exports=api;else root.Core=api;
})(this);

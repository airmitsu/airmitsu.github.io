// 画像処理(OpenCV.js を使用)。画像は {data:RGBA, width, height}
(function(root){
'use strict';
var OUTW=900; // 補正後の紙の幅(画素)
function cvx(){return root.cv;}
function ap(H,x,y){var z=H[6]*x+H[7]*y+H[8];return [(H[0]*x+H[1]*y+H[2])/z,(H[3]*x+H[4]*y+H[5])/z];}
function mul(A,B){var C=[],i,j;for(i=0;i<3;i++)for(j=0;j<3;j++)C[i*3+j]=A[i*3]*B[j]+A[i*3+1]*B[3+j]+A[i*3+2]*B[6+j];return C.map(function(v){return v/C[8]});}
function gray(img){var cv=cvx(),m=cv.matFromImageData(img),g=new cv.Mat();cv.cvtColor(m,g,cv.COLOR_RGBA2GRAY);m.delete();return g;}
function resize(m,w,h){var cv=cvx(),o=new cv.Mat();cv.resize(m,o,new cv.Size(Math.round(w),Math.round(h)),0,0,cv.INTER_AREA);return o;}

// ---- 紙の四隅の候補: 明るい紙の左右の端に直線を当てはめる ----
function paperQuad(img){
  var w=img.width,h=img.height,n=w*h,g=new Uint8Array(n),hist=new Array(256).fill(0),sum=0,i;
  for(i=0;i<n;i++){var v=(img.data[i*4]*3+img.data[i*4+1]*6+img.data[i*4+2])/10|0;g[i]=v;hist[v]++;sum+=v;}
  var wb=0,sb=0,best=0,th=128;
  for(i=0;i<256;i++){wb+=hist[i];if(!wb||wb===n)continue;sb+=i*hist[i];var d=sb/wb-(sum-sb)/(n-wb),s=wb*(n-wb)*d*d;if(s>best){best=s;th=i;}}
  var lab=new Int32Array(n),stack=new Int32Array(n),id=0,topId=0,topN=0;
  for(var st=0;st<n;st++){
    if(lab[st]||g[st]<=th)continue;
    var sp=0,c=0;stack[sp++]=st;lab[st]=++id;
    while(sp){var k=stack[--sp],x=k%w;c++;
      var nb=[x>0?k-1:-1,x<w-1?k+1:-1,k-w,k+w<n?k+w:-1];
      for(var q=0;q<4;q++){var m=nb[q];if(m>=0&&!lab[m]&&g[m]>th){lab[m]=id;stack[sp++]=m;}}}
    if(c>topN){topN=c;topId=id;}
  }
  var full=[[0,0],[w-1,0],[w-1,h-1],[0,h-1]];
  if(topN<n*0.1)return {quad:full,found:false};
  var rows=[];
  for(var y=0;y<h;y++){var a=-1,b=-1;for(var x2=0;x2<w;x2++)if(lab[y*w+x2]===topId){if(a<0)a=x2;b=x2;}if(a>=0)rows.push([y,a,b]);}
  var widths=rows.map(function(r){return r[2]-r[1]}).sort(function(p,q){return p-q}),med=widths[widths.length>>1];
  function fit(side){
    var P=rows.filter(function(r){return r[2]-r[1]>med*0.8&&(side===1?r[1]>1:r[2]<w-2)}).map(function(r){return [r[0],r[side]]});
    if(P.length<20)return null;
    var use=P,a,b;
    for(var it=0;it<4;it++){
      var my=0,mx=0;use.forEach(function(p){my+=p[0];mx+=p[1]});my/=use.length;mx/=use.length;
      var sxy=0,syy=0;use.forEach(function(p){sxy+=(p[0]-my)*(p[1]-mx);syy+=(p[0]-my)*(p[0]-my)});
      a=syy?sxy/syy:0;b=mx-a*my;
      var lim=[12,6,3,2][it],next=P.filter(function(p){return Math.abs(a*p[0]+b-p[1])<=lim});
      if(next.length<10)break;use=next;
    }
    return [a,b];
  }
  var L=fit(1),R=fit(2),found=!!(L&&R);
  L=L||[0,0];R=R||[0,w-1];
  // 紙の軸に直角な線で上下を決める
  var ax=(L[0]+R[0])/2,lo=1e9,hi=-1e9,topEdge=-1e9,botEdge=1e9;
  rows.forEach(function(r){[r[1],r[2]].forEach(function(x){var t=ax*x+r[0];lo=Math.min(lo,t);hi=Math.max(hi,t);});});
  if(rows[0][0]===0){for(var x3=rows[0][1];x3<=rows[0][2];x3+=rows[0][2]-rows[0][1]||1)topEdge=Math.max(topEdge,ax*x3);lo=Math.max(lo,topEdge);}
  var last=rows[rows.length-1];
  if(last[0]===h-1){botEdge=Math.min(ax*last[1],ax*last[2])+h-1;hi=Math.min(hi,botEdge);}
  function pt(E,t){var y=(t-ax*E[1])/(1+ax*E[0]);return [Math.max(0,Math.min(w-1,E[0]*y+E[1])),Math.max(0,Math.min(h-1,y))];}
  return {quad:[pt(L,lo),pt(R,lo),pt(R,hi),pt(L,hi)],found:found};
}
// 四隅(左上,右上,右下,左下)を、幅 OUTW のまっすぐな紙に直す
function rectify(img,quad){
  var cv=cvx();
  function len(a,b){return Math.hypot(quad[a][0]-quad[b][0],quad[a][1]-quad[b][1]);}
  var W=OUTW,H=Math.max(16,Math.min(8000,Math.round(W*(len(0,3)+len(1,2))/(len(0,1)+len(3,2)))));
  var src=cv.matFromImageData(img),dst=new cv.Mat();
  var s=cv.matFromArray(4,1,cv.CV_32FC2,[].concat.apply([],quad)),d=cv.matFromArray(4,1,cv.CV_32FC2,[0,0,W,0,W,H,0,H]);
  var M=cv.getPerspectiveTransform(s,d);
  cv.warpPerspective(src,dst,M,new cv.Size(W,H),cv.INTER_CUBIC,cv.BORDER_REPLICATE);
  var out={data:new Uint8ClampedArray(dst.data),width:W,height:H};
  [src,dst,s,d,M].forEach(function(m){m.delete()});
  return out;
}
// 影や照明のむらをならして、写真ごとの紙の明るさをそろえる(色味は変えない)
function level(img){
  var cv=cvx(),g=gray(img),s=resize(g,g.cols/8,g.rows/8),bg=new cv.Mat(),big=new cv.Mat();
  var k=cv.getStructuringElement(cv.MORPH_RECT,new cv.Size(15,15));
  cv.dilate(s,bg,k);cv.GaussianBlur(bg,bg,new cv.Size(0,0),5);
  cv.resize(bg,big,new cv.Size(img.width,img.height),0,0,cv.INTER_LINEAR);
  var d=img.data,b=big.data;
  for(var i=0;i<b.length;i++){var a=Math.max(0.85,Math.min(1.8,238/(b[i]||1))),p=i*4;d[p]*=a;d[p+1]*=a;d[p+2]*=a;}
  [g,s,bg,big,k].forEach(function(m){m.delete()});
  return img;
}
// ---- 位置合わせ ----
function corr(ga,gb,H){
  var n=0,a=0,b=0,aa=0,bb=0,ab=0,A=ga.data,B=gb.data,w=gb.cols,h=gb.rows,aw=ga.cols,ah=ga.rows;
  for(var y=2;y<h-2;y+=2)for(var x=6;x<w-6;x+=2){
    var p=ap(H,x,y),u=p[0]+0.5|0,v=p[1]+0.5|0;
    if(u<0||v<0||u>=aw||v>=ah)continue;
    var i=A[v*aw+u],j=B[y*w+x];n++;a+=i;b+=j;aa+=i*i;bb+=j*j;ab+=i*j;
  }
  if(n<600)return -1;
  return (ab/n-a/n*b/n)/Math.sqrt((aa/n-a*a/n/n)*(bb/n-b*b/n/n)||1);
}
// 明るさのむらを除いて文字を強調する
function flat(g){
  var cv=cvx(),f=new cv.Mat(),m=new cv.Mat(),o=new cv.Mat();
  g.convertTo(f,cv.CV_32F);cv.GaussianBlur(f,m,new cv.Size(0,0),8);cv.subtract(f,m,f);
  f.convertTo(o,cv.CV_8U,3,128);f.delete();m.delete();return o;
}
function coarse(a,b){
  var cv=cvx(),list=[];
  [0.9,0.93,0.96,0.98,1,1.02,1.04,1.07,1.1].forEach(function(s){
    var bs=resize(b,b.cols*s,b.rows*s),margin=14,tw=Math.min(bs.cols,a.cols)-margin*2;
    [0,40,90].forEach(function(y0){
      var th=48;if(y0+th>bs.rows||th>a.rows)return;
      var t=bs.roi(new cv.Rect(margin,y0,tw,th)),res=new cv.Mat(),mask=new cv.Mat();
      cv.matchTemplate(a,t,res,cv.TM_CCOEFF_NORMED);
      for(var k=0;k<4;k++){
        var mm=cv.minMaxLoc(res,mask),p=mm.maxLoc;if(!(mm.maxVal>0.2))break;
        list.push([1*s,0,p.x-margin*s,0,s,p.y-y0,0,0,1]);
        cv.rectangle(res,new cv.Point(p.x-20,p.y-8),new cv.Point(p.x+20,p.y+8),new cv.Scalar(-1),-1);
      }
      t.delete();res.delete();mask.delete();
    });
    bs.delete();
  });
  list.forEach(function(H){H.score=H[5]>0?corr(a,b,H):-1;});
  list.sort(function(p,q){return q.score-p.score});
  return list.slice(0,3);
}
function blocks(a,b,H,R){
  var cv=cvx(),P=[],bw=96,bh=32,mask=new cv.Mat();
  // B を A の向き・大きさに合わせてから小片を探す
  var M=cv.matFromArray(3,3,cv.CV_64F,H),wb=new cv.Mat();
  cv.warpPerspective(b,wb,M,new cv.Size(a.cols,a.rows),cv.INTER_LINEAR,cv.BORDER_CONSTANT,new cv.Scalar(128));
  var det=cv.matFromArray(3,3,cv.CV_64F,H),inv=new cv.Mat();cv.invert(det,inv);var Hi=Array.from(inv.data64F);
  for(var y=R;y+bh+R<a.rows;y+=18)for(var x=R;x+bw+R<=a.cols;x+=Math.max(1,(a.cols-bw-2*R)/6|0)){
    var ok=[[x,y],[x+bw,y],[x,y+bh],[x+bw,y+bh]].every(function(c){var q=ap(Hi,c[0],c[1]);return q[0]>=0&&q[1]>=0&&q[0]<b.cols&&q[1]<b.rows});
    if(!ok)continue;
    var t=wb.roi(new cv.Rect(x,y,bw,bh)),mean=new cv.Mat(),sd=new cv.Mat();cv.meanStdDev(t,mean,sd);
    if(sd.data64F[0]>12){
      var area=a.roi(new cv.Rect(x-R,y-R,bw+2*R,bh+2*R)),res=new cv.Mat();
      cv.matchTemplate(area,t,res,cv.TM_CCOEFF_NORMED);
      var mm=cv.minMaxLoc(res,mask),p=mm.maxLoc;
      if(mm.maxVal>0.45&&p.x>0&&p.y>0&&p.x<2*R&&p.y<2*R){
        var src=ap(Hi,x+bw/2,y+bh/2);
        P.push([src[0],src[1],x+bw/2+p.x-R,y+bh/2+p.y-R]);
      }
      area.delete();res.delete();
    }
    t.delete();mean.delete();sd.delete();
  }
  [mask,M,wb,det,inv].forEach(function(m){m.delete()});
  return P;
}
function fitH(P){
  var cv=cvx();if(P.length<8)return null;
  var s=cv.matFromArray(P.length,1,cv.CV_32FC2,[].concat.apply([],P.map(function(p){return [p[0],p[1]]})));
  var d=cv.matFromArray(P.length,1,cv.CV_32FC2,[].concat.apply([],P.map(function(p){return [p[2],p[3]]})));
  var mask=new cv.Mat(),H=cv.findHomography(s,d,cv.RANSAC,2.5,mask),out=null,n=0;
  if(H.rows===3){out=Array.from(H.data64F);for(var i=0;i<mask.rows;i++)n+=mask.data[i];}
  [s,d,mask,H].forEach(function(m){m.delete()});
  return out&&{H:out,n:n};
}
// B(下の紙)の座標を A(上の紙)の座標へ移す変換。だめなら null
function match(imgA,imgB){
  var cv=cvx(),ga=gray(imgA),gb=gray(imgB);
  var ha=resize(ga,ga.cols/2,ga.rows/2),hb=resize(gb,gb.cols/2,gb.rows/2);
  var fa=flat(ha),fb=flat(hb),best=null;
  coarse(fa,fb).forEach(function(c){
    var H=c.slice(0,9),score=c.score,count=0;
    [14,6].forEach(function(R){
      var f=fitH(blocks(fa,fb,H,R));if(!f||f.n<8)return;
      // 極端な変形(外れ値に引っ張られた結果)は採らない
      var sane=[[0,0],[fb.cols,0],[fb.cols,fb.rows],[0,fb.rows]].every(function(p){var u=ap(c,p[0],p[1]),v=ap(f.H,p[0],p[1]);return Math.hypot(u[0]-v[0],u[1]-v[1])<fb.cols*0.12});
      var sc=corr(fa,fb,f.H);
      if(sane&&sc>score-0.02){H=f.H;score=sc;count=f.n;}
    });
    if(!best||score>best.score)best={H:H,score:score,count:count};
  });
  [ga,gb,ha,hb,fa,fb].forEach(function(m){m.delete()});
  if(!best||best.score<0.25||best.count<8)return null;
  best.H=mul(mul([2,0,0,0,2,0,0,0,1],best.H),[0.5,0,0,0,0.5,0,0,0,1]);
  return best;
}
// ---- 結合 ----
function compose(strips,steps,maxPixels){
  var cv=cvx(),T=[[1,0,0,0,1,0,0,0,1]],i;
  for(i=1;i<strips.length;i++)T.push(mul(T[i-1],steps[i-1]));
  var ext=strips.map(function(s,k){var ys=[[0,0],[s.width,0],[s.width,s.height],[0,s.height]].map(function(p){return ap(T[k],p[0],p[1])[1]});return [Math.min.apply(0,ys),Math.max.apply(0,ys)];});
  var W=strips[0].width,H=Math.round(Math.max.apply(0,ext.map(function(e){return e[1]})));
  H=Math.max(16,Math.min(H,Math.floor(maxPixels/W)));
  var out={data:new Uint8ClampedArray(W*H*4).fill(255),width:W,height:H},d=out.data,bottom=0;
  strips.forEach(function(s,k){
    var src=cv.matFromImageData(s),dst=new cv.Mat(),M=cv.matFromArray(3,3,cv.CV_64F,T[k]);
    cv.warpPerspective(src,dst,M,new cv.Size(W,H),cv.INTER_CUBIC,cv.BORDER_CONSTANT,new cv.Scalar(0,0,0,0));
    var b=dst.data,y0=Math.max(0,Math.floor(ext[k][0])),y1=Math.min(H,Math.ceil(ext[k][1])),seam=-1,gain=1,x,y;
    if(k){
      // 重なりの中で、2枚の差が小さく文字の無い行(行間)を境目にする
      var from=y0+4,to=Math.max(from,Math.min(bottom,y1)-4),pad=(to-from)*0.12,cost=1e18,sa=0,sb=0;
      for(y=Math.round(from+pad);y<=to-pad;y++){
        var c=0;
        for(var dy=-3;dy<=3;dy++)for(x=8;x<W-8;x+=3){var o=((y+dy)*W+x)*4;if(b[o+3]<250)continue;c+=Math.abs(d[o+1]-b[o+1])*2+Math.abs(b[o+1]-b[o+13])+Math.abs(d[o+1]-d[o+13]);}
        if(c<cost){cost=c;seam=y;}
      }
      if(seam<0)seam=(from+to)>>1;
      for(y=from;y<to;y+=3)for(x=8;x<W-8;x+=5){var q=(y*W+x)*4;if(b[q+3]>250){sa+=d[q+1];sb+=b[q+1];}}
      if(sb)gain=Math.max(0.85,Math.min(1.18,sa/sb));
    }
    for(y=Math.max(y0,seam-3);y<y1;y++)for(x=0;x<W;x++){
      var p=(y*W+x)*4;if(b[p+3]<128)continue;
      var al=k&&y<bottom?Math.min(1,(y-seam)/6+0.5):1;if(al<=0)continue;
      for(var ch=0;ch<3;ch++)d[p+ch]=d[p+ch]*(1-al)+b[p+ch]*gain*al;
    }
    bottom=Math.max(bottom,y1);
    src.delete();dst.delete();M.delete();
  });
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
var api={paperQuad:paperQuad,rectify:rectify,level:level,match:match,compose:compose,makePdf:makePdf,ap:ap,mul:mul,OUTW:OUTW};
if(typeof module!=='undefined')module.exports=api;else root.Core=api;
})(typeof globalThis!=='undefined'?globalThis:this);

import { axes, clamp, limits, measure, createGame, seatFeet, circularBubbleOffset, flatBubbleOffset, screwHeightChange, screwHeightFromTravel, tightenPlate, plummetScale, centeringScore, horizontalScore, levelCorrectionAxis, score, timedScore, timeLimit } from './model.mjs?v=53';
import { createHistory, summarize } from './history.mjs?v=53';

const $ = id => document.getElementById(id);
const history=createHistory({
  getItem:key=>localStorage.getItem(key),
  setItem:(key,value)=>localStorage.setItem(key,value)
});
const partButtons = [...document.querySelectorAll('[data-part]')];
const plateButtons = [...document.querySelectorAll('[data-plate]')];
const knobCenters = [[110,34],[165,115],[55,115]];
const knobLabels = [1,3,2];
const footOffsets=[
  [[15,12],[-15,12]],
  [[22,8],[22,8]],
  [[-22,-4],[22,-4]],
  [[-22,8],[-22,8]],
  [[-25,-14],[25,-14]]
];
const bounds=[[18,202],[18,137]];
const planOrigin=[110,72];
const planScale=[.14,.115];
const plateScale=.6;
const lowerSlideGain=.25;
const lowerRotationGain=.25;
let round=0;
let footPoints, started, plateView, lastPlate, plateMoved;
const NS = 'http://www.w3.org/2000/svg';
let game, reading, active, setup, finished, review, azimuth, startTime;
let bubbleTilt, bubbleVelocity, animation=0, lastFrame=0;
const pointers = new Map();
const bubbleHolds = new Set();
let installPrompt;

for(const area of document.querySelectorAll('main > header, .board, main > footer')) {
  area.addEventListener('contextmenu',event=>event.preventDefault());
}

function svgNode(parent,name,attrs) {
  const node=document.createElementNS(NS,name);
  for(const [key,val] of Object.entries(attrs)) node.setAttribute(key,val);
  parent.append(node);
  return node;
}
function translate(node,x,y) { node.setAttribute('transform',`translate(${x} ${y})`); }
const feetNodes=axes.map((_,i)=>{
  const stem=svgNode($('legs'),'line',{stroke:'#8fa2ad','stroke-width':6,'stroke-linecap':'round'});
  const outer=svgNode($('legs'),'line',{stroke:'#3a515f','stroke-width':10,'stroke-linecap':'round'});
  const foot=svgNode($('legs'),'g',{});
  svgNode(foot,'circle',{r:18,class:'blue'});
  const text=svgNode(foot,'text',{'text-anchor':'middle',y:4});
  text.textContent=String(i+1);
  return {stem,outer,foot,text};
});
knobCenters.forEach(([x,y],i)=>{
  const group=svgNode($('knobs'),'g',{});
  svgNode(group,'circle',{cx:x,cy:y,r:26,class:'blue'});
  const label=svgNode(group,'text',{x,y:y+3,'text-anchor':'middle'});
  label.textContent=String(knobLabels[i]);
});

function newRound() {
  game=createGame();
  const offsets=footOffsets[round++ % footOffsets.length];
  footPoints=game.feet.map((foot,index)=>{
    const point=planPoint(foot);
    return index===0?point:point.map((value,i)=>clamp(value+offsets[index-1][i],...bounds[i]));
  });
  for(const index of [1,2]) game.feet[index]=footAt(footPoints[index]);
  reading=measure(game);
  setup=true; started=false; finished=false; review=false; plateView=null; lastPlate=null; plateMoved=false; active=new Set(); azimuth=Math.random()*2*Math.PI;
  stopBubble();
  pointers.clear();
  bubbleHolds.clear();
  render();
  showTime();
}
function visible(id,on) { $(id).classList.toggle('off',!on); }
function momentaryBubble() {
  return started && setup && !finished && active.has(4);
}
function render() {
  const peeking=momentaryBubble() && bubbleHolds.size>0;
  const bubbleVisible=active.has(3) || peeking;
  const opticVisible=active.has(4) && !peeking;
  for(const button of partButtons) {
    const id=+button.dataset.part;
    const selected=id===6?Boolean(plateView):id===3?bubbleVisible:id===4?opticVisible:active.has(id);
    const disabled=finished || !started || (setup && id!==3);
    button.setAttribute('aria-pressed',String(selected));
    button.setAttribute('aria-disabled',String(disabled));
    if(button.tagName==='BUTTON') button.disabled=disabled;
  }
  for(const panel of document.querySelectorAll('[data-color]')) {
    const id=+panel.dataset.color;
    const selected=panel.id==='platePanel'?plateView==='lower' && active.has(5):id===3?bubbleVisible:id===4?opticVisible:active.has(id);
    panel.classList.toggle('active',selected || (started && setup && id===1));
  }
  $('start').hidden=started;
  $('lock').hidden=!started || !setup || finished;
  $('finish').hidden=!started || setup || finished;
  $('showResult').hidden=!review;
  $('showSetup').hidden=!review;
  visible('legContent',review || (started && !finished && (setup || active.has(1))));
  visible('screwContent',review || active.has(2));
  visible('bubbleView',review || bubbleVisible);
  visible('opticView',review || opticVisible);
  for(const button of plateButtons) {
    button.disabled=!started || setup || finished;
    button.setAttribute('aria-pressed',String(plateView===button.dataset.plate));
  }
  visible('tube',plateView==='upper');
  visible('upper',plateView==='upper');
  visible('lowerPoints',plateView==='lower');
  visible('lowerHint',plateView==='lower');
  visible('slide',Boolean(plateView));
  translate($('plate'),game.slide[0]*plateScale,game.slide[1]*plateScale);
  $('lowerPoints').setAttribute('transform',`rotate(${game.plateRotation*180/Math.PI} 110 77)`);
  $('upper').setAttribute('transform',`rotate(${(azimuth+game.plateRotation)*180/Math.PI} 110 77)`);
  feetNodes.forEach(({stem,outer,foot,text},i)=>{
    const [x,y]=legPoint(i);
    const [hx,hy]=planPoint(reading.hinges[i]);
    translate(foot,x,y);
    const extension=(game.lengths[i]-game.nominal)/limits.leg;
    const joint=.59-extension*.31;
    for(const line of [stem,outer]) {
      line.setAttribute('x1',hx);
      line.setAttribute('y1',hy);
    }
    stem.setAttribute('x2',x);
    stem.setAttribute('y2',y);
    outer.setAttribute('x2',hx+(x-hx)*joint);
    outer.setAttribute('y2',hy+(y-hy)*joint);
    const held=[...pointers.values()].some(pointer=>pointer.id==='legs' && pointer.index===i);
    outer.setAttribute('stroke',held?'#156044':'#3a515f');
    foot.firstChild.style.fill=setup && i===0?'#aab8c2':held?'#8fd6ac':'';
    text.textContent=setup?(i===0?'固定':'移動'):String(i+1);
  });
  translate($('bubble'),...circularBubbleOffset(reading.tilt,setup));
  renderFlatBubble();
  translate($('mark'),110+reading.projection[0]*plummetScale,77+reading.projection[1]*plummetScale);
  $('centeringBoundary').setAttribute('points',reading.centeringBoundary.map(([x,y])=>
    `${110+x*plummetScale},${77+y*plummetScale}`).join(' '));
  if(!finished) showLiveScore();
}
function legPoint(i) {
  return footPoints[i];
}
function planPoint([x,y]) {
  return [planOrigin[0]+x*planScale[0],planOrigin[1]+y*planScale[1]];
}
function footAt(point) {
  return point.map((value,i)=>(value-planOrigin[i])/planScale[i]);
}
function renderFlatBubble() {
  $('flatBubble').setAttribute('cx',110+flatBubbleOffset(bubbleTilt,azimuth));
}
function stopBubble() {
  if(animation) cancelAnimationFrame(animation);
  animation=0;
  lastFrame=0;
  bubbleTilt=[...reading.tilt];
  bubbleVelocity=[0,0];
}
function advanceBubble(now) {
  const elapsed=lastFrame?Math.min((now-lastFrame)/1000,.05):1/60;
  lastFrame=now;
  const count=Math.max(1,Math.ceil(elapsed*240));
  const dt=elapsed/count;
  for(let step=0;step<count;step++) {
    for(let i=0;i<2;i++) {
      bubbleVelocity[i]+=(225*(reading.tilt[i]-bubbleTilt[i])-11*bubbleVelocity[i])*dt;
      bubbleTilt[i]+=bubbleVelocity[i]*dt;
    }
  }
  if(bubbleTilt.every((value,i)=>Math.abs(value-reading.tilt[i])<.0000001 && Math.abs(bubbleVelocity[i])<.000001)) {
    stopBubble();
  } else {
    animation=requestAnimationFrame(advanceBubble);
  }
  renderFlatBubble();
}
const excludes={
  1:[2,5], 2:[1,3], 3:[2,4,5,6], 4:[3,6], 5:[1,3,6], 6:[3,4,5]
};
function activateTool(id) {
  for(const other of excludes[id]) active.delete(other);
  active.add(id);
  if(!active.has(5)) finishPlateMove();
  if(id===5 || id===6) {
    plateView=id===5?'lower':'upper';
    lastPlate=plateView;
  } else if(!active.has(5) && !active.has(6)) {
    plateView=null;
  }
}
function selectPlate(view) {
  activateTool(view==='lower'?5:6);
}
function finishPlateMove() {
  if(!plateMoved) return;
  plateMoved=false;
  reading=tightenPlate(game);
  stopBubble();
}
function closePlate() {
  finishPlateMove();
  plateView=null;
  active.delete(5);
  active.delete(6);
}
function toggle(id) {
  if(pointers.size || (id===3 && momentaryBubble())) return;
  if(id===6) {
    if(plateView) closePlate();
    else selectPlate(lastPlate ?? 'lower');
  } else if(active.delete(id)) {
    if(id===5) closePlate();
  } else {
    activateTool(id);
  }
  render();
}
function beginBubbleHold(token) {
  if(!momentaryBubble()) return false;
  bubbleHolds.add(token);
  render();
  return true;
}
function endBubbleHold(token) {
  if(bubbleHolds.delete(token)) render();
}
function bindBubbleHold(element,accept=()=>true) {
  element.addEventListener('pointerdown',event=>{
    if(event.button!==0 || !accept(event) || !beginBubbleHold(event.pointerId)) return;
    event.preventDefault();
    element.setPointerCapture(event.pointerId);
  });
  for(const type of ['pointerup','pointercancel','lostpointercapture']) {
    element.addEventListener(type,event=>endBubbleHold(event.pointerId));
  }
  element.addEventListener('contextmenu',event=>{
    if(momentaryBubble() && accept(event)) event.preventDefault();
  });
}
window.addEventListener('blur',()=>{
  if(!bubbleHolds.size) return;
  bubbleHolds.clear();
  render();
});
partButtons.forEach(button=>{
  const activate=()=>{
    if(button.getAttribute('aria-disabled')==='true') return;
    toggle(+button.dataset.part);
  };
  if(+button.dataset.part===3) {
    bindBubbleHold(button);
    button.addEventListener('keydown',event=>{
      if((event.key==='Enter' || event.key===' ') && beginBubbleHold(button)) event.preventDefault();
    });
    button.addEventListener('keyup',event=>{
      if((event.key==='Enter' || event.key===' ') && bubbleHolds.has(button)) {
        event.preventDefault();
        endBubbleHold(button);
      }
    });
    button.addEventListener('blur',()=>endBubbleHold(button));
  }
  button.addEventListener('click',activate);
  if(button.tagName!=='BUTTON') button.addEventListener('keydown',event=>{
    if(event.key!=='Enter' && event.key!==' ') return;
    event.preventDefault();
    activate();
  });
});
for(const panel of document.querySelectorAll('[data-color]')) {
  const button=panel.querySelector('.panel-toggle');
  if(!button) continue;
  if(+button.dataset.part===3) bindBubbleHold(panel,event=>!event.target.closest('button'));
  panel.addEventListener('click',event=>{
    if(event.target.closest('button, svg') || button.disabled) return;
    toggle(+button.dataset.part);
  });
}
for(const button of plateButtons) {
  button.addEventListener('click',()=>{
    if(button.disabled || pointers.size) return;
    const view=button.dataset.plate;
    selectPlate(view);
    render();
  });
}
$('start').onclick=()=>{
  started=true;
  activateTool(4);
  startTime=performance.now();
  render();
  showTime();
};
$('lock').onclick=()=>{
  if(!started || !setup || finished || timeExpired()) return;
  const seated=seatFeet(game);
  if(!seated) return;
  reading=seated;
  stopBubble();
  setup=false;
  activateTool(1);
  pointers.clear();
  bubbleHolds.clear();
  render();
};

function point(event,svg) {
  const local=new DOMPoint(event.clientX,event.clientY).matrixTransform(svg.getScreenCTM().inverse());
  return [local.x,local.y];
}
function nearest(position,centers) {
  const distances=centers.map(([x,y])=>Math.hypot(position[0]-x,position[1]-y));
  return distances.indexOf(Math.min(...distances));
}
function closestLeg([px,py]) {
  const distances=footPoints.map(([fx,fy],i)=>{
    const [hx,hy]=planPoint(reading.hinges[i]);
    const dx=fx-hx,dy=fy-hy;
    const t=clamp(((px-hx)*dx+(py-hy)*dy)/(dx*dx+dy*dy||1),0,1);
    return Math.hypot(px-hx-t*dx,py-hy-t*dy);
  });
  const distance=Math.min(...distances);
  return distance<=19?distances.indexOf(distance):null;
}
function bind(id,onStart,onMove) {
  const svg=$(id);
  svg.addEventListener('pointerdown',event=>{
    if(!started || finished || event.button!==0 || timeExpired()) return;
    const position=point(event,svg), index=onStart(position);
    if(index===null || [...pointers.values()].some(p=>p.id===id && p.index===index)) return;
    event.preventDefault();
    svg.setPointerCapture(event.pointerId);
    const session={id,index,position,setup};
    if(id==='knobs') {
      const matrix=svg.getScreenCTM();
      session.screenScale=Math.hypot(matrix.a,matrix.b);
      const [x,y]=knobCenters[index];
      session.centerGrip=Math.hypot(position[0]-x,position[1]-y)<=12;
    }
    if(event.pointerType==='touch' && id==='legs') {
      session.touch={x:event.clientX,y:event.clientY,startedAt:event.timeStamp,dragging:false};
    }
    if(id==='legs' && !setup) {
      session.origin=position;
      session.startLength=game.lengths[index];
      const [hx,hy]=planPoint(reading.hinges[index]);
      const [fx,fy]=legPoint(index);
      const length=Math.hypot(fx-hx,fy-hy);
      session.direction=length?[(fx-hx)/length,(fy-hy)/length]:axes[index];
    }
    pointers.set(event.pointerId,session);
    if(id==='legs') render();
  });
  const apply=(session,position)=>{
    onMove(session,position);
    session.position=position;
  };
  svg.addEventListener('pointermove',event=>{
    const session=pointers.get(event.pointerId);
    if(!session || session.id!==id || session.setup!==setup || finished || timeExpired()) return;
    const position=point(event,svg);
    if(!session.touch) {
      apply(session,position);
      return;
    }
    const touch=session.touch;
    const x=event.clientX,y=event.clientY;
    if(!touch.dragging) {
      const held=event.timeStamp-touch.startedAt>=75;
      if(Math.hypot(x-touch.x,y-touch.y)<(held?5:12)) return;
      touch.dragging=true;
    }
    const sample={x,y,position};
    touch.pending=sample;
    // Delay each sample slightly so release jitter can be discarded without
    // imposing a minimum movement on an active drag.
    setTimeout(()=>{
      if(pointers.get(event.pointerId)!==session || finished || timeExpired()) return;
      touch.x=sample.x;
      touch.y=sample.y;
      if(touch.pending===sample) touch.pending=null;
      apply(session,sample.position);
    },32);
  });
  for(const end of ['pointerup','pointercancel','lostpointercapture']) {
    svg.addEventListener(end,event=>{
      const session=pointers.get(event.pointerId);
      if(session?.id!==id) return;
      pointers.delete(event.pointerId);
      const touch=session.touch;
      const last=touch?.pending;
      if(end==='pointerup' && last && !finished && !timeExpired() &&
        Math.hypot(last.x-touch.x,last.y-touch.y)>=5) {
        apply(session,last.position);
      } else if(id==='legs') render();
    });
  }
}
function update(apply,revert,animate=false) {
  apply();
  const next=measure(game);
  if(next) {
    reading=next;
    if(animate) {
      if(!animation) animation=requestAnimationFrame(advanceBubble);
    } else {
      stopBubble();
    }
  } else revert();
  render();
}
bind('legs',position=>{
  if(!setup && !active.has(1)) return null;
  if(!setup) return closestLeg(position);
  const available=[1,2].filter(i=>![...pointers.values()].some(p=>p.id==='legs' && p.index===i));
  if(!available.length) return null;
  const index=available[nearest(position,available.map(legPoint))];
  return Math.hypot(position[0]-footPoints[index][0],position[1]-footPoints[index][1])<=23?index:null;
},({index,position:[x,y],origin,startLength,direction},[nextX,nextY])=>{
  if(!setup && !active.has(1)) return;
  const dx=nextX-x,dy=nextY-y;
  if(setup) {
    const before=footPoints[index];
    const next=before.map((v,i)=>clamp(v+[dx,dy][i],...bounds[i]));
    const previousFoot=game.feet[index];
    update(()=>{
      footPoints[index]=next;
      game.feet[index]=footAt(next);
    },()=>{
      footPoints[index]=before;
      game.feet[index]=previousFoot;
    });
  } else {
    const original=game.lengths[index];
    const travel=(nextX-origin[0])*direction[0]+(nextY-origin[1])*direction[1];
    const change=travel*(.38+Math.min(.52,Math.abs(travel)*.006));
    const min=game.nominal-limits.leg,max=game.nominal+limits.leg;
    update(()=>{game.lengths[index]=clamp(startLength+change,min,max);},()=>{game.lengths[index]=original;});
  }
});
bind('knobs',position=>active.has(2)?nearest(position,knobCenters):null,
({index,position,screenScale,centerGrip},next)=>{
  if(!active.has(2)) return;
  const change=centerGrip
    ?screwHeightFromTravel((next[0]-position[0])*screenScale)
    :screwHeightChange(position,next,knobCenters[index],screenScale);
  if(!change) return;
  const original=game.screws[index];
  update(()=>{game.screws[index]=clamp(original+change,-limits.screw,limits.screw);},
    ()=>{game.screws[index]=original;},true);
});
bind('slide',()=>plateView==='upper'?0:null,({position:[x,y]},[nextX,nextY])=>{
  const cx=110+game.slide[0]*plateScale,cy=77+game.slide[1]*plateScale;
  const nearCenter=Math.min(Math.hypot(x-cx,y-cy),Math.hypot(nextX-cx,nextY-cy))<8;
  const delta=nearCenter?(nextX-x)/38:Math.atan2(nextY-cy,nextX-cx)-Math.atan2(y-cy,x-cx);
  azimuth=Math.atan2(Math.sin(azimuth+delta),Math.cos(azimuth+delta));
  render();
});

function moveLowerPlate(start,offset,angle) {
  const previousSlide=game.slide;
  const previousRotation=game.plateRotation;
  const next=start.slide.map((value,i)=>value+offset[i]*lowerSlideGain/plateScale);
  const scale=Math.min(1,limits.slide/(Math.hypot(...next)||1));
  const position=next.map(value=>value*scale);
  const rotation=start.rotation+angle;
  if(Math.hypot(position[0]-previousSlide[0],position[1]-previousSlide[1])<1e-6 &&
    Math.abs(rotation-previousRotation)<1e-6) return;
  update(()=>{
    game.slide=position;
    game.plateRotation=rotation;
  },()=>{
    game.slide=previousSlide;
    game.plateRotation=previousRotation;
  });
  if(game.slide===position) plateMoved=true;
}

function lowerGripPose([a,b]) {
  return {
    center:a.position.map((value,i)=>(value+b.position[i])/2),
    angle:Math.atan2(b.position[1]-a.position[1],b.position[0]-a.position[0])
  };
}

function bindLowerPlate(svg) {
  let gesture=null;
  const gripSessions=()=>[...pointers.values()].filter(session=>session.id==='lower');
  svg.addEventListener('pointerdown',event=>{
    if(!started || finished || plateView!=='lower' || event.button!==0 || timeExpired()) return;
    const position=point(event,svg);
    const contacts=gripSessions();
    const mouse=event.pointerType==='mouse';
    if(mouse) {
      const center=[110+game.slide[0]*plateScale,77+game.slide[1]*plateScale];
      if(contacts.length || Math.hypot(position[0]-center[0],position[1]-center[1])>44) return;
    } else if(contacts.length>=2 || contacts.some(contact=>contact.mouse)) return;
    event.preventDefault();
    svg.setPointerCapture(event.pointerId);
    const session={id:'lower',position,mouse};
    pointers.set(event.pointerId,session);
    const origin={slide:game.slide,rotation:game.plateRotation};
    if(mouse) {
      gesture={...origin,center:position};
    } else if(contacts.length===1) {
      gesture={...origin,...lowerGripPose([contacts[0],session]),turn:0};
    } else {
      gesture=null;
    }
  });
  svg.addEventListener('pointermove',event=>{
    const session=pointers.get(event.pointerId);
    if(session?.id!=='lower' || finished || timeExpired()) return;
    const position=point(event,svg);
    const start=gesture;
    if(!start) {
      session.position=position;
      return;
    }
    if(session.mouse) {
      const offset=position.map((value,i)=>value-start.center[i]);
      moveLowerPlate(start,offset,0);
      return;
    }
    // Leave the last few milliseconds out when a finger lifts.
    setTimeout(()=>{
      if(gesture!==start || pointers.get(event.pointerId)!==session || finished || timeExpired()) return;
      session.position=position;
      const {center,angle}=lowerGripPose(gripSessions());
      const step=angle-start.angle;
      // Accumulate the shortest change between samples to cross ±180° smoothly.
      start.turn+=Math.atan2(Math.sin(step),Math.cos(step));
      start.angle=angle;
      moveLowerPlate(start,center.map((value,i)=>value-start.center[i]),start.turn*lowerRotationGain);
    },32);
  });
  for(const type of ['pointerup','pointercancel','lostpointercapture']) {
    svg.addEventListener(type,event=>{
      const session=pointers.get(event.pointerId);
      if(session?.id!=='lower') return;
      pointers.delete(event.pointerId);
      gesture=null;
    });
  }
}
bindLowerPlate($('slide'));

function elapsedSeconds() {
  return started?Math.floor((performance.now()-startTime)/1000):0;
}
function showTime(seconds=elapsedSeconds()) {
  const elapsed=Math.min(timeLimit,seconds);
  $('timer').textContent=formatTime(elapsed);
  if(!finished) showLiveScore(seconds);
}
function showLiveScore(seconds=elapsedSeconds()) {
  const value=started && seconds<timeLimit
    ?`${timedScore(score(reading),seconds).total} 点`
    :'— 点';
  const display=$('liveScore');
  if(display.textContent!==value) display.textContent=value;
}
function formatTime(seconds) {
  return [Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
}
function renderHistory() {
  const stats=summarize(history.records);
  const target=$('historyContent');
  if(!stats) {
    target.textContent='記録はまだありません。';
    return;
  }
  const metrics=[
    ['点数','score',n=>`${n} 点`,false],
    ['時間','seconds',formatTime,true],
    ['求心のずれ','centering',n=>`${n.toFixed(1)} mm`,true],
    ['水平の傾き','angle',n=>`${n.toFixed(1)} 秒角`,true]
  ];
  const extremes=metrics.map(([label,field,format,smallerIsBetter])=>{
    const [min,max]=stats.extrema[field];
    return `<tr><th scope="row">${label}</th><td>${format(smallerIsBetter?min:max)}</td><td>${format(smallerIsBetter?max:min)}</td></tr>`;
  });
  const rounds=stats.recent.map((record,index)=>`<tr><th scope="row">${index===0?'最新':index+1}</th><td>${record.score}</td><td>${formatTime(record.seconds)}</td><td>${record.centering.toFixed(1)}</td><td>${record.angle.toFixed(1)}</td></tr>`);
  target.innerHTML=`<h3>直近 ${stats.recent.length} 回</h3>
    <p>平均 ${stats.average.toFixed(1)} 点</p>
    <table><thead><tr><th scope="col">順</th><th scope="col">点数</th><th scope="col">時間</th><th scope="col">求心 mm</th><th scope="col">水平 秒角</th></tr></thead><tbody>${rounds.join('')}</tbody></table>
    <h3>全記録（${history.records.length} 回）</h3>
    <table><thead><tr><th scope="col">項目</th><th scope="col">最高</th><th scope="col">最低</th></tr></thead><tbody>${extremes.join('')}</tbody></table>`;
}
function endRound(seconds) {
  showTime(seconds);
  finished=true;
  active.clear();
  bubbleHolds.clear();
  closePlate();
  pointers.clear();
  stopBubble();
}
function timeExpired(seconds=elapsedSeconds()) {
  if(seconds<timeLimit) return false;
  endRound(timeLimit);
  $('resultTitle').textContent='時間切れ';
  $('history').hidden=true;
  $('score').textContent='';
  $('resultBreakdown').hidden=true;
  render();
  openResult();
  return true;
}
$('finish').onclick=()=>{
  if(!started || setup || finished) return;
  const seconds=elapsedSeconds();
  if(timeExpired(seconds)) return;
  endRound(seconds);
  review=true;
  plateView='upper';
  const base=score(reading);
  const {adjustment,total}=timedScore(base,seconds);
  const saved=history.add({score:total,seconds,centering:reading.centering,angle:reading.angle});
  $('historyNotice').hidden=saved;
  $('historyNotice').textContent=saved?'':'このブラウザでは戦績を保存できません。ページを閉じるまで表示します。';
  renderHistory();
  $('resultTitle').textContent='据付結果';
  $('history').hidden=false;
  $('history').open=false;
  $('score').textContent=`${total} 点`;
  $('liveScore').textContent=`${total} 点`;
  renderResultBreakdown(seconds,adjustment);
  render();
  openResult();
};
const levelAdvice={
  x:'X軸方向に傾いていました。最後に表示した平盤気泡管の向きで気泡を合わせましょう。',
  y:'Y軸方向に傾いていました。最後の向きから上盤を90°回して気泡を合わせましょう。',
  both:'X・Yの両方向に傾いていました。上盤を90°回し、両方の向きで気泡を合わせましょう。'
};
function setAdvice(id,message) {
  $(id).textContent=message;
  $(id).hidden=!message;
}
function renderResultBreakdown(seconds,adjustment) {
  const signed=adjustment>0?`+${adjustment}`:String(adjustment);
  const centeringPoints=centeringScore(reading.centering);
  const levelPoints=horizontalScore(reading.angle);
  $('resultTime').textContent=`${formatTime(seconds)} · ${signed} 点`;
  $('resultCentering').textContent=`${reading.centering.toFixed(2)} mm · ${centeringPoints.toFixed(1)} / 50 点`;
  $('resultLevel').textContent=`${reading.angle.toFixed(2)} 秒角 · ${levelPoints.toFixed(1)} / 50 点`;
  setAdvice('adviceTime',adjustment<0?'次は1分以内の据付を目指しましょう。':'');
  setAdvice('adviceCentering',centeringPoints===0
    ?'鋲の中心が許容範囲を外れたため、据付は0点です。下盤で照準の中丸に寄せましょう。'
    :centeringPoints<=49?'鋲のずれで減点されました。下盤を少しずつ動かし、鋲を中心に寄せましょう。':'');
  setAdvice('adviceLevel',levelPoints<50?levelAdvice[levelCorrectionAxis(reading.tilt,azimuth)]:'');
  $('resultBreakdown').hidden=false;
}
function openResult() {
  if($('guide').open) $('guide').close();
  const dialog=$('result');
  dialog.showModal();
  $('resultTitle').focus({preventScroll:true});
  dialog.scrollTop=0;
}
$('showGuide').onclick=()=>{
  const dialog=$('guide');
  dialog.showModal();
  dialog.scrollTop=0;
  $('guideTitle').focus({preventScroll:true});
};
$('showSetup').onclick=()=>{
  if(!review) return;
  $('result').close();
  $('showResult').focus();
};
$('showResult').onclick=()=>{
  if(review) openResult();
};
$('result').addEventListener('cancel',event=>event.preventDefault());
$('retry').onclick=newRound;
window.addEventListener('beforeinstallprompt',event=>{
  event.preventDefault();installPrompt=event;$('install').hidden=false;
});
$('install').onclick=async()=>{
  if(!installPrompt) return;
  await installPrompt.prompt();
  installPrompt=null;$('install').hidden=true;
};
window.addEventListener('appinstalled',()=>{$('install').hidden=true;});
if('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).catch(console.error);
renderHistory();
newRound();
function tick() {
  if(started && !finished && !timeExpired()) showTime();
}
setInterval(tick,250);
document.addEventListener('visibilitychange',tick);

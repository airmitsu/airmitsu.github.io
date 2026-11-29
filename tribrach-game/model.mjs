// Lengths are in mm. Angles are in radians.
export const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
export const axes = [0,1,2].map(i => {
  const a = -Math.PI/2 + i*2*Math.PI/3;
  return [Math.cos(a),Math.sin(a),0];
});
const add = (a,b) => a.map((x,i) => x+b[i]);
const subtract = (a,b) => a.map((x,i) => x-b[i]);
const scale = (v,k) => v.map(x => x*k);
const dot = (a,b) => a.reduce((sum,x,i) => sum+x*b[i],0);
const cross = ([x,y,z],[u,v,w]) => [y*w-z*v,z*u-x*w,x*v-y*u];
const norm = v => Math.hypot(...v);
const unit = v => scale(v,1/norm(v));
export const limits = { leg: 78, screw: 1.5, slide: 32, pitch: 1, levelTarget: 2, level: 5 };
const hingeRadius = 65;
const knobRadius = 45;
const plateHeight = 45;
const opticOffset = 55;
const nominalInstrumentHeight = 1450;
const nominalHeadHeight = nominalInstrumentHeight-plateHeight-opticOffset;
const footRadius = 470;
const footTravel = 55;
const worldUp = [0,0,1];
const radiansPerArcsecond = Math.PI/648000;
// Nikon NPL-322+: 30 arcseconds per 2 mm of plate-vial travel, and a 5° plummet field.
const plateVialArcsecondsPerDivision = 30;
const plateVialDivision = 20; // SVG units between the two center lines.
const plateVialBubbleWidth = 12; // SVG units across the bubble.
const clampLimitAngle = plateVialBubbleWidth/plateVialDivision*plateVialArcsecondsPerDivision*radiansPerArcsecond;
const plummetFieldDegrees = 5;
const centeringLimitMm = 2.5;
const centeringCircle = Array.from({length:32},(_,index)=>{
  const angle=index*2*Math.PI/32;
  return [Math.cos(angle),Math.sin(angle)];
});
// Touch gearing for precision. The simulated screw advances by limits.pitch mm per turn.
const screwDegreesPerScreenPixel = .036;
const initialScrewError = 1.5;

function frame(yaw,pitch,roll) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const p = Math.cos(pitch), q = Math.sin(pitch);
  const r = Math.cos(roll), t = Math.sin(roll);
  const x = [c*p,s*p,-q];
  const y = [c*q*t-s*r,s*q*t+c*r,p*t];
  return [x,y,cross(x,y)];
}
const transform = (basis,v) => add(add(scale(basis[0],v[0]),scale(basis[1],v[1])),scale(basis[2],v[2]));
const height = (game,x,y) => game.slope[0]*x + game.slope[1]*y;
const contactHeight = (game,i,x,y) => height(game,x,y)-game.settlement[i];

function residual(game,pose) {
  const center = pose.slice(0,3);
  const basis = frame(...pose.slice(3));
  return game.feet.flatMap(([x,y],i) => {
    const radial = axes[i];
    const tangent = [-radial[1],radial[0],0];
    const hinge = add(center,transform(basis,scale(radial,hingeRadius)));
    const leg = subtract([x,y,contactHeight(game,i,x,y)],hinge);
    // A leg swings radially about its hinge and has the selected length.
    return [dot(leg,transform(basis,tangent)),norm(leg)-game.lengths[i]];
  });
}

function solveLinear(matrix,values) {
  const rows = matrix.map((r,i)=>[...r,values[i]]);
  const n = rows.length;
  for(let col=0;col<n;col++) {
    let pivot=col;
    for(let i=col+1;i<n;i++) if(Math.abs(rows[i][col])>Math.abs(rows[pivot][col])) pivot=i;
    [rows[col],rows[pivot]]=[rows[pivot],rows[col]];
    const divisor=rows[col][col];
    if(Math.abs(divisor)<1e-9) return null;
    rows[col]=rows[col].map(x=>x/divisor);
    for(let i=0;i<n;i++) if(i!==col) {
      const factor=rows[i][col];
      rows[i]=rows[i].map((x,j)=>x-factor*rows[col][j]);
    }
  }
  return rows.map(r=>r[n]);
}

function tripod(game) {
  // The same geometry must converge from the same starting pose on every drag.
  let pose=[0,0,nominalHeadHeight,0,0,0];
  for(let step=0;step<18;step++) {
    const errors=residual(game,pose);
    if(norm(errors)<1e-6) return pose;
    const columns=pose.map((_,i)=>{
      const next=[...pose], delta=i<3?.001:.000001;
      next[i]+=delta;
      return scale(subtract(residual(game,next),errors),1/delta);
    });
    const update=solveLinear(errors.map((_,i)=>columns.map(c=>c[i])),scale(errors,-1));
    if(!update) break;
    let improved=false;
    for(let damping=1;damping>=1/64;damping/=2) {
      const next=add(pose,scale(update,damping));
      if(norm(residual(game,next))<norm(errors)) { pose=next; improved=true; break; }
    }
    if(!improved) break;
  }
  return null;
}

export function measure(game) {
  const pose=tripod(game);
  if(!pose) return null;
  const base=frame(...pose.slice(3));
  const support=axes.map((v,i)=>add(scale(v,knobRadius),[0,0,plateHeight+game.screws[i]+dot(v,game.clampTilt)*knobRadius]));
  const n=unit(cross(subtract(support[1],support[0]),subtract(support[2],support[0])));
  const x=unit(subtract([1,0,0],scale(n,n[0])));
  const y=cross(n,x);
  const plate=frame(game.plateRotation,0,0).map(v=>transform(base,v));
  const basis=[x,y,n].map(v=>transform(plate,v));
  const center=add(pose.slice(0,3),transform(base,[...game.slide,plateHeight+game.screws.reduce((a,b)=>a+b)/3]));
  const optic=add(center,scale(basis[2],opticOffset));
  const downward=scale(basis[2],-1);
  const groundNormal=[-game.slope[0],-game.slope[1],1];
  const hit=add(optic,scale(downward,-dot(groundNormal,optic)/dot(groundNormal,downward)));
  const target=[...game.mark,height(game,...game.mark)];
  const view=basis.slice(0,2);
  const project=point=>{
    const ray=subtract(point,optic);
    const depth=dot(ray,downward);
    return view.map(axis=>dot(ray,axis)/depth);
  };
  const groundX=scale(unit([1,0,game.slope[0]]),centeringLimitMm);
  const groundY=scale(unit(cross(groundNormal,groundX)),centeringLimitMm);
  const centeringBoundary=centeringCircle.map(([cosine,sine])=>
    project(add(hit,add(scale(groundX,cosine),scale(groundY,sine))))
  );
  const tilt=view.map(v=>dot(v,worldUp));
  return {
    hinges:axes.map(axis=>add(pose.slice(0,3),transform(base,scale(axis,hingeRadius)))),
    tripodAngle: Math.atan2(Math.hypot(...base[2].slice(0,2)),base[2][2])/radiansPerArcsecond,
    hit, angle: Math.atan2(Math.hypot(...tilt),dot(basis[2],worldUp))*648000/Math.PI,
    tilt, projection:project(target), centeringBoundary,
    centering: norm(subtract(target,hit))
  };
}

// For a horizontal head, the three hinge-plane constraints determine
// its yaw and horizontal center. The permitted head heights follow from the three leg strokes.
export function levelLegLengths(game) {
  let cosine=0, sine=0;
  game.feet.forEach(([x,y],i)=>{
    const [u,v]=axes[i];
    cosine+=u*x+v*y;
    sine+=u*y-v*x;
  });
  const yaw=Math.atan2(sine,cosine);
  const basis=frame(yaw,0,0);
  const tangents=axes.map(([x,y])=>transform(basis,[-y,x,0]));
  const center=tangents.reduce((sum,t,i)=>{
    const [x,y]=game.feet[i];
    return add(sum,scale(t,2*(t[0]*x+t[1]*y)/3));
  },[0,0,nominalHeadHeight]);
  let lower=-Infinity, upper=Infinity;
  const shortest=game.nominal-limits.leg+1;
  const longest=game.nominal+limits.leg-1;
  const supports=[];
  for(const [i,[x,y]] of game.feet.entries()) {
    const hinge=add(center,transform(basis,scale(axes[i],hingeRadius)));
    const runSquared=(x-hinge[0])**2+(y-hinge[1])**2;
    if(runSquared>=longest**2) return null;
    const ground=contactHeight(game,i,x,y);
    supports.push({runSquared,ground});
    lower=Math.max(lower,ground+Math.sqrt(Math.max(0,shortest**2-runSquared)));
    upper=Math.min(upper,ground+Math.sqrt(longest**2-runSquared));
  }
  if(lower>upper) return null;
  const z=clamp(nominalHeadHeight,lower,upper);
  return supports.map(({runSquared,ground})=>Math.sqrt(runSquared+(z-ground)**2));
}

export function createGame(rand=Math.random) {
  const a=rand()*2*Math.PI, slope=.003+rand()*.005;
  const nominal=Math.hypot(footRadius-hingeRadius,nominalHeadHeight);
  const screwOffset=()=>(2*rand()-1)*initialScrewError;
  const game={
    mark:[0,0],
    slope:[slope*Math.cos(a),slope*Math.sin(a)],
    feet:[scale(axes[0],footRadius).slice(0,2)],
    nominal, lengths:[nominal,nominal,nominal],
    settlement:[0,0,0], clampTilt:[0,0,0], screws:[0,screwOffset(),screwOffset()], slide:[0,0], plateRotation:0
  };
  // The mark fixes the horizontal head center. The fixed foot determines
  // the head height. Find the other two ground contacts for that level pose.
  const z=nominalHeadHeight+height(game,...game.feet[0]);
  for(const index of [1,2]) {
    const [x,y]=axes[index];
    const grade=height(game,x,y);
    const a=1+grade**2;
    const b=hingeRadius+z*grade;
    const c=hingeRadius**2+z**2-nominal**2;
    const radius=(b+Math.sqrt(b*b-a*c))/a;
    game.feet.push([radius*x,radius*y]);
  }
  return game;
}

export function seatFeet(game,rand=Math.random) {
  const maxScrewTilt=Math.atan(4*limits.screw/(3*knobRadius))*648000/Math.PI;
  const originalDepths=game.settlement;
  let fallback;
  const first=Math.floor(rand()*3);
  for(let attempt=0;attempt<12;attempt++) {
    const deep=(first+attempt)%3;
    game.settlement=axes.map((_,i)=>1.5*(i===deep?29+rand()*5:1+rand()*4));
    const reading=measure(game);
    if(!reading) continue;
    const canLevelHead=Boolean(levelLegLengths(game));
    if(!fallback || (canLevelHead && !fallback.canLevelHead) ||
      (canLevelHead===fallback.canLevelHead && reading.tripodAngle>fallback.reading.tripodAngle)) {
      fallback={depths:game.settlement,reading,canLevelHead};
    }
    if(canLevelHead && reading.tripodAngle>maxScrewTilt+limits.level) return reading;
  }
  game.settlement=fallback?.depths ?? originalDepths;
  return fallback?.reading ?? measure(game);
}

export function circularBubbleOffset(tilt,placingFeet) {
  const magnitude=Math.hypot(...tilt);
  if(magnitude===0) return [0,0];
  // Blend a sensitive center with travel reserved for large tilts.
  const radius=placingFeet
    ?42*Math.tanh(magnitude*8200/42)
    :14*Math.tanh(magnitude/.003)+28*Math.tanh(magnitude/.13);
  return tilt.map(value=>value*radius/magnitude);
}

const tiltAlong = (tilt,azimuth) => tilt[0]*Math.cos(azimuth)+tilt[1]*Math.sin(azimuth);

export function flatBubbleOffset(tilt,azimuth) {
  const component=tiltAlong(tilt,azimuth);
  const angle=Math.asin(clamp(component,-1,1));
  const divisionAngle=plateVialArcsecondsPerDivision*radiansPerArcsecond;
  return clamp(angle/divisionAngle*plateVialDivision,-25,25);
}

export function screwHeightChange(from,to,center,screenScale) {
  const [dx,dy]=subtract(to,from);
  const [x,y]=subtract(scale(add(from,to),.5),center);
  const radius=Math.hypot(x,y);
  if(radius===0) return 0;
  const pixels=(x*dy-y*dx)*screenScale/radius;
  return screwHeightFromTravel(pixels);
}

export function screwHeightFromTravel(pixels) {
  const turns=pixels*screwDegreesPerScreenPixel/360;
  return turns*limits.pitch;
}

export function tightenPlate(game,rand=Math.random) {
  const direction=rand()*2*Math.PI;
  // Bias each tightening towards a small movement, with a rare one-bubble maximum.
  const magnitude=Math.tan(clampLimitAngle*rand()**6);
  const change=[magnitude*Math.cos(direction),magnitude*Math.sin(direction),0];
  const next=add(game.clampTilt,change);
  const maxTilt=Math.tan(clampLimitAngle);
  const nextLength=norm(next);
  // Keep repeated tightening within the same physical range.
  game.clampTilt=nextLength>maxTilt?scale(next,maxTilt/nextLength):next;
  return measure(game);
}

const plummetFieldRadius=67; // SVG radius of the optical field.
export const plummetScale=plummetFieldRadius/Math.tan(plummetFieldDegrees*Math.PI/360);
export function horizontalScore(angle) {
  return 50*clamp((limits.level-angle)/(limits.level-limits.levelTarget),0,1);
}

export function levelCorrectionAxis(tilt,azimuth) {
  const x=Math.abs(tiltAlong(tilt,azimuth));
  const y=Math.abs(tiltAlong(tilt,azimuth+Math.PI/2));
  const threshold=Math.sin(limits.levelTarget*radiansPerArcsecond);
  if(x>threshold && y>threshold) return 'both';
  return x>=y?'x':'y';
}

export function centeringScore(distanceMm) {
  const fraction=distanceMm/centeringLimitMm;
  return 50*Math.max(0,1-fraction**2);
}

export function score(reading) {
  if(reading.centering>=centeringLimitMm) return 0;
  return Math.round(centeringScore(reading.centering)+horizontalScore(reading.angle));
}

export const timeLimit = 120;
export function timedScore(base,seconds) {
  const adjustment=base===0?0:60-seconds;
  return {adjustment,total:Math.max(0,base+adjustment)};
}

// 積む計算の作業員(別スレッド)。本体のワールドの写しを持ち、「この点に置けるか・どの向きがよいか」だけを調べて返す。
// 置く(確定する)のは本体の仕事。ここでは何も動かさない。
import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { makePoses } from './faces.js';

const DOWN = { x: 0, y: -1, z: 0 }, ZERO = { x: 0, y: 0, z: 0 };
let world = null, S = null, cand = null;
let ORI = null, poseGen = null;

const mkOriYaws = (yaws, pitches, rolls) => {
  const out = [], qa = new Quaternion(), qb = new Quaternion(), qc = new Quaternion(), q = new Quaternion();
  for (const y of yaws) for (const pt of pitches) for (const rl of rolls) {
    qa.setFromAxisAngle(new Vector3(0, 1, 0), y);
    qb.setFromAxisAngle(new Vector3(1, 0, 0), pt * Math.PI / 180);
    qc.setFromAxisAngle(new Vector3(0, 0, 1), rl * Math.PI / 180);
    q.copy(qa).multiply(qb).multiply(qc);
    out.push({ x: q.x, y: q.y, z: q.z, w: q.w });
  }
  return out;
};
const mkOri = (nYaw, pitches, rolls) => { const ys = []; for (let i = 0; i < nYaw; i++) ys.push(i * 2 * Math.PI / nYaw); return mkOriYaws(ys, pitches, rolls); };

function descFrom(s) {
  let d = null;
  if (s.k === 'ball') d = RAPIER.ColliderDesc.ball(s.r);
  else if (s.k === 'cuboid') d = RAPIER.ColliderDesc.cuboid(s.hx, s.hy, s.hz);
  else if (s.k === 'cyl') d = RAPIER.ColliderDesc.cylinder(s.hh, s.r);
  else if (s.k === 'cap') d = RAPIER.ColliderDesc.capsule(s.hh, s.r);
  else if (s.k === 'hull') d = RAPIER.ColliderDesc.convexHull(new Float32Array(s.v));
  if (!d) return null;
  if (s.tr) d.setTranslation(s.tr[0], s.tr[1], s.tr[2]);
  if (s.rot) d.setRotation({ x: s.rot[0], y: s.rot[1], z: s.rot[2], w: s.rot[3] });
  return d;
}
function addFixed(specs, p, r) {
  const rb = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(p[0], p[1], p[2]).setRotation({ x: r[0], y: r[1], z: r[2], w: r[3] }));
  for (const s of specs) { const d = descFrom(s); if (d) world.createCollider(d, rb); }
}
function addStatics(list) { const rb = world.createRigidBody(RAPIER.RigidBodyDesc.fixed()); for (const sp of list) { const d = descFrom(sp); if (d) world.createCollider(d, rb); } }
function refresh() { world.step(); }

// ---- 本体と同じ計算(めり込み・高さ・円の中) ----
function slideDown(b) {
  let best = Infinity;
  for (let i = 0, n = b.numColliders(); i < n; i++) {
    const col = b.collider(i);
    const h = world.castShape(col.translation(), col.rotation(), DOWN, col.shape, 0, 1000, true, undefined, undefined, undefined, b);
    if (h && h.time_of_impact < best) best = h.time_of_impact;
  }
  return best === Infinity ? null : best;
}
function overlaps(b) {
  for (let i = 0, n = b.numColliders(); i < n; i++) {
    const col = b.collider(i);
    let hit = false;
    world.intersectionsWithShape(col.translation(), col.rotation(), col.shape, () => { hit = true; return false; }, undefined, undefined, undefined, b);
    if (hit) return true;
  }
  return false;
}
function suppDir(d) {
  const q = cand.rotation();
  const cx = -q.x, cy = -q.y, cz = -q.z, tx0 = 2 * (cy * d[2] - cz * d[1]), ty0 = 2 * (cz * d[0] - cx * d[2]), tz0 = 2 * (cx * d[1] - cy * d[0]);
  const ux = d[0] + q.w * tx0 + (cy * tz0 - cz * ty0), uy = d[1] + q.w * ty0 + (cz * tx0 - cx * tz0), uz = d[2] + q.w * tz0 + (cx * ty0 - cy * tx0);
  let mx = -1e9;
  for (const o of S.supports) {
    let s, ax = ux, ay = uy, az = uz;
    if (o.q) {
      const qw = o.q[3], px = -o.q[0], py = -o.q[1], pz = -o.q[2];
      const tx = 2 * (py * uz - pz * uy), ty = 2 * (pz * ux - px * uz), tz = 2 * (px * uy - py * ux);
      ax = ux + qw * tx + (py * tz - pz * ty); ay = uy + qw * ty + (pz * tx - px * tz); az = uz + qw * tz + (px * ty - py * tx);
    }
    if (o.v) { s = -1e9; const v = o.v; for (let i = 0; i < v.length; i += 3) { const dd = v[i] * ax + v[i + 1] * ay + v[i + 2] * az; if (dd > s) s = dd; } }
    else if (o.he) s = o.he[0] * Math.abs(ax) + o.he[1] * Math.abs(ay) + o.he[2] * Math.abs(az);
    else s = o.hh * Math.abs(ay) + o.r;
    s += o.t[0] * ux + o.t[1] * uy + o.t[2] * uz;
    if (s > mx) mx = s;
  }
  return mx * S.sc;
}
function putAt(x, z, q) {
  cand.setTranslation({ x, y: S.y0, z }, false); cand.setRotation(q, false); cand.setLinvel(ZERO, false); cand.setAngvel(ZERO, false);
  world.propagateModifiedBodyPositionsToColliders();
  const d = slideDown(cand);
  if (d === null) return null;
  cand.setTranslation({ x, y: S.y0 - d + 0.003, z }, false);
  world.propagateModifiedBodyPositionsToColliders();
  return cand.translation().y + suppDir([0, 1, 0]);
}
function inCircle(rg) {
  const p = cand.translation();
  for (let k = 0; k < 24; k++) {
    const a = k * Math.PI / 12, dx = Math.cos(a), dz = Math.sin(a);
    if ((p.x - rg.x) * dx + (p.z - rg.z) * dz + suppDir([dx, 0, dz]) > rg.r + 1e-6) return false;
  }
  return true;
}
// ---- 床(輪郭)の判定 ----
function pip(pts, x, z) {
  let ins = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], zi = pts[i][1], xj = pts[j][0], zj = pts[j][1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) ins = !ins;
  }
  return ins;
}
function regionOf(x, z) {
  let best = -1, bd = -1;
  S.loops.forEach((l, i) => { if (S.depth[i] > bd && pip(l, x, z)) { best = i; bd = S.depth[i]; } });
  return best;
}
const inF0 = (x, z) => { const r = regionOf(x, z); return S.reg >= 0 ? r === S.reg : r >= 0 && S.cut[r]; };
const aligned = (px, pz) => {
  const run = (a, x, z) => { let n = 0; for (const sg of [1, -1]) for (let d = 0.15; d <= 8; d += 0.15) { if (!inF0(x + sg * d * Math.cos(a), z + sg * d * Math.sin(a))) break; n++; } return n; };
  let best = 0, bs = -1;
  for (let k = 0; k < 24; k++) { const a = k * Math.PI / 24, sc = run(a, px, pz); if (sc > bs) { bs = sc; best = a; } }
  for (const dd of [-0.06, -0.03, 0.03, 0.06]) { const a = best + dd, sc = run(a, px, pz); if (sc > bs) { bs = sc; best = a; } }
  const pa = best + Math.PI / 2, side = (sg) => { let d = 0; while (d < 4 && inF0(px + sg * (d + 0.05) * Math.cos(pa), pz + sg * (d + 0.05) * Math.sin(pa))) d += 0.05; return d; };
  const sh = (side(1) - side(-1)) / 2, x = px + sh * Math.cos(pa), z = pz + sh * Math.sin(pa);
  const yaws = []; for (const off of [0, -0.04, 0.04]) for (let k = 0; k < 4; k++) yaws.push(-best + off + k * Math.PI / 2);
  return { x: inF0(x, z) ? x : px, z: inF0(x, z) ? z : pz, yaws, w: side(1) + side(-1), nx: Math.cos(pa), nz: Math.sin(pa) };
};
const okPose = (top) => top !== null && top <= S.H && top < S.bestTop - 0.002 && !(overlaps(cand) || cand.translation().y < -0.05) && (!S.rng || inCircle(S.rng));

const shuffled = (a) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; const t = b[i]; b[i] = b[j]; b[j] = t; } return b; }; // 試す順番を毎回ばらす(同じ低さの向きから、ランダムに選ぶため)
function evalPoint(px, pz, out, o) {
  const R = S.R, TIE = 0.05 * S.ext; // いちばん低い向きから、アイテムの大きさの5%以内の向きは、どれを選んでもよい(ランダムに選ぶ)
  let narrow = false;
  for (let k = 0; k < 12 && !narrow; k++) { const an = k * Math.PI / 6; if (!inF0(px + 0.9 * R * Math.cos(an), pz + 0.9 * R * Math.sin(an))) narrow = true; }
  const ok = []; let minTop = 1e9;
  const tryList = (list, x, z, al) => {
    for (const q of list) {
      // 衝突判定の前に、形の外側の点(支持関数)だけで落とせるものを落とす: 枠の高さを超える向き・床の幅より太い向き
      cand.setRotation(q, false);
      if (suppDir([0, 1, 0]) + suppDir([0, -1, 0]) > S.H + 0.02) continue;
      if (al && suppDir([al.nx, 0, al.nz]) + suppDir([-al.nx, 0, -al.nz]) > al.w + 0.02) continue;
      const top = putAt(x, z, q);
      if (top === null || top > S.H || overlaps(cand) || cand.translation().y < -0.05 || (S.rng && !inCircle(S.rng))) continue;
      ok.push({ q, top, x, z }); if (top < minTop) minTop = top;
    }
  };
  const nF = Math.min(poseGen.count, 12), tilts = poseGen.tilts(nF + 3, 3); // 点ごとに、面を最大12個(ランダムな順・毎回選び直し)と、傾けたもの3個
  let yaws, x = px, z = pz, alg = null;
  if (narrow) { const al = aligned(px, pz); yaws = al.yaws; x = al.x; z = al.z; alg = al; }
  else { const ph = Math.random() * 2 * Math.PI / 16; yaws = []; for (let i = 0; i < 16; i++) yaws.push(ph + i * 2 * Math.PI / 16); }
  const list = []; for (const t of tilts) for (const y of yaws) list.push(poseGen.quat(y, t));
  tryList(list, x, z, alg);
  const pool = ok.filter((e) => e.top <= minTop + TIE);
  if (!pool.length) { out[o] = 0; return; }
  const e = pool[(Math.random() * pool.length) | 0], q = e.q;
  out[o] = 1; out[o + 1] = q.x; out[o + 2] = q.y; out[o + 3] = q.z; out[o + 4] = q.w; out[o + 5] = e.x; out[o + 6] = e.z; out[o + 7] = e.top;
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      await RAPIER.init();
      world = new RAPIER.World({ x: 0, y: 0, z: 0 });
      S = m.S; ORI = mkOri(16, [0, 45, 90, 135, 180], [0, 90]);
      addStatics(m.statics);
      const rb = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, S.y0, 0));
      for (const s of m.candSpec) { const d = descFrom(s); if (d) world.createCollider(d, rb); }
      cand = rb; poseGen = makePoses(m.candSpec); refresh();
      self.postMessage({ type: 'ready' });
    } else if (m.type === 'add') {
      addStatics(m.statics); refresh();
      self.postMessage({ type: 'added' });
    } else if (m.type === 'eval') {
      const pts = m.pts, n = pts.length / 2, out = new Float32Array(n * 8);
      for (let i = 0; i < n; i++) evalPoint(pts[i * 2], pts[i * 2 + 1], out, i * 8);
      self.postMessage({ type: 'res', id: m.id, out }, [out.buffer]);
    }
  } catch (err) {
    self.postMessage({ type: 'error', msg: String(err && err.stack || err) });
  }
};

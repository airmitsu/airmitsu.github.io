import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import RAPIER from '@dimforge/rapier3d-compat';
import WORKER_SRC from './worker_bundle.txt';
import { parseDXF, linkChains, faceLoops, bboxOf, sampleDXF } from './dxf.js';

const $ = (id) => document.getElementById(id);
const MAX_CLIPS = Infinity; // 個数の上限なし
const CAP = 30000; // 色ごとのインスタンス上限
const PHYS_DT = 1 / 120;

async function main() {
  try {
    await RAPIER.init();
  } catch (e) {
    $('msg').textContent = '物理エンジン(WASM)を起動できませんでした: ' + e;
    $('msg').style.display = 'block';
    return;
  }
  const world = new RAPIER.World({ x: 0, y: -98, z: 0 });
  world.timestep = PHYS_DT;
  try { world.integrationParameters.numSolverIterations = 8; } catch (e) {}

  // ---------- three.js ----------
  const canvas = $('c');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  const prState = { v: 1 }; // 描画の細かさ(内蔵GPU向けに初期値は1)
  const basePR = () => Math.min(window.devicePixelRatio, prState.v);
  renderer.setPixelRatio(basePR());
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;
  const camera = new THREE.PerspectiveCamera(40, 1, 0.5, 8000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = false; // 指を離したら、すぐ止まる
  controls.maxPolarAngle = Math.PI * 0.495;

  const sun = new THREE.DirectionalLight(0xffffff, 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 2;
  scene.add(sun, sun.target);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb8b2a6, 0.35));

  const floorMat = new THREE.ShadowMaterial({ opacity: 0.32 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // ---------- クリップ形状 ----------
  // 回転体(軸=Y)。ねじ山つき(hi)は、のこぎり状の断面を回す
  const lathe = (pts, seg) => { const g = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg); g.deleteAttribute('uv'); return g; };
  const screwProfile = (r, y0, y1, pitch, depth, thread) => { // 軸の先端(y0)から頭側(y1)まで
    const pts = [[0, y0], [r * 0.55, y0], [r * 0.85, y0 + r * 0.6]];
    if (thread) {
      for (let y = y0 + r * 0.6; y < y1 - pitch; y += pitch) { pts.push([r, y + pitch * 0.25], [r * (1 - depth), y + pitch * 0.5], [r, y + pitch * 0.75]); }
    }
    pts.push([r, y1]);
    return pts;
  };
  function makeBolt(L, r, headR, headH, hex, pitch, hi) {
    const y0 = -(L + headH) / 2, y1 = y0 + L;
    const shaft = lathe(screwProfile(r, y0, y1, pitch, 0.22, hi), hi ? 28 : 8);
    const head = hex
      ? new THREE.CylinderGeometry(headR, headR, headH, 6).translate(0, y1 + headH / 2, 0)
      : lathe([[0, y1 + headH], [headR * 0.85, y1 + headH], [headR, y1 + headH * 0.7], [headR, y1], [0, y1]], hi ? 28 : 10);
    head.deleteAttribute('uv'); if (hex) head.rotateY(Math.PI / 6);
    const parts = [shaft, head];
    return mergeGeometries(parts.map((p) => { const q = p.index ? p.toNonIndexed() : p; q.computeVertexNormals(); return q; }));
  }
  const boltCols = (L, r, headR, headH) => {
    const y0 = -(L + headH) / 2;
    return [
      RAPIER.ColliderDesc.cylinder(L / 2, r).setTranslation(0, y0 + L / 2, 0),
      RAPIER.ColliderDesc.cylinder(headH / 2, headR * 0.9).setTranslation(0, y0 + L + headH / 2, 0),
    ];
  };
  const geoCache = {};
  // ---------- アイテムの種類: kinds/*.js が ClipFall.kinds に登録したものを読み込む ----------
  const KINDS = {};
  // 形の部品geoを「この色で固定」にする(色の指定で変わらない部分用)。mergeGeometriesで合わせる前に使う
  const fixColor = (g, hex) => {
    const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3), f = new Float32Array(n).fill(1);
    for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    g.setAttribute('fixc', new THREE.BufferAttribute(a, 3)); g.setAttribute('fixf', new THREE.BufferAttribute(f, 1));
    return g;
  };
  const withFree = (g) => { // 色が変わる部品geoに「固定なし」を入れる
    const n = g.attributes.position.count;
    g.setAttribute('fixc', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('fixf', new THREE.BufferAttribute(new Float32Array(n), 1));
    return g;
  };
  const kctx = { THREE, RAPIER, mergeGeometries, util: { lathe, screwProfile, makeBolt, boltCols, fixColor, withFree } };
  for (const k of (window.ClipFall && window.ClipFall.kinds) || []) {
    try { KINDS[k.id] = k.make(kctx); } catch (e) { console.error('アイテムの読み込み失敗: ' + k.id, e); }
  }
  if (!Object.keys(KINDS).length) { $('msg').textContent = 'アイテム(kinds/)が読み込まれていません。'; $('msg').style.display = 'block'; }
  const ksOf = (k) => (state.ks && state.ks[k] > 0 ? state.ks[k] : 1); // アイテムの種類ごとの大きさの倍数
  const itemSize = () => (KINDS[state.kind] ? KINDS[state.kind].rad * 2 * ksOf(state.kind) : 3.5); // アイテムの長さ(cm)の目安
  const RSTEPS = [0.25, 0.5, 0.75, 1, 1.5, 2];
  const spreadCm = () => parseFloat($('spread').value) * itemSize();
  const removeRadiusCm = () => RSTEPS[(parseInt($('rradius').value) || 3) - 1] * itemSize();
  const LIFT_SPEEDS = [0.4, 0.7, 1.0, 1.5, 2.5, 4, 7];
  const liftSpeed = () => LIFT_SPEEDS[(parseInt($('liftspeed').value) || 4) - 1];
  const geoOf = (kind, q) => {
    if (!geoCache[kind + q]) {
      const g = KINDS[kind].geo(q), n = g.attributes.position.count;
      if (!g.attributes.fixf) { g.setAttribute('fixc', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('fixf', new THREE.BufferAttribute(new Float32Array(n), 1)); }
      geoCache[kind + q] = g;
    }
    return geoCache[kind + q];
  };


  function pipPts(pts, x, z) {
    let ins = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i][0], zi = pts[i][1], xj = pts[j][0], zj = pts[j][1];
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) ins = !ins;
    }
    return ins;
  }
  const LID_T = 0.3;
  const lidMat = new THREE.MeshStandardMaterial({ color: 0x9bb7d4, roughness: 0.7, metalness: 0 });
  function toast(t) {
    const el = $('toast');
    el.textContent = t; el.style.opacity = 1;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { el.style.opacity = 0; }, 3200);
  }

  function toastStay(t) { // クリックするまで消えない表示
    const el = $('toast');
    el.textContent = t; el.style.opacity = 1; clearTimeout(toast.t);
    const hide = (e) => { // 消すためのクリックは、ほかの操作(積むなど)には使わない
      el.style.opacity = 0;
      const eat = (ev) => { ev.stopImmediatePropagation(); ev.preventDefault(); };
      const types = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click'];
      types.forEach((tp) => window.addEventListener(tp, eat, true));
      e.stopImmediatePropagation(); e.preventDefault();
      setTimeout(() => types.forEach((tp) => window.removeEventListener(tp, eat, true)), 400);
    };
    setTimeout(() => document.addEventListener('pointerdown', hide, { once: true, capture: true }), 400);
  }

  // ---------- 状態 ----------
  const state = {
    mode: 'throw',
    gloss: 0.8,
    holding: false,
    ptr: { x: 0, y: 0, inside: false },
    scaleMM: 1,
    tolDXF: 0,
    wallH: 2,
    dxf: null, // {chains, insunits, bbox}
    frame: null,
    floorBody: null,
    spawnAcc: 0,
    removeAcc: 0,
    cut: [],
    confirmed: false,
  };
  state.kind = Object.keys(KINDS)[0];
  $('kindSel').innerHTML = Object.keys(KINDS).map((id) => `<option value="${id}">${KINDS[id].name}</option>`).join('');
  state.taps = [];
  state.liftTick = 0; state.calm = 0; state.act = performance.now(); state.frozen = false;
  function touchAct() { state.act = performance.now(); state.frozen = false; } // 物理を動かし直す(操作のたびに呼ぶ)
  const ZERO = { x: 0, y: 0, z: 0 }, SLOW_V = 1.5, SLOW_W = 2.5;
  const entries = []; // 色
  const all = []; // 全クリップ
  let entrySeq = 0;

  function makeMat(hex) {
    const mat = new THREE.MeshPhysicalMaterial({ color: hex, metalness: 0.55, roughness: 0.2, clearcoat: 0.6, clearcoatRoughness: 0.1 });
    // 形の一部だけ色を固定する(fixc=固定する色、fixf=1なら固定)。kinds側は util.fixColor で指定する
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 fixc; attribute float fixf; varying vec3 vFixC; varying float vFixF;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFixC = fixc; vFixF = fixf;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vFixC; varying float vFixF;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vFixC, vFixF);');
    };
    return mat;
  }
  function applyGloss() {
    const g = state.gloss;
    for (const e of entries) {
      e.mat.roughness = 0.7 - 0.6 * g;
      e.mat.clearcoat = 0.2 + 0.7 * g;
      e.mat.clearcoatRoughness = 0.02 + 0.3 * (1 - g);
    }
  }
  function addEntry(hex, ratio) {
    const mat = makeMat(hex);
    const e = { id: ++entrySeq, hex, ratio, mat, meshes: {}, arrs: {} };
    entries.push(e);
    applyGloss();
    rebuildBag();
    renderColorRows();
    return e;
  }
  // 色×種類ごとの描画用メッシュ(必要になったときに作る)
  function meshOf(entry, kind) {
    let m = entry.meshes[kind];
    if (!m) {
      m = new THREE.InstancedMesh(geoOf(kind, state.precise ? 'hi' : 'lo'), entry.mat, CAP);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.count = 0; m.castShadow = true; m.receiveShadow = $('selfShadow').checked; m.frustumCulled = false;
      scene.add(m);
      entry.meshes[kind] = m; entry.arrs[kind] = [];
    }
    return m;
  }
  function scaleDesc(cd, k) { // 当たり判定を、倍数ぶん大きくする(作るときに1回だけ)
    if (k === 1) return cd;
    const sh = cd.shape;
    if (sh.radius !== undefined) sh.radius *= k;
    if (sh.halfHeight !== undefined) sh.halfHeight *= k;
    if (sh.halfExtents) { sh.halfExtents.x *= k; sh.halfExtents.y *= k; sh.halfExtents.z *= k; }
    if (sh.vertices) { const v = new Float32Array(sh.vertices.length); for (let i = 0; i < v.length; i++) v[i] = sh.vertices[i] * k; sh.vertices = v; }
    cd.translation.x *= k; cd.translation.y *= k; cd.translation.z *= k;
    return cd;
  }
  // 当たり判定の凸包は、点が多いと計算が重いので、64方向でいちばん外側の点だけに減らす(形はほぼ同じ・数が増えても動く)
  const hullCache = {};
  const FIB = (() => { const a = []; for (let i = 0; i < 64; i++) { const y = 1 - (2 * (i + 0.5)) / 64, r = Math.sqrt(1 - y * y), th = i * 2.399963; a.push([Math.cos(th) * r, y, Math.sin(th) * r]); } return a; })();
  function reduceHull(v) {
    const n = v.length / 3, pick = new Set();
    for (const d of FIB) { let bi = 0, bv = -1e30; for (let i = 0; i < n; i++) { const s = v[i * 3] * d[0] + v[i * 3 + 1] * d[1] + v[i * 3 + 2] * d[2]; if (s > bv) { bv = s; bi = i; } } pick.add(bi); }
    const o = new Float32Array(pick.size * 3); let k = 0;
    for (const i of pick) { o[k++] = v[i * 3]; o[k++] = v[i * 3 + 1]; o[k++] = v[i * 3 + 2]; }
    return o;
  }
  function slimCols(kind, list) {
    const hc = hullCache[kind] || (hullCache[kind] = []);
    list.forEach((cd, i) => {
      if (!cd || !cd.shape || !cd.shape.vertices || cd.shape.vertices.length <= 240) return;
      if (!hc[i]) hc[i] = reduceHull(cd.shape.vertices);
      cd.shape.vertices = hc[i];
    });
    return list;
  }
  function addBody(entry, kind, pos, rot, sc) {
    touchAct(); if (!placingNow) unfixAll();
    const K = KINDS[kind];
    sc = sc > 0 ? sc : ksOf(kind);
    if (!K) return null;
    const mesh = meshOf(entry, kind), arr = entry.arrs[kind];
    if (arr.length >= CAP) return null;
    const rb = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(!!window.__ccdAll).setTranslation(pos.x, pos.y, pos.z).setRotation(rot).setLinearDamping(0.05).setAngularDamping(0.7));
    for (const cd of slimCols(kind, K.cols())) {
      if (!cd) { world.removeRigidBody(rb); return null; }
      world.createCollider(scaleDesc(cd, sc).setFriction(K.friction).setRestitution(0.05).setDensity(K.density), rb);
    }
    const c = { reg0: regionOf(pos.x, pos.z), calm: 0, sc, body: rb, entry, kind, mesh, arr, idx: arr.length, gi: all.length, x: pos.x, y: pos.y, z: pos.z, speed: 0, synced: false, t0: performance.now() };
    if (state.frame && state.frame.carried) { c.carried = !!state.frame.liftP && !inArea(pos.x, pos.z); c.y0 = pos.y; }
    arr.push(c); all.push(c);
    mesh.count = arr.length;
    return c;
  }
  function removeEntry(e) {
    if (entries.length <= 1) return;
    for (const arr of Object.values(e.arrs)) for (const c of arr.slice()) removeClip(c);
    for (const m of Object.values(e.meshes)) { scene.remove(m); m.dispose(); }
    e.mat.dispose();
    entries.splice(entries.indexOf(e), 1);
    rebuildBag();
    renderColorRows();
  }

  // 配置比率: 100枚ごとの袋をシャッフルして引く
  let bag = [];
  function rebuildBag() {
    bag = [];
  }
  function drawColor() {
    if (!bag.length) {
      const total = entries.reduce((s, e) => s + Math.max(0, e.ratio), 0);
      const w = entries.map((e) => (total > 0 ? Math.max(0, e.ratio) / total : 1 / entries.length));
      const N = 100;
      const cnt = w.map((x) => Math.floor(x * N));
      let rest = N - cnt.reduce((a, b) => a + b, 0);
      const order = w.map((x, i) => [x * N - Math.floor(x * N), i]).sort((a, b) => b[0] - a[0]);
      for (let k = 0; rest > 0; k = (k + 1) % order.length, rest--) cnt[order[k][1]]++;
      cnt.forEach((n, i) => { for (let j = 0; j < n; j++) bag.push(entries[i]); });
      for (let i = bag.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [bag[i], bag[j]] = [bag[j], bag[i]]; }
    }
    return bag.pop();
  }

  // ---------- クリップ生成・削除 ----------
  function randQuat() {
    const u1 = Math.random(), u2 = Math.random() * 2 * Math.PI, u3 = Math.random() * 2 * Math.PI;
    const a = Math.sqrt(1 - u1), b = Math.sqrt(u1);
    return { x: a * Math.sin(u2), y: a * Math.cos(u2), z: b * Math.sin(u3), w: b * Math.cos(u3) };
  }
  function spawnClip(x, y, z) {
    if (all.length >= MAX_CLIPS) return false;
    return !!addBody(drawColor(), state.kind, { x, y, z }, randQuat());
  }
  function restoreClip(q) {
    const entry = entries[q.e];
    if (!entry) return;
    addBody(entry, q.k || 'clip', q.p, q.r, q.s);
  }
  // 山の奥に埋もれて動かないものは固定扱いにして、物理の計算から外す(何かしたときだけ戻す)
  let anyFixed = false;
  function unfixAll() { if (!anyFixed) return; anyFixed = false; for (const c of all) if (c.fx) { c.fx = false; c.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true); } }
  function unfixNear(x, y, z, r) {
    const r2 = r * r;
    for (const c of all) if (c.fx) { const dx = c.x - x, dy = c.y - y, dz = c.z - z; if (dx * dx + dy * dy + dz * dz < r2) { c.fx = false; c.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true); } }
  }
  let buryT = 0;
  function buryStep() {
    const f = state.frame;
    if (f && (f.lifting || f.shake || f.carried)) return;
    if (state.dbg && state.dbg.noBury) return;
    const CS = 3, top = new Map(), key = (x, z) => Math.floor(x / CS) * 100003 + Math.floor(z / CS);
    for (const c of all) { const k = key(c.x, c.z); const t = top.get(k); if (t === undefined || c.y > t) top.set(k, c.y); }
    for (const c of all) {
      if (c.fx || c.st || c.speed > 1.5 || performance.now() - c.t0 < 2000) continue;
      const t = top.get(key(c.x, c.z));
      if (t - c.y > 3 + 2 * (KINDS[c.kind].rad * c.sc)) { c.fx = true; anyFixed = true; c.body.setBodyType(RAPIER.RigidBodyType.Fixed, true); }
    }
  }
  let clearing = false;
  // 積んだアイテムは、物理のボタンを押す・持ち上げるまで、完全に固定しておく(関係ない所で動かないように)
  function holdAll() {
    for (const c of all) {
      if (c.st) continue;
      c.fx = false; c.st = true;
      c.body.setLinvel(ZERO, false); c.body.setAngvel(ZERO, false);
      c.body.setBodyType(RAPIER.RigidBodyType.Fixed, false);
    }
  }
  function releaseStatic(only) {
    for (const c of all) if (c.st && (!only || only(c))) { c.st = false; c.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true); }
  }
  function removeClip(c) {
    if (!clearing) unfixAll();
    touchAct();
    const arr = c.arr;
    const last = arr[arr.length - 1];
    arr[c.idx] = last; last.idx = c.idx; arr.pop();
    c.mesh.count = arr.length;
    const gl = all[all.length - 1];
    all[c.gi] = gl; gl.gi = c.gi; all.pop();
    world.removeRigidBody(c.body);
  }
  function clearClips() {
    clearing = true;
    for (const c of all.slice()) removeClip(c);
    clearing = false;
  }

  // ---------- 枠 ----------
  function disposeFrame() {
    removeAllLids();
    const f = state.frame;
    if (!f) return;
    if (f.body) world.removeRigidBody(f.body);
    if (f.pbody) world.removeRigidBody(f.pbody);
    if (f.shake) { world.removeRigidBody(f.shake.blade); scene.remove(f.shake.mesh); }
    for (const g of [f.group, f.holeGroup, f.fills, f.plateGroup]) {
      scene.remove(g);
      g.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    }
    state.frame = null;
  }
  function disposeFloor() {
    if (state.floorBody) { world.removeRigidBody(state.floorBody); state.floorBody = null; }
  }

  function setGeom(g, W) {
    const [m, l] = g.children;
    m.geometry.dispose(); l.geometry.dispose();
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(W.pos, 3));
    wg.computeVertexNormals();
    m.geometry = wg;
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(W.line, 3));
    l.geometry = lg;
  }
  // 底板: 枠の外側全体 + 中抜き(島)。穴(くりぬき)=枠の内側。枠といっしょに持ち上がる。
  function makePlate(f) {
    const S = f.S;
    const V = (l) => l.map((p) => new THREE.Vector2(p[0], p[1]));
    const pieces = [{ contour: [[-S, -S], [S, -S], [S, S], [-S, S]], holes: f.loops.filter((l, i) => f.depth[i] === 0) }];
    f.loops.forEach((l, i) => {
      if (!f.cut[i]) pieces.push({ contour: l, holes: f.loops.filter((m, j) => f.depth[j] === f.depth[i] + 1 && pipPts(l, m[0][0], m[0][1])) });
    });
    f.plateHulls = [];
    for (const pc of pieces) {
      const verts = pc.contour.concat(...pc.holes);
      const faces = THREE.ShapeUtils.triangulateShape(V(pc.contour), pc.holes.map(V));
      for (const t of faces) {
        const v = [];
        for (const k of t) { const p = verts[k]; v.push(p[0], 0, p[1], p[0], LID_T, p[1]); }
        f.plateHulls.push(new Float32Array(v));
      }
      const sh = new THREE.Shape(pc.contour.map((p) => new THREE.Vector2(p[0], -p[1])));
      pc.holes.forEach((h) => sh.holes.push(new THREE.Path(h.map((p) => new THREE.Vector2(p[0], -p[1])))));
      const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: LID_T, bevelEnabled: false }), lidMat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.castShadow = true; mesh.receiveShadow = $('shadowOn').checked;
      f.plateGroup.add(mesh);
    }
  }
  function addPlateColliders(f) {
    if (!f.pbody) return;
    while (f.pbody.numColliders() > 0) world.removeCollider(f.pbody.collider(0), true);
    for (const h of f.plateHulls) {
      const cd = RAPIER.ColliderDesc.convexHull(h);
      if (cd) world.createCollider(cd.setFriction(0.8).setRestitution(0.05), f.pbody);
    }
  }
  // 壁の作り直し(クリップはそのまま。壁高の変更にも使う)
  function makeWalls(f) {
    unfixAll();
    touchAct();
    const H = state.wallH, T = 0.3;
    const PH = $('contain').checked && !(f.shake) ? Math.max(H, 100) : H; // 当たり判定の高さ(見た目はH)
    if (f.body) while (f.body.numColliders() > 0) world.removeCollider(f.body.collider(0), true);
    const WA = { pos: [], line: [] }, WH = { pos: [], line: [] };
    let nseg = 0;
    const add = (pts, closed, island) => {
      const n = pts.length, m = closed ? n : n - 1;
      const W = island ? WH : WA;
      for (let i = 0; i < m; i++) {
        const a = pts[i], b = pts[(i + 1) % n];
        const dx = b[0] - a[0], dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 1e-4) continue;
        nseg++;
        if (f.body) {
          const th = -Math.atan2(dz, dx);
          world.createCollider(
            RAPIER.ColliderDesc.cuboid(len / 2 + T / 2, PH / 2, T / 2)
              .setTranslation((a[0] + b[0]) / 2, PH / 2, (a[1] + b[1]) / 2)
              .setRotation({ x: 0, y: Math.sin(th / 2), z: 0, w: Math.cos(th / 2) })
              .setFriction(0).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min),
            f.body
          );
        }
        W.pos.push(a[0], 0, a[1], b[0], 0, b[1], b[0], H, b[1], a[0], 0, a[1], b[0], H, b[1], a[0], H, a[1]);
        W.line.push(a[0], H, a[1], b[0], H, b[1], a[0], 0, a[1], b[0], 0, b[1]);
      }
    };
    f.loops.forEach((l, i) => add(l, true, !f.cut[i]));
    f.open.forEach((l) => add(l, false, false));
    setGeom(f.group, WA);
    setGeom(f.holeGroup, WH);
    addPlateColliders(f);
    return nseg;
  }
  function applyWallOpacity() {
    const v = parseFloat($('wallOp').value);
    const f = state.frame;
    if (!f) return;
    for (const g of [f.group, f.holeGroup]) {
      const [m, l] = g.children;
      m.material.opacity = 0.5 * v; l.material.opacity = Math.min(1, v * 2);
      m.visible = l.visible = v > 0.001;
    }
  }
  const areaMat = new THREE.MeshBasicMaterial({ color: 0xe8d9b5, toneMapped: false, side: THREE.DoubleSide });
  // くりぬき部分は、フォトショップの透明部分のような市松模様で表示する(書き出しのときだけ、机の色)
  const checkTex = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const g = cv.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 64, 64);
    g.fillStyle = '#cccccc'; g.fillRect(0, 0, 32, 32); g.fillRect(32, 32, 32, 32);
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(0.5, 0.5); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return t;
  })();
  areaMat.map = checkTex; areaMat.color.set(0xffffff);
  let areaHex = '#e8d9b5';
  const holeTex = new THREE.CanvasTexture(document.createElement('canvas'));
  holeTex.wrapS = holeTex.wrapT = THREE.RepeatWrapping;
  holeTex.repeat.set(0.4, 0.4);
  holeTex.colorSpace = THREE.SRGBColorSpace;
  const holeMat = new THREE.MeshBasicMaterial({ map: holeTex, toneMapped: false, side: THREE.DoubleSide });
  function paintHole(hex) {
    const cv = holeTex.image, g = cv.getContext('2d');
    cv.width = cv.height = 64;
    g.fillStyle = hex; g.fillRect(0, 0, 64, 64);
    g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = 8;
    g.beginPath();
    for (let o = -64; o <= 64; o += 32) { g.moveTo(o, 64); g.lineTo(o + 64, 0); }
    g.stroke();
    holeTex.needsUpdate = true;
  }
  function buildFrame(keep) {
    unfixAll();
    touchAct();
    disposeFrame();
    disposeFloor();
    if (!keep) clearClips();
    const d = state.dxf;
    if (!d) return;
    const k = state.scaleMM / 10; // DXF単位 -> cm
    const cx = state.lockC ? state.lockC[0] : (d.bbox.x0 + d.bbox.x1) / 2, cy = state.lockC ? state.lockC[1] : (d.bbox.y0 + d.bbox.y1) / 2;
    const tol = state.tolDXF;
    const { loops, open } = faceLoops(d.chains, tol);
    state.k = k; state.cx = cx; state.cy = cy;
    const conv = (pts) => pts.map((p) => [(p[0] - cx) * k, -(p[1] - cy) * k]);
    const loopsCm = loops.map(conv);
    const openCm = open.map(conv);
    let R = 1;
    for (const l of loopsCm.concat(openCm)) for (const p of l) R = Math.max(R, Math.abs(p[0]), Math.abs(p[1]));
    const S = Math.max(R * 1.8, 30);

    // 床
    const fb = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
    world.createCollider(RAPIER.ColliderDesc.cuboid(S, 0.5, S).setFriction(0.8).setRestitution(0.05), fb);
    state.floorBody = fb;
    floor.scale.set(S * 2, S * 2, 1);
    state.S = S;
    state.R = R;

    // 入れ子の深さ: 0=くりぬき(枠の内側), 1=中抜き(底板が残る島), 2=くりぬき...
    const innerPt = (l) => { // 面の内側すれすれの点(頂点そのものは隣の面の境界上で判定がぶれる)
      let ar = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; ar += p[0] * q[1] - q[0] * p[1]; }
      const sg = ar >= 0 ? 1 : -1; let best = null;
      for (let i = 0; i < l.length; i++) {
        const p0 = l[(i + l.length - 1) % l.length], p = l[i], p1 = l[(i + 1) % l.length];
        const e1 = [p[0] - p0[0], p[1] - p0[1]], e2 = [p1[0] - p[0], p1[1] - p[1]];
        const l1 = Math.hypot(e1[0], e1[1]), l2 = Math.hypot(e2[0], e2[1]);
        if (l1 < 1e-9 || l2 < 1e-9) continue;
        const n1 = [-sg * e1[1] / l1, sg * e1[0] / l1], n2 = [-sg * e2[1] / l2, sg * e2[0] / l2];
        const bx = n1[0] + n2[0], by = n1[1] + n2[1], bl = Math.hypot(bx, by);
        if (bl < 0.2) continue;
        const eps = Math.min(l1, l2) * 0.02;
        return [p[0] + bx / bl * eps, p[1] + by / bl * eps];
      }
      return l[0];
    };
    const depth = loopsCm.map((l, i) => { const q = innerPt(l); return loopsCm.reduce((n, m, j) => n + (j !== i && pipPts(m, q[0], q[1]) ? 1 : 0), 0); });

    const cut = loopsCm.map(() => true); // くりぬき/非くりぬきの区別はない(どの床も、そのまま積める)。古い保存データの状態も使わない
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 0, 0));
    const pbody = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 0, 0)); // 容器の底板(枠とは別に持ち上げられる)
    const mkGroup = (color) => {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ color, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false, roughness: 0.2 })));
      g.add(new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color, transparent: true })));
      scene.add(g);
      return g;
    };
    const group = mkGroup(0x3c7be0);
    const holeGroup = mkGroup(0xd0562f);
    const plateGroup = new THREE.Group();
    scene.add(plateGroup);

    // 地面の色(くりぬき部分=クリップが残る場所)
    const fills = new THREE.Group();
    loopsCm.forEach((l, i) => {
      if (!cut[i]) return;
      const sh = new THREE.Shape(l.map((p) => new THREE.Vector2(p[0], -p[1])));
      loopsCm.forEach((m, j) => {
        if (depth[j] === depth[i] + 1 && pipPts(l, m[0][0], m[0][1])) sh.holes.push(new THREE.Path(m.map((p) => new THREE.Vector2(p[0], -p[1]))));
      });
      const mesh = new THREE.Mesh(new THREE.ShapeGeometry(sh), areaMat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = -0.02;
      fills.add(mesh);
    });
    const full = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(-S, -S), new THREE.Vector2(S, -S), new THREE.Vector2(S, S), new THREE.Vector2(-S, S)])), areaMat); // 底板を外したあとは、全面が机
    full.rotation.x = -Math.PI / 2; full.position.y = -0.03; full.visible = false; fills.add(full);
    fills.visible = $('showGround').checked;
    scene.add(fills);
    state.frame = { full, body, pbody, liftW: true, liftP: true, group, holeGroup, fills, plateGroup, lift: 0, lifting: false, gone: false, carried: false, loops: loopsCm, open: openCm, depth, cut, S };
    makePlate(state.frame);
    const nseg = makeWalls(state.frame);
    applyWallOpacity();

    // カメラ・光
    const dist = Math.max(R * 2.6, 36);
    const fk = 40 / camera.fov;
    if (!keep) {
      camera.position.set(0, dist * 0.85 * fk, dist * 0.7 * fk);
      controls.target.set(0, 0, 0);
      controls.update();
    }
    sun.shadow.camera.left = -S; sun.shadow.camera.right = S; sun.shadow.camera.top = S; sun.shadow.camera.bottom = -S;
    sun.shadow.camera.near = 1; sun.shadow.camera.far = S * 6;
    sun.shadow.camera.updateProjectionMatrix();
    updateLight();
    const nCut = cut.filter((x) => x).length, nIsl = cut.length - nCut;
    const outer = loopsCm.filter((l, i) => depth[i] === 0).flat();
    $('info').textContent = `床 ${cut.length}か所 約${(Math.max(...outer.map((p) => p[0]), 0) * 2).toFixed(1)}×${(Math.max(...outer.map((p) => p[1]), 0) * 2).toFixed(1)} cm / 閉じていない線 ${open.length}`;
    $('warn').textContent = open.length ? `閉じていない線が${open.length}本あります。「つなぎ許容」を大きくすると閉じるかもしれません。` : (loops.length ? '' : '閉じた輪郭が見つかりません。');
    $('liftBtn').textContent = '持ち上げる';
    $('liftBtn').disabled = false;
    $('liftFrame').disabled = $('liftPlate').disabled = false;
  }

  function insideFrame(x, z) {
    const f = state.frame;
    if (!f || !f.loops.length || false) return true;
    return inArea(x, z);
  }
  function inArea(x, z) {
    const f = state.frame;
    if (!f) return false;
    let best = -1, bd = -1;
    f.loops.forEach((l, i) => { if (f.depth[i] > bd && pipPts(l, x, z)) { best = i; bd = f.depth[i]; } });
    return best >= 0 && f.cut[best];
  }

  // ---------- DXF読込 ----------
  function loadDXFText(text, name, keep) {
    const parsed = parseDXF(text);
    if (!parsed.chains.length) {
      $('warn').textContent = 'DXFから対応する図形(LINE/ポリライン/円弧/円)が見つかりませんでした。';
      return;
    }
    state.dxfText = text;
    const bbox = bboxOf(parsed.chains);
    const diag = Math.hypot(bbox.x1 - bbox.x0, bbox.y1 - bbox.y0) || 1;
    const unitMM = { 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000, 3: 1609344, 7: 1e6, 8: 2.54e-5 }[parsed.insunits];
    let scale = unitMM || 1;
    const longestCm = (Math.max(bbox.x1 - bbox.x0, bbox.y1 - bbox.y0) * scale) / 10;
    if (!unitMM || longestCm < 12 || longestCm > 300) scale = (250 / Math.max(bbox.x1 - bbox.x0, bbox.y1 - bbox.y0, 1e-9));
    state.cut = [];
    const re = keep && state.dxf && state.dxf.fromCad; // 作図からの再送: クリップ・大きさ・位置を保つ
    if (!re) state.lockC = keep ? [(bbox.x0 + bbox.x1) / 2, (bbox.y0 + bbox.y1) / 2] : null;
    state.dxf = { chains: parsed.chains, insunits: parsed.insunits, bbox, diag, name, stat: parsed.stat, fromCad: !!keep };
    if (!re) { state.scaleMM = scale; state.tolDXF = diag * (keep ? 2e-3 : 1e-4); }
    $('tol').value = fmt(state.tolDXF);
    $('fname').textContent = name;
    openStep(2);
    const sk = Object.entries(parsed.stat.skipped).map(([k, v]) => `${k}×${v}`).join(' ');
    $('skipped').textContent = sk ? `未対応で無視: ${sk}` : '';
    state.snap = null; $('restoreBtn').disabled = true;
    buildFrame(!!re);
    if (re) for (const c of all) c.body.wakeUp();
    syncSize();
  }
  function fmt(v) { return Number(v.toPrecision(5)).toString(); }

  // ---------- 入力 ----------
  const ray = new THREE.Raycaster();
  function setRay(px, py) {
    const r = canvas.getBoundingClientRect();
    const nx = ((px - r.left) / r.width) * 2 - 1, ny = -((py - r.top) / r.height) * 2 + 1;
    ray.setFromCamera(new THREE.Vector2(nx, ny), camera);
  }
  function pileTop(x, z) {
    let top = 0; const now = performance.now();
    for (const c of all) {
      if (c.speed > 12 || now - c.t0 < 700) continue; // 落ちている最中のものは、山に数えない
      const dx = c.x - x, dz = c.z - z;
      if (dx * dx + dz * dz < 5.8 && c.y > top) top = c.y;
    }
    return top + 0.2;
  }
  function pointerGround(flat, px, py) {
    setRay(px ?? state.ptr.x, py ?? state.ptr.y);
    const o = ray.ray.origin, dr = ray.ray.direction;
    if (dr.y >= -1e-4) return null;
    let y = 0, x = 0, z = 0;
    for (let it = 0; it < 3; it++) {
      const t = (y - o.y) / dr.y;
      if (t < 0) return null;
      x = o.x + dr.x * t; z = o.z + dr.z * t;
      if (flat) break;
      y = pileTop(x, z) - 0.2;
      if (it === 2 || all.length === 0) break;
    }
    return { x, y, z };
  }
  const extCache = {};
  function extentOf(kind) { // アイテムの中心から、いちばん遠い所までの距離(倍率込み)
    if (extCache[kind] === undefined) {
      let e = KINDS[kind].rad;
      try {
        for (const cd of KINDS[kind].cols()) {
          if (!cd) continue;
          const sh = cd.shape, t = cd.translation || { x: 0, y: 0, z: 0 };
          let r = 0;
          if (sh.vertices) for (let q = 0; q + 2 < sh.vertices.length; q += 3) r = Math.max(r, Math.hypot(sh.vertices[q], sh.vertices[q + 1], sh.vertices[q + 2]));
          else if (sh.halfExtents) r = Math.hypot(sh.halfExtents.x, sh.halfExtents.y, sh.halfExtents.z);
          else r = (sh.radius || 0) + (sh.halfHeight || 0);
          e = Math.max(e, r + Math.hypot(t.x, t.y, t.z));
        }
      } catch (err) { /* 半径で代用 */ }
      extCache[kind] = e;
    }
    return extCache[kind] * ksOf(kind);
  }
  function purgeStray() { // 万一、壁を抜けて枠の外へ出たものを取り除く
    const f = state.frame;
    if (!f || f.carried || f.gone || f.lifting) return 0;
    let n = 0;
    for (const c of all.slice()) { const t = c.body.translation(); if (!inArea(t.x, t.z) || (c.reg0 >= 0 && regionOf(t.x, t.z) !== c.reg0)) { removeClip(c); n++; } } // 枠の外、または、置いた場所とは別の囲いへ壁を抜けたもの
    window.__purged = (window.__purged || 0) + n;
    return n;
  }
  function heapThrow(px, py, n) {
    unfixAll();
    const g = pointerGround(false, px, py);
    if (!g) return;
    const ks = Math.max(0.15, KINDS[state.kind].rad * ksOf(state.kind) / 1.75), thr = 5.3 * ks * ks;
    const cs = 2.8 * ks, key = (ix, iz) => ix * 100003 + iz;
    const ext = extentOf(state.kind);
    const hm = new Map();
    for (const c of all) { const k = key(Math.floor(c.x / cs), Math.floor(c.z / cs)); const h = c.y + 0.3 * ks; if (h > (hm.get(k) || 0)) hm.set(k, h); }
    const reg0 = regionOf(g.x, g.z), cutRegion = reg0 >= 0 && state.frame.cut[reg0];
    const rc = new Map(), regC = (ix, iz) => { const k = key(ix, iz); let v = rc.get(k); if (v === undefined) { v = regionOf((ix + 0.5) * cs, (iz + 0.5) * cs); rc.set(k, v); } return v; };
    const baseOf = (ix, iz) => (state.lids[regC(ix, iz)] ? state.wallH : 0);
    const H0 = (ix, iz) => { const v = hm.get(key(ix, iz)); return v === undefined ? baseOf(ix, iz) : Math.max(v, baseOf(ix, iz)); };
    const Rc = spreadCm(); let relax = false; // タップの〇の範囲(散らばり)の中だけに置く
    const ok = (ix, iz) => { const x = (ix + 0.5) * cs, z = (iz + 0.5) * cs, m = Math.max(cs * 0.5, ext * 0.5); if (cutRegion && regC(ix, iz) !== reg0) return false; if (!relax && Math.hypot(x - g.x, z - g.z) > Math.max(Rc - cs * 0.5, 0) && !(ix === Math.floor(g.x / cs) && iz === Math.floor(g.z / cs))) return false; return Math.abs(x) <= state.S - 2 && Math.abs(z) <= state.S - 2 && insideFrame(x, z) && insideFrame(x + m, z) && insideFrame(x - m, z) && insideFrame(x, z + m) && insideFrame(x, z - m); }; // 壁にかからない所だけ
    const inc = 1 / (0.5 / (ks * ks * ks) * cs * cs); // 1個で上がる高さの目安
    const NB = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    for (let i = 0; i < n; i++) {
      relax = false;
      let ix = Math.floor(g.x / cs), iz = Math.floor(g.z / cs);
      if (!ok(ix, iz)) {
        let best = null;
        for (const rl of [false, true]) { relax = rl; for (let r = 1; r < 14 && !best; r++) for (let dx = -r; dx <= r && !best; dx++) for (let dz = -r; dz <= r; dz++) if ((Math.abs(dx) === r || Math.abs(dz) === r) && ok(ix + dx, iz + dz)) { best = [ix + dx, iz + dz]; break; } if (best) break; }
        if (!best) { relax = false; return; } [ix, iz] = best;
      }
      for (let st = 0; st < 400; st++) {
        const h = H0(ix, iz); let bh = h - 0.5 * ks, cand = [];
        for (const [dx, dz] of NB) { const jx = ix + dx, jz = iz + dz; if (!ok(jx, jz)) continue; const hh = H0(jx, jz); if (hh < bh - 1e-9) { bh = hh; cand = [[jx, jz]]; } else if (hh <= bh + 1e-9 && hh < h - 0.5 * ks) cand.push([jx, jz]); }
        if (!cand.length) break;
        [ix, iz] = cand[Math.floor(Math.random() * cand.length)];
      }
      let sx = (ix + 0.2 + Math.random() * 0.6) * cs, sz = (iz + 0.2 + Math.random() * 0.6) * cs;
      if (!relax) { const d = Math.hypot(sx - g.x, sz - g.z); if (d > Rc) { sx = g.x + (sx - g.x) * Rc / d; sz = g.z + (sz - g.z) * Rc / d; } }
      const near = [];
      for (const c of all) { const dx = c.x - sx, dz = c.z - sz; if (dx * dx + dz * dz < thr) near.push(c); }
      const base = H0(ix, iz) + 0.6 + 0.8 * ks;
      for (let h = 0; h < 120; h++) {
        const sy = base + h * 0.45 * ks;
        let bad = false;
        for (const c of near) { const dx = c.x - sx, dy = c.y - sy, dz = c.z - sz; if (dx * dx + dy * dy + dz * dz < thr) { bad = true; break; } }
        if (!bad) { if (spawnClip(sx, sy, sz)) { window.__spawnMax = Math.max(window.__spawnMax || 0, Math.hypot(sx - g.x, sz - g.z)); hm.set(key(ix, iz), Math.max(H0(ix, iz), sy + 0.45 * ks)); } break; }
      }
    }
  }
  function throwStep(px, py, Rov) {
    const g = pointerGround(false, px, py);
    if (!g) return false;
    const R = Rov || spreadCm();
    const ks = Math.max(0.15, KINDS[state.kind].rad * ksOf(state.kind) / 1.75), thr = 5.3 * ks * ks;
    for (let a = 0; a < 6; a++) {
      const ang = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * R;
      const sx = g.x + Math.cos(ang) * r, sz = g.z + Math.sin(ang) * r;
      if (!insideFrame(sx, sz)) continue;
      if (Math.abs(sx) > state.S - 2 || Math.abs(sz) > state.S - 2) continue;
      // 真上の近くにあるものだけ集めて、重ならない高さまで持ち上げて投入する(指定した範囲から外へは広げない)
      const near = [];
      for (const c of all) { const dx = c.x - sx, dz = c.z - sz; if (dx * dx + dz * dz < thr) near.push(c); }
      const base = g.y + 0.6 + 2.1 * ks;
      for (let h = 0; h < 120; h++) {
        const sy = base + h * 0.45 * ks + Math.random() * 0.3 * ks;
        let bad = false;
        for (const c of near) { const dx = c.x - sx, dy = c.y - sy, dz = c.z - sz; if (dx * dx + dy * dy + dz * dz < thr) { bad = true; break; } }
        if (!bad) { unfixAll(); return spawnClip(sx, sy, sz); }
      }
    }
    return false;
  }
  // 枠の高さまで一瞬で埋める: 層ごとに並べて落とし、画面に出さずに物理を先に進めて落ち着かせる
  function settleNow(maxMs) {
    const t0 = performance.now(), dt0 = world.timestep;
    world.timestep = 1 / 80;
    for (const c of all) if (!c.fx) c.body.enableCcd(true); // 落ち着かせている間だけ、壁抜け防止の細かい判定を使う
    for (let i = 0; i < 2000 && performance.now() - t0 < maxMs; i++) {
      world.step();
      if (i % 15 === 14) { let mx = 0; for (const c of all) { if (c.fx) continue; const v = c.body.linvel(); const q = v.x * v.x + v.y * v.y + v.z * v.z; if (q > mx) mx = q; } if (mx < 4 && i > 45) break; }
    }
    world.timestep = dt0;
    window.__settle = { ms: Math.round(performance.now() - t0), n: all.length };
    for (const c of all) c.body.enableCcd(false);
  }
  function sleepAll() { for (const c of all) { c.speed = 0; if (!c.fx) c.body.sleep(); } } // 落ち着いたものは眠らせて、何かが触れるまで計算しない
  function topOfPile() {
    let t = 0;
    for (const c of all) { const y = c.body.translation().y; if (y > t) t = y; }
    return t;
  }
  function pileTopP(q) {
    if (!all.length) return 0;
    const ys = all.map((c) => c.body.translation().y).sort((m, n) => m - n);
    return ys[Math.min(ys.length - 1, Math.floor(ys.length * q))];
  }
  let filling = false, fillStop = false, physHold = false, placingNow = false;
  // ---- 床(閉じた範囲)ごとに、枠の高さまで積む ----
  const supCache = {};
  function supportsOf(kind) {
    if (!supCache[kind]) {
      const L = [];
      for (const cd of KINDS[kind].cols()) {
        if (!cd || !cd.shape) continue;
        const s = cd.shape, t = cd.translation || { x: 0, y: 0, z: 0 };
        const o = { t: [t.x, t.y, t.z] };
        const rq = cd.rotation; if (rq && (Math.abs(rq.x) + Math.abs(rq.y) + Math.abs(rq.z) > 1e-9)) o.q = [rq.x, rq.y, rq.z, rq.w];
        if (s.vertices) o.v = s.vertices; else if (s.halfExtents) o.he = [s.halfExtents.x, s.halfExtents.y, s.halfExtents.z]; else { o.r = s.radius || 0; o.hh = s.halfHeight || 0; }
        L.push(o);
      }
      supCache[kind] = L;
    }
    return supCache[kind];
  }
  function suppDir(c, d) { // アイテムを、世界の向きdへどこまで伸ばせるか(中心から。向き・倍率込み)
    const q = c.body.rotation();
    const cx = -q.x, cy = -q.y, cz = -q.z, tx0 = 2 * (cy * d[2] - cz * d[1]), ty0 = 2 * (cz * d[0] - cx * d[2]), tz0 = 2 * (cx * d[1] - cy * d[0]);
    const ux = d[0] + q.w * tx0 + (cy * tz0 - cz * ty0), uy = d[1] + q.w * ty0 + (cz * tx0 - cx * tz0), uz = d[2] + q.w * tz0 + (cx * ty0 - cy * tx0);
    let mx = -1e9;
    for (const o of supportsOf(c.kind)) {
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
    return mx * (c.sc || 1);
  }
  function topYOf(c) { return c.body.translation().y + suppDir(c, [0, 1, 0]); } // アイテムの、いちばん高い所の高さ(向きも込み)
  function inCircle(c, rg) { // アイテム全体が円の中に入っているか
    const p = c.body.translation();
    for (let k = 0; k < 24; k++) {
      const a = k * Math.PI / 12, dx = Math.cos(a), dz = Math.sin(a);
      if ((p.x - rg.x) * dx + (p.z - rg.z) * dz + suppDir(c, [dx, 0, dz]) > rg.r + 1e-6) return false;
    }
    return true;
  }
  function regionTriPos(r, y) {
    const f = state.frame, l = f.loops[r];
    const holes = f.loops.filter((mm, j) => f.depth[j] === f.depth[r] + 1 && pipPts(l, mm[0][0], mm[0][1]));
    const V = (q) => q.map((p) => new THREE.Vector2(p[0], p[1]));
    const verts = l.concat(...holes);
    const faces = THREE.ShapeUtils.triangulateShape(V(l), holes.map(V));
    const pos = [];
    for (const t of faces) for (const k of t) pos.push(verts[k][0], y, verts[k][1]);
    return pos;
  }
  async function fillInstant(reg) {
    if (filling) return;
    unfixAll();
    const f = state.frame;
    if (!f || f.gone || f.carried) { toast('いまは埋められません。'); return; }
    if (typeof reg !== 'number' || reg < 0) reg = -1;
    if (reg < 0 && !f.cut.some((c) => c)) { toast('埋められる床がありません。'); return; }
    const inF = reg >= 0 ? (x, z) => regionOf(x, z) === reg : inArea;
    const inRegion = (c) => { if (reg < 0) return true; const t = c.body.translation(); return regionOf(t.x, t.z) === reg; };
    const R = KINDS[state.kind].rad * ksOf(state.kind), step = R * 2 * 1.02, H = state.wallH;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    f.loops.forEach((l, i) => { if (reg >= 0 ? i === reg : f.depth[i] === 0) for (const p of l) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); } });
    const mkCells = (EM) => { const out = []; for (let x = x0 + R * 0.6; x < x1; x += step) for (let z = z0 + R * 0.6; z < z1; z += step) if (inF(x, z) && inF(x + EM, z) && inF(x - EM, z) && inF(x, z + EM) && inF(x, z - EM)) out.push([x, z]); return out; };
    let cells = mkCells(Math.max(R * 0.5, extentOf(state.kind) * 0.8));
    if (!cells.length) cells = mkCells(R * 0.5);
    if (!cells.length) { toast('床が小さすぎて、このアイテムは入りません。'); return; }
    filling = true; fillStop = false; $('fillRow').style.display = '';
    const t0 = performance.now();
    const MAXR = 60, ROUNDCAP = 2500;
    let round = 0, deficit = cells.length, rate = 1;
    const cellIdx = (x, z) => Math.floor((x - x0) / step) * 100003 + Math.floor((z - z0) / step);
    const cellKeys = cells.map(([cx, cz]) => cellIdx(cx, cz));
    const shave = () => { let n = 0; for (const c of all.slice()) if (inRegion(c) && topYOf(c) > H + 0.01) { removeClip(c); n++; } return n; }; // 枠の高さを、わずかでも超えたものは取り除く
    // 各マス(床を格子に分けたもの)の高さを測り、足りないマスにだけ積み足す。全マスが枠の高さに届くまで繰り返す
    for (; round < MAXR; round++) {
      const topMap = new Map();
      for (const c of all) { const t = c.body.translation(); const k = cellIdx(t.x, t.z); const v = topMap.get(k); if (v === undefined || t.y > v) topMap.set(k, t.y); }
      const need = [];
      cells.forEach((cc, i) => { const tp = topMap.get(cellKeys[i]); const t = tp === undefined ? 0 : tp; if (t < H + R * 0.6) need.push({ i, t }); });
      deficit = need.length;
      if (round > 0) { let sumTop = 0; cells.forEach((cc, i) => { sumTop += Math.max(topMap.get(cellKeys[i]) || 0, 0.3); }); rate = all.length / sumTop; }
      if (!deficit || fillStop || performance.now() - t0 > 90000) break;
      need.sort((p, q) => p.t - q.t);
      let placed = 0;
      toast(`埋めています… ${round + 1}回目(${all.length}個・足りないマス ${deficit}/${cells.length})`);
      await new Promise((r) => setTimeout(r, 0));
      for (const nd of need) {
        if (placed >= ROUNDCAP || fillStop) break;
        const [cx, cz] = cells[nd.i];
        const mm = round === 0 ? Math.max(2, Math.ceil((H + R * 1.6) / step)) : Math.max(1, Math.ceil(rate * (H + R * 0.6 - nd.t) * 1.1));
        for (let li = 0; li < mm && placed < ROUNDCAP && !fillStop; li++) {
          const y = nd.t + R + 0.3 + li * step;
          if (addBody(drawColor(), state.kind, { x: cx + (Math.random() - 0.5) * 0.3, y, z: cz + (Math.random() - 0.5) * 0.3 }, randQuat())) placed++;
          if (placed % 150 === 149) { toast(`埋めています… ${round + 1}回目(置いた ${all.length}個)`); await new Promise((r) => setTimeout(r, 0)); }
        }
      }
      for (let k = 0; k < 6 && !fillStop; k++) { settleNow(700); purgeStray(); toast(`埋めています… ${round + 1}回目・落ち着かせ中(${all.length}個)`); await new Promise((r) => setTimeout(r, 0)); }
    }
    shave();
    // すきま: 上から真下に光線を当てて、床が見えている所・低い所を探し、そこに1個ずつ足す(高さを超えたものは、また取り除く)
    const gapPts = () => {
      const out = [], sp = Math.max(R * 0.45, 0.35), lim = H - R * 0.9;
      for (let x = x0; x <= x1; x += sp) for (let z = z0; z <= z1; z += sp) {
        if (!inF(x, z) || !inF(x + R * 0.4, z) || !inF(x - R * 0.4, z) || !inF(x, z + R * 0.4) || !inF(x, z - R * 0.4)) continue;
        const hit = world.castRay(new RAPIER.Ray({ x, y: H + 20, z }, { x: 0, y: -1, z: 0 }), 60, true);
        const y = hit ? H + 20 - hit.timeOfImpact : 0;
        if (y < lim) out.push([x, z, y]);
      }
      return out;
    };
    for (let g = 0; g < 14 && !fillStop && performance.now() - t0 < 100000; g++) {
      const pts = gapPts().sort((p, q) => p[2] - q[2]);
      const taken = [];
      for (const q of pts) { if (taken.every((u) => Math.hypot(u[0] - q[0], u[1] - q[1]) >= R * 1.3)) taken.push(q); }
      if (!taken.length) break;
      let add = 0;
      for (const [cx, cz, t] of taken) if (addBody(drawColor(), state.kind, { x: cx, y: t + R + 0.3, z: cz }, randQuat())) add++;
      if (!add) break;
      toast(`すきまを詰めています… ${g + 1}回目(${add}個)`);
      await new Promise((r) => setTimeout(r, 0));
      for (let k = 0; k < 3 && !fillStop; k++) { settleNow(700); purgeStray(); await new Promise((r) => setTimeout(r, 0)); }
      shave();
    }
    for (let k = 0; k < 4; k++) { settleNow(500); purgeStray(); if (!shave()) break; } // 最後に落ち着かせて、枠の高さを超えたものがないことを確かめる
    purgeStray(); sleepAll();
    for (const c of all) { const t = c.body.translation(); c.x = t.x; c.y = t.y; c.z = t.z; c.synced = false; }
    state.dirtyAll = true; touchAct();
    filling = false; $('fillRow').style.display = 'none';
    if (fillStop) { fillStop = false; toast(`途中で止めました(${all.length}個)。枠の高さを超えたものは取り除いてあります。`); return; }
    const lim = deficit ? '・時間がかかりすぎたので途中まで' : '';
    toast(`枠の高さまで埋めました${lim}(${all.length}個・${round}回で・${((performance.now() - t0) / 1000).toFixed(1)}秒)。`);
  }
  // ---- 計算で置く(物理で降らせない): アイテムを真下にすべらせ、何かに触れる所で止める。枠の高さを超える所には置かない ----
  const DOWN = { x: 0, y: -1, z: 0 };
  function slideDown(b) { // 戻り値: 止まるまでの距離(何にも触れなければ null)
    let best = Infinity;
    const n = b.numColliders();
    for (let i = 0; i < n; i++) {
      const col = b.collider(i);
      const h = world.castShape(col.translation(), col.rotation(), DOWN, col.shape, 0, 1000, true, undefined, undefined, undefined, b);
      if (h && h.time_of_impact < best) best = h.time_of_impact;
    }
    return best === Infinity ? null : best;
  }
  // ねじ込み用の向き一覧: 水平16方位 × 立ち方5通り × ひねり2通り(全部で160通り)
  const mkOri = (nYaw, pitches, rolls) => {
    const out = [], qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qc = new THREE.Quaternion(), q = new THREE.Quaternion();
    for (let yw = 0; yw < nYaw; yw++) for (const pt of pitches) for (const rl of rolls) {
      qa.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yw * 2 * Math.PI / nYaw);
      qb.setFromAxisAngle(new THREE.Vector3(1, 0, 0), pt * Math.PI / 180);
      qc.setFromAxisAngle(new THREE.Vector3(0, 0, 1), rl * Math.PI / 180);
      q.copy(qa).multiply(qb).multiply(qc);
      out.push({ x: q.x, y: q.y, z: q.z, w: q.w });
    }
    return out;
  };
  const mkOriYaws = (yaws, pitches, rolls) => {
    const out = [], qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qc = new THREE.Quaternion(), q = new THREE.Quaternion();
    for (const y of yaws) for (const pt of pitches) for (const rl of rolls) {
      qa.setFromAxisAngle(new THREE.Vector3(0, 1, 0), y);
      qb.setFromAxisAngle(new THREE.Vector3(1, 0, 0), pt * Math.PI / 180);
      qc.setFromAxisAngle(new THREE.Vector3(0, 0, 1), rl * Math.PI / 180);
      q.copy(qa).multiply(qb).multiply(qc);
      out.push({ x: q.x, y: q.y, z: q.z, w: q.w });
    }
    return out;
  };
  const ORI = mkOri(16, [0, 45, 90, 135, 180], [0, 90]); // 粗い一覧(160通り)
  const ORI2 = mkOri(24, [0, 30, 60, 90, 120, 150, 180], [0, 45, 90, 135]); // 細かい一覧(672通り)
  // 細い床(外周や文字の線)では、その床がのびる向きにアイテムをそろえないと入らない。床の向きを調べて、それにそろえた向きの一覧を作る
  const aligned = (px, pz, inR) => {
    const run = (a, x, z) => { let n = 0; for (const sg of [1, -1]) for (let d = 0.15; d <= 8; d += 0.15) { if (!inR(x + sg * d * Math.cos(a), z + sg * d * Math.sin(a))) break; n++; } return n; };
    let best = 0, bs = -1;
    for (let k = 0; k < 24; k++) { const a = k * Math.PI / 24, sc = run(a, px, pz); if (sc > bs) { bs = sc; best = a; } }
    for (const dd of [-0.06, -0.03, 0.03, 0.06]) { const a = best + dd, sc = run(a, px, pz); if (sc > bs) { bs = sc; best = a; } }
    // 床の幅の、ちょうど真ん中へ寄せる(細い床では、数mmのずれで入らなくなる)
    const pa = best + Math.PI / 2, side = (sg) => { let d = 0; while (d < 4 && inR(px + sg * (d + 0.05) * Math.cos(pa), pz + sg * (d + 0.05) * Math.sin(pa))) d += 0.05; return d; };
    const sh = (side(1) - side(-1)) / 2, x = px + sh * Math.cos(pa), z = pz + sh * Math.sin(pa);
    const yaws = []; for (const off of [0, -0.04, 0.04]) for (let k = 0; k < 4; k++) yaws.push(-best + off + k * Math.PI / 2);
    return { x: inR(x, z) ? x : px, z: inR(x, z) ? z : pz, w: side(1) + side(-1), nx: Math.cos(pa), nz: Math.sin(pa), list: mkOriYaws(yaws, [0, 45, 90, 135, 180], [0, 90]) };
  };
  const overlapsAt = (c) => overlaps(c.body) || c.body.translation().y < -0.05;
  function refreshQ() { const g = world.gravity; world.gravity = { x: 0, y: 0, z: 0 }; world.step(); world.gravity = g; } // 当たり判定の検索用の表を更新する(物理はほとんど進まない)
  function overlaps(b) { // 置いた形が、ほかのもの(床・壁・アイテム)にめり込んでいないか
    const n = b.numColliders();
    for (let i = 0; i < n; i++) {
      const col = b.collider(i);
      let hit = false;
      world.intersectionsWithShape(col.translation(), col.rotation(), col.shape, () => { hit = true; return false; }, undefined, undefined, undefined, b);
      if (hit) return true;
    }
    return false;
  }
  function putAt(c, x, z, q, y0) {
    const b = c.body;
    b.setTranslation({ x, y: y0, z }, false); b.setRotation(q, false); b.setLinvel(ZERO, false); b.setAngvel(ZERO, false);
    world.propagateModifiedBodyPositionsToColliders();
    const d = slideDown(b);
    if (d === null) return null;
    b.setTranslation({ x, y: y0 - d + 0.003, z }, false);
    world.propagateModifiedBodyPositionsToColliders();
    return topYOf(c);
  }
  window.__why = (x, z) => { // 調査用: 各向きで、何にめり込むか
    const H = state.wallH, y0 = H + extentOf(state.kind) + 3, c = addBody(drawColor(), state.kind, { x, y: y0, z }, ORI[0]); if (!c) return null;
    refreshQ(); const agg = {}; let free = 0, okTop = 0;
    for (const q of ORI) {
      const t = putAt(c, x, z, q, y0); if (t === null) continue; if (t <= H) okTop++;
      const b = c.body; let any = false;
      for (let i = 0; i < b.numColliders(); i++) { const col = b.collider(i); world.intersectionsWithShape(col.translation(), col.rotation(), col.shape, (o) => { any = true; const pb = o.parent(); const k = (pb ? pb.bodyType() : 'none') + ':' + (pb ? pb.handle : '-') ; agg[k] = (agg[k] || 0) + 1; return true; }, undefined, undefined, undefined, b); }
      if (!any) free++;
    }
    removeClip(c); return { free, okTop, agg, R: KINDS[state.kind].rad * ksOf(state.kind), ext: extentOf(state.kind) };
  };
  window.__tryAt = (x, z) => { // 調査用: ある地点で、各向きがどうなるか
    const H = state.wallH, y0 = H + extentOf(state.kind) + 3, c = addBody(drawColor(), state.kind, { x, y: y0, z }, ORI[0]); if (!c) return null;
    refreshQ(); const inR = (a, b) => regionOf(a, b) === regionOf(x, z);
    const rep = (list, xx = x, zz = z) => { let n = 0, okTop = 0, free = 0, best = 1e9; for (const q of list) { const t = putAt(c, xx, zz, q, y0); n++; if (t === null) continue; const ov = overlapsAt(c); if (!ov) free++; if (t <= H) okTop++; if (!ov && t < best) best = t; } return { n, free, okTop, best }; };
    const out = { std: rep(ORI), ali: (() => { const al = aligned(x, z, inR); return rep(al.list, al.x, al.z); })(), reg: regionOf(x, z) }; removeClip(c); return out;
  };
  state.range = null; state.undo = [];
  // ---- 入る大きさの目安: 壁だけを相手に、「どこかに1個でも入る最大の倍率」を二分探索する ----
  const FITCANCEL = { cancel: true }; let fitJob = 0, fitBusy = false;
  async function wallFits(reg, rng, sc, job) {
    const f = state.frame, H = state.wallH, isItem = new Set(all.map((c) => c.body.handle));
    const pred = (col) => { const pb = col.parent(); return !pb || !isItem.has(pb.handle); };
    const inF0 = reg >= 0 ? (x, z) => regionOf(x, z) === reg : inArea;
    const inF = rng ? (x, z) => Math.hypot(x - rng.x, z - rng.z) <= rng.r && inF0(x, z) : inF0;
    const R = KINDS[state.kind].rad * sc, ext = extentOf(state.kind) * sc / ksOf(state.kind), y0 = H + ext + 3;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    f.loops.forEach((l, i) => { if (reg >= 0 ? i === reg : f.depth[i] === 0) for (const p of l) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); } });
    if (rng) { x0 = Math.max(x0, rng.x - rng.r); x1 = Math.min(x1, rng.x + rng.r); z0 = Math.max(z0, rng.z - rng.r); z1 = Math.min(z1, rng.z + rng.r); }
    // 調べるための仮の物体(アイテムの一覧には入れない・ほかに影響しないよう、衝突しない検査用にする)
    const K = KINDS[state.kind], b = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, y0, 0));
    for (const cd of slimCols(state.kind, K.cols())) { if (!cd) { world.removeRigidBody(b); return false; } world.createCollider(scaleDesc(cd, sc).setSensor(true), b); }
    const c = { body: b, kind: state.kind, sc }; let n = 0, found = false;
    const slide = () => { let best = Infinity; for (let i = 0; i < b.numColliders(); i++) { const col = b.collider(i); const h = world.castShape(col.translation(), col.rotation(), DOWN, col.shape, 0, 1000, true, undefined, undefined, undefined, b, pred); if (h && h.time_of_impact < best) best = h.time_of_impact; } return best === Infinity ? null : best; };
    const hits = () => { for (let i = 0; i < b.numColliders(); i++) { const col = b.collider(i); let hit = false; world.intersectionsWithShape(col.translation(), col.rotation(), col.shape, () => { hit = true; return false; }, undefined, undefined, undefined, b, pred); if (hit) return true; } return false; };
    const tryAt = (x, z, q) => {
      b.setTranslation({ x, y: y0, z }, false); b.setRotation(q, false); b.setLinvel(ZERO, false); b.setAngvel(ZERO, false);
      world.propagateModifiedBodyPositionsToColliders();
      const d = slide(); if (d === null) return false;
      b.setTranslation({ x, y: y0 - d + 0.003, z }, false); world.propagateModifiedBodyPositionsToColliders();
      return topYOf(c) <= H && b.translation().y >= -0.05 && !hits() && (!rng || inCircle(c, rng));
    };
    try {
      const sp = Math.max(R * 0.8, 0.12);
      for (let x = x0; x <= x1 && !found; x += sp) for (let z = z0; z <= z1 && !found; z += sp) {
        if (!inF(x, z)) continue;
        let narrow = false; for (let k = 0; k < 12 && !narrow; k++) { const an = k * Math.PI / 6; if (!inF0(x + 0.9 * R * Math.cos(an), z + 0.9 * R * Math.sin(an))) narrow = true; }
        if (narrow) { const al = aligned(x, z, inF0); for (const q of al.list) { b.setRotation(q, false); if (suppDir(c, [al.nx, 0, al.nz]) + suppDir(c, [-al.nx, 0, -al.nz]) > al.w + 0.02) continue; /* 床の幅より太い向きは、試すまでもなく入らない */ if (tryAt(al.x, al.z, q)) { found = true; break; } } }
        else for (const q of ORI) if (tryAt(x, z, q)) { found = true; break; }
        if (++n % 20 === 0) { await new Promise((r) => setTimeout(r, 0)); if (job !== undefined && job !== fitJob) throw FITCANCEL; }
      }
    } finally { world.removeRigidBody(b); }
    return found;
  }
  async function suggestScale(reg, rng, job) {
    const s0 = ksOf(state.kind);
    if (await wallFits(reg, rng, s0, job)) return { full: true };
    const top = Math.ceil(s0 * 10 - 1e-6) - 1; // いまより小さい、0.1刻みの倍率の最大
    if (top < 1 || !(await wallFits(reg, rng, 0.1, job))) return { none: true };
    let lo = 1, hi = top + 1; // lo: 入る / hi: 入らない(0.1刻みの番号)
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (await wallFits(reg, rng, mid / 10, job)) lo = mid; else hi = mid; }
    return { sc: lo / 10 };
  }
  // ---- 入る倍率の下ごしらえ: 設定を変えて少し置いたら、裏で全部の床を調べておく(タップしたとき、すぐ出せるように) ----
  const fitCache = new WeakMap(); // 枠 → Map("種類|倍率|壁高|床番号" → 結果)
  const fitKeyOf = (reg) => `${state.kind}|${ksOf(state.kind)}|${state.wallH}|${reg}`;
  const fitGet = (reg) => { const m = state.frame && fitCache.get(state.frame); return m ? m.get(fitKeyOf(reg)) : undefined; };
  async function runFit() {
    const f = state.frame; if (!f || f.gone || f.carried || filling || fitBusy) return;
    const job = ++fitJob; fitBusy = true;
    try {
      const order = f.loops.map((l, i) => i).sort((a, b) => f.loops[b].length - f.loops[a].length);
      for (const reg of order) {
        if (job !== fitJob) return;
        let m = fitCache.get(f); if (!m) { m = new Map(); fitCache.set(f, m); }
        const k = fitKeyOf(reg); if (m.has(k)) continue;
        m.set(k, await suggestScale(reg, null, job));
      }
    } catch (e) { if (e !== FITCANCEL) throw e; } finally { fitBusy = false; }
  }
  let fitSig = '', fitAt = 0;
  setInterval(() => {
    const f = state.frame; if (!f || f.gone || f.carried || filling) return;
    const sig = `${state.kind}|${ksOf(state.kind)}|${state.wallH}|${f.loops.length}|${state.dxf ? state.dxf.name : ''}|${state.scaleMM}`;
    if (sig !== fitSig + '' || f !== fitFrame) { fitSig = sig; fitFrame = f; fitAt = performance.now(); fitJob++; return; }
    if (!fitBusy && performance.now() - fitAt > 2000 && f.loops.some((l, i) => fitGet(i) === undefined)) runFit();
  }, 1000);
  let fitFrame = null; window.__fit = fitGet;

  // ---- 並列計算: 「どこに・どの向きで置けるか」を別スレッド(ワーカー)に調べさせ、確定は本体が順に行う ----
  function serShape(sh, tr, rot) {
    const o = { tr: [tr.x, tr.y, tr.z], rot: [rot.x, rot.y, rot.z, rot.w] };
    if (sh.vertices) { o.k = 'hull'; o.v = Array.from(sh.vertices); }
    else if (sh.halfExtents) { o.k = 'cuboid'; o.hx = sh.halfExtents.x; o.hy = sh.halfExtents.y; o.hz = sh.halfExtents.z; }
    else if (sh.halfHeight !== undefined) { o.k = sh.type === RAPIER.ShapeType.Capsule ? 'cap' : 'cyl'; o.hh = sh.halfHeight; o.r = sh.radius; }
    else { o.k = 'ball'; o.r = sh.radius; }
    return o;
  }
  const serBody = (b) => { const L = []; for (let i = 0; i < b.numColliders(); i++) { const col = b.collider(i); L.push(serShape(col.shape, col.translation(), col.rotation())); } return L; };
  async function makePool(S, candSpec) {
    const n = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));
    const url = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
    const statics = []; world.colliders.forEach((col) => { statics.push(serShape(col.shape, col.translation(), col.rotation())); });
    const ws = [];
    const wait = (w, type) => new Promise((res, rej) => { w.onmessage = (e) => { if (e.data.type === 'error') rej(new Error(e.data.msg)); else if (e.data.type === type) res(e.data); }; w.onerror = (e) => rej(new Error(e.message)); });
    for (let i = 0; i < n; i++) { const w = new Worker(url); ws.push(w); }
    await Promise.all(ws.map((w) => { const p = wait(w, 'ready'); w.postMessage({ type: 'init', S, statics, candSpec }); return p; }));
    return {
      n, ws,
      async add(list) { if (!list.length) return; await Promise.all(ws.map((w) => { const p = wait(w, 'added'); w.postMessage({ type: 'add', statics: list }); return p; })); },
      async eval(pts) { // pts: [[x,z],...] → Float32Array(8個ずつ)
        const out = new Float32Array(pts.length * 8), CH = 4, jobs = [];
        for (let i = 0; i < pts.length; i += CH) jobs.push(i);
        let next = 0;
        await Promise.all(ws.map(async (w) => {
          while (next < jobs.length) {
            const i0 = jobs[next++], sub = pts.slice(i0, i0 + CH), arr = new Float64Array(sub.length * 2);
            sub.forEach((p, k) => { arr[k * 2] = p[0]; arr[k * 2 + 1] = p[1]; });
            const p = wait(w, 'res'); w.postMessage({ type: 'eval', id: i0, pts: arr });
            const r = await p; out.set(r.out, i0 * 8);
          }
        }));
        return out;
      },
      close() { ws.forEach((w) => w.terminate()); URL.revokeObjectURL(url); },
    };
  }
  async function placeInstant(reg, rng) {
    if (filling) return;
    fitJob++; while (fitBusy) await new Promise((r) => setTimeout(r, 5));
    const f = state.frame;
    if (!f || f.gone || f.carried) { toast('いまは積めません。'); return; }
    if (typeof reg !== 'number' || reg < 0) reg = -1;
    if (reg < 0 && !f.cut.some((c) => c)) { toast('積める床がありません。'); return; }
    const inF0 = reg >= 0 ? (x, z) => regionOf(x, z) === reg : inArea;
    const inF = rng ? (x, z) => Math.hypot(x - rng.x, z - rng.z) <= rng.r && inF0(x, z) : inF0;
    const R = KINDS[state.kind].rad * ksOf(state.kind), H = state.wallH, ext = extentOf(state.kind);
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    f.loops.forEach((l, i) => { if (reg >= 0 ? i === reg : f.depth[i] === 0) for (const p of l) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); } });
    if (rng) { x0 = Math.max(x0, rng.x - rng.r); x1 = Math.min(x1, rng.x + rng.r); z0 = Math.max(z0, rng.z - rng.r); z1 = Math.min(z1, rng.z + rng.r); }
    const added = [];
    const m = R * 0.3;
    const okPt = (x, z) => inF(x, z); // 置けるかどうかは、壁・アイテムとの当たり判定(overlaps)と円の中か(inCircle)で決める
    const surf = (x, z) => { const h = world.castRay(new RAPIER.Ray({ x, y: H + 30, z }, DOWN), 80, true); return h ? H + 30 - h.timeOfImpact : 0; };
    const y0 = H + ext + 3, lowLimit = H - Math.max(R * 0.35, 0.3);
    filling = true; fillStop = false; physHold = true; placingNow = true; $('fillRow').style.display = '';
    holdAll(); refreshQ();
    let lastYield = performance.now(); // 画面を更新させるのは、0.15秒に1回でよい(毎回だと、待つだけで時間が食われる)
    const maybeYield = async (msg) => { if (performance.now() - lastYield > 150) { toast(msg); await new Promise((r) => setTimeout(r, 0)); lastYield = performance.now(); } };
    const t0 = performance.now(); let placed = 0, fails = 0, tries = 0; const dbg = window.__plc = { high: 0, nobody: 0, nosweep: 0, over: 0, okpt: 0, ex: [] };
    const MAXFAIL = 60;
    try {
      while (fails < MAXFAIL && !fillStop && all.length < MAX_CLIPS && performance.now() - t0 < 60000) {
        tries++;
        let bx = 0, bz = 0, by = 1e9;
        for (let k = 0; k < 14; k++) {
          const x = x0 + Math.random() * (x1 - x0), z = z0 + Math.random() * (z1 - z0);
          if (!okPt(x, z)) continue;
          const y = surf(x, z);
          if (y < by) { by = y; bx = x; bz = z; }
        }
        if (by > lowLimit) { dbg.high++; if (dbg.ex.length < 3) dbg.ex.push([bx, bz, by, lowLimit]); fails++; continue; }
        const c = addBody(drawColor(), state.kind, { x: bx, y: y0, z: bz }, randQuat());
        if (!c) { dbg.nobody++; fails++; continue; }
        let bestTop = 1e9, bq = null, by2 = 0;
        for (let k = 0; k < 12; k++) {
          const q = ORI[(Math.random() * ORI.length) | 0], top = putAt(c, bx, bz, q, y0);
          if (top !== null && top < bestTop && (!rng || inCircle(c, rng))) { bestTop = top; bq = q; by2 = c.body.translation().y; }
        }
        if (!bq || bestTop > H) { if (!bq) dbg.nosweep++; else { dbg.over++; if (dbg.ex.length < 6) dbg.ex.push(['top', bestTop]); } removeClip(c); fails++; continue; }
        putAt(c, bx, bz, bq, y0);
        if (overlaps(c.body) || c.body.translation().y < -0.05 || (rng && !inCircle(c, rng))) { dbg.pen = (dbg.pen || 0) + 1; removeClip(c); fails++; continue; }
        c.reg0 = regionOf(bx, bz);
        holdAll(); refreshQ();
        placed++; fails = 0; added.push(c);
        { let lo = 0; for (const q of all) if (q.body.translation().y < -0.1) lo++; if (lo && !dbg.firstLow) dbg.firstLow = { placed, lo, y: c.body.translation().y, phase: 1 }; }
        await maybeYield(`積んでいます… ${placed}個`);
      }
      // ねじ込み: 空いている所を、低い順に回る。「置ける向き」の計算は複数のワーカーで同時に行い、確定は本体が低い順に行う
      {
        const sp = Math.max(R * 0.25, 0.12), dead = new Set(), keyOf = (x, z) => Math.round((x - x0) / sp) * 100003 + Math.round((z - z0) / sp);
        const K = KINDS[state.kind], sc = ksOf(state.kind);
        const candSpec = slimCols(state.kind, K.cols()).map((cd) => { scaleDesc(cd, sc); return serShape(cd.shape, cd.translation, cd.rotation || { x: 0, y: 0, z: 0, w: 1 }); });
        const S = { y0, H, R, sc, supports: supportsOf(state.kind), loops: f.loops, depth: f.depth, cut: f.cut, reg, rng: rng || null };
        const pool = await makePool(S, candSpec);
        try {
          let pts = [];
          for (let x = x0; x <= x1; x += sp) for (let z = z0; z <= z1; z += sp) {
            if (!okPt(x, z)) continue;
            const y = surf(x, z); if (y < lowLimit) pts.push([x, z, y]);
          }
          pts.sort((a, b) => a[2] - b[2]);
          let total = pts.length, doneN = 0, pend = pts;
          const D = 2 * ext + 0.3, D2 = D * D, BATCH = 48 * pool.n;
          while (pend.length && !fillStop) {
            // 互いに影響しない(離れた)点だけを選んで、同時に調べる。近い点は、あとの回に回す
            const sel = [], rest = [], hash = new Map();
            for (const p of pend) {
              if (sel.length >= BATCH) { rest.push(p); continue; }
              const cx = Math.floor(p[0] / D), cz = Math.floor(p[1] / D); let ok = true;
              for (let i = -1; i <= 1 && ok; i++) for (let j = -1; j <= 1 && ok; j++) { const L = hash.get((cx + i) * 100003 + cz + j); if (L) for (const q of L) if ((q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 < D2) { ok = false; break; } }
              if (!ok) { rest.push(p); continue; }
              sel.push(p); const k = cx * 100003 + cz; (hash.get(k) || hash.set(k, []).get(k)).push(p);
            }
            const part = sel.filter((p) => { if (surf(p[0], p[1]) < lowLimit) return true; doneN++; return false; });
            if (part.length) {
              dbg.rounds = (dbg.rounds || 0) + 1;
              const out = await pool.eval(part.map((p) => [p[0], p[1]]));
              const fresh = [];
              for (let i = 0; i < part.length && !fillStop; i++) {
                const [ox, oz] = part[i], o = i * 8; doneN++;
                if (!out[o]) continue;
                const q = { x: out[o + 1], y: out[o + 2], z: out[o + 3], w: out[o + 4] }, px = out[o + 5], pz = out[o + 6];
                const c = addBody(drawColor(), state.kind, { x: px, y: y0, z: pz }, ORI[0]);
                if (!c) { fillStop = true; break; }
                const top = putAt(c, px, pz, q, y0);
                if (top === null || top > H || overlaps(c.body) || c.body.translation().y < -0.05 || (rng && !inCircle(c, rng))) { dbg.pen = (dbg.pen || 0) + 1; removeClip(c); continue; }
                c.reg0 = regionOf(px, pz); holdAll(); refreshQ(); placed++; added.push(c); fresh.push(...serBody(c.body));
              }
              await pool.add(fresh);
              await maybeYield(`ねじ込んでいます… ${placed}個(${Math.min(doneN, total)}/${total})`);
            }
            pend = rest;
          }
        } finally { pool.close(); }
      }
    } finally {
      holdAll();
      for (const c of all) { const t = c.body.translation(); c.x = t.x; c.y = t.y; c.z = t.z; c.synced = false; }
      state.dirtyAll = true; touchAct();
      placingNow = false; physHold = false; filling = false; $('fillRow').style.display = 'none';
    }
    const stopped = fillStop; fillStop = false;
    if (added.length) state.undo.push(added);
    if (!placed && !stopped) {
      const cached = !rng && reg >= 0 ? fitGet(reg) : undefined;
      const sg = cached !== undefined ? cached : await suggestScale(reg, rng);
      if (sg.sc) toastStay(`${sg.sc.toFixed(1)}倍にすると入ります`);
      else toastStay('この床には、このアイテムを置ける場所がありませんでした。');
      return;
    }
    toast(`${stopped ? '途中で止めました' : '枠の高さまで積みました'}(${placed}個を追加・全部で${all.length}個・${((performance.now() - t0) / 1000).toFixed(1)}秒)。`);
  }
  // ---- 範囲指定(円): 床と円が重なる所だけに積む。1回積んだら消える ----
  const rangeMesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0x1f9d55, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide }));
  rangeMesh.renderOrder = 10; rangeMesh.visible = false; scene.add(rangeMesh);
  let rangeKey = '';
  const rangeR = () => Math.max(0.3, parseFloat($('rangeR').value) || 3);
  function showRange(x, z, r) {
    const key = r.toFixed(2);
    if (key !== rangeKey) { rangeKey = key; rangeMesh.geometry.dispose(); const g = new THREE.CircleGeometry(r, 64); g.rotateX(-Math.PI / 2); rangeMesh.geometry = g; }
    rangeMesh.position.set(x, 0.12, z); rangeMesh.visible = true;
  }
  function setRange(rg) { state.range = rg; if (!rg) rangeMesh.visible = false; else showRange(rg.x, rg.z, rg.r); }
  $('rangeR').addEventListener('input', () => { if (state.range) setRange({ x: state.range.x, z: state.range.z, r: rangeR() }); });
  function undoOnce() {
    const f = state.frame;
    if (!f || f.carried || filling) return;
    const list = state.undo.pop();
    if (!list) { toast('戻せる「積む」がありません。'); return; }
    let n = 0;
    for (const c of list) if (all.includes(c)) { removeClip(c); n++; }
    state.dirtyAll = true; touchAct();
    toast(`1回戻しました(${n}個を取り除きました)。`);
  }
  $('undoBtn').addEventListener('click', undoOnce);
  // 物理を働かせる(指定したタイミングで、アイテムを落ち着かせる)
  function runPhysics() {
    const f = state.frame;
    if (!f || f.gone || f.carried || filling) return;
    const pr = state.physRange;
    const inside = (c) => { if (!pr) return true; const t = c.body.translation(); return Math.hypot(t.x - pr.x, t.z - pr.z) <= pr.r; };
    releaseStatic(inside); // 範囲の中だけ(範囲がなければ全部)、物理を動かす
    const nIn = all.filter((c) => !c.st).length;
    for (const c of all) if (!c.st) c.body.wakeUp();
    const sec = Math.min(10, Math.max(1, parseFloat($('idleSec').value) || 3));
    settleNow(sec * 1000);
    holdAll();
    for (const c of all) { const t = c.body.translation(); c.x = t.x; c.y = t.y; c.z = t.z; c.synced = false; }
    state.dirtyAll = true; touchAct();
    toast(pr ? `物理を働かせました(範囲の中だけ・${nIn}個)。` : `物理を働かせました(${nIn}個)。`);
  }

  // 床にカーソルを当てると光り、クリックで、その床に積む/床のアイテムを全部取り除く
  const hover = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0x2f7cf6, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide }));
  hover.renderOrder = 9; hover.visible = false; scene.add(hover);
  let hoverKey = '';
  function setHover(r, remove) {
    const key = r < 0 ? '' : r + (remove ? 'r' : 'f');
    if (key === hoverKey) return;
    hoverKey = key;
    if (r < 0) { hover.visible = false; return; }
    hover.geometry.dispose();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(regionTriPos(r, 0.08), 3));
    hover.geometry = g;
    hover.material.color.set(remove ? 0xe0392e : 0x2f7cf6);
    hover.visible = true;
  }
  const floorAt = (px, py) => { const g = groundAt(px, py, 0.08); return g ? regionOf(g[0], g[1]) : -1; };
  async function floorFill(r) {
    const f = state.frame;
    if (!f || f.gone || f.carried || filling) return;
    if (!f.cut[r]) { state.cut[r] = true; buildFrame(true); } // 床として使えるようにする(底板は外れる)
    const rng = state.range; setRange(null); // 範囲指定は、1回積んだら消える
    state.physRange = rng || null; // 「物理を働かせる」は、この範囲の中だけに効かせる
    await placeInstant(r, rng);
  }
  function floorClear(r) {
    const f = state.frame;
    if (!f || f.gone || f.carried || filling) return;
    for (const c of all.slice()) { const t = c.body.translation(); if (regionOf(t.x, t.z) === r) removeClip(c); }
    state.dirtyAll = true; touchAct();
  }
  $('physBtn').addEventListener('click', () => { if (state.precise) { toast('印刷チェックの間は操作できません。'); return; } runPhysics(); });
  $('fillBtn').addEventListener('click', () => { if (filling) { fillStop = true; toast('止めています…'); } });
  // 精密表示(確認用): 細かい形に切り替えて見るだけ。操作と物理は止める
  // ---- 回転・移動・ズーム中は簡略表示 + 物理を止める ----
  let orbitT = 0;
  const lightView = (on) => {
    state.orbit = on;
    renderer.setPixelRatio(on ? basePR() * 0.55 : basePR());
    resize();
    if (state.precise) for (const e of entries) for (const k in e.meshes) e.meshes[k].geometry = geoOf(k, on ? 'lo' : 'hi');
  };
  $('prSlider').addEventListener('input', () => { state.prTouched = true; prState.v = parseFloat($('prSlider').value); $('prVal').textContent = prState.v.toFixed(2); renderer.setPixelRatio(basePR()); resize(); });
  controls.addEventListener('start', () => { clearTimeout(orbitT); if (!state.orbit) lightView(true); });
  controls.addEventListener('end', () => { clearTimeout(orbitT); orbitT = setTimeout(() => lightView(false), 250); });

  $('preciseBtn').addEventListener('click', () => { const c = $('preciseOn'); c.checked = !c.checked; c.dispatchEvent(new Event('change')); $('preciseBtn').classList.toggle('on', c.checked); });
  let modeBefore = 'throw';
  $('preciseOn').addEventListener('change', () => {
    const on = $('preciseOn').checked;
    state.precise = on;
    controls.enabled = !on;
    for (const e of entries) for (const k in e.meshes) e.meshes[k].geometry = geoOf(k, on ? 'hi' : 'lo');
    if (on) { modeBefore = state.mode; state.bulk = null; if (state.frame) state.frame.lifting = false; setMode('camera'); toast('印刷チェックです。見るだけで、置く・消す・外す操作はできません。'); }
    else { setMode(modeBefore === 'camera' ? 'throw' : modeBefore); state.dirtyAll = true; }
  });
  function wakeNear(x, y, z) {
    for (const c of all) { const dx = c.x - x, dy = c.y - y, dz = c.z - z; if (dx * dx + dy * dy + dz * dz < 36) c.body.wakeUp(); }
  }
  function removeStep(budget) {
    setRay(state.ptr.x, state.ptr.y);
    const o = ray.ray.origin, dr = ray.ray.direction;
    const Rr = removeRadiusCm();
    const cand = [];
    for (const c of all) {
      const vx = c.x - o.x, vy = c.y - o.y, vz = c.z - o.z;
      const t = vx * dr.x + vy * dr.y + vz * dr.z;
      if (t < 0) continue;
      const d2 = vx * vx + vy * vy + vz * vz - t * t;
      if (d2 < Rr * Rr) cand.push([t, c]);
    }
    cand.sort((a, b) => a[0] - b[0]);
    for (let i = 0; i < Math.min(budget, cand.length); i++) { const c = cand[i][1]; const px = c.x, py = c.y, pz = c.z; removeClip(c); wakeNear(px, py, pz); }
  }

  // ---------- くりぬき/中抜きの描き足し ----------
  const lidMsg = (t) => { $('holeMsg').textContent = t; };
  const say = (t) => { if (state.mode === "putlid" || state.mode === "dellid") toast(t); else lidMsg(t); };

  function groundAt(px, py, h) {
    setRay(px, py);
    const o = ray.ray.origin, d = ray.ray.direction;
    if (d.y >= -1e-6) return null;
    const t = ((h === undefined ? 0.3 : h) - o.y) / d.y;
    return [o.x + d.x * t, o.z + d.z * t];
  }
  // ---------- 蓋(くりぬいた場所の上端に、一時的に板をかぶせる。外すと、その上のアイテムは消える) ----------
  state.lids = {};
  function regionOf(x, z) {
    const f = state.frame; if (!f) return -1;
    let best = -1, bd = -1;
    f.loops.forEach((l, i) => { if (f.depth[i] > bd && pipPts(l, x, z)) { best = i; bd = f.depth[i]; } });
    return best;
  }
  function lidLook(mesh) { const t = $('lidClear').checked; mesh.material.transparent = t; mesh.material.opacity = t ? 0.45 : 1; mesh.material.depthWrite = !t; mesh.material.needsUpdate = true; }
  $('lidClear').addEventListener('change', () => { for (const L of Object.values(state.lids || {})) lidLook(L.mesh); });
  function putRegionLid(r) {
    const f = state.frame, H = state.wallH, T = 0.3;
    const l = f.loops[r];
    const holes = f.loops.filter((m, j) => f.depth[j] === f.depth[r] + 1 && pipPts(l, m[0][0], m[0][1]));
    const V = (q) => q.map((p) => new THREE.Vector2(p[0], p[1]));
    const verts = l.concat(...holes);
    const faces = THREE.ShapeUtils.triangulateShape(V(l), holes.map(V));
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const pos = [];
    for (const t of faces) {
      const v = [];
      for (const k of t) { const p = verts[k]; v.push(p[0], H - T, p[1], p[0], H, p[1]); pos.push(p[0], H, p[1]); }
      const cd = RAPIER.ColliderDesc.convexHull(new Float32Array(v));
      if (cd) world.createCollider(cd.setFriction(0.6), body);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x8fb0e8, side: THREE.DoubleSide }));
    scene.add(mesh);
    lidLook(mesh); state.lids[r] = { body, mesh, H };
  }
  function dropLid(r, del) {
    const L = state.lids[r]; if (!L) return 0;
    let n = 0;
    if (del) for (const c of all.slice()) { const t = c.body.translation(); if (t.y > L.H && regionOf(t.x, t.z) === r) { removeClip(c); n++; } }
    world.removeRigidBody(L.body); scene.remove(L.mesh); L.mesh.geometry.dispose(); L.mesh.material.dispose();
    delete state.lids[r]; unfixAll(); touchAct(); state.dirtyAll = true;
    return n;
  }
  function setLidHeight(H) { // 枠の高さを変えたら、蓋も上端に合わせて動かす(上に乗っているものもいっしょに)
    for (const r of Object.keys(state.lids || {})) {
      const L = state.lids[r], dy = H - L.H;
      if (Math.abs(dy) < 1e-9) continue;
      for (const c of all) { const t = c.body.translation(); if (t.y > L.H && regionOf(t.x, t.z) === +r) { c.body.setTranslation({ x: t.x, y: t.y + dy, z: t.z }, true); c.y = t.y + dy; c.synced = false; } }
      const t = L.body.translation(); L.body.setTranslation({ x: t.x, y: t.y + dy, z: t.z }, true);
      L.mesh.position.y += dy; L.H = H;
    }
    unfixAll(); touchAct(); state.dirtyAll = true;
  }
  function removeAllLids() { for (const r of Object.keys(state.lids || {})) dropLid(+r, false); }
  function holeDown(e) {
    const f = state.frame;
    if (!f) return;
    if (f.carried || f.gone) { say('持ち上げ始めたあとは変更できません。「外す前に戻す」を押してね。'); return; }
    const lidMode = state.mode === 'putlid' || state.mode === 'dellid';
    const g = groundAt(e.clientX, e.clientY, lidMode ? state.wallH : undefined); // 蓋は枠の上端の高さで狙う
    if (!g) return;
    let best = -1, bd = -1;
    f.loops.forEach((l, i) => { if (f.depth[i] > bd && pipPts(l, g[0], g[1])) { best = i; bd = f.depth[i]; } });
    if (best < 0) { say('壁で囲まれたエリアの中をクリックしてね。'); return; }
    if (state.mode === 'putlid' || state.mode === 'dellid') {
      if (state.mode === 'putlid') {
        if (!f.cut[best]) { say('くりぬいた場所(アイテムが入る所)だけ、蓋ができます。'); return; }
        if (state.lids[best]) { say('もう蓋がしてあります。'); return; }
        unfixAll(); touchAct(); putRegionLid(best); say('蓋をしました。上に投入できます。');
      } else {
        if (!state.lids[best]) { say('ここには蓋がありません。'); return; }
        const n = dropLid(best, true); say(n ? `蓋を外しました。上の${n}個は消えました。` : '蓋を外しました。上にはありませんでした。');
      }
      return;
    }
    state.cut[best] = state.mode === 'lid';
    buildFrame(true);
    for (const c of all) c.body.wakeUp();
    say(state.cut[best] ? 'くりぬきました(アイテムが残る場所)。' : '埋めました(容器の底板が残り、枠といっしょに持ち上がります)。');
  }
  $('lidColor').addEventListener('input', () => lidMat.color.set($('lidColor').value));
  $('contain').addEventListener('change', () => { const f = state.frame; if (f && !f.gone) makeWalls(f); });
  function openStep(n) { const e = $('st' + n); if (e) e.open = true; }
  // アコーディオン: 1つ開くと、ほかは閉じる
  document.querySelectorAll('details.acc').forEach((d) => d.addEventListener('toggle', () => {
    if (d.open) document.querySelectorAll('details.acc').forEach((o) => { if (o !== d) o.open = false; });
  }));
  // フローティングウィンドウ
  for (const b of document.querySelectorAll('[data-fw]')) b.addEventListener('click', () => {
    const w = $(b.dataset.fw);
    const show = w.style.display === 'none';
    w.style.display = show ? 'block' : 'none';
    b.classList.toggle('on', show);
  });
  document.querySelectorAll('.fw').forEach((w) => {
    const h = w.querySelector('.fwh');
    let ox = 0, oy = 0, drag = false;
    h.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      drag = true;
      const r = w.getBoundingClientRect();
      ox = e.clientX - r.left; oy = e.clientY - r.top;
      w.style.right = 'auto'; w.style.left = r.left + 'px'; w.style.top = r.top + 'px';
      h.setPointerCapture(e.pointerId);
    });
    h.addEventListener('pointermove', (e) => {
      if (!drag) return;
      w.style.left = Math.max(0, Math.min(window.innerWidth - 60, e.clientX - ox)) + 'px';
      w.style.top = Math.max(0, Math.min(window.innerHeight - 30, e.clientY - oy)) + 'px';
    });
    h.addEventListener('pointerup', () => { drag = false; });
    w.querySelector('.fwmin').addEventListener('click', () => w.classList.toggle('min'));
  });

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    state.ptr.x = e.clientX; state.ptr.y = e.clientY; state.ptr.inside = true;
    if (state.precise && e.button === 0 && ['throw', 'range', 'remove', 'lid', 'fill', 'putlid', 'dellid'].includes(state.mode)) { toast('印刷チェックの間は操作できません。'); return; }
    if (['lid', 'fill', 'putlid', 'dellid'].includes(state.mode) && e.button === 0) { holeDown(e); return; }
    if (state.mode === 'range' && e.button === 0) { const g = groundAt(e.clientX, e.clientY, 0.12); if (g) { setRange({ x: g[0], z: g[1], r: rangeR() }); setMode('throw'); } return; }
    if ((state.mode === 'throw' || state.mode === 'remove') && e.button === 0) {
      const r = floorAt(e.clientX, e.clientY);
      if (r < 0) return;
      if (state.mode === 'throw') floorFill(r); else floorClear(r);
    }
  });
  canvas.addEventListener('pointermove', (e) => { state.ptr.x = e.clientX; state.ptr.y = e.clientY; state.ptr.inside = true; });
  canvas.addEventListener('pointerleave', () => { if (!state.holding) state.ptr.inside = false; });
  const stopHold = () => { state.holding = false; };
  canvas.addEventListener('pointerup', stopHold);
  canvas.addEventListener('pointercancel', stopHold);

  function setMode(m) {
    state.mode = m;
    for (const b of document.querySelectorAll('[data-mode]')) b.classList.toggle('on', b.dataset.mode === m);
    const cam = m === 'camera';
    const pan = m === 'pan';
    controls.mouseButtons = { LEFT: cam ? THREE.MOUSE.ROTATE : pan ? THREE.MOUSE.PAN : -1, MIDDLE: THREE.MOUSE.PAN, RIGHT: cam || pan ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE };
    controls.touches = { ONE: cam ? THREE.TOUCH.ROTATE : pan ? THREE.TOUCH.PAN : -1, TWO: THREE.TOUCH.DOLLY_PAN };
    controls.screenSpacePanning = true;
    canvas.style.cursor = cam || pan ? 'grab' : 'crosshair';
  }
  for (const b of document.querySelectorAll('[data-mode]')) b.addEventListener('click', () => { if (state.precise && !['pan', 'camera'].includes(b.dataset.mode)) { toast('印刷チェックの間は操作できません。'); return; } setMode(b.dataset.mode); });
  setMode('throw');

  // カーソルリング
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.93, 1, 56),
    new THREE.MeshBasicMaterial({ color: 0x2f7cf6, transparent: true, opacity: 0.9, depthTest: false })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.renderOrder = 10;
  scene.add(ring);

  // ---------- UI ----------
  function renderColorRows() {
    const box = $('colors');
    box.innerHTML = '';
    const total = entries.reduce((s, e) => s + Math.max(0, e.ratio), 0) || 1;
    for (const e of entries) {
      const row = document.createElement('div');
      row.className = 'crow';
      const col = document.createElement('input');
      col.type = 'color'; col.value = e.hex;
      col.addEventListener('input', () => { e.hex = col.value; e.mat.color.set(col.value); });
      const rt = document.createElement('input');
      rt.type = 'number'; rt.min = 0; rt.step = 1; rt.value = e.ratio;
      const pc = document.createElement('span');
      pc.className = 'pc'; pc.textContent = Math.round((Math.max(0, e.ratio) / total) * 100) + '%';
      rt.addEventListener('input', () => { e.ratio = Math.max(0, parseFloat(rt.value) || 0); rebuildBag(); const t = entries.reduce((s, x) => s + x.ratio, 0) || 1; document.querySelectorAll('.pc').forEach((el, i) => { el.textContent = Math.round((entries[i].ratio / t) * 100) + '%'; }); });
      const del = document.createElement('button');
      del.textContent = '×'; del.className = 'x'; del.title = 'この色を削除(その色のアイテムも消えます)';
      del.addEventListener('click', () => removeEntry(e));
      row.append(col, document.createTextNode('比'), rt, pc, del);
      box.append(row);
    }
  }
  addEntry('#c9ced6', 4);
  addEntry('#e0392e', 3);
  addEntry('#2f6fd6', 2);

  $('addColor').addEventListener('click', () => {
    const pal = ['#f2b01e', '#2aa84a', '#8e44ad', '#ff7aa8', '#18a5b0', '#222222'];
    addEntry(pal[entries.length % pal.length], 1);
  });
  $('kindSel').addEventListener('change', () => { state.kind = $('kindSel').value; $('kscale').value = ksOf(state.kind); updLabels(); });
  $('kscale').addEventListener('change', () => {
    let v = parseFloat($('kscale').value);
    if (!(v > 0)) v = 1;
    v = Math.min(5, Math.max(0.2, v));
    $('kscale').value = v; state.ks = state.ks || {}; state.ks[state.kind] = v; updLabels();
  });
  $('gloss').addEventListener('input', () => { state.gloss = parseFloat($('gloss').value); applyGloss(); });
  function updateLight() {
    const az = (parseFloat($('az').value) * Math.PI) / 180, el = (parseFloat($('el').value) * Math.PI) / 180;
    const D = (state.S || 60) * 2.5;
    sun.position.set(Math.cos(el) * Math.sin(az) * D, Math.sin(el) * D, Math.cos(el) * Math.cos(az) * D);
    sun.target.position.set(0, 0, 0);
    sun.intensity = parseFloat($('inten').value);
  }
  for (const id of ['az', 'el', 'inten']) $(id).addEventListener('input', updateLight);
  const widthDXF = () => { const b = state.dxf.bbox; const w = b.x1 - b.x0; return w > 1e-9 ? w : Math.max(b.y1 - b.y0, 1e-9); };
  const syncSize = () => {
    if (!state.dxf) return;
    const b = state.dxf.bbox;
    const cm = (widthDXF() * state.scaleMM) / 10, hcm = ((b.y1 - b.y0) * state.scaleMM) / 10;
    if (document.activeElement !== $('widthcm')) $('widthcm').value = Number(cm.toFixed(2));
    $('sizeLbl').textContent = `縦 ${hcm.toFixed(1)} cm`;
    $('sizecm').max = Math.max(120, Math.ceil(cm * 2)); $('sizecm').value = cm;
  };
  window.__sync = syncSize;
  const adjust = () => {
    const f = state.frame;
    if (f && (f.carried || f.gone)) { toast('持ち上げ始めたあとは調整できません。「外す前に戻す」を押してね。'); syncSize(); return false; }
    return true;
  };
  const rebuildKeep = () => { buildFrame(true); for (const c of all) c.body.wakeUp(); syncSize(); };
  $('widthcm').addEventListener('change', () => { const v = parseFloat($('widthcm').value); if (!(v > 0) || !state.dxf) { syncSize(); return; } if (adjust()) { state.scaleMM = (v * 10) / widthDXF(); rebuildKeep(); } });
  $('sizecm').addEventListener('input', () => {
    if (!state.dxf || !adjust()) return;
    state.scaleMM = (parseFloat($('sizecm').value) * 10) / widthDXF();
    rebuildKeep();
  });
  $('tol').addEventListener('change', () => { const v = parseFloat($('tol').value); if (v >= 0 && state.dxf && adjust()) { state.tolDXF = v; rebuildKeep(); } });
  $('wallh').addEventListener('change', () => {
    const v = parseFloat($('wallh').value);
    if (!(v > 0)) return;
    if (state.frame && (state.frame.carried || state.frame.gone)) { toast('持ち上げ始めたあとは調整できません。'); return; }
    state.wallH = v;
    const f = state.frame;
    if (!f) buildFrame(); else if (!f.gone) { makeWalls(f); setLidHeight(v); }
  });
  $('wallOp').addEventListener('input', applyWallOpacity);
  $('clear').addEventListener('click', clearClips);
  $('restoreBtn').addEventListener('click', () => {
    if (!state.snap) return;
    const snap = state.snap;
    clearClips();
    buildFrame(true);
    for (const q of snap) restoreClip(q);
    state.snap = null;
    $('restoreBtn').disabled = true;
    toast('外す前の状態に戻しました。');
  });
  $('redrawBtn').addEventListener('click', () => {
    if (state.precise) { toast('印刷チェックの間は操作できません。'); return; }
    unfixAll();
    for (const c of all) c.body.wakeUp();
    settleNow(4000);
    for (const c of all) { const t = c.body.translation(); c.x = t.x; c.y = t.y; c.z = t.z; c.synced = false; }
    sleepAll(); state.frozen = false; state.dirtyAll = true; touchAct();
    toast('再描画しました。');
  });
  $('shakeBtn').addEventListener('click', () => {
    if (state.precise) { toast('印刷チェックの間は操作できません。'); return; }
    // すりきる: 枠の高さを超えているアイテムを、動かさずにその場で取り除く
    const f = state.frame, H = state.wallH;
    if (f && (f.lifting || f.carried || f.gone)) { toast(f.gone || f.carried ? '持ち上げ始めたあとは使えません。' : 'いまは使えません。'); return; }
    let n = 0;
    for (const c of all.slice()) { if (c.body.translation().y > H) { removeClip(c); n++; } }
    state.dirtyAll = true;
    toast(n ? `枠の高さを超えた${n}個を取り除きました。` : '枠の高さを超えているものはありません。');
  });
  $('liftBtn').addEventListener('click', () => {
    touchAct(); unfixAll();
    if (state.precise) { toast('印刷チェックの間は操作できません。'); return; }
    const f = state.frame;
    if (!f || f.gone || f.shake) return;
    if (!f.lifting && !f.carried) {
      if (!$('liftFrame').checked && !$('liftPlate').checked) { toast('持ち上げるものを選んでください。'); return; }
      f.liftW = $('liftFrame').checked; f.liftP = $('liftPlate').checked; f.full.visible = f.liftP;
      $('liftFrame').disabled = $('liftPlate').disabled = true;
      state.snap = all.map((c) => { const p = c.body.translation(), r = c.body.rotation(); return { e: entries.indexOf(c.entry), k: c.kind, s: c.sc, p: { x: p.x, y: p.y, z: p.z }, r: { x: r.x, y: r.y, z: r.z, w: r.w } }; });
      $('restoreBtn').disabled = false; f.carried = true;
      for (const c of all) { c.carried = f.liftP && !inArea(c.x, c.z); c.y0 = c.y; }
      releaseStatic();
      for (const c of all) c.body.wakeUp();
    }
    f.lifting = !f.lifting;
    $('liftBtn').textContent = f.lifting ? '一時停止' : '持ち上げる';
  });
  $('sample').addEventListener('click', () => loadDXFText(sampleDXF(), 'サンプル(丸角の枠+円の島)'));
  $('file').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (f) loadDXFText(new TextDecoder().decode(await f.arrayBuffer()), f.name);
    e.target.value = '';
  });
  window.addEventListener('dragover', (e) => { e.preventDefault(); $('drop').style.display = 'flex'; });
  window.addEventListener('dragleave', (e) => { if (e.target === $('drop') || !e.relatedTarget) $('drop').style.display = 'none'; });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    $('drop').style.display = 'none';
    const f = e.dataTransfer.files[0];
    if (f) loadDXFText(new TextDecoder().decode(await f.arrayBuffer()), f.name);
  });
  $('toggle').addEventListener('click', () => { $('panel').classList.toggle('closed'); $('toggle').classList.toggle('on', !$('panel').classList.contains('closed')); });

  // ---- 色分け・表示 ----
  const paintArea = () => { areaHex = $('areaColor').value; };
  $('areaColor').addEventListener('input', paintArea);
  $('showGround').addEventListener('change', () => { if (state.frame) state.frame.fills.visible = $('showGround').checked; });
  paintArea(); paintHole('#999999');

  // ---- 影のON/OFF ----
  function applyShadow() {
    const g = $('shadowOn').checked, me = $('selfShadow').checked;
    renderer.shadowMap.enabled = g || me;
    sun.castShadow = g || me;
    floor.visible = g;
    for (const e of entries) for (const m of Object.values(e.meshes)) m.receiveShadow = me;
    if (state.frame) state.frame.plateGroup.traverse((o) => { if (o.isMesh) o.receiveShadow = g; });
    for (const e of entries) e.mat.needsUpdate = true;
    lidMat.needsUpdate = true;
  }
  $('shadowOn').addEventListener('change', applyShadow);
  $('selfShadow').addEventListener('change', applyShadow);
  applyShadow();

  // ---- 視点 ----
  const homeView = (top) => {
    const R = state.R || 15;
    const d = Math.max(R * 2.6, 36) * (40 / camera.fov);
    controls.target.set(0, 0, 0);
    camera.position.set(0, top ? d : d * 0.85, top ? 0.001 : d * 0.7);
    controls.update();
  };
  const viewFrom = (vx, vz) => { if (state.precise) { toast('印刷チェックの間は視点を動かせません。'); return; } // カメラを置く側(東=+x, 北=-z)。0,0 は真上。斜めは俯角60度
    const R = state.R || 15;
    const d = Math.max(R * 2.6, 36) * (40 / camera.fov);
    controls.target.set(0, 0, 0);
    if (!vx && !vz) camera.position.set(0, d, 0.001);
    else { const L = Math.hypot(vx, vz); camera.position.set((vx / L) * d * 0.5, d * 0.866, (vz / L) * d * 0.5); }
    controls.update();
  };
  for (const b of document.querySelectorAll('.camgrid button')) b.addEventListener('click', () => { const [x, z] = b.dataset.v.split(',').map(Number); viewFrom(x, z); });
  $('fov').addEventListener('input', () => {
    const nf = parseFloat($('fov').value);
    const dist = camera.position.distanceTo(controls.target);
    const nd = (dist * Math.tan((camera.fov * Math.PI) / 360)) / Math.tan((nf * Math.PI) / 360);
    const dir = camera.position.clone().sub(controls.target).normalize();
    camera.fov = nf;
    camera.position.copy(controls.target).addScaledVector(dir, nd);
    camera.updateProjectionMatrix();
    controls.update();
  });

  // ---- 透過PNG出力 ----
  let lastBlobUrl = null, lastBlob = null;
  function exportPNG() {
    const gl = renderer.getContext();
    const maxSize = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), 8192);
    const wantW = Math.max(200, parseInt($('outW').value) || 2000); // 切り抜いたあとの横幅
    const aspect = canvas.clientWidth / canvas.clientHeight;
    const f = state.frame;
    const keep = { hv: hover.visible, ring: ring.visible, fr: f && f.group.visible, ho: f && f.holeGroup.visible, fi: f && f.fills.visible, sh: floor.visible, pl: f && f.plateGroup.visible };
    ring.visible = false; hover.visible = false; const rmv = rangeMesh.visible; rangeMesh.visible = false;
    if (f) {
      if (!$('outFrame').checked) { f.group.visible = false; f.holeGroup.visible = false; }
      f.fills.visible = $('outGround').checked;
    }
    if ($('outGround').checked) { areaMat.map = null; areaMat.color.set(areaHex); areaMat.needsUpdate = true; }
    floor.visible = $('outShadow').checked && $('shadowOn').checked;
    if (f && f.pbody) f.plateGroup.visible = $('outLid').checked;
    for (const e of entries) for (const k in e.meshes) e.meshes[k].geometry = geoOf(k, 'hi');
    renderer.setPixelRatio(1);
    // 1) 小さく描いて、写っているものの範囲を調べる
    const Wp = 800, Hp = Math.max(1, Math.round(Wp / aspect));
    renderer.setSize(Wp, Hp, false);
    renderer.render(scene, camera);
    let bx0 = 0, by0 = 0, bw = Wp, bh = Hp, found = false;
    try {
      const t = document.createElement('canvas'); t.width = Wp; t.height = Hp;
      const tc = t.getContext('2d', { willReadFrequently: true }); tc.drawImage(canvas, 0, 0);
      const d = tc.getImageData(0, 0, Wp, Hp).data;
      let x0 = Wp, y0 = Hp, x1 = -1, y1 = -1;
      for (let y = 0; y < Hp; y++) { const row = y * Wp * 4; for (let x = 0; x < Wp; x++) if (d[row + x * 4 + 3] > 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
      if (x1 >= x0 && y1 >= y0) { found = true; const pad = 8; bx0 = Math.max(0, x0 - pad); by0 = Math.max(0, y0 - pad); bw = Math.min(Wp, x1 + 1 + pad) - bx0; bh = Math.min(Hp, y1 + 1 + pad) - by0; }
    } catch (e) { found = false; }
    // 2) その範囲だけを、指定した横幅で描く
    let W = Math.min(maxSize, wantW), clamped = W < wantW;
    let sc = W / bw, H = Math.max(1, Math.round(bh * sc));
    if (H > maxSize) { H = maxSize; sc = H / bh; W = Math.max(1, Math.round(bw * sc)); clamped = true; }
    renderer.setSize(W, H, false);
    // このPCで実際に確保できた大きさを確かめる(足りないと絵の一部が切れるので、小さくして描き直す)
    for (let i = 0; i < 3; i++) {
      const dw = gl.drawingBufferWidth, dh = gl.drawingBufferHeight;
      if (dw >= W && dh >= H) break;
      const k = Math.min(dw / W, dh / H) * 0.98;
      W = Math.max(1, Math.floor(W * k)); H = Math.max(1, Math.floor(H * k)); sc = W / bw; clamped = true;
      renderer.setSize(W, H, false);
    }
    if (found) camera.setViewOffset(Wp * sc, Hp * sc, bx0 * sc, by0 * sc, W, H);
    renderer.render(scene, camera);
    if (found) camera.clearViewOffset();
    for (const e of entries) for (const k in e.meshes) e.meshes[k].geometry = geoOf(k, state.precise ? 'hi' : 'lo');
    const outCv = canvas, cw = canvas.width, ch = canvas.height;
    if (cw < W) clamped = true;
    outCv.toBlob((blob) => {
      if (!blob) { $('msg').textContent = '画像を作れませんでした(サイズを小さくしてみて)。'; $('msg').style.display = 'block'; return; }
      if (lastBlobUrl) URL.revokeObjectURL(lastBlobUrl);
      lastBlob = blob; lastBlobUrl = URL.createObjectURL(blob);
      $('pvImg').src = lastBlobUrl;
      $('pvInfo').textContent = `${cw} × ${ch} px / 背景透過PNG(外枠で切り抜き)` + (clamped ? `(このPCでは ${cw}px が上限)` : '');
      $('preview').style.display = 'flex';
    }, 'image/png');
    // 元に戻す
    areaMat.map = checkTex; areaMat.color.set(0xffffff); areaMat.needsUpdate = true;
    ring.visible = keep.ring; hover.visible = keep.hv; rangeMesh.visible = rmv;
    if (f) { f.group.visible = keep.fr; f.holeGroup.visible = keep.ho; f.fills.visible = keep.fi; }
    floor.visible = keep.sh;
    if (f) f.plateGroup.visible = keep.pl;
    renderer.setPixelRatio(basePR());
    resize();
  }
  $('exportBtn').addEventListener('click', exportPNG);
  $('pvClose').addEventListener('click', () => { $('preview').style.display = 'none'; });
  $('pvSave').addEventListener('click', async () => {
    if (!lastBlob) return;
    const name = 'paperclips_' + new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19) + '.png';
    $('pvNote').textContent = '';
    try {
      const dl = window.claude && window.claude.use ? await window.claude.use('downloads') : null;
      if (dl) { await dl.save({ filename: name, data: lastBlob }); return; }
    } catch (e) {
      if (e && e.code === 'declined') return;
    }
    try {
      const a = document.createElement('a');
      a.href = lastBlobUrl; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
    } catch (e) {}
    $('pvNote').textContent = '保存できないときは、画像を右クリック(スマホは長押し)して保存してね。';
  });
  $('pvCopy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': lastBlob })]);
      $('pvNote').textContent = 'クリップボードにコピーしました。';
    } catch (e) { $('pvNote').textContent = 'コピーできませんでした。右クリックで保存してね。'; }
  });

  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  resize();

  // ---------- ループ ----------
  const m4 = new THREE.Matrix4(), vp = new THREE.Vector3(), vq = new THREE.Quaternion(), vs = new THREE.Vector3(1, 1, 1);
  let last = performance.now(), acc = 0, fpsT = 0, fpsN = 0;
  // ふるいおとす: 枠の一番上の高さで、板を端から端まですべらせて、はみ出した分をすり切る
  function shakeStep(f) {
    const k = f.shake; k.t += PHYS_DT;
    if (k.phase === 0) {
      const u = Math.min(1, k.t / 1.8);
      k.bx = -k.S - 1 + u * (2 * k.S + 2);
      k.blade.setNextKinematicTranslation({ x: k.bx, y: k.cy, z: 0 });
      if (u >= 1) { k.phase = 1; k.t = 0; }
    } else if (k.t > 0.6) {
      const H = state.wallH, stray = all.filter((c) => { const p = c.body.translation(); return !inArea(p.x, p.z) || p.y > H; });
      for (const c of stray) removeClip(c);
      world.removeRigidBody(k.blade); scene.remove(k.mesh); k.mesh.geometry.dispose(); k.mesh.material.dispose();
      f.shake = null; makeWalls(f);
      for (const c of all) c.body.wakeUp();
      $('shakeBtn').disabled = false;
      toast(`すり切りました(${stray.length}個)。`);
      return;
    }
    if (++state.liftTick % 8 === 0) for (const c of all) c.body.wakeUp();
  }
  const liftDoneText = (w, p) => (w && p ? '枠と容器の底板は外れました' : w ? '枠は外れました' : '容器の底板は外れました');
  function finishLift(f, w, p) {
    unfixAll();
    touchAct();
    if (w && f.body) { world.removeRigidBody(f.body); f.body = null; f.group.visible = f.holeGroup.visible = false; }
    if (p && f.pbody) { world.removeRigidBody(f.pbody); f.pbody = null; f.plateGroup.visible = false; }
    f.liftW = w; f.liftP = p; f.gone = true; f.lifting = false; f.full.visible = p;
    $('liftBtn').textContent = liftDoneText(w, p); $('liftBtn').disabled = true;
    $('liftFrame').checked = w; $('liftPlate').checked = p; $('liftFrame').disabled = $('liftPlate').disabled = true;
    return liftDoneText(w, p);
  }
  function stepPhysics() {
    const f = state.frame;
    if (f && f.shake) shakeStep(f);
    if (f && f.lifting && !f.gone) {
      const sp = liftSpeed();
      f.lift += sp * PHYS_DT;
      if (state.liftTick % 8 === 7) for (const c of all) c.body.wakeUp();
      if (++state.liftTick % 8 === 0) for (const c of all) { if (!c.carried && c.y0 !== undefined && c.body.translation().y > c.y0 + 0.5) c.carried = true; } // 枠に引っかかって上がったものも、いっしょに取り除く
      if (f.liftW && f.body) f.body.setNextKinematicTranslation({ x: 0, y: f.lift, z: 0 });
      if (f.liftP && f.pbody) f.pbody.setNextKinematicTranslation({ x: 0, y: f.lift, z: 0 });
      if (f.lift > (parseFloat($('wallh').value) || state.wallH || 6) * 1.5) {
        const stray = all.filter((c) => c.carried);
        for (const c of stray) removeClip(c);
        const done = finishLift(f, f.liftW, f.liftP);
        for (const c of all) c.body.wakeUp();
        toast(`${done}${stray.length ? '(容器の底板の上のアイテム ' + stray.length + '個はいっしょに取り除きました)' : ''}。`);
      }
    }
    world.step();
  }
  function frame(now) {
    requestAnimationFrame(frame);
    if (filling && now - (frame.lr || 0) < 500) return; // 積んでいる間は、描画を0.5秒に1回にして、計算に時間を回す
    frame.lr = now;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const lf = state.frame && state.frame.lifting && !state.frame.gone;
    acc += dt * (lf ? 5 : 1); // 持ち上げ中は実時間の5倍速
    let n = 0;
    if (state.precise || state.orbit || physHold) acc = 0;
    const t0 = performance.now();
    {
      const fb = state.frame, idleMs = (parseFloat($('idleSec').value) || 0) * 1000;
      if ((fb && (fb.lifting || fb.shake)) || state.taps.length > 0) touchAct();
      let fr = idleMs > 0 && t0 - state.act > idleMs;
      if (fr && !state.frozen) { let mx = 0; for (const c of all) if (!c.fx && c.speed > mx) mx = c.speed; if (mx > 3 && t0 - state.act < idleMs + 30000) fr = false; } // まだ動いているものがあるうちは止めない
      if (fr && !state.frozen) { for (const c of all) { c.body.setLinvel(ZERO, false); c.body.setAngvel(ZERO, false); } state.frozen = true; }
      if (fr) acc = 0;
      else if (t0 - buryT > 500) { buryT = t0; buryStep(); }
    }
    while (acc >= PHYS_DT && n < (lf ? 20 : 3) && (!lf || performance.now() - t0 < 30)) { stepPhysics(); acc -= PHYS_DT; n++; }
    if (acc > PHYS_DT) acc = 0;
    const f = state.frame;
    if (f) {
      if (f.shake) f.shake.mesh.position.x = f.shake.bx;
      if (f.liftW && f.group.visible) { f.group.position.y = f.lift; f.holeGroup.position.y = f.lift; }
      if (f.liftP && f.plateGroup.visible) f.plateGroup.position.y = f.lift;
    }


    // 投入(タップ分を少しずつ)・除去(押している間)
    if (state.taps.length) {
      let budget = 8;
      const T = state.taps[0];
      while (budget-- > 0 && T.left > 0 && T.tries > 0) { T.tries--; if (throwStep(T.x, T.y, T.R)) T.left--; }
      if (all.length >= MAX_CLIPS && T.left > 0) toast(`上限の${MAX_CLIPS}個に達したので、ここまでです。`);
      if (T.left <= 0 || T.tries <= 0) state.taps.shift();
    }
    if (state.holding && state.mode === 'remove') {
      state.removeAcc += 60 * dt;
      const b = Math.floor(state.removeAcc);
      if (b > 0) { state.removeAcc -= b; removeStep(b); }
    } else { state.removeAcc = 0; }

    // 同期
    let dirty = false, awakeN = 0, sumSp = 0, maxSp = 0, maxW = 0, young = false;
    const fz = state.frame, busy = !!(fz && (fz.lifting || fz.shake)) || state.taps.length > 0 || state.orbit;
    const now2 = performance.now();
    const skipSync = state.frozen && !state.dirtyAll;
    for (const c of skipSync ? [] : all) {
      const b = c.body;
      const sl = c.st || b.isSleeping();
      if (sl && c.synced) continue;
      dirty = true;
      const t = b.translation(), r = b.rotation();
      c.speed = sl ? 0 : Math.hypot(t.x - c.x, t.y - c.y, t.z - c.z) / Math.max(dt, 1e-3);
      c.x = t.x; c.y = t.y; c.z = t.z;
      c.synced = sl;
      if (!sl) {
        awakeN++; sumSp += c.speed; if (c.speed > maxSp) maxSp = c.speed;
        // ほぼ止まっているものは、ゆれを消す(速度を0にする)。落下中や、ぶつかった直後は対象外
        if (!busy && now2 - c.t0 > 700 && c.speed < SLOW_V) { const av = b.angvel(), w = Math.hypot(av.x, av.y, av.z); if (w > maxW) maxW = w; if (w < SLOW_W) { b.setLinvel(ZERO, false); b.setAngvel(ZERO, false); } }
      }
      vp.set(t.x, t.y, t.z); vq.set(r.x, r.y, r.z, r.w);
      vs.setScalar(c.sc || 1);
      m4.compose(vp, vq, vs);
      c.mesh.setMatrixAt(c.idx, m4);
      if (t.y < -40) c.kill = true;
    }
    if (maxSp > 3) state.act = now2; // まだ動いているあいだは止めない
    state.dbg = [awakeN, +(sumSp / Math.max(1, awakeN)).toFixed(3), +maxSp.toFixed(2), +maxW.toFixed(2)];
    if (dirty || state.dirtyAll) { for (const e of entries) for (const m of Object.values(e.meshes)) m.instanceMatrix.needsUpdate = true; state.dirtyAll = false; }
    for (let i = all.length - 1; i >= 0; i--) if (all[i].kill) removeClip(all[i]);

    // 床の光り
    ring.visible = false;
    if (state.mode === 'range' && state.ptr.inside && !state.orbit && !state.precise) { const g = groundAt(state.ptr.x, state.ptr.y, 0.12); if (g) showRange(g[0], g[1], rangeR()); }
    else if (state.range) showRange(state.range.x, state.range.z, state.range.r); else rangeMesh.visible = false;
    if ((state.mode === 'throw' || state.mode === 'remove') && state.ptr.inside && !state.orbit && !state.precise) setHover(floorAt(state.ptr.x, state.ptr.y), state.mode === 'remove');
    else setHover(-1);

    controls.update();
    renderer.render(scene, camera);
    fpsN++; fpsT += dt;
    if (fpsT > 0.5) {
      $('stat').textContent = `版 ${__BUILD__} / アイテム ${all.length} 個 / ${(fpsN / fpsT).toFixed(0)} fps`;
      fpsN = 0; fpsT = 0;
    }
  }

  // ---------- 途中保存(自動保存 + ファイル) ----------
  const DBN = 'pcsim', STO = 's';
  const idb = () => new Promise((res, rej) => { const r = indexedDB.open(DBN, 1); r.onupgradeneeded = () => r.result.createObjectStore(STO); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const idbPut = async (k, v) => { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction(STO, 'readwrite'); t.objectStore(STO).put(v, k); t.oncomplete = () => { d.close(); res(); }; t.onerror = () => rej(t.error); }); };
  const idbGet = async (k) => { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction(STO, 'readonly'); const r = t.objectStore(STO).get(k); r.onsuccess = () => { d.close(); res(r.result); }; r.onerror = () => rej(r.error); }); };
  const r4 = (v) => Math.round(v * 1e4) / 1e4;
  let cadSaved = null;
  const cadWin = () => { const fr = document.getElementById('cadFrame'); return fr && fr.contentWindow && fr.contentWindow.CAD ? fr.contentWindow : null; };
  function cadItemsNow() { const w = cadWin(); if (!w) return cadSaved; try { const it = w.CAD.items(); return it.length ? JSON.parse(JSON.stringify(it)) : cadSaved; } catch (e) { return cadSaved; } }
  function snapshot() {
    const f = state.frame;
    const mid = f && f.carried && !f.gone && state.snap; // 外している途中は、外す前の状態を保存
    const clips = mid
      ? state.snap.map((q) => [q.e, q.k || 'clip', r4(q.p.x), r4(q.p.y), r4(q.p.z), r4(q.r.x), r4(q.r.y), r4(q.r.z), r4(q.r.w), q.s || 1])
      : all.map((c) => { const p = c.body.translation(), r = c.body.rotation(); return [entries.indexOf(c.entry), c.kind, r4(p.x), r4(p.y), r4(p.z), r4(r.x), r4(r.y), r4(r.z), r4(r.w), c.sc || 1]; });
    const cad = cadItemsNow();
    if (cad) cadSaved = cad;
    return {
      v: 1, ts: Date.now(), dxf: state.dxfText || null, name: state.dxf ? state.dxf.name : '', fromCad: !!(state.dxf && state.dxf.fromCad),
      scaleMM: state.scaleMM, tol: state.tolDXF, lockC: state.lockC || null, cut: state.cut.slice(),
      wallH: $('wallh').value, contain: $('contain').checked, gone: !!(f && f.gone), lw: f ? f.liftW : true, lp: f ? f.liftP : true,
      lids: Object.keys(state.lids || {}).map(Number), lidClear: $('lidClear').checked, kind: state.kind, ks: state.ks || {}, gloss: state.gloss, colors: entries.map((e) => ({ hex: e.hex, ratio: e.ratio })), clips, cad,
    };
  }
  function markGone(f, w, p) { finishLift(f, w, p); }
  function applySnapshot(s) {
    if (!s || s.v !== 1) { toast('保存データの形式が違います。'); return false; }
    clearClips();
    for (const e of entries.slice()) { for (const m of Object.values(e.meshes)) { scene.remove(m); m.dispose(); } e.mat.dispose(); }
    entries.length = 0;
    for (const c of s.colors && s.colors.length ? s.colors : [{ hex: '#c9ced6', ratio: 1 }]) addEntry(c.hex, c.ratio);
    state.gloss = s.gloss ?? state.gloss; $('gloss').value = state.gloss; applyGloss();
    state.ks = s.ks && typeof s.ks === 'object' ? { ...s.ks } : {};
    state.kind = KINDS[s.kind] ? s.kind : Object.keys(KINDS)[0]; $('kindSel').value = state.kind; $('kscale').value = ksOf(state.kind);
    if (s.dxf) {
      loadDXFText(s.dxf, s.name || '保存データ', !!s.fromCad);
      state.scaleMM = s.scaleMM; state.tolDXF = s.tol; state.lockC = s.lockC; state.cut = [];
      $('wallh').value = s.wallH; state.wallH = parseFloat(s.wallH) || state.wallH; $('contain').checked = !!s.contain;
      $('tol').value = fmt(state.tolDXF);
      buildFrame(true);
      syncSize();
      $('lidClear').checked = !!s.lidClear;
    }
    for (const q of s.clips || []) restoreClip({ e: q[0], k: q[1], p: { x: q[2], y: q[3], z: q[4] }, r: { x: q[5], y: q[6], z: q[7], w: q[8] }, s: q[9] });
    const f = state.frame;
    state.snap = null; $('restoreBtn').disabled = true; $('liftBtn').disabled = false; $('liftBtn').textContent = '持ち上げる'; $('liftFrame').disabled = $('liftPlate').disabled = false; $('liftFrame').checked = $('liftPlate').checked = true;
    if (f && s.gone) markGone(f, s.lw !== false, s.lp !== false);
    holdAll();
    state.dirtyAll = true;
    if (s.cad && window.__cadRestore) window.__cadRestore(s.cad);
    return true;
  }
  const savedLabel = (s) => { const d = new Date(s.ts); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  let lastSig = '', saving = false, firstWrite = true, pendingOld = null;
  function sigNow() {
    const f = state.frame;
    let a = 0;
    for (const c of all) a += c.x * 1.3 + c.y * 1.7 + c.z * 1.1;
    const cad = cadWin(); let cl = 0;
    if (cad) try { cl = JSON.stringify(cad.CAD.items()).length; } catch (e) {}
    return [all.length, a.toFixed(2), state.cut.join(''), Object.keys(state.lids || {}).join('.') + $('lidClear').checked, state.scaleMM, state.tolDXF, $('wallh').value, !!(f && f.gone), entries.map((e) => e.hex + e.ratio).join(), state.kind, cl, state.dxfText ? state.dxfText.length : 0].join('|');
  }
  async function saveNow(force) {
    if (saving || state.precise) return false;
    if (!state.dxf && !all.length) return false;
    const sg = sigNow();
    if (!force && sg === lastSig) return false;
    saving = true;
    try {
      if (firstWrite && pendingOld) { await idbPut('prev', pendingOld); }
      firstWrite = false;
      const snap = snapshot();
      await idbPut('auto', snap);
      lastSig = sg;
      $('saveStat').textContent = '自動保存 ' + savedLabel(snap).split(' ')[1] + ' ✓';
      return true;
    } catch (e) {
      $('saveStat').textContent = '自動保存できません(ファイル保存を使ってね)';
      return false;
    } finally { saving = false; }
  }
  setInterval(() => { saveNow(false); }, 5000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(false); });
  window.addEventListener('pagehide', () => { saveNow(false); });

  async function saveFile() {
    const snap = snapshot();
    const blob = new Blob([JSON.stringify(snap)], { type: 'application/json' });
    const name = 'paperclip_work_' + new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19) + '.json';
    try {
      const dl = window.claude && window.claude.use ? await window.claude.use('downloads') : null;
      if (dl) { await dl.save({ filename: name, data: blob }); toast('作業をファイルに保存しました。'); return; }
    } catch (e) { if (e && e.code === 'declined') return; }
    try {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      toast('作業をファイルに保存しました。');
    } catch (e) { toast('保存できませんでした。'); }
  }
  $('saveFileBtn').addEventListener('click', saveFile);
  $('loadFileBtn').addEventListener('click', () => $('loadFile').click());
  $('loadFile').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try { const s = JSON.parse(await f.text()); if (applySnapshot(s)) toast('作業を読み込みました。'); } catch (err) { toast('読み込めませんでした。'); }
  });
  (async () => {
    try {
      const old = await idbGet('auto');
      if (old && ((old.clips && old.clips.length) || old.dxf) && (old.clips.length || old.cad)) {
        pendingOld = old;
        const bar = $('restoreBar');
        $('restoreMsg').textContent = `前回の作業が残っています(${savedLabel(old)} ・ ${old.clips.length}個)`;
        bar.style.display = 'flex';
        $('restoreYes').onclick = () => { bar.style.display = 'none'; if (applySnapshot(old)) toast('前回の作業を復元しました。'); pendingOld = null; lastSig = ''; };
        $('restoreNo').onclick = () => { bar.style.display = 'none'; pendingOld = null; };
      }
    } catch (e) { $('saveStat').textContent = '自動保存は使えない環境です(ファイル保存を使ってね)'; }
  })();

  // ---- 起動時の自動判定: GPUの種類と、実際のコマ数から、描画の細かさを決める ----
  (function autoQuality() {
    let gpu = '';
    try { const gl = renderer.getContext(); const ext = gl.getExtension('WEBGL_debug_renderer_info'); gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : ''; } catch (e) {}
    const weak = /Intel|UHD|Iris|SwiftShader|llvmpipe|Mesa|Microsoft Basic|Software/i.test(gpu);
    let n = 0, t0 = 0, fin = false;
    const tick = (now) => {
      if (fin) return;
      if (!t0) t0 = now;
      const el = (now - t0) / 1000;
      if (el > 1.0) n++; // 最初の1秒は準備中なので数えない
      if (el < 3.0) { requestAnimationFrame(tick); return; }
      fin = true;
      const fps = n / 2.0;
      let v = prState.v;
      if (weak) v = Math.min(v, 0.85);
      if (fps < 18) v = Math.min(v, 0.5); else if (fps < 30) v = Math.min(v, 0.7);
      if (v !== prState.v && !state.prTouched) {
        prState.v = v; $('prSlider').value = v; $('prVal').textContent = v.toFixed(2); renderer.setPixelRatio(basePR()); resize();
        toast(`この環境に合わせて描画の細かさを ${v.toFixed(2)} にしました(「表示」で変えられます)。`);
      }
      $('gpuInfo').textContent = `判定: ${gpu || 'GPU名は取得できません'} / 約${fps.toFixed(0)}fps`;
    };
    requestAnimationFrame(tick);
  })();

  const updLabels = () => {
    $('spreadLbl').textContent = '最大' + parseFloat($('spread').value) + '個分';
    $('rradLbl').textContent = '長さの' + RSTEPS[(parseInt($('rradius').value) || 3) - 1] + '倍';
    $('liftLbl').textContent = $('liftspeed').value + '/7';
  };
  for (const id of ['spread', 'rradius', 'liftspeed']) $(id).addEventListener('input', updLabels);
  updLabels();

  // テスト用
  window.__pcLoad = (t, n, keep) => { loadDXFText(t, n, keep); };
  window.__pc = {
    load: loadDXFText, count: () => all.length, setMode,
    spawnAt: (x, z, n) => { for (let i = 0; i < n; i++) { const sy = 6 + i * 0.9; spawnClip(x + (Math.random() - 0.5) * 2, sy, z + (Math.random() - 0.5) * 2); } },
    lift: () => { state.frame.lifting = true; }, state, all, camera,
    stepN: (n) => { for (let i = 0; i < n; i++) stepPhysics(); },
    saveNow, snapshot, applySnapshot, insideFrame, inArea, regionOf, spreadCm, renderer, scene, world, putRegionLid, spawnClip, settleNow, topYOf, RAPIER, placeInstant, runPhysics, holdAll, releaseStatic, setRange, undoOnce,
    gapPct: (reg) => { const H = state.wallH; let n = 0, g = 0; for (let x = -14; x <= 14; x += 0.4) for (let z = -14; z <= 14; z += 0.4) { if (regionOf(x, z) !== reg) continue; n++; const hit = world.castRay(new RAPIER.Ray({ x, y: H + 20, z }, { x: 0, y: -1, z: 0 }), 60, true); const y = hit ? H + 20 - hit.timeOfImpact : 0; if (y < 0.3) g++; } return [n, g]; },
  };

  loadDXFText(sampleDXF(), 'サンプル(丸角の枠+円の島)');
  requestAnimationFrame(frame);
}
main();

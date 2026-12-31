// アイテムの形(当たり判定)から、「下にして安定する面」を全部割り出し、点ごとにランダムな立ち方の組を作る。
// アイテムの種類・向きの決めつけに依存しない(形だけから決める)。
import { Vector3, Quaternion } from 'three';
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js';

const DN = new Vector3(0, -1, 0);
function fib(n) { const a = []; for (let i = 0; i < n; i++) { const y = 1 - (2 * (i + 0.5)) / n, r = Math.sqrt(1 - y * y), th = i * 2.399963; a.push([Math.cos(th) * r, y, Math.sin(th) * r]); } return a; }

function pointsOf(specs) {
  const P = [];
  for (const s of specs) {
    const q = new Quaternion(s.rot[0], s.rot[1], s.rot[2], s.rot[3]), t = s.tr, L = [];
    if (s.k === 'hull') for (let i = 0; i < s.v.length; i += 3) L.push([s.v[i], s.v[i + 1], s.v[i + 2]]);
    else if (s.k === 'cuboid') for (const a of [-1, 1]) for (const b of [-1, 1]) for (const c of [-1, 1]) L.push([a * s.hx, b * s.hy, c * s.hz]);
    else if (s.k === 'cyl') for (const y of [-1, 1]) for (let i = 0; i < 16; i++) L.push([Math.cos(i * Math.PI / 8) * s.r, y * s.hh, Math.sin(i * Math.PI / 8) * s.r]);
    else if (s.k === 'cap') for (const y of [-1, 1]) for (const d of fib(32)) L.push([d[0] * s.r, y * s.hh + d[1] * s.r, d[2] * s.r]);
    else for (const d of fib(48)) L.push([d[0] * s.r, d[1] * s.r, d[2] * s.r]);
    for (const p of L) { const v = new Vector3(p[0], p[1], p[2]).applyQuaternion(q); P.push(v.set(v.x + t[0], v.y + t[1], v.z + t[2])); }
  }
  return P;
}

// 形の主軸(いちばん長い方向など)を、形だけから求める(3x3の固有値をヤコビ法で)
function principalAxes(P) {
  const n = P.length, m = new Vector3(); P.forEach((p) => m.add(p)); m.multiplyScalar(1 / n);
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of P) { const d = [p.x - m.x, p.y - m.y, p.z - m.z]; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += d[i] * d[j] / n; }
  const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let it = 0; it < 30; it++) {
    let pi = 0, pj = 1, mx = 0;
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) if (Math.abs(C[i][j]) > mx) { mx = Math.abs(C[i][j]); pi = i; pj = j; }
    if (mx < 1e-12) break;
    const th = 0.5 * Math.atan2(2 * C[pi][pj], C[pj][pj] - C[pi][pi]), c = Math.cos(th), s = Math.sin(th);
    for (let k = 0; k < 3; k++) { const a = C[k][pi], b = C[k][pj]; C[k][pi] = c * a - s * b; C[k][pj] = s * a + c * b; }
    for (let k = 0; k < 3; k++) { const a = C[pi][k], b = C[pj][k]; C[pi][k] = c * a - s * b; C[pj][k] = s * a + c * b; }
    for (let k = 0; k < 3; k++) { const a = V[k][pi], b = V[k][pj]; V[k][pi] = c * a - s * b; V[k][pj] = s * a + c * b; }
  }
  return [0, 1, 2].sort((a, b) => C[b][b] - C[a][a]).map((j) => new Vector3(V[0][j], V[1][j], V[2][j]).normalize()); // 長い軸から順に
}

export let lastAxes = null;
export function stableFaces(specs) {
  const P = pointsOf(specs); if (P.length < 4) return [];
  let hull; try { hull = new ConvexHull().setFromPoints(P); } catch (e) { return []; }
  // 体積の重心
  const tris = [];
  for (const f of hull.faces) {
    const poly = []; let e = f.edge; do { poly.push(e.head().point); e = e.next; } while (e !== f.edge);
    tris.push({ n: f.normal.clone(), poly });
  }
  let vol = 0; const c = new Vector3();
  for (const f of tris) for (let i = 1; i + 1 < f.poly.length; i++) {
    const a = f.poly[0], b = f.poly[i], d = f.poly[i + 1], v = a.dot(new Vector3().crossVectors(b, d)) / 6;
    vol += v; c.addScaledVector(a.clone().add(b).add(d), v / 4);
  }
  if (Math.abs(vol) < 1e-12) return [];
  c.multiplyScalar(1 / vol);
  const out = [];
  for (const f of tris) {
    const n = f.n, a = f.poly[0], h = c.clone().sub(a).dot(n), p = c.clone().addScaledVector(n, -h); // 重心を面へ落とした点
    let inside = false;
    for (let i = 1; i + 1 < f.poly.length && !inside; i++) {
      const A = f.poly[0], B = f.poly[i], C = f.poly[i + 1], v0 = C.clone().sub(A), v1 = B.clone().sub(A), v2 = p.clone().sub(A);
      const d00 = v0.dot(v0), d01 = v0.dot(v1), d02 = v0.dot(v2), d11 = v1.dot(v1), d12 = v1.dot(v2), den = d00 * d11 - d01 * d01;
      if (Math.abs(den) < 1e-18) continue;
      const u = (d11 * d02 - d01 * d12) / den, w = (d00 * d12 - d01 * d02) / den;
      if (u >= -1e-6 && w >= -1e-6 && u + w <= 1 + 1e-6) inside = true;
    }
    if (!inside) continue;
    if (out.some((o) => o.n.dot(n) > 0.999)) continue; // 同じ向きの面はまとめる
    out.push({ n });
  }
  // 丸い形で安定面が少ないものも、横に寝かせる・立てる置き方ができるよう、形の主軸の6方向も立ち方に加える
  lastAxes = principalAxes(P);
  for (const ax of lastAxes) for (const sg of [1, -1]) { const n = ax.clone().multiplyScalar(sg); if (!out.some((o) => o.n.dot(n) > 0.999)) out.push({ n }); }
  return out;
}

const plain = (q) => ({ x: q.x, y: q.y, z: q.z, w: q.w });
export function makePoses(specs) {
  const faces0 = stableFaces(specs), axes = lastAxes;
  // 面を下にしたあと、形のいちばん長い軸(立っていれば2番目)が水平の+X方向を向くよう、水平に回しておく。
  // (細い床では、床ののびる向きに形の軸をそろえるので、立ち方ごとの回り方がそろっている必要がある)
  const base = faces0.map((f) => {
    const q0 = new Quaternion().setFromUnitVectors(f.n, DN);
    for (const ax of axes || []) {
      const v = ax.clone().applyQuaternion(q0);
      if (Math.hypot(v.x, v.z) > 0.3) return new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.atan2(v.z, v.x)).multiply(q0);
    }
    return q0;
  });
  const rndQ = () => { const u1 = Math.random(), u2 = Math.random() * 2 * Math.PI, u3 = Math.random() * 2 * Math.PI, a = Math.sqrt(1 - u1), b = Math.sqrt(u1); return new Quaternion(a * Math.sin(u2), a * Math.cos(u2), b * Math.sin(u3), b * Math.cos(u3)); };
  const Y = new Vector3(0, 1, 0);
  return {
    count: base.length,
    // 点ごとの「立ち方」(下にする面)を k 個。安定面を約7割・残りは、安定面から20〜60°傾けたもの(ほかのアイテムに引っかかる置き方)
    tilts(k, nj) { // k個のうち、nj個は傾けたもの(残りは安定面・主軸の面)
      const out = [];
      if (!base.length) { for (let i = 0; i < k; i++) out.push(rndQ()); return out; }
      const idx = base.map((_, i) => i); for (let i = idx.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; const t = idx[i]; idx[i] = idx[j]; idx[j] = t; }
      const ns = Math.min(base.length, k - (nj === undefined ? Math.round(k * 0.3) : nj));
      for (let i = 0; i < ns; i++) out.push(base[idx[i]]);
      while (out.length < k) {
        // 安定面から、長い軸まわり(または、それに直角な軸まわり)に、30・45・60°傾けたもの(細い床で、斜めに寝かせて入る置き方)
        const b = base[(Math.random() * base.length) | 0], ang = [30, 45, 60][(Math.random() * 3) | 0] * (Math.random() < 0.5 ? -1 : 1) * Math.PI / 180;
        out.push(new Quaternion().setFromAxisAngle(Math.random() < 0.5 ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1), ang).multiply(b));
      }
      return out;
    },
    quat(yaw, tilt) { return plain(new Quaternion().setFromAxisAngle(Y, yaw).multiply(tilt)); }, // 水平にyaw回してから、立ち方を適用
  };
}

// 形の中で、いちばん離れた2点の距離(最大寸法)
export function maxSpan(specs) {
  const P = pointsOf(specs); let m = 0;
  for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) { const d = P[i].distanceToSquared(P[j]); if (d > m) m = d; }
  return Math.sqrt(m);
}

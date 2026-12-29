// 最小限のDXFパーサ: LINE / LWPOLYLINE / POLYLINE(+VERTEX) / ARC / CIRCLE
const D2R = Math.PI / 180;
const STEP = 4 * D2R; // 円弧の分割角

function arcPoints(cx, cy, r, a0, sweep) {
  const n = Math.max(2, Math.ceil(Math.abs(sweep) / STEP));
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (sweep * i) / n;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

// bulge付きポリラインを点列へ
function polyToPoints(verts, closed) {
  const pts = [];
  const n = verts.length;
  const segCount = closed ? n : n - 1;
  for (let i = 0; i < segCount; i++) {
    const p1 = verts[i], p2 = verts[(i + 1) % n];
    pts.push([p1.x, p1.y]);
    const b = p1.b || 0;
    if (Math.abs(b) > 1e-9) {
      const dx = p2.x - p1.x, dy = p2.y - p1.y;
      const d = Math.hypot(dx, dy);
      if (d > 1e-12) {
        const theta = 4 * Math.atan(b);
        const off = d / 2 / Math.tan(theta / 2);
        const cx = (p1.x + p2.x) / 2 - (dy / d) * off;
        const cy = (p1.y + p2.y) / 2 + (dx / d) * off;
        const r = Math.hypot(p1.x - cx, p1.y - cy);
        const a0 = Math.atan2(p1.y - cy, p1.x - cx);
        const arc = arcPoints(cx, cy, r, a0, theta);
        for (let k = 1; k < arc.length - 1; k++) pts.push(arc[k]);
      }
    }
  }
  if (!closed && n > 0) pts.push([verts[n - 1].x, verts[n - 1].y]);
  return pts;
}

export function parseDXF(text) {
  const lines = text.split(/\r\n|\r|\n/);
  const ents = [];
  let section = '', expectName = false, hdrName = '', insunits = 0;
  let cur = null, poly = null;
  const flush = () => {
    if (!cur) return;
    if (cur.type === 'VERTEX' && poly) {
      poly.verts.push(readVertex(cur.pairs));
    } else if (cur.type === 'SEQEND' && poly) {
      ents.push(finishPolyline(poly));
      poly = null;
    } else if (cur.type === 'POLYLINE') {
      poly = { pairs: cur.pairs, verts: [] };
    } else {
      ents.push(cur);
    }
    cur = null;
  };
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const c = parseInt(lines[i].trim(), 10);
    const v = lines[i + 1].trim();
    if (c === 0) {
      if (section === 'ENTITIES') flush();
      if (v === 'SECTION') { expectName = true; continue; }
      if (v === 'ENDSEC') { if (section === 'ENTITIES') flush(); section = ''; continue; }
      if (v === 'EOF') break;
      if (section === 'ENTITIES') cur = { type: v, pairs: [] };
      continue;
    }
    if (expectName && c === 2) { section = v; expectName = false; continue; }
    if (section === 'HEADER') {
      if (c === 9) hdrName = v;
      else if (hdrName === '$INSUNITS' && c === 70) { insunits = parseInt(v, 10) || 0; hdrName = ''; }
    } else if (section === 'ENTITIES' && cur) {
      cur.pairs.push([c, v]);
    }
  }
  if (section === 'ENTITIES') flush();

  const chains = []; // {pts, closed}
  const stat = { line: 0, lwpoly: 0, poly: 0, arc: 0, circle: 0, skipped: {} };
  for (const e of ents) {
    const g = (code, def) => { for (const [c, v] of e.pairs || []) if (c === code) return parseFloat(v); return def; };
    const ez = g(230, 1);
    const flip = ez < 0;
    const fx = (x) => (flip ? -x : x);
    switch (e.type) {
      case 'LINE': {
        chains.push({ pts: [[fx(g(10, 0)), g(20, 0)], [fx(g(11, 0)), g(21, 0)]], closed: false });
        stat.line++;
        break;
      }
      case 'CIRCLE': {
        const r = g(40, 0);
        if (r > 0) {
          const pts = arcPoints(fx(g(10, 0)), g(20, 0), r, 0, Math.PI * 2);
          pts.pop();
          chains.push({ pts, closed: true });
          stat.circle++;
        }
        break;
      }
      case 'ARC': {
        const r = g(40, 0);
        let a0 = g(50, 0) * D2R, a1 = g(51, 0) * D2R;
        if (flip) { const t = Math.PI - a0; a0 = Math.PI - a1; a1 = t; }
        let sweep = a1 - a0;
        while (sweep <= 0) sweep += Math.PI * 2;
        if (r > 0) {
          chains.push({ pts: arcPoints(fx(g(10, 0)), g(20, 0), r, a0, sweep), closed: false });
          stat.arc++;
        }
        break;
      }
      case 'LWPOLYLINE': {
        const verts = [];
        for (const [c, v] of e.pairs) {
          const f = parseFloat(v);
          if (c === 10) verts.push({ x: f, y: 0, b: 0 });
          else if (c === 20 && verts.length) verts[verts.length - 1].y = f;
          else if (c === 42 && verts.length) verts[verts.length - 1].b = f;
        }
        if (flip) verts.forEach((p) => { p.x = -p.x; p.b = -p.b; });
        const closed = ((g(70, 0)) & 1) === 1;
        if (verts.length >= 2) {
          chains.push({ pts: polyToPoints(verts, closed), closed });
          stat.lwpoly++;
        }
        break;
      }
      case 'POLYLINE_DONE': {
        const closed = e.closed;
        if (e.verts.length >= 2) {
          chains.push({ pts: polyToPoints(e.verts, closed), closed });
          stat.poly++;
        }
        break;
      }
      default:
        stat.skipped[e.type] = (stat.skipped[e.type] || 0) + 1;
    }
  }
  return { chains, insunits, stat };
}

function readVertex(pairs) {
  const v = { x: 0, y: 0, b: 0 };
  for (const [c, val] of pairs) {
    const f = parseFloat(val);
    if (c === 10) v.x = f; else if (c === 20) v.y = f; else if (c === 42) v.b = f;
  }
  return v;
}
function finishPolyline(poly) {
  let flags = 0;
  for (const [c, v] of poly.pairs) if (c === 70) flags = parseInt(v, 10) || 0;
  return { type: 'POLYLINE_DONE', verts: poly.verts, closed: (flags & 1) === 1 };
}

// 開いた線を端点の一致(許容tol)で連結し、閉ループを作る
export function linkChains(chains, tol) {
  const loops = [];
  const open = [];
  const work = [];
  for (const c of chains) {
    if (c.closed) loops.push(dedupe(c.pts.slice()));
    else work.push(c.pts.slice());
  }
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  while (work.length) {
    let cur = work.pop();
    let progress = true;
    while (progress) {
      progress = false;
      if (cur.length >= 3 && d(cur[0], cur[cur.length - 1]) <= tol) break;
      for (let i = 0; i < work.length; i++) {
        const w = work[i];
        const a = cur[0], b = cur[cur.length - 1];
        if (d(b, w[0]) <= tol) cur = cur.concat(w.slice(1));
        else if (d(b, w[w.length - 1]) <= tol) cur = cur.concat(w.slice(0, -1).reverse());
        else if (d(a, w[w.length - 1]) <= tol) cur = w.slice(0, -1).concat(cur);
        else if (d(a, w[0]) <= tol) cur = w.slice(1).reverse().concat(cur);
        else continue;
        work.splice(i, 1);
        progress = true;
        break;
      }
    }
    if (cur.length >= 3 && d(cur[0], cur[cur.length - 1]) <= tol) {
      cur.pop();
      loops.push(dedupe(cur));
    } else {
      open.push(cur);
    }
  }
  return { loops: loops.filter((l) => l.length >= 3), open };
}

function dedupe(pts) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-9) out.push(p);
  }
  return out;
}

export function bboxOf(chains) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const c of chains) for (const p of c.pts) {
    if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
    if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
  }
  return { x0, y0, x1, y1 };
}

export function sampleDXF() {
  const L = [];
  const p = (c, v) => { L.push(String(c)); L.push(String(v)); };
  p(0, 'SECTION'); p(2, 'HEADER'); p(9, '$INSUNITS'); p(70, 4); p(0, 'ENDSEC');
  p(0, 'SECTION'); p(2, 'ENTITIES');
  const W = 280, H = 180, r = 30, b = Math.tan(Math.PI / 8);
  const v = [[r, 0, 0], [W - r, 0, b], [W, r, 0], [W, H - r, b], [W - r, H, 0], [r, H, b], [0, H - r, 0], [0, r, b]];
  p(0, 'LWPOLYLINE'); p(8, '0'); p(90, v.length); p(70, 1);
  for (const [x, y, bb] of v) { p(10, x); p(20, y); if (bb) p(42, bb); }
  p(0, 'CIRCLE'); p(8, '0'); p(10, 140); p(20, 90); p(40, 28);
  p(0, 'ENDSEC'); p(0, 'EOF');
  return L.join('\n');
}


// 平面グラフから、囲まれた領域(面)を取り出す。
// 端点どうしを許容でくっつけ、交差・T字の接点で線を分け、行き止まりの線を捨てて、閉じた領域の外周を返す。
export function faceLoops(chains, tol) {
  const segs = [];
  for (const c of chains) {
    const p = c.pts, n = p.length;
    for (let i = 0; i + 1 < n; i++) segs.push([p[i], p[i + 1]]);
    if (c.closed && n > 2) segs.push([p[n - 1], p[0]]);
  }
  if (!segs.length) return { loops: [], open: [] };
  tol = Math.max(tol, 1e-9);
  // 粗い格子
  let tl = 0;
  for (const s of segs) tl += Math.hypot(s[1][0] - s[0][0], s[1][1] - s[0][1]);
  const cs = Math.max((tl / segs.length) * 2, tol * 8, 1e-9);
  const grid = new Map();
  const big = [];
  const key = (i, j) => i + ',' + j;
  segs.forEach((s, idx) => {
    const x0 = Math.floor((Math.min(s[0][0], s[1][0]) - tol) / cs), x1 = Math.floor((Math.max(s[0][0], s[1][0]) + tol) / cs);
    const y0 = Math.floor((Math.min(s[0][1], s[1][1]) - tol) / cs), y1 = Math.floor((Math.max(s[0][1], s[1][1]) + tol) / cs);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 400) { big.push(idx); return; }
    for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) { const k = key(i, j); let l = grid.get(k); if (!l) grid.set(k, (l = [])); l.push(idx); }
  });
  const cuts = segs.map(() => []);
  const seen = new Set();
  const N = segs.length;
  const nearPt = (p, a, b) => { // 点pから線分abへの最近点
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    return { t, d: Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]) };
  };
  const test = (i, j) => {
    if (i === j) return;
    if (i > j) { const t = i; i = j; j = t; }
    const k = i * N + j;
    if (seen.has(k)) return;
    seen.add(k);
    const [a, b] = segs[i], [c, d] = segs[j];
    // 交点
    const rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1];
    const den = rx * sy - ry * sx;
    if (Math.abs(den) > 1e-12 * (Math.hypot(rx, ry) * Math.hypot(sx, sy) || 1)) {
      const wx = c[0] - a[0], wy = c[1] - a[1];
      const t = (wx * sy - wy * sx) / den, u = (wx * ry - wy * rx) / den;
      const e = tol / (Math.hypot(rx, ry) || 1), e2 = tol / (Math.hypot(sx, sy) || 1);
      if (t > -e && t < 1 + e && u > -e2 && u < 1 + e2) {
        cuts[i].push(Math.min(1, Math.max(0, t)));
        cuts[j].push(Math.min(1, Math.max(0, u)));
        return;
      }
    }
    // 端点が相手の線のすぐそばにある(T字・平行ぎみ)
    for (const [p, si, sj] of [[a, i, j], [b, i, j], [c, j, i], [d, j, i]]) {
      const [q0, q1] = segs[sj];
      const r = nearPt(p, q0, q1);
      if (r.d <= tol && r.t > 0 && r.t < 1) cuts[sj].push(r.t);
    }
  };
  for (const l of grid.values()) for (let x = 0; x < l.length; x++) for (let y = x + 1; y < l.length; y++) test(l[x], l[y]);
  for (const i of big) for (let j = 0; j < N; j++) test(i, j);

  // 節点(許容でまとめる)
  const nodes = [], nh = new Map();
  const nc = Math.max(tol * 2, 1e-12);
  const nodeOf = (p) => {
    const ci = Math.round(p[0] / nc), cj = Math.round(p[1] / nc);
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      const l = nh.get((ci + di) + ',' + (cj + dj));
      if (l) for (const n of l) if (Math.hypot(nodes[n][0] - p[0], nodes[n][1] - p[1]) <= tol) return n;
    }
    const id = nodes.length; nodes.push([p[0], p[1]]);
    const k = ci + ',' + cj; let l = nh.get(k); if (!l) nh.set(k, (l = [])); l.push(id);
    return id;
  };
  const edges = new Map();
  const addEdge = (u, v) => { if (u === v) return; const k = u < v ? u + '-' + v : v + '-' + u; if (!edges.has(k)) edges.set(k, [Math.min(u, v), Math.max(u, v)]); };
  segs.forEach((s, idx) => {
    const ts = [0, ...cuts[idx].sort((x, y) => x - y), 1];
    let prev = nodeOf(s[0]);
    for (let i = 1; i < ts.length; i++) {
      const t = ts[i];
      const p = i === ts.length - 1 ? s[1] : [s[0][0] + (s[1][0] - s[0][0]) * t, s[0][1] + (s[1][1] - s[0][1]) * t];
      const cur = nodeOf(p);
      addEdge(prev, cur);
      prev = cur;
    }
  });
  const E = [...edges.values()];
  const adj = nodes.map(() => new Set());
  E.forEach(([u, v]) => { adj[u].add(v); adj[v].add(u); });
  // 行き止まりの線を捨てる
  const open = [];
  const stack = [];
  adj.forEach((s, n) => { if (s.size === 1) stack.push(n); });
  while (stack.length) {
    const n = stack.pop();
    if (adj[n].size !== 1) continue;
    const m = [...adj[n]][0];
    open.push([nodes[n], nodes[m]]);
    adj[n].delete(m); adj[m].delete(n);
    if (adj[m].size === 1) stack.push(m);
  }
  // 各節点まわりを角度順に並べる
  const nb = adj.map((s, n) => [...s].sort((a, b) => Math.atan2(nodes[a][1] - nodes[n][1], nodes[a][0] - nodes[n][0]) - Math.atan2(nodes[b][1] - nodes[n][1], nodes[b][0] - nodes[n][0])));
  const used = new Set();
  const loops = [];
  for (let u = 0; u < nodes.length; u++) {
    for (const v0 of nb[u]) {
      if (used.has(u + '>' + v0)) continue;
      const cyc = [];
      let a = u, b = v0, guard = 0;
      while (!used.has(a + '>' + b) && guard++ < 200000) {
        used.add(a + '>' + b);
        cyc.push(a);
        const list = nb[b];
        const i = list.indexOf(a);
        const c = list[(i - 1 + list.length) % list.length];
        a = b; b = c;
      }
      if (cyc.length < 3) continue;
      let ar = 0;
      for (let i = 0; i < cyc.length; i++) { const p = nodes[cyc[i]], q = nodes[cyc[(i + 1) % cyc.length]]; ar += p[0] * q[1] - q[0] * p[1]; }
      if (ar > 1e-12) loops.push(cyc.map((n) => nodes[n]));
    }
  }
  return { loops, open };
}

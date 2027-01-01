/* 投入物: 猫車(手押し一輪車)
 * タイヤは黒(固定)。荷台の外側・ふち・フレーム(ハンドル・脚)は色が変わる。荷台の内側・車輪のリム・ハブは銀色(固定)。握りは黒(固定)。
 * 形は写真に合わせて、荷台は深い舟形(上面は台形、底は丸い)、前のタイヤの上に荷台の前がかぶさる。
 * 向きは、Y=上、+Z=前(タイヤ側)、-Z=ハンドル側。長さ約3.1cm、幅約1.4cm、高さ約1.4cm。単位はcm。 */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'nekoguruma',
  make: function (ctx) {
    var THREE = ctx.THREE, RAPIER = ctx.RAPIER, merge = ctx.mergeGeometries, u = ctx.util;
    var BLACK = 0x1b1b1d, SILVER = 0xc9ced4, OY = 0.70, WY = 0.42, WZ = 1.10, TOP = 1.40, ZC = 0.50, A = 1.0, DEP = 0.78;
    function V(a) { return new THREE.Vector3(a[0], a[1] - OY, a[2]); }
    function clean(g) { g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv'); return g; }
    function cyl(a, b, r, seg) {
      var P = V(a), Q = V(b), d = Q.clone().sub(P), len = d.length();
      var g = new THREE.CylinderGeometry(r, r, len, seg, 1, false);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
      g.translate((P.x + Q.x) / 2, (P.y + Q.y) / 2, (P.z + Q.z) / 2); return clean(g);
    }
    function W(s) { return 0.54 - 0.09 * s; }                                              // 上から見た半幅(前ほど狭い台形)
    function Dp(s) {                                                                        // 断面の深さ(後ろ寄りが一番深く、前はタイヤの上へ急に浅くなる)
      var u2 = s + 0.10, p = u2 > 0 ? 1.15 : 2.6, q = Math.abs(u2) / (u2 > 0 ? 1.10 : 0.90);
      return DEP * Math.pow(Math.max(0, 1 - Math.pow(Math.min(q, 1), p)), 1 / p);
    }
    function surface(off, M, T) {                                                           // 舟形の面(offは板厚ぶんの内側へのずらし)
      var pos = [], idx = [], i, j, s, t, w, d;
      for (i = 0; i <= M; i++) {
        s = -1 + 2 * i / M; w = W(s) + off; d = Math.max(0, Dp(s) + off * (Dp(s) > 0 ? 1 : 0));
        for (j = 0; j <= T; j++) { t = Math.PI * j / T; pos.push(w * Math.cos(t), TOP - d * Math.sin(t), ZC + (A + off) * s); }
      }
      for (i = 0; i < M; i++) for (j = 0; j < T; j++) { var a = i * (T + 1) + j, b = a + 1, c = a + T + 1, e = c + 1; idx.push(a, b, c, b, e, c); }
      return { pos: pos, idx: idx };
    }
    function orient(sf, outward) {                                                          // 面の向きを、外向き/内向きにそろえる
      var p = sf.pos, ix = sf.idx, sum = 0, k, a, b, c, n, m, C = [0, TOP - 0.3, ZC];
      for (k = 0; k < ix.length; k += 3) {
        a = ix[k] * 3; b = ix[k + 1] * 3; c = ix[k + 2] * 3;
        var e1 = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], e2 = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
        n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        m = [(p[a] + p[b] + p[c]) / 3 - C[0], (p[a + 1] + p[b + 1] + p[c + 1]) / 3 - C[1], (p[a + 2] + p[b + 2] + p[c + 2]) / 3 - C[2]];
        sum += n[0] * m[0] + n[1] * m[1] + n[2] * m[2];
      }
      if ((sum > 0) !== outward) for (k = 0; k < ix.length; k += 3) { var t = ix[k + 1]; ix[k + 1] = ix[k + 2]; ix[k + 2] = t; }
      return sf;
    }
    function geo(sf) {
      var g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(sf.pos, 3)); g.setIndex(sf.idx); g.computeVertexNormals();
      g = g.toNonIndexed(); g.translate(0, -OY, 0); return g;
    }
    function rimBand(M) {                                                                   // ふち(外側の縁と内側の縁の間の帯。上向き)
      function loop(off) {
        var L = [], i, s; for (i = 0; i <= M; i++) { s = -1 + 2 * i / M; L.push([W(s) + off, TOP, ZC + (A + off) * s]); }
        for (i = M; i >= 0; i--) { s = -1 + 2 * i / M; L.push([-(W(s) + off), TOP, ZC + (A + off) * s]); }
        return L;
      }
      var o = loop(0.03), n = loop(-0.05), pos = [], i, j, k = o.length;
      function tri(p, q, r) { [p, q, r].forEach(function (v) { pos.push(v[0], v[1] - OY, v[2]); }); }
      for (i = 0; i < k; i++) {
        j = (i + 1) % k;
        var a = o[i], b = o[j], c = n[j], d = n[i], nn = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
        if (nn[1] >= 0) { tri(a, b, c); tri(a, c, d); } else { tri(a, c, b); tri(a, d, c); }
      }
      var g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); return g;
    }
    function tire(hi) { var g = new THREE.TorusGeometry(0.35, 0.07, hi ? 10 : 6, hi ? 40 : 24); g.scale(1, 1, 2.1); g.rotateY(Math.PI / 2); g.translate(0, WY - OY, WZ); return clean(g); }
    var RAIL = [[0.20, WY, WZ], [0.40, 0.58, 0.80], [0.55, 0.90, 0.15], [0.66, 1.25, -0.45], [0.68, 1.27, -1.05], [0.68, 1.25, -1.55]];
    function build(hi) {
      var seg = hi ? 10 : 6, M = hi ? 28 : 16, T = hi ? 18 : 10, free = [], silver = [], black = [], i;
      var outer = geo(orient(surface(0.0, M, T), true)), inner = geo(orient(surface(-0.05, M, T), false));
      free.push(outer, rimBand(hi ? 40 : 24)); silver.push(inner);
      silver.push(cyl([-0.11, WY, WZ], [0.11, WY, WZ], 0.29, hi ? 24 : 14));               // リムの円板
      silver.push(cyl([-0.17, WY, WZ], [0.17, WY, WZ], 0.07, seg + 2));                    // ハブ
      [-1, 1].forEach(function (s) {
        var pts = RAIL.map(function (p) { return [p[0] * s, p[1], p[2]]; });
        for (i = 0; i < pts.length - 2; i++) free.push(cyl(pts[i], pts[i + 1], 0.04, seg));
        free.push(cyl(pts[4], [pts[5][0], pts[5][1] + 0.005, -1.10], 0.04, seg));
        black.push(cyl([pts[5][0], pts[5][1] + 0.01, -1.08], pts[5], 0.062, seg));         // 握り
        free.push(cyl([0.62 * s, 1.05, -0.30], [0.46 * s, 0.0, -0.06], 0.036, seg));       // 脚(前向き)
        free.push(cyl([0.62 * s, 1.05, -0.30], [0.52 * s, 0.0, -0.66], 0.036, seg));       // 脚(後ろ向き)
      });
      free.push(cyl([-0.46, 0.02, -0.06], [0.46, 0.02, -0.06], 0.03, seg), cyl([-0.52, 0.02, -0.66], [0.52, 0.02, -0.66], 0.03, seg));   // 脚のつなぎ
      return merge([u.fixColor(tire(hi), BLACK), u.fixColor(merge(black), BLACK), u.fixColor(merge(silver), SILVER), u.withFree(merge(free))]);
    }
    function hullSeg(a, b, r) {
      var P = V(a), Q = V(b), o = [];
      [P, Q].forEach(function (p) { [-1, 1].forEach(function (x) { [-1, 1].forEach(function (y) { [-1, 1].forEach(function (z) { o.push(p.x + x * r, p.y + y * r, p.z + z * r); }); }); }); });
      return RAPIER.ColliderDesc.convexHull(new Float32Array(o));
    }
    return {
      name: '猫車', rad: 1.6, density: 1.0, friction: 0.5,
      geo: function (q) { return build(q === 'hi'); },
      cols: function () {
        var c = [], sf = surface(0.03, 12, 8), k, pts = [];
        for (k = 0; k < sf.pos.length; k += 3) pts.push(sf.pos[k], sf.pos[k + 1] - OY, sf.pos[k + 2]);
        c.push(RAPIER.ColliderDesc.convexHull(new Float32Array(pts)));                                                              // 荷台
        c.push(RAPIER.ColliderDesc.cylinder(0.15, 0.42).setRotation({ x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 }).setTranslation(0, WY - OY, WZ));   // タイヤ
        [-1, 1].forEach(function (s) {
          var pr = RAIL.map(function (p) { return [p[0] * s, p[1], p[2]]; });
          for (k = 0; k < pr.length - 1; k++) c.push(hullSeg(pr[k], pr[k + 1], 0.05));
          c.push(hullSeg([0.62 * s, 1.05, -0.30], [0.46 * s, 0.0, -0.06], 0.05), hullSeg([0.62 * s, 1.05, -0.30], [0.52 * s, 0.0, -0.66], 0.05));
        });
        return c.filter(Boolean);
      },
    };
  },
});

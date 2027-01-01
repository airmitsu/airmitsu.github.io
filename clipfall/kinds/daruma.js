/* 投入物: だるま(片目だけ入っている)
 * 体は色が変わる。顔の白い部分、目・まゆ・ひげ・口の黒、片方の黒目は固定、おなかの金色の印は金(固定)。
 * 向きは、Y=上、+Z=顔の側。高さ約1.6cm、横幅約1.45cm。単位はcm。 */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'daruma',
  make: function (ctx) {
    var THREE = ctx.THREE, RAPIER = ctx.RAPIER, merge = ctx.mergeGeometries, u = ctx.util;
    var WHITE = 0xf7f3ea, BLACK = 0x17140f, GOLD = 0xd6a82c;
    var FC = new THREE.Vector3(0, 0.28, 0.56), FS = [0.49, 0.42, 0.12], QP = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.35);                    // 顔の白い板(楕円体)の中心と半径
    function clean(g) { g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv'); return g; }
    function body(hi) {                                                                      // 体: 下がやや広い卵形(回転体)
      var pts = [], n = hi ? 40 : 20, t, y, r;
      for (var i = 0; i <= n; i++) { t = Math.PI * i / n; y = 0.80 * Math.cos(t); r = 0.72 * Math.sin(t) * (1 - 0.10 * Math.cos(t)); pts.push(new THREE.Vector2(Math.max(r, 0.0001), y)); }
      var g = new THREE.LatheGeometry(pts.reverse(), hi ? 48 : 24); return clean(g);
    }
    function ell(c, s, q, hi) {
      var g = new THREE.SphereGeometry(1, hi ? 24 : 12, hi ? 14 : 7);
      g.applyMatrix4(new THREE.Matrix4().compose(c, q, new THREE.Vector3(s[0], s[1], s[2]))); return clean(g);
    }
    function surf(x, y) {                                                                    // 顔の板の表面の点と法線(x,yは板の面内の位置)
      var a = 1 - Math.pow(x / FS[0], 2) - Math.pow(y / FS[1], 2); a = Math.max(a, 0.02);
      var lz = FS[2] * Math.sqrt(a), p = new THREE.Vector3(x, y, lz).applyQuaternion(QP).add(FC);
      var n = new THREE.Vector3(x / (FS[0] * FS[0]), y / (FS[1] * FS[1]), lz / (FS[2] * FS[2])).normalize().applyQuaternion(QP); return [p, n];
    }
    function mark(x, y, s, rot, lift, hi) {                                                 // 顔にかいた平たい楕円(まゆ・ひげ・目)
      var sn = surf(x, y), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), sn[1]);
      q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), rot));
      return ell(sn[0].clone().add(sn[1].clone().multiplyScalar(lift)), [s[0], s[1], 0.012], q, hi);
    }
    function build(hi) {
      var b = body(hi), face = ell(FC, FS, QP, hi), black = [], white = [], gold = [];
      function M(list, x, y, sx, sy, rot, lift) { list.push(mark(x, y, [sx, sy], rot || 0, lift, hi)); }
      function eye(x, y, rx, ry, filled, pr) {                                                // 目: 黒い輪(線)+中の白。filled=trueの側だけ黒目を入れる
        M(black, x, y, rx, ry, 0, 0.004); M(white, x, y, rx * 0.74, ry * 0.74, 0, 0.010);
        if (filled) M(black, x, y, rx * pr, ry * pr, 0, 0.016);
      }
      [-1, 1].forEach(function (s) {                                                          // 太まゆ・丸い目・ちょこんとひげ・小さな口
        eye(s * 0.19, -0.02, 0.09, 0.095, s < 0, 0.6);
        M(black, s * 0.19, 0.20, 0.13, 0.042, s * -0.22, 0.006);
        M(black, s * 0.08, -0.13, 0.07, 0.022, s * -0.25, 0.006);
      });
      M(black, 0, -0.24, 0.07, 0.016, 0, 0.006);
      gold.push(ell(new THREE.Vector3(0, -0.28, 0.66), [0.18, 0.24, 0.05], new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.3), hi));   // おなかの金の印
      var out = merge([u.withFree(b), u.fixColor(face, WHITE), u.fixColor(merge(white), WHITE), u.fixColor(merge(black), BLACK), u.fixColor(merge(gold), GOLD)]);
      return { geo: out, pts: b.attributes.position.array };
    }
    var lo = null;
    return {
      name: 'だるま', rad: 0.8, density: 1.2, friction: 0.5,
      geo: function (q) { var r = build(q === 'hi'); if (q !== 'hi') lo = r; return r.geo; },
      cols: function () { var r = lo || build(false), d = RAPIER.ColliderDesc.convexHull(new Float32Array(r.pts)); return d ? [d] : [RAPIER.ColliderDesc.ball(0.7)]; },
    };
  },
});

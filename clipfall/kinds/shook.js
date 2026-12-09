/* 投入物: S字フック(両端に白いゴムの留め具)
 * 針金の部分は色が変わる。両端の白いゴムの留め具は色が変わらない(固定)。
 * 針金はXZ面に置く。長さ(Z方向)約3.5cm、幅(X方向)約1.5cm。単位はcm。 */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'shook',
  make: function (ctx) {
    var THREE = ctx.THREE, RAPIER = ctx.RAPIER, merge = ctx.mergeGeometries, u = ctx.util;
    var WIRE_R = 0.07, CAP_R = 0.12, CAP_L = 0.55;   // 針金の半径、留め具の半径と長さ
    var A = 0.65, B = 0.82, SWEEP = (255 * Math.PI) / 180, WHITE = 0xf4f4f0;
    // 中心線: 下の曲がり(終わり→原点)と上の曲がり(原点→終わり)をつなぐ。点対称のS字
    var pts = (function () {
      var out = [], N = 90, i, t;
      for (i = 0; i <= N; i++) { t = Math.PI / 2 + SWEEP * (1 - i / N); out.push([A * Math.cos(t), -B + B * Math.sin(t)]); }
      for (i = 1; i <= N; i++) { t = -Math.PI / 2 + SWEEP * (i / N); out.push([A * Math.cos(t), B + B * Math.sin(t)]); }
      return out;
    })();
    var cum = [0];
    for (var i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    var total = cum[cum.length - 1];
    function v3(p) { return new THREE.Vector3(p[0], 0, p[1]); }
    function sub(from, to) { var r = []; for (var i = 0; i < pts.length; i++) if (cum[i] >= from && cum[i] <= to) r.push(v3(pts[i])); return r; }
    function tube(vs, r, seg, rad) {
      var g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(vs, false, 'centripetal'), seg, r, rad, false);
      g.deleteAttribute('uv'); return g;
    }
    function ball(p, r, hi) { var g = new THREE.SphereGeometry(r, hi ? 14 : 6, hi ? 10 : 4); g.deleteAttribute('uv'); g.translate(p.x, p.y, p.z); return g; }
    function wire(hi) { return u.withFree(tube(sub(0, total), WIRE_R, hi ? 160 : 60, hi ? 10 : 5)); }
    function caps(hi) {
      var s = sub(0, CAP_L), e = sub(total - CAP_L, total);
      var parts = [
        tube(s, CAP_R, hi ? 16 : 6, hi ? 14 : 6), ball(s[0], CAP_R, hi) , ball(s[s.length - 1], CAP_R, hi),
        tube(e, CAP_R, hi ? 16 : 6, hi ? 14 : 6), ball(e[0], CAP_R, hi), ball(e[e.length - 1], CAP_R, hi),
      ];
      return u.fixColor(merge(parts), WHITE);
    }
    // 当たり判定: 中心線を12個に分け、それぞれ少し太らせた凸形にする
    var NC = 12, hulls = [];
    for (var c = 0; c < NC; c++) {
      var a0 = (total * c) / NC, a1 = (total * (c + 1)) / NC, v = [];
      for (var k = 0; k < pts.length; k++) {
        if (cum[k] >= a0 - 1e-6 && cum[k] <= a1 + 1e-6) {
          var x = pts[k][0], z = pts[k][1], r = CAP_R * 0.85;
          v.push(x + r, 0, z, x - r, 0, z, x, r, z, x, -r, z, x, 0, z + r, x, 0, z - r);
        }
      }
      hulls.push(new Float32Array(v));
    }
    return {
      name: 'S字フック', rad: 1.75, density: 5, friction: 0.5,
      geo: function (q) { var hi = q === 'hi'; return merge([wire(hi), caps(hi)]); },
      cols: function () { return hulls.map(function (h) { return RAPIER.ColliderDesc.convexHull(h); }); },
    };
  },
});

/* 投入物: 大根の消しゴム(参考写真に合わせた形。青首なし、根に横ジワの溝あり)
 * 白い根の部分は色が変わる。葉っぱ(上の緑の房)は色が変わらない(util.fixColor で固定)。
 * 軸はY。中心を原点に置く。単位はcm。長さ約3.6cm(ゼムクリップくらい)。 */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'daikon',
  make: function (ctx) {
    var THREE = ctx.THREE, RAPIER = ctx.RAPIER, merge = ctx.mergeGeometries, u = ctx.util;
    var LEAF = 0x2fa23a;                 // 葉っぱの色(固定)
    // 根: [半径, 高さ] を下から上へ。肩はまるく、先へゆるく細くなり、先端はまるい
    var rootPts = [[0, -1.8], [0.12, -1.78], [0.25, -1.62], [0.38, -1.2], [0.5, -0.6], [0.59, 0.0], [0.62, 0.5], [0.6, 0.9], [0.5, 1.05], [0.3, 1.1], [0, 1.11]];
    // 葉っぱ: 上に立つ3つの房(左・中・右)。中が少し高い
    var lobes = [[-0.22, 1.38, 0.36, 0.1], [0, 1.42, 0.38, 0], [0.22, 1.38, 0.36, -0.1]]; // [x, 中心高さ, 半分の高さ, 傾き]
    function leaf(hi) {
      var parts = lobes.map(function (d) {
        var g = new THREE.SphereGeometry(1, hi ? 18 : 8, hi ? 14 : 6);
        g.deleteAttribute('uv');
        g.scale(0.21, d[2], 0.22);
        g.rotateZ(d[3]);
        g.translate(d[0], d[1], 0);
        return g;
      });
      return u.fixColor(merge(parts), LEAF);
    }
    // 溝: 根のまわりに浅い横ジワ(斜めに少し傾いた弧)を付ける。[中心の高さ, 中心の角度, 角度の広がり, 傾き]
    var grooves = [[0.62, 0.4, 1.1, 0.12], [0.15, 2.6, 1.2, -0.1], [-0.3, 4.6, 1.1, 0.1], [-0.75, 1.3, 1.0, -0.12], [-1.15, 3.6, 0.9, 0.1], [0.3, 5.5, 0.9, 0.1]];
    var G_DEPTH = 0.04;
    function densify(pts, step) {
      var out = [pts[0]];
      for (var i = 1; i < pts.length; i++) {
        var a = pts[i - 1], b = pts[i], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
        for (var k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
      }
      return out;
    }
    function carve(g, sig) {
      var pos = g.attributes.position, TAU = Math.PI * 2;
      for (var i = 0; i < pos.count; i++) {
        var x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), r = Math.hypot(x, z);
        if (r < 1e-4) continue;
        var th = Math.atan2(z, x), d = 0;
        for (var k = 0; k < grooves.length; k++) {
          var q = grooves[k], dth = th - q[1];
          dth -= TAU * Math.round(dth / TAU);
          var wy = (y - (q[0] + q[3] * dth)) / sig, wt = dth / q[2];
          d += G_DEPTH * Math.exp(-wy * wy) * Math.exp(-wt * wt);
        }
        if (d > 0) { var f = (r - d) / r; pos.setXYZ(i, x * f, y, z * f); }
      }
      g.computeVertexNormals();
      return g;
    }
    function build(hi) {
      var root = hi ? carve(u.lathe(densify(rootPts, 0.04), 72), 0.04) : carve(u.lathe(densify(rootPts, 0.07), 30), 0.065);
      return merge([u.withFree(root), leaf(hi)]);
    }
    // 当たり判定: 根(凸形)と、葉っぱ(上の小さな凸形)
    function ring(r, y, n) { var v = []; for (var i = 0; i < n; i++) { var a = (i / n) * Math.PI * 2; v.push(r * Math.cos(a), y, r * Math.sin(a)); } return v; }
    var bodyVerts = new Float32Array([].concat(
      [0, -1.8, 0], ring(0.25, -1.62, 10), ring(0.45, -0.9, 12), ring(0.59, 0.0, 12), ring(0.62, 0.5, 12), ring(0.5, 1.05, 12), [0, 1.11, 0]
    ));
    var leafVerts = new Float32Array([].concat(ring(0.4, 1.05, 8), ring(0.4, 1.6, 8), [0, 1.8, 0]));
    return {
      name: '大根の消しゴム', rad: 1.8, density: 2, friction: 0.7,
      geo: function (q) { return build(q === 'hi'); },
      cols: function () { return [RAPIER.ColliderDesc.convexHull(bodyVerts), RAPIER.ColliderDesc.convexHull(leafVerts)]; },
    };
  },
});

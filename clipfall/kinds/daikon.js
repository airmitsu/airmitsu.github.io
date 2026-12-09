/* 投入物: 大根の消しゴム
 * 白い根の部分は色が変わる。青首(上の薄い緑)と葉っぱは色が変わらない(util.fixColor で固定)。
 * 軸はY。中心を原点に置く。単位はcm。 */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'daikon',
  make: function (ctx) {
    var THREE = ctx.THREE, RAPIER = ctx.RAPIER, merge = ctx.mergeGeometries, u = ctx.util;
    var S = 0.82;                        // ゼムクリップ(約3.5cm)に近い大きさにそろえる倍率
    var OFF = 0.1;                       // 全体の中心を原点にそろえるずらし量
    var NECK = 0x9fcf72, LEAF = 0x2f8f3a; // 青首の色、葉っぱの色(固定)
    function Y(y) { return y - OFF; }
    // 根(白): [半径, 高さ] を下から上へ。先端はまるく細い
    var rootPts = [[0, -2.2], [0.2, -2.17], [0.38, -2.0], [0.5, -1.65], [0.56, -1.1], [0.58, -0.4], [0.58, 0.2], [0.58, 0.4]];
    // 青首(薄い緑): 根の上に続く肩の部分
    var neckPts = [[0.58, 0.4], [0.6, 0.6], [0.55, 0.85], [0.42, 1.0], [0.22, 1.06], [0, 1.08]];
    function shift(p) { return p.map(function (a) { return [a[0], Y(a[1])]; }); }
    // 葉っぱ: 平たい楕円体を根もとから斜めに3枚
    var leafDef = [[0, 0.5], [2.1, 0.55], [4.2, 0.5]]; // [向き(rad), 傾き(rad)]
    function leaf(hi) {
      var parts = leafDef.map(function (d) {
        var g = new THREE.SphereGeometry(1, hi ? 14 : 6, hi ? 10 : 4);
        g.deleteAttribute('uv');
        g.scale(0.3, 0.85, 0.06);
        g.translate(0, 0.85, 0);                 // 根もとが原点
        g.rotateZ(d[1]);                          // 外へ倒す
        g.rotateY(d[0]);                          // 向きを変える
        g.translate(0, Y(1.0), 0);
        return g;
      });
      return u.fixColor(merge(parts), LEAF);
    }
    function build(hi) {
      var seg = hi ? 32 : 10;
      var root = u.withFree(u.lathe(shift(rootPts), seg));
      var neck = u.fixColor(u.lathe(shift(neckPts), seg), NECK);
      var g = merge([root, neck, leaf(hi)]);
      g.scale(S, S, S);
      return g;
    }
    // 当たり判定: 根(円すい形の凸包)と、葉っぱ(上の小さな凸包)
    function ring(r, y, n) { var v = []; for (var i = 0; i < n; i++) { var a = (i / n) * Math.PI * 2; v.push(r * Math.cos(a), y, r * Math.sin(a)); } return v; }
    var sc = function (a) { return a.map(function (x) { return x * S; }); };
    var bodyVerts = new Float32Array(sc([].concat(
      [0, Y(-2.2), 0], ring(0.36, Y(-2.0), 10), ring(0.52, Y(-1.5), 12), ring(0.58, Y(-0.4), 12), ring(0.6, Y(0.6), 12), ring(0.5, Y(0.95), 12), [0, Y(1.08), 0]
    )));
    var leafVerts = new Float32Array(sc([].concat(ring(0.3, Y(1.0), 8), ring(0.75, Y(1.75), 8))));
    return {
      name: '大根の消しゴム', rad: 1.8, density: 2, friction: 0.7,
      geo: function (q) { return build(q === 'hi'); },
      cols: function () { return [RAPIER.ColliderDesc.convexHull(bodyVerts), RAPIER.ColliderDesc.convexHull(leafVerts)]; },
    };
  },
});

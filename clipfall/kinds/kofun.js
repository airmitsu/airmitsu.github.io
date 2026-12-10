/* 投入物: 前方後円墳(後円部3段・前方部2段・くびれの横に造出し)
 * 全体が色の変わる部分。底が平らで、Y方向が上。全長1.5cm(X方向)。単位はcm。 */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'kofun',
  make: function (ctx) {
    var THREE = ctx.THREE, RAPIER = ctx.RAPIER, merge = ctx.mergeGeometries, u = ctx.util;
    var CX = 0.375, DX = 0.75, DY = 0.15;   // 後円部の中心X、全体の中心をそろえるずらし(X, Y)
    // 後円部: 3段の丘。[半径, 高さ]
    var mound = [[0, 0], [0.375, 0], [0.335, 0.1], [0.265, 0.1], [0.225, 0.2], [0.155, 0.2], [0.115, 0.3], [0, 0.3]];
    // 前方部: 段ごとに、底の多角形と頂の多角形(X, 半幅)の2点(くびれ側, 先端側)
    var tiers = [
      { y0: 0, y1: 0.1, b: [[0.5, 0.15], [1.5, 0.4]], t: [[0.5, 0.11], [1.46, 0.35]] },
      { y0: 0.1, y1: 0.2, b: [[0.55, 0.07], [1.39, 0.28]], t: [[0.6, 0.05], [1.35, 0.25]] },
    ];
    function quad(p) { return [[p[0][0], -p[0][1]], [p[1][0], -p[1][1]], [p[1][0], p[1][1]], [p[0][0], p[0][1]]]; }
    // 台形の柱(底と頂が違う大きさ)を作る
    function frustum(t) {
      var B = quad(t.b), T = quad(t.t), pos = [], i, j;
      function tri(a, b, c) { pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); }
      for (i = 0; i < 4; i++) {
        j = (i + 1) % 4;
        var b0 = [B[i][0], t.y0, B[i][1]], b1 = [B[j][0], t.y0, B[j][1]], t0 = [T[i][0], t.y1, T[i][1]], t1 = [T[j][0], t.y1, T[j][1]];
        tri(b0, t1, b1); tri(b0, t0, t1);
      }
      var c0 = [T[0][0], t.y1, T[0][1]], c1 = [T[1][0], t.y1, T[1][1]], c2 = [T[2][0], t.y1, T[2][1]], c3 = [T[3][0], t.y1, T[3][1]];
      tri(c0, c2, c1); tri(c0, c3, c2);
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
      return g;
    }
    function flat(g) { var n = g.index ? g.toNonIndexed() : g; return n; }
    function box(x0, x1, y0, y1, z0, z1) {
      var g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
      g.deleteAttribute('uv');
      g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      return g.toNonIndexed();
    }
    function build(hi) {
      var round = flat(u.lathe(mound, hi ? 48 : 20)); round.translate(CX, 0, 0);
      var parts = [round];
      for (var k = 0; k < tiers.length; k++) parts.push(frustum(tiers[k]));
      parts.push(box(0.75, 0.95, 0, 0.06, 0.2, 0.36));   // 造出し(くびれの横の小さな張り出し)
      var g = merge(parts.map(u.withFree));
      g.translate(-DX, -DY, 0);
      return g;
    }
    function hullOf(t) { var B = quad(t.b), T = quad(t.t), v = [], i; for (i = 0; i < 4; i++) v.push(B[i][0] - DX, t.y0 - DY, B[i][1], T[i][0] - DX, t.y1 - DY, T[i][1]); return new Float32Array(v); }
    return {
      name: '前方後円墳', rad: 0.75, density: 2, friction: 0.7,
      geo: function (q) { return build(q === 'hi'); },
      cols: function () {
        return [
          RAPIER.ColliderDesc.cylinder(0.15, 0.375).setTranslation(CX - DX, 0, 0),
          RAPIER.ColliderDesc.convexHull(hullOf(tiers[0])),
          RAPIER.ColliderDesc.convexHull(hullOf(tiers[1])),
          RAPIER.ColliderDesc.cuboid(0.1, 0.03, 0.08).setTranslation(0.85 - DX, 0.03 - DY, 0.28),
        ];
      },
    };
  },
});

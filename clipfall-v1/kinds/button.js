/* 投入物: ボタン(四つ穴・中央がくぼんだ丸いボタン)
 * 全体が色の変わる部分。軸はY。直径1.4cm、厚さ0.22cm、穴φ0.14が4つ(間隔0.34)。単位はcm。 */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'button',
  make: function (ctx) {
    var THREE = ctx.THREE, RAPIER = ctx.RAPIER, merge = ctx.mergeGeometries, u = ctx.util;
    var R = 0.7, RC = 0.5, T = 0.22, FLOOR = 0.14, HOLE = 0.07, S = 0.17;  // 外半径、くぼみの半径、厚さ、くぼみの底の高さ、穴の半径、穴の位置(±)
    function build(hi) {
      var rimPts = [[RC, 0], [R - 0.03, 0], [R, 0.03], [R, T - 0.03], [R - 0.03, T], [RC + 0.02, T], [RC, FLOOR]];
      var rim = u.lathe(rimPts, hi ? 56 : 24).toNonIndexed();
      var sh = new THREE.Shape(); sh.absarc(0, 0, RC, 0, Math.PI * 2, false);
      [[-S, -S], [S, -S], [S, S], [-S, S]].forEach(function (p) { var h = new THREE.Path(); h.absarc(p[0], p[1], HOLE, 0, Math.PI * 2, true); sh.holes.push(h); });
      var floor = new THREE.ExtrudeGeometry(sh, { depth: FLOOR, bevelEnabled: false, curveSegments: hi ? 28 : 12 });
      floor.rotateX(-Math.PI / 2); floor.deleteAttribute('uv');
      var g = merge([rim, floor].map(function (p) { p.computeVertexNormals(); return u.withFree(p); }));
      g.translate(0, -T / 2, 0);
      return g;
    }
    return {
      name: 'ボタン', rad: R, density: 1.2, friction: 0.5,
      geo: function (q) { return build(q === 'hi'); },
      cols: function () { return [RAPIER.ColliderDesc.cylinder(T / 2, R)]; },
    };
  },
});

/* 投入物: 豆電球(ネジ口金つき)
 * 玉(ガラス部分)は色が変わる。根もとのネジ部(口金)は色が変わらない銀色(固定)。
 * 軸はY、中心を原点に置く。全長2.0cm、玉の直径1.1cm、ネジ部の直径0.9cm。単位はcm。 */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'mamedenkyu',
  make: function (ctx) {
    var THREE = ctx.THREE, RAPIER = ctx.RAPIER, merge = ctx.mergeGeometries, u = ctx.util;
    var METAL = 0xb9bec6;                    // ネジ部の色(固定)
    var YB = -1.0, YT = 1.0;                 // 下端(接点)、上端(玉の先)
    var GC = 0.45, GR = 0.55;                // 玉の中心の高さ、玉の半径
    function glass(hi) {
      var pts = [[0.4, -0.1], [0.4, 0.0], [0.42, 0.09]], n = hi ? 20 : 9, i, a0 = -0.71;
      for (i = 1; i <= n; i++) { var a = a0 + (Math.PI / 2 - a0) * i / n; pts.push([Math.max(0.0005, GR * Math.cos(a)), GC + GR * Math.sin(a)]); }
      return u.withFree(u.lathe(pts, hi ? 48 : 18));
    }
    function base(hi) {
      var pts = [[0, YB], [0.2, YB], [0.2, -0.9], [0.4, -0.9]];                     // 接点と、その上の絶縁部
      var y = -0.9 + 0.06, pitch = 0.12;
      if (hi) { pts.push([0.45, -0.84]); while (y < -0.22) { pts.push([0.45, y + 0.02], [0.41, y + pitch * 0.5], [0.45, y + pitch * 0.9]); y += pitch; } }
      else pts.push([0.45, -0.84], [0.45, -0.22]);
      pts.push([0.45, -0.2], [0.5, -0.2], [0.5, -0.1], [0.4, -0.1]);                // 玉との境の輪
      return u.fixColor(u.lathe(pts, hi ? 40 : 14), METAL);
    }
    return {
      name: '豆電球', rad: 1.0, density: 2.5, friction: 0.4,
      geo: function (q) { var hi = q === 'hi', g1 = glass(hi).toNonIndexed(), g2 = base(hi).toNonIndexed(); return merge([g1, g2]); },
      cols: function () {
        return [
          RAPIER.ColliderDesc.ball(GR).setTranslation(0, GC, 0),
          RAPIER.ColliderDesc.cylinder(0.45, 0.45).setTranslation(0, -0.55, 0),
        ];
      },
    };
  },
});

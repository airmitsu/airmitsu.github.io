/* 投入物: カフスボタン(丸い飾り+軸+T字の留め具)
 * 金属の部分(飾り・軸・留め具)は色が変わる。中央の黒い石は色が変わらない。
 * 軸はY(飾りが上、留め具が下)。留め具はX方向。単位はcm。 */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'cufflink',
  make: function (ctx) {
    var THREE = ctx.THREE, RAPIER = ctx.RAPIER, merge = ctx.mergeGeometries, u = ctx.util;
    var STONE = 0x1a1a1f;                 // 石の色(固定)
    function face(hi) {
      return u.withFree(u.lathe([[0, 0.39], [0.95, 0.39], [1.0, 0.43], [1.0, 0.69], [0.88, 0.69], [0.85, 0.62], [0, 0.62]], hi ? 48 : 16));
    }
    function stone(hi) {
      return u.fixColor(u.lathe([[0.62, 0.62], [0.55, 0.68], [0.4, 0.73], [0.2, 0.755], [0, 0.765]], hi ? 40 : 14), STONE);
    }
    function post(hi) {
      return u.withFree(u.lathe([[0.14, -0.51], [0.14, 0.42]], hi ? 20 : 8));
    }
    function bar(hi) {
      var g = u.lathe([[0, -0.95], [0.08, -0.93], [0.12, -0.85], [0.12, 0.85], [0.08, 0.93], [0, 0.95]], hi ? 20 : 8);
      g.rotateZ(Math.PI / 2);
      g.translate(0, -0.6, 0);
      return u.withFree(g);
    }
    return {
      name: 'カフスボタン', rad: 1.0, density: 6, friction: 0.45,
      geo: function (q) { var hi = q === 'hi'; return merge([face(hi), stone(hi), post(hi), bar(hi)]); },
      cols: function () {
        return [
          RAPIER.ColliderDesc.cylinder(0.15, 1.0).setTranslation(0, 0.54, 0),
          RAPIER.ColliderDesc.cylinder(0.45, 0.14).setTranslation(0, -0.06, 0),
          RAPIER.ColliderDesc.cuboid(0.95, 0.12, 0.12).setTranslation(0, -0.6, 0),
        ];
      },
    };
  },
});

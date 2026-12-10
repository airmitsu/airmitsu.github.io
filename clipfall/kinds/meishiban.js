/* 投入物: ポイント明示板(プラ座・測量の笠)外径26mm、高さ4.2mm、中央に釘穴(直径5mm)
 * 形は、ふちが薄く、中央へ円すい状に盛り上がり、釘穴のまわりが一段くぼむ皿形。
 * 全体が色の変わる部分。軸はY、中心を原点に置く。単位はcm。 */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'meishiban',
  make: function (ctx) {
    var RAPIER = ctx.RAPIER, u = ctx.util;
    var R = 1.3, H = 0.42, EDGE = 0.06, TOP = 0.6, RC = 0.5, RH = 0.25, DEP = 0.1; // 外半径、高さ、ふちの厚さ、頂上の半径、くぼみの半径、穴の半径、くぼみの深さ
    var Y = -H / 2;
    var prof = [
      [RH, Y], [R, Y], [R, Y + EDGE], [TOP, Y + H], [RC, Y + H], [RC, Y + H - DEP], [RH, Y + H - DEP], [RH, Y],
    ];
    function ring(r, y, n) { var v = []; for (var i = 0; i < n; i++) { var a = (i / n) * Math.PI * 2; v.push(r * Math.cos(a), y, r * Math.sin(a)); } return v; }
    var hull = new Float32Array([].concat(ring(R, Y, 16), ring(R, Y + EDGE, 16), ring(TOP, Y + H, 16)));
    return {
      name: 'ポイント明示板(外径26mm)', rad: R, density: 1.1, friction: 0.5,
      geo: function (q) { return u.lathe(prof, q === 'hi' ? 56 : 24); },
      cols: function () { return [RAPIER.ColliderDesc.convexHull(hull)]; },
    };
  },
});

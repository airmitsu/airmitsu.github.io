/* 投入物: ポイント明示板(測量の笠)外径26mm、厚さ4.2mm、中央に釘穴(直径5mm)
 * 全体が色の変わる部分。軸はY、中心を原点に置く。単位はcm。 */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'meishiban',
  make: function (ctx) {
    var THREE = ctx.THREE, RAPIER = ctx.RAPIER, u = ctx.util;
    var R = 1.3, H = 0.21, RH = 0.25, C = 0.08;   // 外半径、半厚、穴の半径、ふちの丸め
    var prof = [
      [RH + C, -H], [R - C, -H], [R, -H + C], [R, H - C], [R - C, H], [RH + C, H], [RH, H - C], [RH, -H + C], [RH + C, -H],
    ];
    return {
      name: 'ポイント明示板(外径26mm)', rad: R, density: 1.1, friction: 0.5,
      geo: function (q) { return u.lathe(prof, q === 'hi' ? 56 : 18); },
      cols: function () { return [RAPIER.ColliderDesc.cylinder(H, R)]; },
    };
  },
});

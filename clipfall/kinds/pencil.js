/* 投入物: 短くなった六角鉛筆
 * 外側の塗り(六角の軸)は色が変わる。削った木の部分と芯(黒)は色が変わらない。
 * 軸はY、中心を原点に置く。単位はcm。軸の長さ0.77cm(以前の3分の1)、全長約2.07cm。 */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'pencil',
  make: function (ctx) {
    var THREE = ctx.THREE, RAPIER = ctx.RAPIER, merge = ctx.mergeGeometries, u = ctx.util;
    var WOOD = 0xe3c08d, LEAD = 0x2b2b2b;           // 木の色、芯の色(固定)
    var R = 0.4, RIN = R * Math.cos(Math.PI / 6);     // 六角の外接半径、内接半径
    var Y0 = -1.035, YB = -0.265, YW = 0.585, YT = 1.035; // 下端、軸の上端(削り始め)、木と芯の境、先端。軸(持ち手)の長さ0.77、全長2.07
    var rW = RIN * (1 - (YW - YB) / (YT - YB));       // 木と芯の境の半径
    function flat(g) { var n = g.toNonIndexed(); g.dispose(); return n; }
    function body(hi) {
      var g = new THREE.CylinderGeometry(R, R, YB - Y0, 6, 1);
      g.deleteAttribute('uv');
      g.translate(0, (YB + Y0) / 2, 0);
      g.rotateY(Math.PI / 6);
      return u.withFree(flat(g));
    }
    function wood(hi) {
      var g = u.lathe([[RIN, YB], [rW, YW]], hi ? 24 : 10);
      return u.fixColor(flat(g), WOOD);
    }
    function lead(hi) {
      var g = u.lathe([[rW, YW], [rW * 0.5, YW + (YT - YW) * 0.6], [0.02, YT]], hi ? 24 : 10);
      return u.fixColor(flat(g), LEAD);
    }
    function ring(r, y, n) { var v = []; for (var i = 0; i < n; i++) { var a = Math.PI / 6 + (i / n) * Math.PI * 2; v.push(r * Math.cos(a), y, r * Math.sin(a)); } return v; }
    var bodyVerts = new Float32Array([].concat(ring(R, Y0, 6), ring(R, YB, 6)));
    var coneVerts = new Float32Array([].concat(ring(RIN, YB, 12), [0, YT, 0]));
    return {
      name: '短い鉛筆', rad: 1.035, density: 1.2, friction: 0.6,
      geo: function (q) { var hi = q === 'hi'; return merge([body(hi), wood(hi), lead(hi)]); },
      cols: function () { return [RAPIER.ColliderDesc.convexHull(bodyVerts), RAPIER.ColliderDesc.convexHull(coneVerts)]; },
    };
  },
});

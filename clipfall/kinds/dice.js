/* 投入物: サイコロ(角が少し丸い立方体。向かい合う面の目の合計は7)
 * 本体は色が変わる。目は黒(固定)、1の目だけ赤(固定)。一辺1.2cm。単位はcm。 */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'dice',
  make: function (ctx) {
    var THREE = ctx.THREE, RAPIER = ctx.RAPIER, merge = ctx.mergeGeometries, u = ctx.util;
    var H = 0.6, R = 0.16, PIP = 0x1a1a1a, RED = 0xd2232a;       // 半分の長さ、角の丸み(単位立方体での値)、目の色
    function clean(g) { g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv'); return g; }
    // 角が丸い立方体(単位: 半辺=1)。各面を、角の丸みの範囲を細かく分けた格子にして、丸めた立方体に投影する
    function roundedCube(hi) {
      var n = hi ? 5 : 3, c = [], i, k;
      for (i = 0; i <= n; i++) c.push(-1 + R * i / n);
      for (i = n; i >= 0; i--) c.push(1 - R * i / n);
      var pos = [], nor = [], idx = [], base;
      [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]].forEach(function (f) {
        var ax = f[0], sg = f[1], a1 = (ax + 1) % 3, a2 = (ax + 2) % 3;
        base = pos.length / 3;
        for (i = 0; i < c.length; i++) for (k = 0; k < c.length; k++) {
          var v = [0, 0, 0]; v[ax] = sg; v[a1] = c[i]; v[a2] = c[k];
          var inn = v.map(function (t) { return Math.max(-(1 - R), Math.min(1 - R, t)); }), d = [v[0] - inn[0], v[1] - inn[1], v[2] - inn[2]], l = Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
          d = d.map(function (t) { return t / l; });
          pos.push((inn[0] + d[0] * R) * H, (inn[1] + d[1] * R) * H, (inn[2] + d[2] * R) * H); nor.push(d[0], d[1], d[2]);
        }
        for (i = 0; i < c.length - 1; i++) for (k = 0; k < c.length - 1; k++) {
          var p = base + i * c.length + k, q = p + c.length;
          if (sg > 0) idx.push(p, q, p + 1, p + 1, q, q + 1); else idx.push(p, p + 1, q, p + 1, q + 1, q);
        }
      });
      var g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx);
      return clean(g);
    }
    // 目の並び(面内の位置、半辺=1に対する割合)
    var L = 0.5, PATTERN = { 1: [[0, 0]], 2: [[-L, -L], [L, L]], 3: [[-L, -L], [0, 0], [L, L]], 4: [[-L, -L], [-L, L], [L, -L], [L, L]], 5: [[-L, -L], [-L, L], [0, 0], [L, -L], [L, L]], 6: [[-L, -L], [-L, 0], [-L, L], [L, -L], [L, 0], [L, L]] };
    var FACES = [[1, [0, 1, 0]], [6, [0, -1, 0]], [2, [0, 0, 1]], [5, [0, 0, -1]], [3, [1, 0, 0]], [4, [-1, 0, 0]]];   // 上が1、下が6、手前が2、奥が5、右が3、左が4
    function pips(hi) {
      var black = [], red = [];
      FACES.forEach(function (f) {
        var nn = new THREE.Vector3(f[1][0], f[1][1], f[1][2]), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), nn);
        var t1 = new THREE.Vector3(1, 0, 0).applyQuaternion(q), t2 = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
        PATTERN[f[0]].forEach(function (o) {
          var r = (f[0] === 1 ? 0.26 : 0.15) * H, g = new THREE.CylinderGeometry(r, r, 0.03 * H, hi ? 24 : 12, 1, false);
          var cen = nn.clone().multiplyScalar(H + 0.003 * H).add(t1.clone().multiplyScalar(o[0] * H)).add(t2.clone().multiplyScalar(o[1] * H));
          g.applyMatrix4(new THREE.Matrix4().compose(cen, q, new THREE.Vector3(1, 1, 1)));
          (f[0] === 1 ? red : black).push(clean(g));
        });
      });
      return [black, red];
    }
    function build(hi) {
      var body = roundedCube(hi), pp = pips(hi);
      return merge([u.withFree(body), u.fixColor(merge(pp[0]), PIP), u.fixColor(merge(pp[1]), RED)]);
    }
    return {
      name: 'サイコロ', rad: 0.62, density: 1.2, friction: 0.5,
      geo: function (q) { return build(q === 'hi'); },
      cols: function () { return [RAPIER.ColliderDesc.cuboid(H * 0.99, H * 0.99, H * 0.99)]; },
    };
  },
});

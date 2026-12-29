/* 投入物: ひつじ(デフォルメ)
 * 毛(体・しっぽ・頭の毛)は色が変わる。顔・耳・手足(ひづめ)は色が変わらない黒、目は白(固定)。
 * 向きは、Y=上、-Z=顔の側、X=横幅。長さ約2cm。単位はcm。 */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'sheep',
  make: function (ctx) {
    var THREE = ctx.THREE, RAPIER = ctx.RAPIER, merge = ctx.mergeGeometries, u = ctx.util;
    var BLACK = 0x1c1c1e, WHITE = 0xf6f6f2;
    var V = function (x, y, z) { return new THREE.Vector3(x, y, z); };
    var OFF = null;
    function clean(g) { g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv'); return g; }
    function ell(c, s, e, hi) {                        // 楕円体: 中心c、半径s、回転e=[rx,ry,rz]
      var g = new THREE.SphereGeometry(1, hi ? 28 : 12, hi ? 18 : 8);
      g.applyMatrix4(new THREE.Matrix4().compose(c, new THREE.Quaternion().setFromEuler(new THREE.Euler(e[0], e[1], e[2])), new THREE.Vector3(s[0], s[1], s[2])));
      return clean(g);
    }
    function ball(c, r, hi) { return ell(c, [r, r, r], [0, 0, 0], hi); }
    function leg(x, z, hi) {                           // 短い円柱の足(上が少し太い)
      var g = new THREE.CylinderGeometry(0.10, 0.085, 0.62, hi ? 16 : 8, 1, false); g.translate(x, -0.03, z); return clean(g);
    }
    function ptsOf(list) {
      var n = 0, o, k = 0; list.forEach(function (g) { n += g.attributes.position.array.length; });
      o = new Float32Array(n); list.forEach(function (g) { o.set(g.attributes.position.array, k); k += g.attributes.position.array.length; }); return o;
    }
    function build(hi) {
      var wool = [], head = [], legs = [], white = [], legHull = [];
      var BY = 0.62, RX = 0.50, RY = 0.44, RZ = 0.62;                                   // 体の中心の高さ、半径
      var body = [ell(V(0, BY, 0), [RX, RY, RZ], [0, 0, 0], hi)];                        // 毛のかたまり(体)
      [-0.42, -0.14, 0.14, 0.42].forEach(function (z, zi) {                              // 毛のふくらみ(まわりに並べる)
        var f = Math.sqrt(1 - Math.pow(z / RZ, 2)), a, n = 7;
        for (var i = 0; i < n; i++) {
          a = (i + (zi % 2) * 0.5) / n * Math.PI * 2;
          body.push(ball(V(Math.cos(a) * RX * f * 0.92, BY + Math.sin(a) * RY * f * 0.92, z), 0.2, hi));
        }
      });
      body.push(ball(V(0, BY + 0.38, -0.46), 0.22, hi), ball(V(0, BY + 0.42, 0.0), 0.24, hi), ball(V(0, BY + 0.38, 0.46), 0.22, hi));
      body.push(ball(V(0, BY + 0.05, 0.72), 0.17, hi));                                       // しっぽ
      wool = wool.concat(body);
      wool.push(ball(V(0, 1.12, -0.70), 0.17, hi), ball(V(-0.10, 1.08, -0.74), 0.11, hi), ball(V(0.10, 1.08, -0.74), 0.11, hi));   // 頭の毛
      head.push(ell(V(0, 0.72, -0.92), [0.31, 0.34, 0.34], [0, 0, 0], hi));              // 顔(黒)
      [-1, 1].forEach(function (s) {
        head.push(ell(V(s * 0.37, 0.80, -0.82), [0.18, 0.065, 0.09], [0, 0, s * -0.55], hi));   // 耳(黒、少し垂れる)
        white.push(ball(V(s * 0.13, 0.80, -1.19), 0.055, hi));                            // 目(白)
        [-1, 1].forEach(function (t) { legs.push(leg(s * 0.30, t * 0.38, hi)); });       // 足(黒)
      });
      legs.forEach(function (g) { legHull.push(ptsOf([g])); });
      var gw = u.withFree(merge(wool)), gb = u.fixColor(merge(head.concat(legs)), BLACK), ge = u.fixColor(merge(white), WHITE);
      var out = merge([gw, gb, ge]);
      var hull = [ptsOf(body), ptsOf(head.slice(0, 1).concat(wool.slice(-3)))].concat(legHull);
      if (!OFF) { out.computeBoundingBox(); OFF = out.boundingBox.getCenter(new THREE.Vector3()).negate(); }
      out.translate(OFF.x, OFF.y, OFF.z);
      hull.forEach(function (h) { for (var i = 0; i < h.length; i += 3) { h[i] += OFF.x; h[i + 1] += OFF.y; h[i + 2] += OFF.z; } });
      return { geo: out, hull: hull };
    }
    var lo = null;
    return {
      name: 'ひつじ', rad: 1.0, density: 1.0, friction: 0.5,
      geo: function (q) { var b = build(q === 'hi'); if (q !== 'hi') lo = b; return b.geo; },
      cols: function () {
        var b = lo || build(false), L = [];
        b.hull.forEach(function (p) { var d = RAPIER.ColliderDesc.convexHull(p); if (d) L.push(d); });
        return L;
      },
    };
  },
});

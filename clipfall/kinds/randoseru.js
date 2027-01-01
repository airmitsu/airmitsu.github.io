/* 投入物: ランドセル(横から見た輪郭は写真に合わせた形: 背中側は垂直、かぶせが上から前へ大きな弧でふくらむ)
 * 本体・かぶせ・背負いベルト・持ち手は色が変わる。金具は銀色、背あてとベルトの内側パッドは白(固定)。
 * 向きは、Y=上、+Z=前(かぶせと錠前がある側)、-Z=背中側(背負いベルトの輪)。高さ約1.7cm、奥行約1.8cm(ベルト含む)、幅約1.3cm。単位はcm。 */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'randoseru',
  make: function (ctx) {
    var THREE = ctx.THREE, RAPIER = ctx.RAPIER, merge = ctx.mergeGeometries, u = ctx.util;
    var SILVER = 0xcfd3d8, WHITE = 0xf2ede4, K = 0.001828, OZ = 0.20, OY = 0.88;
    function P(px, py) { return new THREE.Vector2((px - 440) * K - OZ, (1640 - py) * K - OY); }   // 写真の座標(px) → (奥行z, 高さy)
    function clean(g) { g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv'); return g; }
    function prism(shape, w, cx, hi, bev) {               // 横断面(z,y)を横(x)方向に押し出す
      var g = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: !!bev, bevelThickness: bev || 0, bevelSize: bev || 0, bevelSegments: hi ? 3 : 1, curveSegments: 4 });
      g.translate(0, 0, -w / 2); g.rotateY(-Math.PI / 2); g.translate(cx, 0, 0); return clean(g);
    }
    var ARC = [[470,722],[520,713],[600,707],[700,710],[800,724],[880,754],[950,808],[1000,878],[1030,975],[1042,1100],[1040,1250],[1028,1400],[1008,1540],[990,1640]];
    function outline(hi) {
      var sp = new THREE.SplineCurve(ARC.map(function (a) { return P(a[0], a[1]); })).getPoints(hi ? 40 : 18);
      return [P(440, 1640), P(440, 760)].concat(sp);
    }
    var STRAP = [[437,800],[405,770],[340,745],[270,768],[195,835],[125,945],[80,1080],[62,1200],[75,1320],[115,1420],[175,1500],[255,1565],[345,1610],[440,1628]];
    function ribbon(a, b, i0, i1) {                        // ベルトの中心線を、内側へ a〜b (px) ずらした帯の輪郭
      var c = STRAP.map(function (p) { return new THREE.Vector2(p[0], p[1]); }), L = [], R = [], i, d, n, s;
      for (i = i0; i <= i1; i++) {
        var p0 = c[Math.max(i - 1, 0)], p1 = c[Math.min(i + 1, c.length - 1)];
        d = p1.clone().sub(p0).normalize(); n = new THREE.Vector2(-d.y, d.x);
        s = (n.x * (420 - c[i].x) + n.y * (1200 - c[i].y)) >= 0 ? 1 : -1;                  // 内側(バッグの中心側)を向ける
        L.push(c[i].clone().addScaledVector(n, s * a)); R.push(c[i].clone().addScaledVector(n, s * b));
      }
      return L.concat(R.reverse()).map(function (q) { return P(q.x, q.y); });
    }
    function shapeOf(pts) { return new THREE.Shape(pts); }
    function rbox(cx, cy, cz, hx, hy, hz, hi) { var g = new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2, 1, 1, 1); g.translate(cx, cy, cz); return clean(g); }
    function build(hi) {
      var body = prism(shapeOf(outline(hi)), 1.30, 0, hi, 0.04);
      var free = [body];
      [-0.30, 0.30].forEach(function (x) { free.push(prism(shapeOf(ribbon(-22, 22, 0, STRAP.length - 1)), 0.22, x, hi, 0)); });
      var tab = P(443, 735); free.push(rbox(0, tab.y, tab.x, 0.12, 0.11, 0.045, hi));              // 持ち手(背中側の上のタブ)
      var white = [];
      [-0.30, 0.30].forEach(function (x) { white.push(prism(shapeOf(ribbon(22, 38, 1, 8)), 0.20, x, hi, 0)); });  // ベルト内側のパッド
      var bp = P(430, 1260); white.push(rbox(0, bp.y, bp.x, 0.30, 0.50, 0.02, hi));                 // 背あて
      var metal = [], hk = P(755, 1150), lk = P(1018, 1470);
      [-0.67, 0.67].forEach(function (x) { metal.push(rbox(x, hk.y, hk.x, 0.025, 0.07, 0.04, hi)); });   // 横の留め具
      metal.push(rbox(0, lk.y, lk.x - 0.02, 0.16, 0.14, 0.05, hi));                                        // 錠前
      return merge([u.withFree(merge(free)), u.fixColor(merge(white), WHITE), u.fixColor(merge(metal), SILVER)]);
    }
    function hull(pts2, xs) {
      var a = [];
      xs.forEach(function (x) { pts2.forEach(function (p) { a.push(x, p.y, p.x); }); });
      return RAPIER.ColliderDesc.convexHull(new Float32Array(a));
    }
    return {
      name: 'ランドセル', rad: 1.0, density: 1.0, friction: 0.5,
      geo: function (q) { return build(q === 'hi'); },
      cols: function () {
        var list = [], o = outline(false), i, r;
        list.push(hull(o, [-0.66, 0.66]));
        var left = ribbon(-22, 22, 0, STRAP.length - 1), n = STRAP.length;                   // ベルトの輪: 区間ごとの凸包
        for (i = 0; i < n - 2; i += 2) { r = [left[i], left[i + 1], left[i + 2], left[2 * n - 1 - i], left[2 * n - 2 - i], left[2 * n - 3 - i]]; list.push(hull(r, [-0.41, 0.41])); }
        return list.filter(Boolean);
      },
    };
  },
});

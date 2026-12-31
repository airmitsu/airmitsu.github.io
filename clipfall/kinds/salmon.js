/* 投入物: 焼き鮭の切り身(デフォルメ)
 * 切り身は魚を輪切りにしたもの。広い面が切り口で、輪郭は魚の半身の断面の形(ユーザーがなぞった形): 左がとがった腹側、真ん中がふくらみ、右が細い背側。
 * 身(オレンジの部分)は色が変わる。皮(外側=上側のふちの側面ぜんぶ)は銀色、切り口の白い脂のすじは白っぽい固定色。
 * 向きは、Y=厚み、X=長辺、-Z側(平面図の上側)が皮。長さ約2.0cm、幅約0.63cm、厚み約0.4cm。単位はcm。 */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'salmon',
  make: function (ctx) {
    var THREE = ctx.THREE, RAPIER = ctx.RAPIER, merge = ctx.mergeGeometries, u = ctx.util;
    var SKIN = 0xb4bcc6, FAT = 0xffe9dc, S = 2.0 / 2.81;          // 全体を長さ2cmに縮める
    var D = 0.44, BV = 0.06, BS = 0.04, T = D + 2 * BV;       // 押し出しの厚み、角の丸み、全体の厚み
    // 輪郭(なぞった形。画像の点を時計回りに。左のとがった先から、上のふち→右の尾の端→下のふち)
    var PX = [[55, 97], [75, 78], [90, 68], [100, 65], [145, 60], [180, 67], [216, 82], [254, 92], [278, 91], [274, 102], [266, 113], [232, 101], [196, 96], [172, 102], [150, 123], [125, 126], [95, 120]];
    var SKIN_TO = 8;                                           // 皮は、左の先から、この番号の点(尾の上の角)までの上側のふち
    var K = 2.8 / 223, base = PX.map(function (p) { return [(p[0] - 166.5) * K, (p[1] - 93) * K]; });
    function chaikin(pts) {                                    // 角を軽く丸める(各辺を2点に)
      var o = [], i, n = pts.length;
      for (i = 0; i < n; i++) { var a = pts[i], b = pts[(i + 1) % n]; o.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]); }
      return o;
    }
    var poly = chaikin(chaikin(base));                         // 辺iは poly の 4i .. 4i+3 になる
    var skinPoly = poly.slice(-2).concat(poly.slice(0, SKIN_TO * 4 + 1));
    function clean(g) { g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv'); return g; }
    function polyShape(pts) { var sh = new THREE.Shape(); pts.forEach(function (p, i) { if (i) sh.lineTo(p[0], -p[1]); else sh.moveTo(p[0], -p[1]); }); return sh; }
    function skinBand() {                                      // 皮の帯。外へほんの少し、内へ0.03
      var o = [], inn = [], i, n = skinPoly.length;
      for (i = 0; i < n; i++) {
        var a = skinPoly[Math.max(0, i - 1)], b = skinPoly[Math.min(n - 1, i + 1)], tx = b[0] - a[0], tz = b[1] - a[1], l = Math.sqrt(tx * tx + tz * tz) || 1, nx = tz / l, nz = -tx / l, p = skinPoly[i];
        o.push([p[0] + nx * 0.006, p[1] + nz * 0.006]); inn.push([p[0] - nx * 0.03, p[1] - nz * 0.03]);
      }
      return o.concat(inn.reverse());
    }
    function ext(shape, hi) {
      var g = new THREE.ExtrudeGeometry(shape, { depth: D, bevelEnabled: true, bevelThickness: BV, bevelSize: BS, bevelSegments: hi ? 3 : 2, curveSegments: 4 });
      g.rotateX(-Math.PI / 2); g.translate(0, -D / 2, 0);
      return clean(g);
    }
    function zRange(x0) {
      var lo = 1e9, hi = -1e9, i, a, b, t;
      for (i = 0; i < poly.length; i++) {
        a = poly[i]; b = poly[(i + 1) % poly.length];
        if ((a[0] - x0) * (b[0] - x0) <= 0 && a[0] !== b[0]) { t = (x0 - a[0]) / (b[0] - a[0]); var z = a[1] + (b[1] - a[1]) * t; lo = Math.min(lo, z); hi = Math.max(hi, z); }
      }
      return [lo, hi];
    }
    function fatLines(hi) {                                    // 切り口(上面と下面)の白いすじ
      var pos = [], nor = [], n = hi ? 14 : 8, W = 0.035, xs = [-1.0, -0.6, -0.2, 0.2, 0.6];
      xs.forEach(function (x0, k) {
        var r = zRange(x0), h = r[1] - r[0]; if (h < 0.3) return;
        var za = r[0] + 0.2 * h, zb = r[1] - 0.2 * h, pts = [], i;
        for (i = 0; i <= n; i++) { var t = i / n, z = za + (zb - za) * t; pts.push([x0 + 0.04 * Math.sin(t * Math.PI) * (k % 2 ? -1 : 1), z]); }
        [1, -1].forEach(function (sd) {
          var y = sd * (T / 2 + 0.004);
          for (i = 0; i < n; i++) {
            var a = pts[i], b = pts[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.sqrt(dx * dx + dz * dz), nx = -dz / l * W, nz = dx / l * W;
            var A = [a[0] + nx, y, a[1] + nz], B = [a[0] - nx, y, a[1] - nz], C = [b[0] - nx, y, b[1] - nz], E = [b[0] + nx, y, b[1] + nz];
            var tri = sd > 0 ? [A, C, B, A, E, C] : [A, B, C, A, C, E];
            tri.forEach(function (v) { pos.push(v[0], v[1], v[2]); nor.push(0, sd, 0); });
          }
        });
      });
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      return g;
    }
    function build(hi) {
      var flesh = ext(polyShape(poly), hi), skin = ext(polyShape(skinBand()), hi), fat = fatLines(hi);
      [flesh, skin, fat].forEach(function (g) { g.scale(S, S, S); });
      var out = merge([u.withFree(flesh), u.fixColor(skin, SKIN), u.fixColor(fat, FAT)]);
      var all = flesh.attributes.position.array, h = [[], [], []], i, x;
      for (i = 0; i < all.length; i += 3) {
        x = all[i];
        if (x < -0.15 * S) h[0].push(all[i], all[i + 1], all[i + 2]);
        if (x > -0.45 * S && x < 0.55 * S) h[1].push(all[i], all[i + 1], all[i + 2]);
        if (x > 0.35 * S) h[2].push(all[i], all[i + 1], all[i + 2]);
      }
      return { geo: out, hull: h.map(function (a) { return new Float32Array(a); }) };
    }
    var lo = null;
    return {
      name: 'サーモンの切り身', rad: 1.0, density: 1.1, friction: 0.5,
      geo: function (q) { var b = build(q === 'hi'); if (q !== 'hi') lo = b; return b.geo; },
      cols: function () {
        var b = lo || build(false), L = [];
        b.hull.forEach(function (p) { var d = RAPIER.ColliderDesc.convexHull(p); if (d) L.push(d); });
        return L;
      },
    };
  },
});

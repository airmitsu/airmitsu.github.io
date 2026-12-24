/* 投入物: カニ(スナガニ風。前を起こした体、横向きのはさみ、長い目の柄、脚4対)
 * 甲・はさみ・脚・目の柄は色が変わる。目の先の黒い部分は色が変わらない黒(固定)。
 * 向きは、Y=上、X=横幅、-Z=顔の側。横幅約2cm。単位はcm。 */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'crab',
  make: function (ctx) {
    var THREE = ctx.THREE, RAPIER = ctx.RAPIER, merge = ctx.mergeGeometries, u = ctx.util;
    var EYE = 0x111111, PITCH = 0.42;                  // 体の起こし角(前が上がる)
    var CL = new THREE.Vector3(0, 0.16, 0.05);         // 甲の中心(体の回転の中心)
    var MB = new THREE.Matrix4().makeTranslation(0, 0.26, 0.05).multiply(new THREE.Matrix4().makeRotationX(PITCH)).multiply(new THREE.Matrix4().makeTranslation(-CL.x, -CL.y, -CL.z));
    var V = function (x, y, z) { return new THREE.Vector3(x, y, z); };
    var OFF = null;                                    // 全体を原点に置くずらし(最初に決める)
    function clean(g) { g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv'); return g; }
    function ell(c, s, ry, hi) {
      var g = new THREE.SphereGeometry(1, hi ? 28 : 12, hi ? 18 : 8);
      g.applyMatrix4(new THREE.Matrix4().compose(c, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(s[0], s[1], s[2])));
      return clean(g);
    }
    function shell(c, s, hi) {                         // 甲羅: 平面が丸みのある四角、上は低いドーム
      var g = new THREE.SphereGeometry(1, hi ? 40 : 16, hi ? 24 : 10), a = g.attributes.position, i, x, z, r, k;
      for (i = 0; i < a.count; i++) {
        x = a.getX(i); z = a.getZ(i); r = Math.sqrt(x * x + z * z);
        if (r > 1e-6) { k = 1 / Math.pow(Math.pow(Math.abs(x / r), 4) + Math.pow(Math.abs(z / r), 4), 0.25); a.setX(i, x * k); a.setZ(i, z * k); }
      }
      g.deleteAttribute('uv'); g.deleteAttribute('normal'); g.computeVertexNormals();
      g.applyMatrix4(new THREE.Matrix4().compose(c, new THREE.Quaternion(), new THREE.Vector3(s[0], s[1], s[2])));
      return g.index ? g.toNonIndexed() : g;
    }
    function seg(a, b, r, hi) {
      var d = b.clone().sub(a), len = d.length();
      var g = new THREE.CylinderGeometry(r, r, len, hi ? 12 : 6, 1, false);
      var q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
      g.applyMatrix4(new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
      return clean(g);
    }
    function ball(c, r, hi) { return ell(c, [r, r, r], 0, hi); }
    function xf(list, m) { list.forEach(function (g) { g.applyMatrix4(m); }); return list; }
    function ptsOf(list) {
      var n = 0, o, k = 0; list.forEach(function (g) { n += g.attributes.position.array.length; });
      o = new Float32Array(n); list.forEach(function (g) { o.set(g.attributes.position.array, k); k += g.attributes.position.array.length; }); return o;
    }

    var LEGS = [[0.28, 0.14, 0.30], [0.12, 0.07, 0.16], [-0.04, 0.02, 0.04], [-0.19, -0.03, -0.10]];   // [付け根z, ひざのずれ, 先のずれ]
    function build(hi) {
      var legs = [], body = [], claws = [], eyes = [], legPts = [], legHull = [], clawHull = [];
      body.push(shell(CL, [0.56, 0.18, 0.37], hi));                                    // 甲
      [-1, 1].forEach(function (s) {
        var lp = [];
        LEGS.forEach(function (L) {                                                    // 脚(付け根は甲の動きに合わせる)
          var a = V(s * 0.46, 0.14, L[0]).applyMatrix4(MB), k = V(s * 0.80, 0.40, L[0] + L[1]), t = V(s * 0.95, -0.12, L[0] + L[2]);
          legs.push(seg(a, k, 0.055, hi), seg(k, t, 0.045, hi), ball(k, 0.058, hi), ball(t, 0.04, hi));
          [a, k, t].forEach(function (p) { [-1, 1].forEach(function (dx) { [-1, 1].forEach(function (dy) { lp.push(p.x + dx * 0.05, p.y + dy * 0.05, p.z); }); }); });
        });
        legHull.push(new Float32Array(lp));
        // はさみ: 顔の前で、横向き(指が体の中心を向く)
        var sh = V(s * 0.38, 0.10, -0.26), wr = V(s * 0.56, 0.10, -0.40);
        var cp = [seg(sh, wr, 0.07, hi), ball(sh, 0.07, hi),
          ell(V(s * 0.58, 0.10, -0.52), [0.15, 0.12, 0.14], 0, hi),
          ell(V(s * 0.36, 0.10, -0.585), [0.19, 0.075, 0.06], s * 0.24, hi),
          ell(V(s * 0.36, 0.10, -0.455), [0.19, 0.07, 0.055], s * -0.24, hi)];
        xf(cp, MB); claws = claws.concat(cp); clawHull.push(ptsOf(cp));
        var e0 = V(s * 0.14, 0.30, -0.26), e1 = V(s * 0.14, 0.52, -0.28);               // 目(長い柄の先に黒い玉)
        body.push(seg(e0, e1, 0.03, hi), ball(e1, 0.035, hi));
        eyes.push(ell(V(s * 0.14, 0.57, -0.285), [0.048, 0.07, 0.048], 0, hi));
      });
      xf(body, MB); xf(eyes, MB);
      var all = legs.concat(body, claws), gf = u.withFree(merge(all)), ge = u.fixColor(merge(eyes), EYE);
      var out = merge([gf, ge]), hull = [ptsOf(body.slice(0, 1))].concat(clawHull, legHull);
      if (!OFF) { out.computeBoundingBox(); OFF = out.boundingBox.getCenter(new THREE.Vector3()).negate(); }
      out.translate(OFF.x, OFF.y, OFF.z);
      hull.forEach(function (h) { for (var i = 0; i < h.length; i += 3) { h[i] += OFF.x; h[i + 1] += OFF.y; h[i + 2] += OFF.z; } });
      return { geo: out, hull: hull };
    }
    var lo = null;
    return {
      name: 'カニ', rad: 1.0, density: 1.2, friction: 0.5,
      geo: function (q) { var b = build(q === 'hi'); if (q !== 'hi') lo = b; return b.geo; },
      cols: function () {
        var b = lo || build(false), L = [];
        b.hull.forEach(function (p) { var d = RAPIER.ColliderDesc.convexHull(p); if (d) L.push(d); });
        return L;
      },
    };
  },
});

/* 投入物: 原付(かわいい系のスクーター)
 * 車体の外装(車体・ハンドルのカバー・フェンダー・前の脚カバー前半分)は色が変わる。足のせ台・タイヤ・フォーク・ハンドル・マフラーは黒、
 * 脚カバーの人の側の半分と、足のせ台の上の小さい丸いカバーは白、
 * ホイールは銀、シートは焦げ茶、ライトとテールランプは固定色。
 * 向きは、Y=上、-Z=前。長さ約2.4cm、ハンドル幅約0.9cm、高さ約1.15cm。単位はcm。 */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'genki',
  make: function (ctx) {
    var THREE = ctx.THREE, RAPIER = ctx.RAPIER, merge = ctx.mergeGeometries, u = ctx.util;
    var V = function (x, y, z) { return new THREE.Vector3(x, y, z); };
    var OFF = null;
    function clean(g) { g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv'); return g; }
    function ell(c, s, e, hi) {
      var g = new THREE.SphereGeometry(1, hi ? 28 : 12, hi ? 18 : 8);
      g.applyMatrix4(new THREE.Matrix4().compose(c, new THREE.Quaternion().setFromEuler(new THREE.Euler(e[0], e[1], e[2])), new THREE.Vector3(s[0], s[1], s[2])));
      return clean(g);
    }
    function hemi(c, s, e, hi, back) {                  // 半分の楕円体(back=true: 人の側=後ろ半分)
      var g = new THREE.SphereGeometry(1, hi ? 28 : 12, hi ? 10 : 5, 0, Math.PI * 2, 0, Math.PI / 2);
      g.rotateX(back ? Math.PI / 2 : -Math.PI / 2);
      g.applyMatrix4(new THREE.Matrix4().compose(c, new THREE.Quaternion().setFromEuler(new THREE.Euler(e[0], e[1], e[2])), new THREE.Vector3(s[0], s[1], s[2])));
      return clean(g);
    }
    function ball(c, r, hi) { return ell(c, [r, r, r], [0, 0, 0], hi); }
    function seg(a, b, r, hi) {
      var d = b.clone().sub(a), len = d.length();
      var g = new THREE.CylinderGeometry(r, r, len, hi ? 12 : 6, 1, false);
      var q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
      g.applyMatrix4(new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
      return clean(g);
    }
    function tyre(z, hi) {                              // タイヤ(軸はX)
      var g = new THREE.TorusGeometry(0.25, 0.075, hi ? 14 : 8, hi ? 40 : 20); g.rotateY(Math.PI / 2); g.translate(0, 0.325, z); return clean(g);
    }
    function hub(z, hi) {
      var g = new THREE.CylinderGeometry(0.2, 0.2, 0.11, hi ? 28 : 12, 1, false); g.rotateZ(Math.PI / 2); g.translate(0, 0.325, z); return clean(g);
    }
    function ptsOf(list) {
      var n = 0, o, k = 0; list.forEach(function (g) { n += g.attributes.position.array.length; });
      o = new Float32Array(n); list.forEach(function (g) { o.set(g.attributes.position.array, k); k += g.attributes.position.array.length; }); return o;
    }
    var ZF = -0.88, ZR = 0.62;                          // 前輪・後輪の位置
    function build(hi) {
      var color = [], black = [], silver = [], seat = [], lamp = [], tail = [], white = [];
      var rearBody = ell(V(0, 0.56, 0.48), [0.26, 0.25, 0.48], [0, 0, 0], hi);
      var mid = ell(V(0, 0.34, 0.12), [0.21, 0.15, 0.30], [0, 0, 0], hi);
      var floor = ell(V(0, 0.20, -0.18), [0.25, 0.035, 0.40], [0, 0, 0], hi);
      var shF = hemi(V(0, 0.60, -0.62), [0.25, 0.50, 0.10], [0.25, 0, 0], hi, false), shB = hemi(V(0, 0.60, -0.62), [0.25, 0.50, 0.10], [0.25, 0, 0], hi, true);   // 前半分は色が変わる、人の側の半分は白
      var cover = ell(V(0, 1.08, -0.52), [0.22, 0.10, 0.12], [0, 0, 0], hi);                 // ハンドルのカバー
      var fender = ell(V(0, 0.64, ZF), [0.09, 0.04, 0.28], [0, 0, 0], hi);                   // 前フェンダー
      color.push(rearBody, shF, cover, fender);
      white.push(mid, shB);
      black.push(floor);                                                                       // 足をのせる台は黒
      seat.push(ell(V(0, 0.80, 0.44), [0.23, 0.07, 0.40], [0, 0, 0], hi));
      var handle = [seg(V(-0.45, 1.12, -0.52), V(0.45, 1.12, -0.52), 0.035, hi)];
      var fork = [];
      [-1, 1].forEach(function (s) {
        fork.push(seg(V(s * 0.12, 0.95, -0.70), V(s * 0.12, 0.325, ZF), 0.032, hi));
        handle.push(seg(V(s * 0.36, 1.12, -0.52), V(s * 0.46, 1.12, -0.52), 0.05, hi));    // グリップ
        black.push(ball(V(s * 0.12, 0.95, -0.70), 0.035, hi));
      });
      fork.push(seg(V(-0.12, 0.95, -0.70), V(0.12, 0.95, -0.70), 0.03, hi));
      lamp.push(ball(V(0, 1.02, -0.72), 0.10, hi));
      tail.push(ell(V(0, 0.60, 0.94), [0.09, 0.04, 0.04], [0, 0, 0], hi));
      var muffler = ell(V(0.19, 0.34, 0.78), [0.07, 0.07, 0.28], [0, 0, 0], hi);
      var tF = tyre(ZF, hi), tR = tyre(ZR, hi);
      black.push(tF, tR, muffler); black = black.concat(handle, fork);
      silver.push(hub(ZF, hi), hub(ZR, hi));
      var parts = [u.withFree(merge(color)), u.fixColor(merge(black), 0x242426), u.fixColor(merge(silver), 0xc4c8cf), u.fixColor(merge(seat), 0x4a3a35), u.fixColor(merge(lamp), 0xfff0b8), u.fixColor(merge(tail), 0xd23a3a), u.fixColor(merge(white), 0xf6f6f2)];
      var out = merge(parts);
      var hull = [ptsOf([rearBody, seat[0]]), ptsOf([mid, floor]), ptsOf([shF, shB, cover]), ptsOf([tF]), ptsOf([tR]), ptsOf(fork.concat(handle, [lamp[0]]))];
      if (!OFF) { out.computeBoundingBox(); OFF = out.boundingBox.getCenter(new THREE.Vector3()).negate(); }
      out.translate(OFF.x, OFF.y, OFF.z);
      hull.forEach(function (h) { for (var i = 0; i < h.length; i += 3) { h[i] += OFF.x; h[i + 1] += OFF.y; h[i + 2] += OFF.z; } });
      return { geo: out, hull: hull };
    }
    var lo = null;
    return {
      name: '原付', rad: 1.2, density: 1.2, friction: 0.5,
      geo: function (q) { var b = build(q === 'hi'); if (q !== 'hi') lo = b; return b.geo; },
      cols: function () {
        var b = lo || build(false), L = [];
        b.hull.forEach(function (p) { var d = RAPIER.ColliderDesc.convexHull(p); if (d) L.push(d); });
        return L;
      },
    };
  },
});

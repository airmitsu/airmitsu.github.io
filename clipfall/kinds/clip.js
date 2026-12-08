/* 投入物: ゼムクリップ
 * 新しい種類を作るときは、このファイルをコピーして書き換え、kinds/index.js の一覧に名前を足します。
 * make(ctx) が返すもの:
 *   name      メニューに出る名前
 *   rad       おおよその半径(cm)。「埋める」の並べ方に使う
 *   density   密度(重さ)   friction  摩擦
 *   geo(q)    見た目の形。q は 'lo'(操作中の軽い形) か 'hi'(画像にするときの細かい形)
 *   cols()    当たり判定(Rapierのコライダー記述の配列)
 * ctx: { THREE, RAPIER, mergeGeometries, util }  (util は kinds/screw.js などを参照)
 * 長さの単位は cm。形の中心を原点に置いてください。
 */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'clip',
  make: function (ctx) {
    var THREE = ctx.THREE, RAPIER = ctx.RAPIER, mergeGeometries = ctx.mergeGeometries;
    var WIRE_R = 0.05;
    function curvePoints() {
      var pts = [];
      var line = function (a, b, n) { for (var i = 0; i < n; i++) { var t = i / n; pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); } };
      var arc = function (cx, cz, r, a0, a1, n) { for (var i = 0; i < n; i++) { var a = a0 + ((a1 - a0) * i) / n; pts.push([cx + r * Math.cos(a), cz + r * Math.sin(a)]); } };
      var P = Math.PI;
      line([-0.6, -0.45], [1.15, -0.45], 14);
      arc(1.15, 0, 0.45, -P / 2, P / 2, 14);
      line([1.15, 0.45], [-1.3, 0.45], 20);
      arc(-1.3, 0.15, 0.3, P / 2, (3 * P) / 2, 12);
      line([-1.3, -0.15], [0.45, -0.15], 14);
      arc(0.45, 0, 0.15, -P / 2, P / 2, 8);
      line([0.45, 0.15], [-0.5, 0.15], 8);
      pts.push([-0.5, 0.15]);
      var total = 0, i;
      for (i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      var s = 0;
      var out = [new THREE.Vector3(pts[0][0], 0, pts[0][1])];
      for (i = 1; i < pts.length; i++) {
        s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        out.push(new THREE.Vector3(pts[i][0], 0.14 * (s / total), pts[i][1])); // 先端へ緩やかに持ち上げる
      }
      var c = new THREE.Vector3();
      new THREE.Box3().setFromPoints(out).getCenter(c);
      out.forEach(function (v) { v.sub(c); });
      return out;
    }
    var clipPts = curvePoints();
    var hullVerts = (function () {
      var v = [];
      for (var i = 0; i < clipPts.length; i += 4) { var p = clipPts[i]; v.push(p.x, p.y + 0.09, p.z, p.x, p.y - 0.09, p.z); }
      return new Float32Array(v);
    })();
    function tubeClip(seg, rad, capW, capH) {
      var curve = new THREE.CatmullRomCurve3(clipPts, false, 'centripetal');
      var tube = new THREE.TubeGeometry(curve, seg, WIRE_R, rad, false);
      var last = clipPts[clipPts.length - 1];
      var c1 = new THREE.SphereGeometry(WIRE_R, capW, capH).translate(clipPts[0].x, clipPts[0].y, clipPts[0].z);
      var c2 = new THREE.SphereGeometry(WIRE_R, capW, capH).translate(last.x, last.y, last.z);
      return mergeGeometries([tube, c1, c2].map(function (x) { x.deleteAttribute('uv'); return x; }));
    }
    return {
      name: 'ゼムクリップ', rad: 1.75, density: 3, friction: 0.8,
      geo: function (q) { var hi = q === 'hi'; return tubeClip(hi ? 200 : 56, hi ? 8 : 4, hi ? 12 : 4, hi ? 8 : 3); },
      cols: function () { return [RAPIER.ColliderDesc.convexHull(hullVerts)]; },
    };
  },
});

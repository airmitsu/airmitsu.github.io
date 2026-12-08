/* 投入物: ネジ(丸頭)。形づくりは ctx.util.makeBolt / boltCols を使っています */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'screw',
  make: function (ctx) {
    var u = ctx.util;
    return {
      name: 'ネジ', rad: 1.25, density: 6, friction: 0.55,
      geo: function (q) { return u.makeBolt(2.0, 0.17, 0.36, 0.22, false, 0.11, q === 'hi'); },
      cols: function () { return u.boltCols(2.0, 0.17, 0.36, 0.22); },
    };
  },
});

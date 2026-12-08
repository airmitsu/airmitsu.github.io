/* 投入物: ボルト(六角頭) */
(window.ClipFall = window.ClipFall || { kinds: [] }).kinds.push({
  id: 'bolt',
  make: function (ctx) {
    var u = ctx.util;
    return {
      name: 'ボルト', rad: 1.85, density: 6, friction: 0.55,
      geo: function (q) { return u.makeBolt(3.0, 0.28, 0.58, 0.4, true, 0.16, q === 'hi'); },
      cols: function () { return u.boltCols(3.0, 0.28, 0.58, 0.4); },
    };
  },
});

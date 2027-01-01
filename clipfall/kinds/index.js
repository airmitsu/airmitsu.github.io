/* 投入物の一覧。新しい種類を足すときは、kinds/ にファイルを置いて、ここに名前を1つ足すだけです。
 * (HTMLは書き換えません。並び順がメニューの順番になります) */
(function () {
  var files = ['clip', 'screw', 'bolt', 'daikon', 'pencil', 'shook', 'button', 'meishiban', 'kofun', 'mamedenkyu', 'crab', 'sheep', 'genki', 'salmon', 'dice', 'daruma', 'randoseru', 'nekoguruma'];
  for (var i = 0; i < files.length; i++) document.write('<script src="kinds/' + files[i] + '.js"><\/script>');
})();

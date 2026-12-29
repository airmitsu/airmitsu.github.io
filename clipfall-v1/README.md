> これは2026-12-29時点の版のバックアップ(旧版)です。新しい版は `../clipfall/`。自動保存の保存先だけ新版と分けてあります(DB名 pcsim_v1)。保存したJSONは、新旧どちらでも読み込めます。

# クリップフォール(ゼムクリップ山積みシミュレータ)

DXFで描いた枠に、ゼムクリップ・ネジ・ボルトなどを投げ込んで山積みにし、枠を持ち上げて、透過PNGで保存するブラウザアプリです。

- 開く: `index.html` をブラウザで開く(GitHub Pagesなら `…/clipfall/`)
- 作図: 上のタブ「作図」でDXFを描く → 「シミュレーションへ送る」
- 作業の途中保存: 自動保存(ブラウザ内) と、右上の「💾 保存 / 📂 読込」(ファイル)

## 構成

```
clipfall/
├ index.html       画面(ほぼ固定。物体を足してもここは触らない)
├ app.js           本体(three.js と 物理エンジン Rapier を含む。_src から作る)
├ cad.js / cad.html  作図アプリ(cad.js は cad.html から作る)
├ kinds/           投入物。1種類=1ファイル
│  ├ index.js      一覧(ここに名前を足す)
│  ├ clip.js  screw.js  bolt.js
└ _src/            app.js を作るためのソース
```

## 投入物を足す

1. `kinds/clip.js` をコピーして、`kinds/nut.js` のような名前にする
2. 中の `id` / `name` / 形(`geo`) / 当たり判定(`cols`) を書き換える
3. `kinds/index.js` の `files` に `'nut'` を1つ足す

画面のメニューに、自動で出ます。`index.html` は書き換えません。

## app.js を作り直す(本体を直したいとき)

`_src/` で `npm install` のあと `bash make.sh` を実行します。投入物だけ足すなら不要です。

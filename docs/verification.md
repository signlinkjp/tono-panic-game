# 検証記録 — NIN×2 v0.5.0（通信対戦＋PRO）

検証環境: Linux コンテナ / Playwright Chromium（iPhone 390×844・タッチ・ja-JP）
通信先: 本番 Supabase Realtime `siivncidktbuyqwsjeqd`（SHOOTOUT 4 と同一プロジェクト、トピックは `nin2-*`）
**iPhone実機のSafari／TestFlight実機での確認は未実施**（下記「実機で見る項目」）。iOSのアーカイブと署名は GitHub Actions の TestFlight ワークフローで確認。

## v0.5.1 の検証結果（2026-12-02・通信ラグ対策）

| 種別 | コマンド | 結果 |
|---|---|---|
| ラグ計算の単体 | `node tests/lag.mjs` | **PASS** 猶予サイズ／猶予判定／ゲスト予測／補正／ack／RTT平滑 |
| ポリシー単体 | `node tests/online-policy.mjs` | **PASS** 240通り＋ID/コード/名簿/入力/ペア検証 |
| 12言語の文言 | `node tests/i18n-coverage.mjs` | **PASS** 12言語 × 49キー |
| Web E2E | `python3 tools/test_web.py` | **ALL CHECKS PASSED**（v0.4.x回帰を含む） |
| 通信E2E | `python3 tools/test_online.py` | **ALL ONLINE CHECKS PASSED** |

- **ゲストの即時反応**：通信なしの1ページで `startRemote` のゲスト席を作り、スナップショットが一切来ない状態で `netLocal(hold:true)` → 0.12秒で位置が進むことを確認。古い `acks` のスナップショットでは新しい押下が巻き戻らないこと、`acks` が追いついたスナップショットではホスト値が勝つこと、0.25以上のズレは補正されることを確認。実QR対戦でも、ゲストの押下直後に `held=true`、60ms以内に自分の位置が動くことを確認。
- **目を開けた瞬間の猶予**：ホストページでゲスト（idx=1）を押下状態にして `forceAlert()` → 即逮捕されず `wakeGraceUntil` が約260ms先。猶予内の `hold:false` で `caught=0`・`hidden=true`、猶予切れで `caught=1`。ホスト自身（idx=0）と同一端末4人プレイは即逮捕のまま。実QR対戦でも、ゲストが目を開けた直後に離して両者 `caught=0`、ホストは往復 **117ms → 猶予260ms** を実測。

### 殿様4ポーズのヒゲ（v0.5.1）

- アイコン `assets/img/icon-1024.png` の黒いカイゼル風口ヒゲ＋小さなアゴヒゲに合わせ、`lord-sleep` / `lord-stir` / `lord-wake` / `lord-laugh` を `images --edit` で編集。
- 生成画はチェッカー背景付きの不透明RGBだったため、元画像の下顔（鼻下〜アゴ）だけを楕円マスクで合成し、元の α チャンネルはバイト単位で維持（4枚とも α 差分 0、サイズ・内容 bbox も不変）。
- ゲーム内（夜のお城・寝ている／むくり／起きた／笑い）で実画面を確認し、口元・ポーズ・表情が崩れていないこと、透過が保たれていることを目視確認した。

### App Store 提出（Build 107, 2026-12-02）

- タイトル画面の英語バッジ（Beginner / Intermediate / Advanced）が単語の途中で折り返されていたため、`.stage-card__diff` を nowrap に修正。`python3 tools/test_web.py` は ALL CHECKS PASSED。
- リポジトリ直下に `privacy.html`（日英）を追加。GitHub Pages で 200 を確認し、App Store のプライバシーURLに使用。
- この2点を含む **Build 107** を TestFlight へアップロード（run `46899207653`、`UPLOAD SUCCEEDED`）。ASC で `VALID` を確認し、バージョン 1.0 に紐づけて審査提出（2026-12-02 23:23 JST, `WAITING_FOR_REVIEW`）。IAP `NIN×2 PRO` も同時提出。

### TestFlight Build 106（2026-12-02）

- ワークフロー `ios-testflight.yml` run #6（`signing=manual`, `upload=yes`）→ IPA 書き出し・`UPLOAD SUCCEEDED with no errors`（警告は将来のSDK必須化のみ）。
- ASC API：Build **106** が `processingState=VALID`、`internalBuildState=IN_BETA_TESTING`、`autoNotifyEnabled=true`。内部グループ「NIN×2 内部」（`hasAccessToAllBuilds=true`）に所属。
- IPA 実測：`CFBundleVersion=106` / `1.0.0` / `jp.signlink.nin2`。`public/js/net/lag.js`・`public/js/game.js`・`public/js/online.js`・`public/assets/img/lord-{sleep,stir,wake,laugh}.webp` の MD5 がリポジトリと一致。
- 公開URL（GitHub Pages）：`index.html`・`js/net/lag.js`・`js/online.js`・`js/game.js`・殿様webp の配信ハッシュがローカルと一致（build `e96f8d9`, Pages build=built）。

## v0.5.0 の検証結果

| 種別 | コマンド | 結果 |
|---|---|---|
| ポリシー単体 | `node tests/online-policy.mjs` | **PASS** 240通り＋ID/コード/名簿/入力/ペア検証 |
| 12言語の文言 | `node tests/i18n-coverage.mjs` | **PASS** 12言語 × 49キー（オンライン30＋PRO19） |
| Web E2E | `python3 tools/test_web.py` | **ALL CHECKS PASSED**（下記） |
| 通信E2E | `python3 tools/test_online.py` | **ALL ONLINE CHECKS PASSED**（下記） |

### FREE / PRO の境界（test_web.py が自動確認）

- Web（StoreKitなし）: 夜のステージは「🔒 PRO」表示、押すとPRO案内。購入・復元ボタンは出ず「iOSアプリ版で購入」を表示。クイック／ルームはPRO案内で止まる。QR招待は無料で作成でき、QR画像と `?nin2qr=` リンクが出る。朝のステージはそのまま遊べる。
- iOS相当（StoreKitスタブ・未購入）: PRO案内に ¥300（StoreKitの表示価格）・購入・復元。購入すると即座に「PRO ✓」となり、夜のステージが選択できて試合が始まる。
- 既存の v0.4.x 回帰: 3ステージ×1〜4人＝12通り、ドック、経路と監視役の非重なり、予兆、12言語、音声、横向き、特大文字がすべてPASS。
- 点線ガイド（`#routeGuides`）は `display:none` のまま。

### 通信E2E（test_online.py、本番Realtimeに複数ページで接続）

| 項目 | 確認内容 | 結果 |
|---|---|---|
| QR対戦（FREE・2人） | 招待リンク→参加→全員準備→開始。ホストの移動がゲスト側の位置に追従（差 < 0.12）。ゲストが巻物を取得→持ち帰り→両者とも得点1。ホストの終了が両者の結果画面に反映 | ✅ |
| クイック対戦（PRO） | 同じステージの2クライアントが presence＋lobby ping でペアリング。ホスト役が開始、ゲスト idx=1 で入場 | ✅ |
| ルーム（PRO・3人） | 6文字コードで2ゲストが入室、名簿3人、全員準備で開始。3人ともプレイヤー3人・idx 0/1/2・自分のパッドのみ表示 | ✅ |
| 切断 | 試合中にゲスト退出→ホストはタイトルへ戻り、通信メニューに「相手が退出しました。」 | ✅ |

ホストは0.16秒ごとに検証済みスナップショットを配信。ゲストは入力（hold/tap）だけを送り、スナップショット間を補間。入力はシーケンス番号で重複・巻き戻しを拒否し、他人の idx は操作不可。

## iOS ビルド（TestFlight）

- GitHub Actions `ios-testflight.yml`（signing=manual, upload=yes）で **Build 105** をアップロードし、TestFlight で **VALID** を確認（2026-12-02）。
- IPA の中身を実測：`Payload/App.app/App` に `NIN2Pro` / `NIN2BridgeViewController` / `jp.signlink.nin2.pro` のシンボル、`public/js/pro.js`・`online.js`・`net/*`、v0.5.0 の `index.html` を確認。`AppIcon60x60@2x.png` を CgBI 展開して新アイコン（黒余白なし）を目視確認。
- 最初のビルド104はプラグインがブリッジ未登録だったため、`NIN2BridgeViewController` を追加して105で再ビルド。

## アイコン

届いた `679C567F-…jpg`（1254×1254）から四隅の黒余白と金色の角丸枠が残らないよう、各辺84pxをトリミング（1086×1086）して 1024×1024・RGB非透過に整えた。
`AppIcon-512@2x.png`（iPad/iPhone 1024）と Web の `icon-1024 / 512 / 192 / 180` に同じ画像を書き出し、四隅の画素が金色の絵柄（黒ではない）であることを確認。

## 実機で見る項目（未実施）

1. iOSアプリ（TestFlight）でタイトル→PRO→¥300購入→夜のステージ解放→再起動後も解放→「購入を復元」。
2. iPhone 2台（アプリ⇔Safari Web）でQR対戦、3〜4台でルーム対戦。切断（アプリを閉じる）と12秒タイムアウト。
3. 12言語の新規文言の折返し（特大文字）と、通信中にアプリを背面へ回したときの挙動。

---

# 検証記録 — TONO PANIC!! v0.4.0

検証環境: Linux コンテナ / Playwright Chromium 142 相当
端末相当: iPhone 390×844（縦）／844×390（横）、タッチ有効・日本語ロケール・deviceScaleFactor 2
**iPhone実機のSafariでの確認は未実施**（下記「実機未検証」参照）。

## v0.4.0 の変更点（新ビジュアル／UIの融合）

トモアキさんから届いた `TONO-PANIC-v0.2.0-source`（`work/tono-ui-ref/`）の**絵とUIの言葉づかい**を土台に、
v0.3.0 の**ゲーム設計・3ステージ・縦画面・演出・音・VOICEVOX・12言語**をそのまま載せ替えました。ルールと数値は変更していません。

1. **配色と画面の言葉**：生成りの和紙（`#f9efd8`）＋紺のインク線（`#202d3a`）＋朱のボタン（`#d64231`）＋金箔（`#f8bd42`）。
   太い丸角カード、紺の2〜3px枠、下に落ちる硬い影、切り欠きのステージ札——参考画面の組み方をそのまま縦画面に翻訳。
2. **タイトル**：参考画面のキービジュアル（`title-art.webp`）をポスター枠に。左上にステージ札（選択中のステージ名）、
   下にステージカード3枚・人数・時間・朱の開始ボタン。下部に参考画面の**宝物帳**（10種・名前・得点）と自己最高記録。
3. **忍者**：参考ソースの4色×16ポーズ（`idle / sneak / sneak2 / carry / carry2 / escape / escape2 / brake / cling / fusuma / pillar / tatami / smoke / panic / win / win2`）に差し替え。
   - 歩行・持ち帰りは**2コマ交互**（190ms）、指を離した瞬間は `brake`、奥で止まれば `idle`。
   - 見つかった瞬間は `panic`、持ち帰った瞬間は `win / win2`、2回バレて脱落は `smoke`。
   - 「隠れた！」は進んだ位置で **ふすま（0〜0.33）／柱（0.33〜0.66）／畳（0.66〜1）** を選び、4Pの外周レーンだけ天井の `cling` で変化をつけています。
   - 右レーンの忍者は左向き、左レーンは右向き（`--face`）で、部屋の内側＝棚の方を向きます。
4. **宝物**：参考ソースの9種（小判・団子・巻物・壺・勾玉・扇・招き猫・宝冠・龍）に差し替え。手裏剣は既存の同画風アートを継続。
5. **アイコン**：参考ソースの紋章（怒る殿様と忍び）を1024/512/192/180に書き出して差し替え。`theme-color` も生成りに。
6. **維持したもの（v0.3.0の設計）**：縦画面固定フレームと下部ドック（1P大ボタン＋上部の小さな相手枠／2〜3人は1列／4人は2×2）、
   朝・昼・夜の3ステージ、監視キャラを大きめに出すこと、左右の脇を回り込むルート、💤→❗→👀💢の予兆と1.2〜8.0秒のランダム、
   オープニング＋隠れ忍者、YujiBokuの筆書体と文字サイズ3段階（19/22/26px）、VOICEVOX 32本とiOS Safariの音切れ対策、12言語。

## ステージ仕様（v0.3.0から変更なし）

| ステージ | 監視キャラ | 予兆 | 判定後 | 脱落 | 目標 | 時間 |
|---|---|---|---|---|---|---|
| 🌅 朝一特訓 道場 | くノ一（背中→横目→指差し） | 650〜750ms | 900〜1300ms | なし（スタートへ） | 巻物を往復＝クリア | 90秒 |
| ☀️ お昼のお寺 | お坊さん（背中→横目→指差し） | 550〜700ms | 800〜1200ms | なし（スタートへ） | 🍡を運ぶ＝1個 | 60/90/120秒 |
| 🌙 夜のお城 | 殿様（寝→むくり→起き上がり） | 450〜600ms | 900〜1500ms | 2回で煙 | 宝10種を持ち帰る | 90秒 |

## レイアウト仕様（縦画面固定）

- プレイ領域は常に縦画面のフレーム（`#app`）。幅は `min(100vw, 100dvh × 9/16)`。
- 操作ボタンはすべて画面下部のドック。1人プレイは「得点パネル＋大きな1ボタン」、2〜3人は下部1列、4人は下部2×2。
- 文字サイズ特大（root 26px）でも横スクロール・HUDのはみ出しなし（4人・2×2・お寺120秒で実測）。
  特大ではヘッダーの小さなロゴを畳み、すぐ下の大きなロゴに名前を任せます。
- 横位置（844×390）でも縦フレーム＋下部ドック。フレーム幅が300px未満ではステージ名・警戒ドットを畳み、宝物の得点札も縮みます。
- 状態バッジは忍者より上のレイヤー（z 9）に描画し、4人で棚前に並んでも隠れません。目標地点ではプレイヤー札を消して視認性を優先します。

## 自動テスト（Chromium）

実行: `LD_LIBRARY_PATH=/workspace/.runtime/libs python3 tools/test_web.py` → **ALL CHECKS PASSED**（スクショは `downloads/tono-panic-v4-shots/`）

| 項目 | 結果 |
|---|---|
| オープニング表示・スキップ→タイトル | ✅ |
| タイトルに3ステージ（朝/昼/夜・初級/中級/上級）、選択は1つだけ | ✅ |
| お寺は60/90/120秒を表示、夜は時間選択を隠す | ✅ |
| **v0.4.0** 生成り背景 `rgb(249,239,216)`・紺のステージ枠 `rgb(32,45,58)`・ポスター画像の読み込み | ✅ |
| **v0.4.0** 宝物帳10種（名前・得点・画像がすべて読み込み済み） | ✅ |
| 遊び方: 全12言語で6項目、💤/❗/👀💢 の説明が入っている | ✅ |
| 設定: 文字サイズ3段階（19/22/26px）・12言語切替 | ✅ |
| 3ステージ×1〜4人＝12通りで、**忍者の描画領域が監視キャラの描画領域と重ならない**（p=0〜1を21点で走査、中心点も確認） | ✅ 12/12 |
| 監視キャラの大きさ（ステージ高比）: 道場0.297／お寺0.258／夜0.228 | ✅ |
| 1Pのレーンが中央でない（0.762〜0.831） | ✅ |
| 予兆: ❗バッジ・警告枠・残りリング・予兆時間450〜750ms | ✅ |
| 予兆中に押していた忍者→👀💢で発見、止まっていた忍者→「隠れた！」 | ✅ |
| **v0.4.0** 歩行が `sneak`/`sneak2` の2コマで切り替わる／離した直後は `brake` | ✅ |
| **v0.4.0** 隠れポーズが位置で `fusuma`→`pillar`→`tatami` と変わる | ✅ |
| **v0.4.0** 持ち帰りで `win`、2回バレで `smoke` ポーズ | ✅ |
| 起床間隔: 300サンプルで1201〜8000ms（1.2〜8.0秒）・実測でも8秒以内 | ✅ |
| 朝: 巻物を取って持ち帰る＝クリア+1／バレても脱落せずスタートへ | ✅ |
| 昼: 60秒選択・🍡+1／バレても脱落せずスタートへ | ✅ |
| 夜: 手裏剣400pt持ち帰り／2回で煙（`puff--smoke`）脱落 | ✅ |
| 結果画面（ステージ名・得点・宝物・生存/脱落・勝者の忍者） | ✅ |
| ステージ別ハイスコアの保存（クリア後にタイトルへ戻ると表示） | ✅ |
| 2人・4人レイアウト（4人2×2・重なりなし）、横位置でも縦フレーム | ✅ |
| 特大文字の4人対戦で横スクロールなし・経路の非重なり | ✅ |
| 音声: `AudioContext=running`、くノ一/お坊さん/殿様のクリップがデコード（0.55〜1.20秒） | ✅ |
| JSエラー・コンソールエラー | 0 |

**テスト自体の修正**：v0.3.0 まで経路の重なり判定は `.ninja img`（最初の img＝持ち物スロット）を測っており、
持ち物が空のときは 0×0 の矩形を見ていました。v0.4.0 でスプライトに `.ninja__sprite` を付け、**実際に描かれている忍者**で判定するよう直しています。

スクリーンショット（`downloads/tono-panic-v4-shots/`）:
`01-opening` `02-title-noon` `03-title-morning` `04-howto` `05-settings` `06-dojo-1p-aim` `06-dojo-4p-aim`
`06-night-1p-aim` `06-night-4p-aim` `07-telegraph` `08-alert-caught` `09-alert-hidden` `10-dojo-clear`
`11-temple-caught` `12-night-eliminated` `13-result` `14-landscape` `15-title-xxl` `16-temple-4p-xxl`

## 公開確認（GitHub Pages）

- 2026-12-02 11:55 JST、`main` へ push（`5c0396f`）後、`https://signlinkjp.github.io/tono-panic-game/` が **HTTP 200**。
- ライブのHTMLに `class="ver">v0.4.0` が入り、`css/style.css` `js/game.js` `js/data.js` `js/i18n.js`
  `assets/img/title-art.webp` `assets/img/bg-hall-opening.webp` `assets/img/ninja-black-tatami.webp`
  `assets/img/ninja-red-win2.webp` `assets/img/treasure-dragon.webp` `assets/img/icon-192.png` `manifest.webmanifest` がすべて **200**。
- ブラウザ（Chrome）でライブを開き、オープニング→タイトル（宝物帳10種）→「この設定ではじめる」→道場のプレイ画面（残り時間が減り、💤/👀💢のバッジが切り替わり、忍者の隠れポーズが出る）までを確認。
- ライブのスクリーンショット: `downloads/tono-panic-v4-shots/17-live-title.png` `18-live-game.png`

## 検証環境についての注記（サンドボックス側の制約）

- Chromium は `LD_LIBRARY_PATH=/workspace/.runtime/libs`（NSS/NSPR ほか）を渡して起動しています。
- ソフトウェア描画のためフレームレートは低めです。テストは `TONO.setP()` で位置を直接動かして経路を検証し、移動・持ち帰りは実際の長押しでも確認しています。
- WebKit（WPE）はこのコンテナのソフトウェア描画で描画プロセスが落ちるため、自動検証は Chromium のみです。

## 未検証（実機未検証）

- iPhone 実機 Safari での表示（セーフエリア・文字サイズ特大）・音声（サイレントスイッチ・Bluetooth）
- 実際の指でのマルチタッチ（ボタン保持＋宝タップの2本指操作）
- 端末のスリープ／着信からの音声復帰
- 新スプライト（横向きの2コマ走り・隠れポーズ）の実機での見え方と、忍者が「上へ進む」動きとの相性
- 実機での「予兆0.45〜0.75秒」の体感バランス（道場が易しすぎ／夜が厳しすぎる場合は `js/data.js` の `stir` 範囲で調整）

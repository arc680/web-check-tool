# web-check-tool

複数ブラウザ（Chromium / Firefox / WebKit）でWebページの動作確認をしながら、
スクリーンショットと操作動画を記録するための補助ツールです。

各ブラウザは独立したウィンドウ・使い捨てプロファイルで起動し、それぞれ自由に手動操作できます
（操作の同期・複製は行いません）。プロファイル（Cookie・ログイン状態等）はディスクに保存されず、
ウィンドウを閉じると破棄されます。録画ボタン（Alt+R）で録画をON/OFFする際はページが裏側で
新しいコンテキストに切り替わりますが、その直前のCookie・ログイン状態等はメモリ上でのみ
引き継がれるため、録画を始めても再ログインは不要です（`npm start` をやり直した場合や、
ウィンドウを閉じた場合は通常どおり破棄されます）。

## セットアップ

```bash
npm install
npx playwright install chromium firefox webkit   # 初回のみ、ブラウザ本体を取得
```

## 使い方

```bash
npm start -- --url https://example.com --browsers chromium,firefox,webkit
```

または短縮形:

```bash
npm start -- -u https://example.com -b chromium,firefox
```

デバイス種別（UAで表示を切り替えているサイトの確認用）を指定する場合:

```bash
npm start -- -u https://example.com -b chromium -d desktop,iphone,android
```

| オプション | 説明 | デフォルト |
|---|---|---|
| `-u, --url` | 開始URL（必須） | - |
| `-b, --browsers` | カンマ区切りのブラウザ種別 (`chromium`,`firefox`,`webkit`) | `chromium` |
| `-d, --devices` | カンマ区切りのデバイス種別（`devices.config.json` に定義したキー） | `desktop` |
| `--device-config` | デバイス種別の設定ファイルパス | `devices.config.json` |
| `-o, --out` | 出力先ディレクトリ | `output` |
| `--headless` | 自動テスト用。ウィンドウを表示せずに実行する | `false` |
| `--auto-close-ms` | 自動テスト用。指定ミリ秒後にウィンドウを閉じたものとして終了する | - |

指定したブラウザ種別×デバイス種別の全組み合わせぶんウィンドウが立ち上がります
（例: `-b chromium,firefox -d desktop,iphone` なら4ウィンドウ）。

### デバイス種別の設定ファイル (`devices.config.json`)

サイトの多くはUser-Agentの内容でPC/スマートフォン/タブレット向けの表示を切り替えているため、
このツールでは各デバイスのUser-Agent・ビューポートサイズ等をコンテキスト生成時に反映することで
実機に近い表示を確認できます。設定はリポジトリ直下の `devices.config.json` で管理します。

```json
{
  "desktop": {
    "label": "Desktop",
    "userAgent": null,
    "viewport": { "width": 1280, "height": 800 },
    "deviceScaleFactor": 1,
    "isMobile": false,
    "hasTouch": false
  },
  "iphone": {
    "label": "iPhone (Safari)",
    "userAgent": "Mozilla/5.0 (iPhone; ...) ... Safari/604.1",
    "viewport": { "width": 393, "height": 852 },
    "deviceScaleFactor": 3,
    "isMobile": true,
    "hasTouch": true
  }
}
```

| フィールド | 説明 |
|---|---|
| `label` | 省略可。ログ等での表示名（省略時はキー名を使用） |
| `userAgent` | 送信するUser-Agent文字列。`null` の場合、起動したブラウザエンジンのデフォルトUAをそのまま使う |
| `viewport` | `{ "width": number, "height": number }` |
| `deviceScaleFactor` | デバイスピクセル比 |
| `isMobile` | モバイル向けのビューポート挙動（`meta viewport` の解釈等）を有効にするか |
| `hasTouch` | タッチイベントを有効にするか |

キーを自由に追加・編集して、確認したい端末（例: 特定のAndroid機種、Android タブレット等）を
増やせます。`isMobile`・`hasTouch` はFirefoxでは対応していないため、Firefoxで起動した場合は
自動的に無視されます（`viewport`・`userAgent`・`deviceScaleFactor` は反映されます）。

デフォルトの設定ファイルとは別のファイルを使いたい場合は `--device-config <path>` で指定できます。

実行すると指定したブラウザの数だけウィンドウが立ち上がります。各ウィンドウ右下の
操作パネルはデフォルトで非表示になっており、Alt+H で呼び出すと以下の操作が可能です。

- **📸 撮影ボタン / Alt+S**: そのブラウザの現在のページをスクリーンショットで保存します
  （メモ欄に入力した内容は `manifest.jsonl` に記録されます）。撮影の瞬間だけ操作パネルを
  自動的に隠すため、スクリーンショットにパネルは写り込みません。
  - **Alt+S / ボタンクリック**: 現在ブラウザに表示されている範囲（ビューポート）のみを
    スクリーンショットとして保存します。
  - **Alt+Shift+S / Shift+ボタンクリック**: ページ全体（スクロールしないと見えない部分も含む）
    をフルページスクリーンショットとして保存します。
  - `manifest.jsonl` の `type: "screenshot"` エントリには、どちらのモードで撮影したかが
    `mode`（`"full-page"` または `"viewport"`）として記録されます。
- **🔴 録画開始 / ⏹ 録画終了ボタン / Alt+R**: 動画記録の開始・終了を手動で切り替えます。
  録画は自動では始まりません。Playwrightの制約上、既存ページを維持したまま録画のみを
  後から開始・停止する方法が無いため、切り替えるたびに同じURLで新しいページに
  読み込み直されます（フォーム入力中の内容やスクロール位置は失われます）。
  録画1回分は `video/clip-001.webm` のように連番で保存され、`manifest.jsonl` にも
  記録されます。
- **🔍 要素選択ボタン / Alt+I**: ページ上の要素を確認する読み取り専用インスペクタです。押すとカーソルが
  十字（crosshair）になり、要素にカーソルを合わせると破線の枠がプレビュー表示されます。要素をクリックすると
  その要素が確定し、実線の枠でハイライトされるとともに、画面左上の情報パネルにタグ名・属性（一覧）・
  テキスト内容（先頭200文字）が表示されます（選択後は自動的に選択モードを終了します）。選択中にリンクや
  ボタンをクリックしてもページ遷移・送信は発生しません。ブラウザ純正のDevTools（F12）と異なり、この枠線・
  情報パネルは通常のページ内容と同じくPlaywrightの描画対象に含まれるため、**Alt+Sのスクリーンショットや
  録画動画にもそのまま写り込みます**。情報パネル右上の「✕」で消せます。選択内容は `manifest.jsonl` にも
  `type: "inspect"` として記録されます。
- **📄 head確認ボタン / Alt+D**: `<title>` / `<meta>` / `<link>` / `<base>` など、ページの見た目には
  現れない `<head>` 内のタグをまとめて確認します（🔍要素選択はクリックで選ぶ都合上、画面に描画されない
  これらのタグは対象にできないため）。押すと画面左上の情報パネルに各タグと属性・（`<title>`のみ）
  テキスト内容の一覧が表示されます。もう一度押す（またはAlt+Dを再度押す）と閉じます。🔍要素選択と同じ
  情報パネルを共有するため、これもAlt+Sのスクリーンショットや動画に写り込み、`manifest.jsonl` には
  `type: "head"` として記録されます。
- **🙈 隠すボタン / Alt+H**: 操作パネルの表示・非表示を切り替えます（起動直後・録画切り替え後の
  ページ読み込み直後は常に非表示です）。非表示中は代替アイコン等も一切表示されないため、動画に
  パネルが写り込むことはありません。非表示中も Alt+S・Alt+Shift+S・Alt+R・Alt+I・Alt+D は利用可能です。
- ウィンドウを閉じると、そのブラウザのセッションが終了します（録画中だった場合はその時点の
  動画も確定・保存されます）

## 出力構成

```
output/
  chromium/desktop/2026-08-04T21-00-00-000/
    screenshots/
      shot-001.png
      shot-002.png
    video/
      clip-001.webm
      clip-002.webm
    manifest.jsonl   # 各スクリーンショット・録画クリップ・要素選択・head確認のメモ・URL・時刻
  chromium/iphone/2026-08-04T21-00-00-010/
    ...
  firefox/desktop/2026-08-04T21-00-05-000/
    ...
```

ブラウザ・デバイス種別・セッションごとにディレクトリが分かれるため、複数回・複数ブラウザ・
複数デバイス種別で実施しても結果が混ざりません。プロファイルはディスクに保存しないため、
`output` には撮影結果（画像・動画）のみが残ります。

ディレクトリ名のタイムスタンプは実行環境のローカル時刻（OSのタイムゾーン設定）を使用します。

## 動作確認（CI・リモートエージェント向け）

このツールは実際にブラウザウィンドウを表示して手動操作する前提のため、画面のないリモート環境
では「見た目の目視確認」はできません。ただし以下は画面がなくても実行できます。

```bash
npm run typecheck    # TS の型チェック
npm run smoke-test    # ヘッドレスで起動→3秒後に自動終了するまでを検証
```

`smoke-test` は `--headless --auto-close-ms 3000` を付けて実行するもので、起動・セッション
ディレクトリ作成・正常終了（exit code 0）までを確認できます。手動操作（撮影・録画ボタン等）の
実際の見た目確認は含まれないため、UIに関わる変更をした場合は手元の画面がある環境で
`npm start` を使って目視確認してください。

## 補足・制約

- Playwrightの `webkit` はWebKitエンジンそのものですが、macOS以外（Windows/Linux）で実行した場合、
  実際のSafariとは細部の挙動・フォントレンダリングが異なることがあります。Safari固有の確認が
  必要な場合は実機のSafariも別途確認することを推奨します。
- プロファイル（Cookie・ログイン状態等）はブラウザを閉じる、または `npm start` を実行し直すと
  破棄されるため、その都度ログインし直す必要があります。録画ボタン（Alt+R）による
  ON/OFF切替の際に限り、直前のセッションをメモリ上で引き継ぐため再ログインは不要です。
  実行をまたいでログイン状態を保持したい場合は `capture.ts` の `browser.newContext(...)` を
  `browser.launchPersistentContext(...)` に変更し、固定の `profileDir` を指定してください。
- Playwrightの通常のテストコード（`*.spec.ts`）とは別物です。既存のPlaywrightテストで
  カバーできない「目視・手動確認」を補うためのツールという位置づけです。

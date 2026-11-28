<p align="center"><img src="assets/icon/icon-512.png" alt="" width="128" height="128"></p>

# Humaicraft A11y Inspector

Chromeで現在表示しているページのアクセシビリティ自動検査とHTML品質の手動確認を支援する、Manifest V3のSide Panel拡張です。自動検査だけでWCAG準拠を保証するものではありません。

## 主な機能

- axe-core（WCAG 2.0/2.1/2.2 A・AA、Best Practices）の指摘候補と合格ルール数
- 見出し、ランドマーク、画像、リンク、フォーム、操作要素、sectionの独自検査
- CSSの検査: フォーカス表示を消して代わりの表示もないルール（2.4.7）、`prefers-reduced-motion`に対応していないアニメーション（2.3.3）
- 見出しアウトラインとランドマーク一覧
- 検査対象へのスクロール・ハイライト
- W3C Nu HTML Checkerへのサニタイズ済みDOM送信と日本語補足
- 現在DOM／配信HTMLの個別検査、送信プレビュー、対象・種別・テキスト絞り込み
- URL別の手動チェックリスト、設定保存、JSON/CSV出力（CSVはExcel向けBOM付きで、W3C結果も含む）
- 手動確認アシスタント（メディア、動き、ダイアログ、ドラッグ、横スクロール、文字間隔、フォーカス記録）
- 重大度・カテゴリ・テキストの絞り込み
- axe-coreと同じ観点の独自ルール指摘は、同じ要素をaxe-coreが指摘済みなら重複表示しない
- タブはWAI-ARIAのタブパターンに準拠（矢印・Home・Endキーで切り替え）

## 技術スタックと必要環境

TypeScript、Vite、Vanilla TypeScript/CSS、axe-core、Vitest、Playwright、ESLint、Prettier、pnpm。Node.js 24以上を推奨します。

## インストール・開発・ビルド

```sh
pnpm install
pnpm dev
pnpm build
pnpm check
```

Chromeへ読み込む手順:

1. `pnpm install`
2. `pnpm build`
3. `chrome://extensions` を開く
4. デベロッパーモードを有効化
5. 「パッケージ化されていない拡張機能を読み込む」
6. `dist`ディレクトリを選択

Arcでは`chrome.sidePanel` APIが提供されないため、拡張機能アイコンからランチャーを開き、対象ページを記憶した専用の検査タブを起動します。Chromeでは従来どおりSide Panelとして開きます。

Arcでは通常版ではなくArc専用成果物を使用してください。

```sh
pnpm build:arc
```

`arc://extensions`の「パッケージ化されていない拡張機能を読み込む」で`dist-arc`を選択します。対象ページで拡張機能アイコンを押し、「検査画面を開く」を選択してください。Chrome版の`dist`をArcへ読み込むと正しく動作しません。

## アイコン

デザインの原本は`assets/icon/icon.svg`（48px以上）と`assets/icon/icon-small.svg`（16px用の簡略版）です。拡張機能用のPNGは次のコマンドで`public/icons/`へ生成します（ImageMagick 7が必要）。

```sh
./scripts/build-icons.sh
```

## テスト

`pnpm test`で主要ルール、アクセシブルネーム算出、axe-coreとの重複除外、CSSルール、セレクター、サニタイズ、Validator正規化、CSV・ファイル名を検証します。`pnpm test:e2e`は通常ページとしてのUI試験を追加するための設定です。

## 権限

`tabs`はSide Panelから現在タブのURLとタイトルを取得するため、`scripting`は選択中ページの検査、`sidePanel`はUI、`storage`は設定と手動結果の保存に使います。常時のhost permissionは`https://validator.w3.org/*`だけです。検査時にはChromeの確認画面を通じ、対象オリジンだけの任意アクセス権限を要求します。`chrome://`、Chrome Web Store、DevTools、PDFなどの制限ページは検査できません。

## W3Cへ送信されるデータ

現在DOMのHTMLを送ります。既定でinput値、textarea内容、select選択、hidden、コメント、nonce、CSRF候補、パスワード項目を除去し、送信前に文字数と削除数を確認します。機密ページでは送信しないでください。SettingsのValidator EndpointでセルフホストURLを指定できますが、Chromeのサイトアクセス許可が別途必要になる場合があります。

## 既知の制限

- Closed Shadow DOM、独自ルールでのShadow DOM深部、クロスオリジンiframeは対象外です。
- CORSヘッダーのないクロスオリジンのスタイルシート（CDN等）はブラウザの制限で読み取れないため、CSS検査の対象外です。インラインstyle属性やJavaScriptで付けたスタイル、詳細度による上書きの結果までは判定しません。
- ArcではSide Panel APIがないため専用タブ表示になります。検査タブを開いた後も、起動元のタブIDを対象として保持します。
- 配信HTML取得は対象サイトのアクセス許可、CORS、認証状態により失敗する場合があります。
- イベントリスナーやCSS背景画像の意味は確定できないため完全検出しません。
- 同一オリジンiframeの独自ルール走査、除外ルール編集、履歴、実Chrome E2Eは今後の対象です。
- 公開Validatorの可用性、CORS、認証ページの取得可否は外部環境に依存します。

## ロードマップ

Open Shadow DOMと同一オリジンiframeの独自走査、配信HTML検査、optional permission要求UI、対象前後移動、除外ルール、履歴、実拡張E2E、CI連携を予定しています。

## License

MIT

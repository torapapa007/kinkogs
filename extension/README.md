# Kinkogs Chrome 拡張機能（Manifest V3）

サーバー不要・`IndexedDB` 保存で動作する **Kinkogs サイドパネル版** Chrome 拡張機能です。

## 特徴
- **サイドパネル表示（メイン）**: 拡張アイコンをクリックすると右側に Kinkogs のサイドパネルが開きます。`discogs.com` の作品・アーティスト・レーベルを開くと、自分のコレクションとの繋がりを照合して表示します。
- **「全画面で表示する」ボタン**: サイドパネルからワンクリックで専用タブの全画面グラフが開きます。
- **右上の大きめ「Back」ボタン**: 全画面ビュー右上の「Back」ボタンを押すと、元のタブへ戻ってサイドパネルを再表示し、全画面タブを自動で閉じます。
- **サーバー不要**: `host_permissions` を `api.discogs.com` / `www.discogs.com` のみに限定し、ブラウザから直接 Discogs API を呼べます（デモデータ160枚も内蔵）。
- **表示モード & 文字サイズ**: `システム / ライト / ダーク` 切替、`標準 / 大 / 特大 / 超特太 (22px)` 切替に対応。

## ビルド方法

```powershell
cd C:\Users\recru\.gemini\antigravity\scratch\discogs-graph\extension
npm run build
```

成果物は `extension/dist/` に出力されます。

## Chrome への読み込み方法（開発・個人利用）
1. Chrome で `chrome://extensions/` を開く
2. 右上の **「デベロッパー モード」** を ON にする
3. **「パッケージ化されていない拡張機能を読み込む」** をクリック
4. `C:\Users\recru\.gemini\antigravity\scratch\discogs-graph\extension\dist` フォルダを選択
5. ツールバーにピン留めされた Kinkogs アイコンをクリックするとサイドパネルが開きます！

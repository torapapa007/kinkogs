# Kinkogs
Link Graph from Your Discogs Cellection

自分の Discogs コレクションを使って、年代・アーティスト・プロデューサー・レーベル・スタイルの繋がりを **Obsidian 風の動的リンク関係図** として可視化するローカルアプリ（PC / Android / iOS PWA）です。

## 特徴
- **最大 5,000 枚対応の永続同期エンジン**: `node:sqlite` にキューを保存するため、ブラウザやスマホを閉じても継続・再開可能。残り時間（ETA）と直近ジャケット表示、500枚超時の任意「途中プレビュー」ボタンを搭載。
- **オリジナル発売年**: `GET /masters/{master_id}` で再発盤ではなくオリジナル発売年を取得（重複 `master_id` は1回だけ取得）。
- **人物統合 & 役割切替**: 同一 Discogs 人物 ID はアーティスト／プロデューサー兼任の1ノードに統合。デフォルトはメインアーティスト＋制作コア陣（`Producer`, `Co-producer`, `Executive Producer`, `Arranged By`, `Mixed By`）。
- **WebGL + LOD 描画**: `Sigma.js` + `graphology` + Web Worker `ForceAtlas2` により大規模グラフでも滑らか。初期表示はハブ中心、ズームインやトグルで個別盤を展開。
- **おすすめ 3 枚エンジン（外部 LLM 不要）**: 「王道ドンピシャ」「プロデューサー繋がり（`extraartists` 検証済み）」「レーベル・年代の発見」の 3 枠を算出し、根拠スコープ（選択ノード / 絞り込み / 全体）とデータ単位（マスター / リリース）を常時明示。グラフ上に点線の仮ノードで繋ぎ目を表示。

## 起動方法（Windows / macOS / Linux）

必要環境: **Node.js 24 以上**

```powershell
# 1. 依存インストール
npm install

# 2. ビルド
npm run build

# 3. 起動（バックエンド＋PWAを http://localhost:3001 で配信）
npm start
```

ブラウザで `http://localhost:3001` を開きます。  
Discogs トークンなしで試したい場合は、画面下部の **「デモデータで試す（180枚）」** または **「5,000枚スケール検証データ」** を押してください。

## 開発モード

```powershell
# サーバー（ポート 3001）
npm run dev

# 別ターミナルでフロント（ポート 5173）
npm run dev:web
```

## スマホ（Android / iOS）から使う方法
サーバーは `0.0.0.0:3001` で待ち受けています。
1. PC と同じ Wi-Fi に接続する（または **Tailscale** で外出先からも安全に接続）
2. スマホのブラウザで `http://<PCのIPアドレス>:3001` を開く
3. ブラウザのメニューから **「ホーム画面に追加」** を選ぶと PWA として全画面で使えます

## テスト

```powershell
npm test
```

## 5,000 枚スケール検証

```powershell
npm run seed -- --count=5000
```

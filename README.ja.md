# Kinkogs
Link Graph from Your Discogs Collection

[English README](README.md)

**Kinkogs** は、自分の Discogs コレクションを使って年代・アーティスト・プロデューサー・レーベル・スタイルの繋がりを **Obsidian 風の動的リンク関係図** として可視化するローカルアプリ（PC / Android / iOS PWA）です。

## 特徴
- **最大 5,000 枚対応の永続同期エンジン**: `node:sqlite` にキューを保存するため、ブラウザやスマホを閉じても継続・再開可能。進捗・残り時間（ETA）・直近ジャケット表示・API 残数・500枚超時の任意「途中プレビュー」ボタンを搭載。
- **オリジナル発売年の取得**: `GET /masters/{master_id}`（重複 `master_id` は1回のみ取得）で、再発盤ではなくオリジナル発売年へ集約します（マスターがない盤は `release.year` にフォールバック）。
- **人物統合 & 役割切替**: 同一 Discogs 人物 ID はアーティスト／プロデューサー兼任の 1 ノードに統合し、エッジの色で役割を区別。デフォルトはメインアーティスト＋制作コア陣（`Producer`, `Co-producer`, `Executive Producer`, `Arranged By`, `Mixed By`）。エンジニアや演奏者等はトグル ON 時のみ表示。
- **WebGL + LOD 描画**: `Sigma.js` + `graphology` + Web Worker `ForceAtlas2` により大規模グラフでも滑らか。初期表示はハブ中心＋派生共起エッジ、ズームインやトグルで個別盤を展開。
- **おすすめ 3 枚エンジン（外部 LLM 不要）**: 「王道ドンピシャ」「プロデューサー繋がり（`GET /releases/{id}` の `extraartists` 検証済み）」「レーベル・年代の発見」の 3 枠を算出し、根拠スコープ（選択ノード / 絞り込み / 全体）とデータ単位（マスター / リリース）を常時明示。グラフ上に点線の仮ノードで繋ぎ目を表示します。
- **見やすさ・カスタマイズ**:
  - **システム / ライト / ダーク** の 3 モード切替（グラフのラベル縁取り・ホバーピル・背景フェード色も連動）
  - **文字サイズ 4 段階**: `標準`（`13px`）/ `大きめ`（`16px`）/ `特大`（`19px`）/ `超特太`（`22px`・太字 `800`）— `localStorage` に自動保存
  - **Kinkogs ロゴ演出**: 起動時スプラッシュ画面（タップで即スキップ可）と最下部右の常時表示ロゴ
  - **正方形ジャケット表示**: 詳細パネルで 1:1 の見やすい比率を維持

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

> **セキュリティ補足**: Discogs Personal Access Token およびローカル SQLite DB（`server/data/discogs-graph.db`）は `.gitignore` で除外され、お使いの PC 内のみに保存されます。

## 開発モード

```powershell
# サーバー（ポート 3001）
npm run dev

# 別ターミナルでフロント（ポート 5173）
npm run dev:web
```

## Android アプリ（PC サーバー不要・単体 APK）

GitHub Releases から最新 APK を直接ダウンロードしてインストールできます。

- **最新リリース**: [Kinkogs Android v1.0.6](https://github.com/torapapa007/kinkogs/releases/tag/v1.0.6)（`Kinkogs-v1.0.6.apk`）
- `CapacitorHttp` で `https://api.discogs.com` へ直接通信し、データは端末内 `IndexedDB` に保存します。
- デモデータ（160枚）内蔵、段階的バックグラウンド同期、日英自動切替、システム/ライト/ダーク、文字サイズ 4 段階（最大 `22px` 超特太）に対応。

## Chrome 拡張機能（Manifest V3）

サーバー不要のサイドパネル＋全画面版 Chrome 拡張機能については [extension/README.md](extension/README.md) をご覧ください。

## スマホ（Android / iOS）から PWA で使う方法
サーバーは `0.0.0.0:3001` で待ち受けています。
1. PC と同じ Wi-Fi に接続する（または **Tailscale** で外出先からも安全に接続）
2. スマホのブラウザで `http://<PCのIPアドレス>:3001` を開く
3. ブラウザのメニューから **「ホーム画面に追加」** を選ぶと PWA として全画面で使えます

## テスト・5,000 枚スケール検証

```powershell
# ユニットテスト（node:test）
npm test

# 5,000 枚の合成テストデータ投入
npm run seed -- --count=5000
```

## Development Process & AI-Assisted Workflow

本プロジェクトは **AI アシスト開発ワークフロー**（Gemini / ChatGPT 等の生成 AI をペアプログラミングパートナーとして活用）で構築し、モダンな Web / PWA および Discogs API のベストプラクティスに沿った設計を行っています。

* **アーキテクチャ・設計（Author）**: 要件定義・UI/UX 設計、Discogs API トークン管理（サーバー側のみ保持）およびレート制限設計を担当。
* **実装・リファクタリング（AI-Assisted + Author Review）**: 初期ボイラープレート生成に AI を活用しつつ、可読性・エッジケース処理・セキュリティ観点で確認・リファクタリングを実施。
* **テスト・検証（Author）**: 複数環境での動作確認・実行時デバッグ・全体の安定性検証を実施。

## ライセンス

このプロジェクトは [MIT License](LICENSE) の下で公開されています。

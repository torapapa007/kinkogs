import { useState } from 'react';
import {
  Disc3,
  Eye,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  KeyRound,
  AlertCircle,
} from 'lucide-react';
import type { ConfigStatusDTO, SyncStatusDTO } from '@discogs-graph/shared';
import { api, formatEta } from '../api';

interface SyncScreenProps {
  config: ConfigStatusDTO;
  syncStatus: SyncStatusDTO;
  onConfigSaved: () => void;
  onEnterGraph: (preview: boolean) => void;
  onDemoLoaded: () => void;
}

const PHASE_LABEL: Record<SyncStatusDTO['phase'], string> = {
  idle: '待機中',
  collection_pages: '1/4 コレクション一覧を取得中',
  releases: '2/4 詳細クレジット（プロデューサー等）を取得中',
  masters: '3/4 オリジナル発売年（Masters）を取得中',
  wantlist: '4/4 Wantlist を同期中',
  done: '同期完了',
  error: 'エラー発生',
};

export function SyncScreen({
  config,
  syncStatus,
  onConfigSaved,
  onEnterGraph,
  onDemoLoaded,
}: SyncScreenProps) {
  const [username, setUsername] = useState(config.username ?? '');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSyncing = syncStatus.running || (syncStatus.phase !== 'idle' && syncStatus.phase !== 'done' && syncStatus.phase !== 'error');
  const progressRatio =
    syncStatus.phase === 'done'
      ? 100
      : syncStatus.totalReleases > 0
        ? Math.min(
            99,
            Math.round(
              ((syncStatus.syncedReleases + syncStatus.syncedMasters) /
                Math.max(1, syncStatus.totalReleases + Math.max(syncStatus.totalMasters, syncStatus.totalReleases * 0.8))) *
                100
            )
          )
        : 0;

  async function handleSaveAndStart(mode: 'full' | 'diff') {
    setError(null);
    setBusy(true);
    try {
      if (username.trim() || token.trim()) {
        if (!username.trim() || (!token.trim() && !config.hasToken)) {
          throw new Error('Discogs ユーザー名と Personal Access Token を入力してください。');
        }
        await api.saveConfig(username.trim(), token.trim());
        onConfigSaved();
      }
      await api.startSync(mode);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDemo(count: number) {
    setError(null);
    setBusy(true);
    try {
      await api.loadDemo(count);
      onDemoLoaded();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sync-screen">
      <div className="sync-card glass-panel">
        <div className="sync-logo-badge">
          <img src="/kinkogs-logo.png" alt="Kinkogs" />
        </div>
        <h1 className="sync-title" style={{ fontSize: 18 }}>
          Discogs コレクション設定・同期
        </h1>
        <p className="sync-subtitle">
          自分の Discogs コレクションから、年代・アーティスト・プロデューサー・レーベルの繋がりを
          Obsidian 風の動的グラフとして可視化します。
        </p>

        {/* 同期進行中ビュー */}
        {(isSyncing || syncStatus.phase === 'error') && (
          <div style={{ marginBottom: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <strong style={{ fontSize: 13.5 }}>{PHASE_LABEL[syncStatus.phase]}</strong>
              <span className="badge tabular">{progressRatio}%</span>
            </div>

            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${Math.max(2, progressRatio)}%` }} />
            </div>

            <div className="sync-metrics">
              <div className="metric-box">
                <div className="metric-label">残り時間目安</div>
                <div className="metric-value" style={{ fontSize: 13, color: '#38bdf8' }}>
                  {syncStatus.paused ? '一時停止中' : formatEta(syncStatus.etaSeconds)}
                </div>
              </div>
              <div className="metric-box">
                <div className="metric-label">リリース詳細</div>
                <div className="metric-value tabular">
                  {syncStatus.syncedReleases} / {syncStatus.totalReleases || '?'}
                </div>
              </div>
              <div className="metric-box">
                <div className="metric-label">オリジナル年</div>
                <div className="metric-value tabular">
                  {syncStatus.syncedMasters} / {syncStatus.totalMasters || '?'}
                </div>
              </div>
            </div>

            {syncStatus.lastItemTitle && (
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>
                読み込み中: {syncStatus.lastItemTitle}
                {syncStatus.rateRemaining !== null && (
                  <span style={{ marginLeft: 8, color: 'var(--text-muted)' }}>
                    (API残数: {syncStatus.rateRemaining}/{syncStatus.rateLimit ?? 60})
                  </span>
                )}
              </div>
            )}

            {syncStatus.recentCovers.length > 0 && (
              <div className="cover-strip">
                {syncStatus.recentCovers.map((c, idx) => (
                  <img key={`${c.thumbUrl}-${idx}`} src={c.thumbUrl} alt={c.title} title={c.title} />
                ))}
              </div>
            )}

            {syncStatus.lastError && (
              <div
                style={{
                  display: 'flex',
                  gap: 6,
                  alignItems: 'center',
                  fontSize: 12,
                  color: '#fda4af',
                  marginTop: 8,
                }}
              >
                <AlertCircle size={14} />
                {syncStatus.lastError}
              </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
              {syncStatus.running ? (
                <button className="btn" onClick={() => void api.pauseSync()}>
                  <Pause size={14} /> 一時停止
                </button>
              ) : (
                <button className="btn btn-primary" onClick={() => void api.resumeSync()}>
                  <Play size={14} /> 続きから再開
                </button>
              )}

              {/* 500枚超などの長時間同期時だけ押せる途中プレビュー */}
              {syncStatus.canPreview && syncStatus.phase !== 'done' && (
                <button className="btn" onClick={() => onEnterGraph(true)}>
                  <Eye size={14} /> 今の取得分で途中プレビュー（{syncStatus.syncedReleases}枚）
                </button>
              )}
            </div>

            <p style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 10, lineHeight: 1.5 }}>
              ※ 同期キューはローカルサーバーの SQLite に保存されているため、ブラウザやスマホを閉じても処理は継続・再開できます。
              最大5,000枚の場合、Discogs API制限（60 req/分）のため約2時間〜2時間40分が目安です。
            </p>
          </div>
        )}

        {/* 設定フォーム */}
        <div className="form-group">
          <label className="form-label" htmlFor="discogs-user">
            Discogs ユーザー名
          </label>
          <input
            id="discogs-user"
            className="text-input"
            type="text"
            placeholder="例: your_username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
          />
        </div>

        <div className="form-group">
          <label className="form-label" htmlFor="discogs-token">
            <KeyRound size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
            Personal Access Token
            {config.hasToken && (
              <span style={{ color: '#34d399', marginLeft: 8, fontWeight: 500 }}>
                設定済み ({config.tokenMasked})
              </span>
            )}
          </label>
          <input
            id="discogs-token"
            className="text-input"
            type="password"
            placeholder={config.hasToken ? '変更する場合のみ入力' : 'Settings > Developers から生成したトークン'}
            value={token}
            onChange={(e) => setToken(e.target.value)}
            autoComplete="off"
          />
        </div>

        {error && (
          <div style={{ color: '#fda4af', fontSize: 12.5, marginBottom: 12 }}>
            {error}
          </div>
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button
            className="btn btn-primary"
            disabled={busy || syncStatus.running}
            onClick={() => void handleSaveAndStart('full')}
          >
            <Disc3 size={14} /> フル同期を開始
          </button>

          {config.hasCachedData && !config.isDemoData && (
            <button
              className="btn"
              disabled={busy || syncStatus.running}
              onClick={() => void handleSaveAndStart('diff')}
            >
              <RefreshCw size={14} /> 差分同期
            </button>
          )}

          {config.hasCachedData && (
            <button className="btn" onClick={() => onEnterGraph(false)}>
              <Eye size={14} /> グラフを開く
            </button>
          )}
        </div>

        <div className="divider">トークンなしで試す</div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button className="btn" disabled={busy} onClick={() => void handleDemo(180)}>
            <Sparkles size={14} color="#fde047" /> デモデータで試す（180枚）
          </button>
          <button className="btn btn-sm" disabled={busy} onClick={() => void handleDemo(5000)}>
            5,000枚スケール検証データ
          </button>
        </div>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Settings, Sparkles, Disc3, Pause, Play } from 'lucide-react';
import {
  getAllReleases,
  loadSettings,
  replaceAllReleases,
  saveSettings,
  type ExtensionSettings,
  type FontPreset,
  type StoredRelease,
  type ThemeMode,
} from './storage';
import { buildDemoReleases, syncCollectionFromDiscogs, type SyncProgress } from './discogs';
import { buildExtGraph, matchActiveDiscogsTab, type DiscogsTabMatch } from './graph';
import { GraphView } from './components/GraphView';

const FONT_CONFIG: Record<FontPreset, { uiScale: number; labelSize: number; labelWeight: string; name: string }> = {
  normal: { uiScale: 1, labelSize: 12, labelWeight: 'normal', name: '標準' },
  large: { uiScale: 1.12, labelSize: 15, labelWeight: '500', name: '大' },
  xlarge: { uiScale: 1.24, labelSize: 18, labelWeight: '600', name: '特大' },
  xxlarge: { uiScale: 1.32, labelSize: 22, labelWeight: '800', name: '超特太' },
};

export function SidePanelApp() {
  const [settings, setSettings] = useState<ExtensionSettings | null>(null);
  const [releases, setReleases] = useState<StoredRelease[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [username, setUsername] = useState('');
  const [token, setToken] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<SyncProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<{ url: string; title: string }>({ url: '', title: '' });
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [systemLight, setSystemLight] = useState(
    () => window.matchMedia?.('(prefers-color-scheme: light)').matches ?? false
  );
  const stopFlagRef = useRef(false);

  const resolvedTheme: 'dark' | 'light' =
    (settings?.themeMode ?? 'system') === 'system'
      ? systemLight ? 'light' : 'dark'
      : (settings?.themeMode as 'dark' | 'light');

  useEffect(() => {
    const mql = window.matchMedia?.('(prefers-color-scheme: light)');
    if (!mql) return;
    const onChange = (e: MediaQueryListEvent) => setSystemLight(e.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    const fp = settings?.fontPreset ?? 'large';
    document.documentElement.style.setProperty('--ui-scale', String(FONT_CONFIG[fp].uiScale));
    document.documentElement.dataset.fontPreset = fp;
  }, [resolvedTheme, settings?.fontPreset]);

  const reloadData = useCallback(async () => {
    const [cfg, rels] = await Promise.all([loadSettings(), getAllReleases()]);
    setSettings(cfg);
    setUsername(cfg.username);
    setReleases(rels);
    if (rels.length === 0) setShowSettings(true);
  }, []);

  const readCurrentTab = useCallback(async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab) {
        setActiveTab({ url: tab.url ?? '', title: tab.title ?? '' });
      }
    } catch {
      // ignore tab read failures
    }
  }, []);

  useEffect(() => {
    void reloadData();
    void readCurrentTab();
    const onActivated = () => { void readCurrentTab(); };
    const onUpdated = (_id: number, info: { status?: string; url?: string }) => {
      if (info.status === 'complete' || info.url) void readCurrentTab();
    };
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => {
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }, [reloadData, readCurrentTab]);

  const graph = useMemo(() => buildExtGraph(releases), [releases]);
  const tabMatch: DiscogsTabMatch = useMemo(
    () => matchActiveDiscogsTab(activeTab.url, activeTab.title, releases, graph),
    [activeTab, releases, graph]
  );

  const highlightIds = useMemo(() => {
    const ids = new Set<string>();
    for (const h of tabMatch.matchedHubs) ids.add(h.id);
    return ids;
  }, [tabMatch]);

  const handleOpenFullscreen = async () => {
    await chrome.runtime.sendMessage({
      type: 'OPEN_FULLSCREEN',
      focusNodeId: selectedNodeId ?? tabMatch.matchedHubs[0]?.id ?? null,
    });
  };

  const handleLoadDemo = async () => {
    setError(null);
    const demo = buildDemoReleases(160);
    await replaceAllReleases(demo);
    await saveSettings({ isDemo: true, lastSyncedAt: new Date().toISOString() });
    await reloadData();
    setShowSettings(false);
  };

  const handleSync = async () => {
    setError(null);
    const u = username.trim();
    const t = token.trim() || settings?.token || '';
    if (!u || !t) {
      setError('Discogs ユーザー名と Personal Access Token を入力してください。');
      return;
    }
    stopFlagRef.current = false;
    setSyncing(true);
    try {
      await saveSettings({ username: u, token: t });
      const fetched = await syncCollectionFromDiscogs(
        u,
        t,
        (p) => setSyncProgress(p),
        () => stopFlagRef.current
      );
      await replaceAllReleases(fetched);
      await saveSettings({ isDemo: false, lastSyncedAt: new Date().toISOString() });
      await reloadData();
      setToken('');
      setShowSettings(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncing(false);
    }
  };

  const updateTheme = async (mode: ThemeMode) => {
    const next = await saveSettings({ themeMode: mode });
    setSettings(next);
  };

  const updateFont = async (fp: FontPreset) => {
    const next = await saveSettings({ fontPreset: fp });
    setSettings(next);
  };

  const fpCfg = FONT_CONFIG[settings?.fontPreset ?? 'large'];

  return (
    <div className="sp-root">
      {/* ヘッダー：Kinkogs ロゴ + 設定ボタン */}
      <header className="sp-header">
        <div className="logo-pill">
          <img src="./kinkogs-logo.png" alt="Kinkogs" />
        </div>
        <button
          className="btn btn-sm"
          onClick={() => setShowSettings((v) => !v)}
          title="設定・同期"
        >
          <Settings size={14} /> 設定
        </button>
      </header>

      {/* 「全画面で表示する」メインボタン */}
      <button className="btn btn-fullscreen" onClick={() => void handleOpenFullscreen()} disabled={releases.length === 0}>
        <Maximize2 size={16} />
        全画面で表示する
      </button>

      {/* 同期・設定カード */}
      {showSettings && (
        <section className="sp-card">
          <p className="section-h">表示モード</p>
          <div className="segmented">
            <button className={settings?.themeMode === 'system' ? 'active' : ''} onClick={() => void updateTheme('system')}>
              システム
            </button>
            <button className={settings?.themeMode === 'light' ? 'active' : ''} onClick={() => void updateTheme('light')}>
              ライト
            </button>
            <button className={settings?.themeMode === 'dark' ? 'active' : ''} onClick={() => void updateTheme('dark')}>
              ダーク
            </button>
          </div>

          <p className="section-h" style={{ marginTop: 4 }}>文字サイズ</p>
          <div className="segmented">
            {(['normal', 'large', 'xlarge', 'xxlarge'] as FontPreset[]).map((fp) => (
              <button
                key={fp}
                className={settings?.fontPreset === fp ? 'active' : ''}
                onClick={() => void updateFont(fp)}
              >
                {FONT_CONFIG[fp].name}
              </button>
            ))}
          </div>

          <p className="section-h" style={{ marginTop: 6 }}>Discogs 連携（サーバー不要）</p>
          <input
            className="text-input"
            placeholder="Discogs ユーザー名"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
          <input
            className="text-input"
            type="password"
            placeholder={settings?.token ? 'Token 設定済み（変更時のみ入力）' : 'Personal Access Token'}
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />

          {error && <div style={{ color: '#fda4af', fontSize: 12 }}>{error}</div>}

          {syncing && syncProgress && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                {syncProgress.phase === 'list' ? '一覧取得' : syncProgress.phase === 'details' ? '詳細クレジット' : 'オリジナル年'}:{' '}
                {syncProgress.completed} / {syncProgress.total || '?'}
              </div>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{ width: `${Math.min(100, Math.round((syncProgress.completed / Math.max(1, syncProgress.total)) * 100))}%` }}
                />
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {syncProgress.currentTitle}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {syncing ? (
              <button className="btn btn-sm" onClick={() => { stopFlagRef.current = true; }}>
                <Pause size={13} /> 中断
              </button>
            ) : (
              <button className="btn btn-primary btn-sm" onClick={() => void handleSync()}>
                <Play size={13} /> コレクション同期
              </button>
            )}
            <button className="btn btn-sm" disabled={syncing} onClick={() => void handleLoadDemo()}>
              <Sparkles size={13} color="#fde047" /> デモデータ（160枚）
            </button>
          </div>
        </section>
      )}

      {/* コレクション読み込み済み表示 */}
      {releases.length > 0 && (
        <>
          {/* ミニインタラクティブグラフ */}
          <div className="sp-graph-box">
            <GraphView
              nodes={graph.nodes}
              edges={graph.edges}
              selectedNodeId={selectedNodeId}
              highlightIds={highlightIds}
              labelSize={Math.min(16, fpCfg.labelSize)}
              labelWeight={fpCfg.labelWeight}
              resolvedTheme={resolvedTheme}
              onSelectNode={setSelectedNodeId}
            />
          </div>

          {/* 概要メトリクス */}
          <div className="sp-metrics">
            <div className="metric-box">
              <div className="metric-label">コレクション</div>
              <div className="metric-val">
                {graph.totalReleases.toLocaleString()}枚
                {settings?.isDemo && <span style={{ fontSize: 10, color: '#fde047', marginLeft: 4 }}>DEMO</span>}
              </div>
            </div>
            <div className="metric-box">
              <div className="metric-label">得意な年代</div>
              <div className="metric-val" style={{ color: '#fb7185' }}>
                {graph.peakEra ?? '—'}
              </div>
            </div>
          </div>

          {/* 現在開いている Discogs タブ照合結果 */}
          <section className="sp-card">
            <p className="section-h">現在のタブとの繋がり</p>
            {tabMatch.kind === 'other' ? (
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                <Disc3 size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
                `discogs.com` の作品・アーティスト・レーベルを開くと、あなたのコレクションとの繋がりがここに表示されます。
              </div>
            ) : (
              <>
                <div style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.35 }}>{tabMatch.title}</div>
                <div style={{ fontSize: 12, color: '#38bdf8' }}>
                  関連する所持盤: {tabMatch.ownedMatches.length}枚
                </div>
                {tabMatch.matchedHubs.map((h) => (
                  <button
                    key={h.id}
                    className="hub-chip"
                    onClick={() => setSelectedNodeId(h.id)}
                  >
                    <span>{h.label}</span>
                    <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>{h.kind} · {h.count}</span>
                  </button>
                ))}
              </>
            )}
          </section>

          {/* 上位プロデューサー */}
          {graph.topProducers.length > 0 && (
            <section className="sp-card">
              <p className="section-h">よく持つプロデューサー</p>
              {graph.topProducers.slice(0, 4).map((p) => (
                <button
                  key={p.id}
                  className="hub-chip"
                  onClick={() => setSelectedNodeId(p.id)}
                >
                  <span>{p.label}</span>
                  <span style={{ color: '#f59e0b', fontWeight: 700 }}>{p.count}</span>
                </button>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}

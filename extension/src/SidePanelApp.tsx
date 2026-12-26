import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Settings, Sparkles, Disc3, Pause, Play } from 'lucide-react';
import {
  DEFAULT_SYNC_STATUS,
  getAllReleases,
  loadSettings,
  loadSyncStatus,
  replaceAllReleases,
  saveSettings,
  saveSyncStatus,
  type BackgroundSyncStatus,
  type ExtensionSettings,
  type FontPreset,
  type StoredRelease,
  type ThemeMode,
} from './storage';
import { buildDemoReleases } from './discogs';
import { buildExtGraph, matchActiveDiscogsTab, type DiscogsTabMatch } from './graph';
import { GraphView } from './components/GraphView';
import { getMessages } from './i18n';

const FONT_CONFIG: Record<FontPreset, { uiScale: number; labelSize: number; labelWeight: string; nameKey: 'fontNormal' | 'fontLarge' | 'fontXLarge' | 'fontXXLarge' }> = {
  normal: { uiScale: 1, labelSize: 12, labelWeight: 'normal', nameKey: 'fontNormal' },
  large: { uiScale: 1.12, labelSize: 15, labelWeight: '500', nameKey: 'fontLarge' },
  xlarge: { uiScale: 1.24, labelSize: 18, labelWeight: '600', nameKey: 'fontXLarge' },
  xxlarge: { uiScale: 1.32, labelSize: 22, labelWeight: '800', nameKey: 'fontXXLarge' },
};

export function SidePanelApp() {
  const t = useMemo(() => getMessages(), []);
  const [settings, setSettings] = useState<ExtensionSettings | null>(null);
  const [releases, setReleases] = useState<StoredRelease[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [username, setUsername] = useState('');
  const [token, setToken] = useState('');
  const [syncStatus, setSyncStatus] = useState<BackgroundSyncStatus>(DEFAULT_SYNC_STATUS);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<{ url: string; title: string }>({ url: '', title: '' });
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [systemLight, setSystemLight] = useState(
    () => window.matchMedia?.('(prefers-color-scheme: light)').matches ?? false
  );
  const [graphHeight, setGraphHeight] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('kinkogs:spGraphHeight'));
      if (Number.isFinite(saved) && saved >= 200 && saved <= 1200) return saved;
    } catch { /* ignore */ }
    return Math.round(Math.max(360, Math.min(540, window.innerHeight * 0.52)));
  });
  const [draggingResize, setDraggingResize] = useState(false);
  const lastDataVersionRef = useRef(0);

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = graphHeight;
    setDraggingResize(true);

    const onMove = (ev: PointerEvent) => {
      const maxH = Math.max(320, Math.round(window.innerHeight * 0.82));
      const next = Math.max(200, Math.min(maxH, startH + (ev.clientY - startY)));
      setGraphHeight(next);
    };
    const onUp = (ev: PointerEvent) => {
      const maxH = Math.max(320, Math.round(window.innerHeight * 0.82));
      const finalH = Math.max(200, Math.min(maxH, startH + (ev.clientY - startY)));
      setDraggingResize(false);
      try {
        window.localStorage.setItem('kinkogs:spGraphHeight', String(finalH));
      } catch { /* ignore */ }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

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
    const [cfg, rels, st] = await Promise.all([loadSettings(), getAllReleases(), loadSyncStatus()]);
    setSettings(cfg);
    setUsername(cfg.username);
    setReleases(rels);
    setSyncStatus(st);
    lastDataVersionRef.current = st.dataVersion;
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

    const onStorageChange = (
      changes: Record<string, { newValue?: unknown }>,
      areaName: string
    ) => {
      if (areaName !== 'local' || !changes.kinkogsSyncStatus?.newValue) return;
      const next = changes.kinkogsSyncStatus.newValue as BackgroundSyncStatus;
      setSyncStatus(next);
      if (next.dataVersion > lastDataVersionRef.current) {
        const wasZero = lastDataVersionRef.current === 0;
        lastDataVersionRef.current = next.dataVersion;
        void getAllReleases().then((rels) => {
          setReleases(rels);
          if (wasZero && rels.length > 0) setShowSettings(false);
        });
      }
    };
    chrome.storage.onChanged.addListener(onStorageChange);

    return () => {
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.storage.onChanged.removeListener(onStorageChange);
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
    await chrome.runtime.sendMessage({ type: 'PAUSE_BG_SYNC' });
    const demo = buildDemoReleases(160);
    await replaceAllReleases(demo);
    await saveSettings({ isDemo: true, lastSyncedAt: new Date().toISOString() });
    await saveSyncStatus({ phase: 'idle', running: false, completed: 0, total: 0, detailsDone: 0, detailsTotal: 0, mastersDone: 0, mastersTotal: 0, error: null });
    await reloadData();
    setShowSettings(false);
  };

  const handleSync = async (resumeOnly = false) => {
    setError(null);
    const u = username.trim();
    const tkn = token.trim() || settings?.token || '';
    if (!u || !tkn) {
      setError(t.missingCreds);
      return;
    }
    await saveSettings({ username: u, token: tkn });
    if (token.trim()) setToken('');
    await chrome.runtime.sendMessage({ type: 'START_BG_SYNC', resumeOnly });
  };

  const handlePause = async () => {
    await chrome.runtime.sendMessage({ type: 'PAUSE_BG_SYNC' });
  };

  const syncing = syncStatus.running;
  const hasPausedPending =
    !syncing &&
    (syncStatus.phase === 'paused' ||
      (releases.length > 0 && !settings?.isDemo && releases.some((r) => !r.creditsSynced)));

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
          title={t.settings}
        >
          <Settings size={14} /> {t.settings}
        </button>
      </header>

      {/* 「全画面で表示する」メインボタン */}
      <button className="btn btn-fullscreen" onClick={() => void handleOpenFullscreen()} disabled={releases.length === 0}>
        <Maximize2 size={16} />
        {t.openFullscreen}
      </button>

      {/* バックグラウンド同期の非ブロッキング進捗ピル（グラフを見ながら継続！） */}
      {(syncing || hasPausedPending) && (
        <section className="sp-card" style={{ padding: '9px 11px', gap: 6 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 11.5, fontWeight: 700, color: syncing ? '#38bdf8' : '#fbbf24' }}>
              {syncStatus.phase === 'list'
                ? t.phaseList
                : syncStatus.phase === 'masters'
                  ? t.bgMasters
                  : syncing
                    ? t.bgCredits
                    : t.bgPaused}
              {syncStatus.total > 0 && ` (${syncStatus.completed}/${syncStatus.total})`}
            </span>
            {syncing ? (
              <button className="btn btn-sm" onClick={() => void handlePause()}>
                <Pause size={11} /> {t.stop}
              </button>
            ) : (
              <button className="btn btn-sm" onClick={() => void handleSync(true)}>
                <Play size={11} /> {t.resume}
              </button>
            )}
          </div>
          {syncStatus.total > 0 && (
            <div className="progress-track">
              <div
                className="progress-fill"
                style={{ width: `${Math.min(100, Math.round((syncStatus.completed / Math.max(1, syncStatus.total)) * 100))}%` }}
              />
            </div>
          )}
          {syncStatus.currentTitle && syncing && (
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {syncStatus.currentTitle}
            </div>
          )}
        </section>
      )}

      {/* 同期・設定カード */}
      {showSettings && (
        <section className="sp-card">
          <p className="section-h">{t.themeMode}</p>
          <div className="segmented">
            <button className={settings?.themeMode === 'system' ? 'active' : ''} onClick={() => void updateTheme('system')}>
              {t.themeSystem}
            </button>
            <button className={settings?.themeMode === 'light' ? 'active' : ''} onClick={() => void updateTheme('light')}>
              {t.themeLight}
            </button>
            <button className={settings?.themeMode === 'dark' ? 'active' : ''} onClick={() => void updateTheme('dark')}>
              {t.themeDark}
            </button>
          </div>

          <p className="section-h" style={{ marginTop: 4 }}>{t.fontSize}</p>
          <div className="segmented">
            {(['normal', 'large', 'xlarge', 'xxlarge'] as FontPreset[]).map((fp) => (
              <button
                key={fp}
                className={settings?.fontPreset === fp ? 'active' : ''}
                onClick={() => void updateFont(fp)}
              >
                {t[FONT_CONFIG[fp].nameKey]}
              </button>
            ))}
          </div>

          <p className="section-h" style={{ marginTop: 6 }}>{t.discogsSyncTitle}</p>
          <input
            className="text-input"
            placeholder={t.usernamePlaceholder}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
          <input
            className="text-input"
            type="password"
            placeholder={settings?.token ? t.tokenConfiguredPlaceholder : t.tokenPlaceholder}
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />

          {error && <div style={{ color: '#fda4af', fontSize: 12 }}>{error}</div>}
          {syncStatus.error && <div style={{ color: '#fda4af', fontSize: 12 }}>{syncStatus.error}</div>}

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {syncing ? (
              <button className="btn btn-sm" onClick={() => void handlePause()}>
                <Pause size={13} /> {t.stop}
              </button>
            ) : (
              <button className="btn btn-primary btn-sm" onClick={() => void handleSync(false)}>
                <Play size={13} /> {t.syncCollection}
              </button>
            )}
            <button className="btn btn-sm" disabled={syncing} onClick={() => void handleLoadDemo()}>
              <Sparkles size={13} color="#fde047" /> {t.loadDemo}
            </button>
          </div>
        </section>
      )}

      {/* コレクション読み込み済み表示 */}
      {releases.length > 0 && (
        <>
          {/* ミニインタラクティブグラフ（下端ドラッグで縦に伸縮可） */}
          <div className="sp-graph-wrap">
            <div className="sp-graph-box" style={{ height: graphHeight }}>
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
            <div
              className={`sp-resize-handle ${draggingResize ? 'dragging' : ''}`}
              onPointerDown={startResize}
              title="Drag to resize / ドラッグして高さ調整"
              role="separator"
              aria-orientation="horizontal"
            >
              <span className="sp-resize-grip" />
            </div>
          </div>

          {/* 概要メトリクス */}
          <div className="sp-metrics">
            <div className="metric-box">
              <div className="metric-label">{t.collection}</div>
              <div className="metric-val">
                {graph.totalReleases.toLocaleString()}{t.discsSuffix}
                {settings?.isDemo && <span style={{ fontSize: 10, color: '#fde047', marginLeft: 4 }}>DEMO</span>}
              </div>
            </div>
            <div className="metric-box">
              <div className="metric-label">{t.peakEra}</div>
              <div className="metric-val" style={{ color: '#fb7185' }}>
                {graph.peakEra ?? '—'}
              </div>
            </div>
          </div>

          {/* 現在開いている Discogs タブ照合結果 */}
          <section className="sp-card">
            <p className="section-h">{t.currentTabLinks}</p>
            {tabMatch.kind === 'other' ? (
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                <Disc3 size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
                {t.openDiscogsHint}
              </div>
            ) : (
              <>
                <div style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.35 }}>{tabMatch.title}</div>
                <div style={{ fontSize: 12, color: '#38bdf8' }}>
                  {t.matchedOwned}: {tabMatch.ownedMatches.length}{t.discsSuffix}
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
              <p className="section-h">{t.topProducers}</p>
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

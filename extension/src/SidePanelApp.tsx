import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Download, ExternalLink, Maximize2, Palette, Settings, Sparkles, Disc3, Pause, Play, Trash2, Upload, X } from 'lucide-react';
import {
  DEFAULT_PALETTE_ID,
  PALETTE_ELEMENT_KEYS,
  PRESET_COLOR_PALETTES,
  resolveActivePalette,
  type ElementColorPalette,
  type NamedColorPalette,
} from '@discogs-graph/shared';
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
import { getExtRecommendations, type ExtRecResult } from './recommender';
import { exportExtBackup, importExtBackup } from './backup';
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
  const [paletteEditorOpen, setPaletteEditorOpen] = useState(false);
  const [customPaletteName, setCustomPaletteName] = useState('');
  const [livePaletteColors, setLivePaletteColors] = useState<ElementColorPalette>(
    () => resolveActivePalette(DEFAULT_PALETTE_ID, []).colors
  );
  const [includeTokenBackup, setIncludeTokenBackup] = useState(false);
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const [recOpen, setRecOpen] = useState(false);
  const [recLoading, setRecLoading] = useState(false);
  const [recResult, setRecResult] = useState<ExtRecResult | null>(null);
  const isJaUi = typeof navigator !== 'undefined' && (navigator.language || '').toLowerCase().startsWith('ja');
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
    setLivePaletteColors({ ...resolveActivePalette(cfg.activePaletteId, cfg.customPalettes).colors });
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
      if (areaName !== 'local') return;
      if (changes.kinkogsSettings?.newValue) {
        const nextCfg = changes.kinkogsSettings.newValue as ExtensionSettings;
        setSettings(nextCfg);
        setLivePaletteColors({ ...resolveActivePalette(nextCfg.activePaletteId, nextCfg.customPalettes).colors });
      }
      if (!changes.kinkogsSyncStatus?.newValue) return;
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

  const activePaletteId = settings?.activePaletteId ?? DEFAULT_PALETTE_ID;
  const customPalettes = settings?.customPalettes ?? [];

  const handleSelectPalette = async (id: string) => {
    const resolved = resolveActivePalette(id, customPalettes);
    setLivePaletteColors({ ...resolved.colors });
    setSettings(await saveSettings({ activePaletteId: resolved.id }));
  };

  const handleSaveCustomPalette = async (name: string) => {
    const existing = customPalettes.find((p) => p.name.toLowerCase() === name.toLowerCase());
    let nextCustoms: NamedColorPalette[];
    let nextId: string;
    if (existing) {
      nextCustoms = customPalettes.map((p) =>
        p.id === existing.id ? { ...p, name, colors: { ...livePaletteColors } } : p
      );
      nextId = existing.id;
    } else {
      nextId = `custom:${Date.now()}`;
      nextCustoms = [...customPalettes, { id: nextId, name, colors: { ...livePaletteColors }, isCustom: true }];
    }
    setSettings(await saveSettings({ activePaletteId: nextId, customPalettes: nextCustoms }));
    setCustomPaletteName('');
  };

  const handleDeleteCustomPalette = async (id: string) => {
    const nextCustoms = customPalettes.filter((p) => p.id !== id);
    const nextId = activePaletteId === id ? DEFAULT_PALETTE_ID : activePaletteId;
    if (activePaletteId === id) {
      setLivePaletteColors({ ...resolveActivePalette(DEFAULT_PALETTE_ID, nextCustoms).colors });
    }
    setSettings(await saveSettings({ activePaletteId: nextId, customPalettes: nextCustoms }));
  };

  const handleExportBackup = async () => {
    setBackupStatus(null);
    setError(null);
    try {
      const res = await exportExtBackup(includeTokenBackup);
      setBackupStatus(`${res.count} ${t.exportDone}`);
    } catch (err) {
      setError(`${t.backupError}: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleImportBackup = async () => {
    setBackupStatus(null);
    setError(null);
    try {
      const res = await importExtBackup();
      if (res.restored && res.releases && res.settings) {
        setReleases(res.releases);
        setSettings(res.settings);
        setUsername(res.settings.username);
        setLivePaletteColors({ ...resolveActivePalette(res.settings.activePaletteId, res.settings.customPalettes).colors });
        setBackupStatus(`${res.count} ${t.importDone}`);
        if (res.releases.length > 0) setShowSettings(false);
      }
    } catch (err) {
      setError(`${t.backupError}: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleRecommend = async () => {
    setRecOpen(true);
    setRecLoading(true);
    try {
      const anchor = selectedNodeId ? graph.nodes.find((n) => n.id === selectedNodeId) ?? null : null;
      const res = await getExtRecommendations({
        releases,
        anchorNode: anchor,
        token: settings?.token ?? '',
        isDemo: Boolean(settings?.isDemo),
      });
      setRecResult(res);
    } finally {
      setRecLoading(false);
    }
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

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
            <p className="section-h" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Palette size={12} /> {t.colorSet}
            </p>
            <button className="btn btn-sm" style={{ padding: '2px 7px', fontSize: 11 }} onClick={() => setPaletteEditorOpen((v) => !v)}>
              {paletteEditorOpen ? t.closeEditor : t.customEdit}
            </button>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            {[...PRESET_COLOR_PALETTES, ...customPalettes].map((pal) => (
              <div key={pal.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                <button
                  className={`axis-chip ${activePaletteId === pal.id ? 'active' : ''}`}
                  style={{ gap: 4, fontSize: 11.5 }}
                  onClick={() => void handleSelectPalette(pal.id)}
                >
                  <span style={{ display: 'inline-flex', gap: 2 }}>
                    <span className="dot" style={{ background: pal.colors.artist, width: 6, height: 6 }} />
                    <span className="dot" style={{ background: pal.colors.producer, width: 6, height: 6 }} />
                    <span className="dot" style={{ background: pal.colors.decade, width: 6, height: 6 }} />
                  </span>
                  <span>{pal.name}</span>
                </button>
                {pal.isCustom && (
                  <button className="btn btn-sm" style={{ padding: 3 }} onClick={() => void handleDeleteCustomPalette(pal.id)} aria-label={`Delete ${pal.name}`}>
                    <Trash2 size={11} />
                  </button>
                )}
              </div>
            ))}
          </div>
          {paletteEditorOpen && (
            <div style={{ padding: 8, borderRadius: 9, background: 'var(--bg-input)', border: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                {PALETTE_ELEMENT_KEYS.filter((el) => el.key !== 'recommendation').map((el) => (
                  <label key={el.key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-secondary)' }}>
                    <span>{isJaUi ? el.labelJa : el.labelEn}</span>
                    <input
                      type="color"
                      value={livePaletteColors[el.key]}
                      onChange={(e) => setLivePaletteColors((prev) => ({ ...prev, [el.key]: e.target.value }))}
                      style={{ width: 24, height: 20, padding: 0, border: '1px solid var(--border)', borderRadius: 4, background: 'transparent' }}
                    />
                  </label>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 5 }}>
                <input
                  className="text-input"
                  style={{ padding: '5px 8px', fontSize: 11.5 }}
                  placeholder={t.customNamePlaceholder}
                  value={customPaletteName}
                  onChange={(e) => setCustomPaletteName(e.target.value)}
                />
                <button className="btn btn-sm" disabled={!customPaletteName.trim()} onClick={() => void handleSaveCustomPalette(customPaletteName.trim())}>
                  <Check size={12} /> {t.savePalette}
                </button>
              </div>
            </div>
          )}

          <p className="section-h" style={{ marginTop: 6 }}>{t.backupTitle}</p>
          <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: 'var(--text-secondary)' }}>
            <span>{t.includeTokenLabel}</span>
            <input type="checkbox" checked={includeTokenBackup} onChange={() => setIncludeTokenBackup((v) => !v)} />
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
            <button className="btn btn-sm" disabled={releases.length === 0} onClick={() => void handleExportBackup()}>
              <Download size={12} /> {t.exportBackup}
            </button>
            <button className="btn btn-sm" onClick={() => void handleImportBackup()}>
              <Upload size={12} /> {t.importBackup}
            </button>
          </div>
          {backupStatus && <div style={{ color: '#34d399', fontSize: 11.5 }}>{backupStatus}</div>}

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
                palette={livePaletteColors}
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

          {/* おすすめ 3 枚 */}
          <button className="btn btn-sm" onClick={() => void handleRecommend()}>
            <Sparkles size={13} color="#fde047" /> {t.recommend}
          </button>
          {recOpen && (
            <section className="sp-card" style={{ gap: 7 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 13 }}>{t.recTitle}</strong>
                <button className="btn btn-sm" onClick={() => setRecOpen(false)} aria-label={t.close}><X size={13} /></button>
              </div>
              {recResult?.isOfflineOrDemo && (
                <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{t.recOfflineHint}</div>
              )}
              {recLoading ? (
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', padding: '6px 0' }}>{t.recLoading}</div>
              ) : (
                (recResult?.items ?? []).map((item) => (
                  <a
                    key={item.id}
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hub-chip"
                    style={{ textDecoration: 'none', color: 'inherit', alignItems: 'center', gap: 7 }}
                  >
                    <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                      <div style={{ fontSize: 12, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.title}</div>
                      <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.artist}{item.year ? ` (${item.year})` : ''}</div>
                    </div>
                    <ExternalLink size={12} color="var(--text-muted)" />
                  </a>
                ))
              )}
            </section>
          )}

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

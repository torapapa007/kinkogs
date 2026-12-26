import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Copy, Check, Download, ExternalLink, Palette, Pause, Play, Search, SlidersHorizontal, Sparkles, Trash2, Upload, X, Disc3 } from 'lucide-react';
import {
  DEFAULT_PALETTE_ID,
  PALETTE_ELEMENT_KEYS,
  PRESET_COLOR_PALETTES,
  resolveActivePalette,
  type ElementColorPalette,
  type NamedColorPalette,
} from '@discogs-graph/shared';
import {
  getAllReleases,
  loadSettings,
  replaceAllReleases,
  saveSettings,
  type FontPreset,
  type MobileSettings,
  type StoredRelease,
  type ThemeMode,
} from './storage';
import { buildDemoReleases, runMobileProgressiveSync, type SyncProgress } from './discogs';
import { buildMobileGraph, type MobNode, type MobNodeType } from './graph';
import { getMobileMessages } from './i18n';
import { getMobileRecommendations, type MobileRecResult } from './recommender';
import { exportKinkogsBackup, importKinkogsBackup } from './backup';
import { GraphView } from './GraphView';

const FONT_CONFIG: Record<FontPreset, { uiScale: number; labelSize: number; labelWeight: string; key: 'fontNormal' | 'fontLarge' | 'fontXLarge' | 'fontXXLarge' }> = {
  normal: { uiScale: 1, labelSize: 13, labelWeight: 'normal', key: 'fontNormal' },
  large: { uiScale: 1.12, labelSize: 16, labelWeight: '500', key: 'fontLarge' },
  xlarge: { uiScale: 1.24, labelSize: 19, labelWeight: '600', key: 'fontXLarge' },
  xxlarge: { uiScale: 1.32, labelSize: 22, labelWeight: '800', key: 'fontXXLarge' },
};

export function App() {
  const t = useMemo(() => getMobileMessages(), []);
  const [settings, setSettings] = useState<MobileSettings>(() => loadSettings());
  const [releases, setReleases] = useState<StoredRelease[]>([]);
  const [view, setView] = useState<'setup' | 'graph'>('setup');
  const [username, setUsername] = useState(settings.username);
  const [token, setToken] = useState('');
  const [progress, setProgress] = useState<SyncProgress>({ phase: 'idle', completed: 0, total: 0, currentTitle: '' });
  const [error, setError] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [includeTokenBackup, setIncludeTokenBackup] = useState(false);
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const [splash, setSplash] = useState<'show' | 'fading' | 'hidden'>('show');

  const handleExportBackup = async () => {
    setBackupStatus(null);
    setError(null);
    try {
      const res = await exportKinkogsBackup(includeTokenBackup);
      if (res.saved) {
        setBackupStatus(`${res.count} ${t.exportDone}`);
      }
    } catch (err) {
      setError(`${t.backupError}: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleImportBackup = async () => {
    setBackupStatus(null);
    setError(null);
    try {
      const res = await importKinkogsBackup();
      if (res.restored && res.releases && res.settings) {
        setReleases(res.releases);
        setSettings(res.settings);
        setUsername(res.settings.username);
        setLivePaletteColors({ ...resolveActivePalette(res.settings.activePaletteId, res.settings.customPalettes).colors });
        setBackupStatus(`${res.count} ${t.importDone}`);
        if (res.releases.length > 0) setView('graph');
      }
    } catch (err) {
      setError(`${t.backupError}: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleCopyTokenUrl = async () => {
    const url = 'https://www.discogs.com/settings/developers';
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(true);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedUrl(true);
    }
    window.setTimeout(() => setCopiedUrl(false), 2200);
  };

  const [axes, setAxes] = useState<MobNodeType[]>(['work', 'person', 'label', 'decade', 'style']);
  const [showAll, setShowAll] = useState(false);
  const [includeOther, setIncludeOther] = useState(false);
  const [includeVarious, setIncludeVarious] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [nodeHistory, setNodeHistory] = useState<string[]>([]);
  const [focusRequest, setFocusRequest] = useState<{ nodeId: string; seq: number } | null>(null);
  const [recOpen, setRecOpen] = useState(false);
  const [recLoading, setRecLoading] = useState(false);
  const [recResult, setRecResult] = useState<MobileRecResult | null>(null);
  const [isAutoSpotlight, setIsAutoSpotlight] = useState(false);
  const [paletteEditorOpen, setPaletteEditorOpen] = useState(false);
  const [customPaletteName, setCustomPaletteName] = useState('');
  const activePaletteId = settings.activePaletteId ?? DEFAULT_PALETTE_ID;
  const customPalettes = settings.customPalettes ?? [];
  const [livePaletteColors, setLivePaletteColors] = useState<ElementColorPalette>(() =>
    resolveActivePalette(settings.activePaletteId, settings.customPalettes).colors
  );
  const isJaUi = typeof navigator !== 'undefined' && (navigator.language || '').toLowerCase().startsWith('ja');

  const handleSelectPalette = (id: string) => {
    const resolved = resolveActivePalette(id, customPalettes);
    setLivePaletteColors({ ...resolved.colors });
    setSettings(saveSettings({ activePaletteId: resolved.id }));
  };

  const handleSaveCustomPalette = (name: string) => {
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
    setSettings(saveSettings({ activePaletteId: nextId, customPalettes: nextCustoms }));
    setCustomPaletteName('');
  };

  const handleDeleteCustomPalette = (id: string) => {
    const nextCustoms = customPalettes.filter((p) => p.id !== id);
    const nextId = activePaletteId === id ? DEFAULT_PALETTE_ID : activePaletteId;
    if (activePaletteId === id) {
      setLivePaletteColors({ ...resolveActivePalette(DEFAULT_PALETTE_ID, nextCustoms).colors });
    }
    setSettings(saveSettings({ activePaletteId: nextId, customPalettes: nextCustoms }));
  };

  const [search, setSearch] = useState('');
  const [systemLight, setSystemLight] = useState(() => window.matchMedia?.('(prefers-color-scheme: light)').matches ?? false);
  const stopRef = useRef(false);
  const focusSeqRef = useRef(0);
  const lastActivityRef = useRef(Date.now());
  const lastSpotlightAtRef = useRef(0);
  const lastSpotlightNodeIdRef = useRef<string | null>(null);
  const idleSpotlightEnabled = settings.idleSpotlight !== false;

  const resolvedTheme: 'dark' | 'light' =
    settings.themeMode === 'system' ? (systemLight ? 'light' : 'dark') : settings.themeMode;

  useEffect(() => {
    const f1 = window.setTimeout(() => setSplash('fading'), 1050);
    const f2 = window.setTimeout(() => setSplash('hidden'), 1520);
    return () => { window.clearTimeout(f1); window.clearTimeout(f2); };
  }, []);

  useEffect(() => {
    const mql = window.matchMedia?.('(prefers-color-scheme: light)');
    if (!mql) return;
    const fn = (e: MediaQueryListEvent) => setSystemLight(e.matches);
    mql.addEventListener('change', fn);
    return () => mql.removeEventListener('change', fn);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    const fp = FONT_CONFIG[settings.fontPreset];
    document.documentElement.style.setProperty('--ui-scale', String(fp.uiScale));
    document.documentElement.dataset.fontPreset = settings.fontPreset;
  }, [resolvedTheme, settings.fontPreset]);

  useEffect(() => {
    void getAllReleases().then((rels) => {
      setReleases(rels);
      if (rels.length > 0) setView('graph');
    });
  }, []);

  // 別アプリ／別タブから戻った際にバックグラウンド取得済みの最新クレジットがある場合のみ反映
  const releasesCountKeyRef = useRef('');
  useEffect(() => {
    const c = releases.filter((r) => r.creditsSynced).length;
    const m = releases.filter((r) => r.masterSynced).length;
    releasesCountKeyRef.current = `${releases.length}:${c}:${m}`;
  }, [releases]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void getAllReleases().then((rels) => {
          if (rels.length === 0) return;
          const c = rels.filter((r) => r.creditsSynced).length;
          const m = rels.filter((r) => r.masterSynced).length;
          const nextKey = `${rels.length}:${c}:${m}`;
          if (nextKey !== releasesCountKeyRef.current) {
            setReleases(rels);
          }
        });
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const graph = useMemo(
    () => buildMobileGraph(releases, { axes, includeOtherCredits: includeOther, includeVarious }),
    [releases, axes, includeOther, includeVarious]
  );

  const nodeById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);
  const selectedNode: MobNode | null = selectedNodeId ? nodeById.get(selectedNodeId) ?? null : null;

  const navigateToNode = (id: string | null, shouldFocus = false) => {
    if (!id) {
      setSelectedNodeId(null);
      setNodeHistory([]);
      return;
    }
    setSelectedNodeId((prev) => {
      if (prev && prev !== id) {
        setNodeHistory((h) => (h[h.length - 1] === prev ? h : [...h.slice(-29), prev]));
      }
      return id;
    });
    if (shouldFocus) {
      focusSeqRef.current += 1;
      setFocusRequest({ nodeId: id, seq: focusSeqRef.current });
    }
  };

  const handleBackNode = () => {
    setNodeHistory((prev) => {
      if (prev.length === 0) return prev;
      const targetId = prev[prev.length - 1];
      setSelectedNodeId(targetId);
      focusSeqRef.current += 1;
      setFocusRequest({ nodeId: targetId, seq: focusSeqRef.current });
      return prev.slice(0, -1);
    });
  };

  const runRecommendations = async (targetNode: MobNode | null, auto: boolean) => {
    setRecOpen(true);
    setFilterOpen(false);
    setRecLoading(true);
    setIsAutoSpotlight(auto);
    try {
      const res = await getMobileRecommendations({
        releases,
        anchorNode: targetNode,
        token: settings.token,
        isDemo: settings.isDemo,
      });
      setRecResult(res);
    } finally {
      setRecLoading(false);
    }
  };

  // 無操作 1 分ごとのランダムフォーカス & おすすめ3枚自動提示（デフォルト ON）
  useEffect(() => {
    if (view !== 'graph' || !idleSpotlightEnabled) return;

    const markActive = () => {
      lastActivityRef.current = Date.now();
    };
    let lastMoveStamp = 0;
    const onMove = () => {
      const now = Date.now();
      if (now - lastMoveStamp > 400) {
        lastMoveStamp = now;
        lastActivityRef.current = now;
      }
    };

    window.addEventListener('pointerdown', markActive, { passive: true });
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('touchstart', markActive, { passive: true });
    window.addEventListener('wheel', markActive, { passive: true });
    window.addEventListener('keydown', markActive, { passive: true });

    const interval = window.setInterval(() => {
      if (document.hidden || recLoading) return;
      const now = Date.now();
      if (now - Math.max(lastActivityRef.current, lastSpotlightAtRef.current) < 60_000) return;
      if (graph.nodes.length === 0) return;

      const workNodes = graph.nodes.filter((n) => n.type === 'work');
      const pool = workNodes.length > 0 ? workNodes : graph.nodes;
      const candidates =
        pool.length > 1 ? pool.filter((n) => n.id !== lastSpotlightNodeIdRef.current) : pool;
      const picked = candidates[Math.floor(Math.random() * candidates.length)];
      if (!picked) return;

      lastSpotlightAtRef.current = now;
      lastSpotlightNodeIdRef.current = picked.id;
      setSelectedNodeId(picked.id);
      focusSeqRef.current += 1;
      setFocusRequest({ nodeId: picked.id, seq: focusSeqRef.current });
      void runRecommendations(picked, true);
    }, 2000);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('pointerdown', markActive);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('touchstart', markActive);
      window.removeEventListener('wheel', markActive);
      window.removeEventListener('keydown', markActive);
    };
  }, [view, idleSpotlightEnabled, graph.nodes, recLoading, releases, settings.token, settings.isDemo]);

  const isSyncing = progress.phase === 'list' || progress.phase === 'details' || progress.phase === 'masters';
  const hasUnfinished = !isSyncing && releases.length > 0 && !settings.isDemo && releases.some((r) => !r.creditsSynced);

  const startSync = async (resumeOnly: boolean) => {
    setError(null);
    const u = username.trim();
    const tkn = token.trim() || settings.token;
    if (!u || !tkn) { setError(t.missingCreds); return; }
    const saved = saveSettings({ username: u, token: tkn });
    setSettings(saved);
    if (token.trim()) setToken('');
    stopRef.current = false;
    setProgress({ phase: resumeOnly ? 'details' : 'list', completed: 0, total: 0, currentTitle: 'Starting…' });

    try {
      await runMobileProgressiveSync({
        username: u,
        token: tkn,
        resumeOnly,
        shouldStop: () => stopRef.current,
        onProgress: setProgress,
        onDataUpdated: (rels, initialReady) => {
          setReleases(rels);
          if (initialReady && rels.length > 0) setView('graph');
        },
      });
      setSettings(loadSettings());
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      setProgress((p) => ({ ...p, phase: 'error', error: msg }));
    }
  };

  const handleDemo = async () => {
    setError(null);
    stopRef.current = true;
    const demo = buildDemoReleases(160);
    await replaceAllReleases(demo);
    setSettings(saveSettings({ isDemo: true, lastSyncedAt: new Date().toISOString() }));
    setReleases(demo);
    setProgress({ phase: 'idle', completed: 0, total: 0, currentTitle: '' });
    setView('graph');
  };

  const searchResults = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return graph.nodes.filter((n) => n.label.toLowerCase().includes(q)).slice(0, 8);
  }, [search, graph.nodes]);

  const relatedNeighbors = useMemo(() => {
    if (!selectedNode) return [];
    const list: MobNode[] = [];
    const seen = new Set<string>();
    for (const e of graph.edges) {
      const otherId = e.source === selectedNode.id ? e.target : e.target === selectedNode.id ? e.source : null;
      if (!otherId || seen.has(otherId)) continue;
      seen.add(otherId);
      const o = nodeById.get(otherId);
      if (o) list.push(o);
    }
    return list.sort((a, b) => b.weight - a.weight).slice(0, 20);
  }, [selectedNode, graph.edges, nodeById]);

  const fpCfg = FONT_CONFIG[settings.fontPreset];
  const axesMeta: Array<{ id: MobNodeType; label: string; color: string }> = [
    { id: 'person', label: t.person, color: livePaletteColors.both },
    { id: 'decade', label: t.decade, color: livePaletteColors.decade },
    { id: 'label', label: t.label, color: livePaletteColors.label },
    { id: 'style', label: t.style, color: livePaletteColors.style },
    { id: 'work', label: t.work, color: livePaletteColors.work },
  ];

  const splashEl = splash !== 'hidden' && (
    <div className={`splash-overlay ${splash === 'fading' ? 'fading' : ''}`} onClick={() => setSplash('hidden')}>
      <img className="splash-logo" src="./kinkogs-logo.png" alt="Kinkogs" />
      <div className="splash-tagline">{t.tagline}</div>
    </div>
  );

  if (view === 'setup') {
    return (
      <>
        <div className="setup-screen">
          <div className="setup-card">
            <div className="logo-pill"><img src="./kinkogs-logo.png" alt="Kinkogs" /></div>
            <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>{t.subtitle}</p>
            <input className="text-input" placeholder={t.usernamePlaceholder} value={username} onChange={(e) => setUsername(e.target.value)} />
            <input className="text-input" type="password" placeholder={settings.token ? t.tokenSaved : t.tokenPlaceholder} value={token} onChange={(e) => setToken(e.target.value)} />
            <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--bg-input)', border: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 7 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)' }}>{t.tokenHelpTitle}</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>{t.tokenHelpBody}</div>
              <button type="button" className="btn btn-sm" onClick={() => void handleCopyTokenUrl()} style={{ alignSelf: 'flex-start' }}>
                {copiedUrl ? <Check size={13} color="#34d399" /> : <Copy size={13} />}
                <span>{copiedUrl ? t.copiedTokenUrl : `${t.copyTokenUrl} (discogs.com/settings/developers)`}</span>
              </button>
            </div>
            {error && <div style={{ color: '#fda4af', fontSize: 12.5 }}>{error}</div>}
            {isSyncing && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ fontSize: 12, color: '#38bdf8' }}>{t.bgList}: {progress.completed}/{progress.total || '?'}</div>
                <div className="progress-track"><div className="progress-fill" style={{ width: `${progress.total ? Math.min(100, Math.round((progress.completed / progress.total) * 100)) : 5}%` }} /></div>
              </div>
            )}
            <button className="btn btn-primary" disabled={isSyncing} onClick={() => void startSync(false)}>
              <Play size={15} /> {t.startSync}
            </button>
            <button className="btn" onClick={() => void handleDemo()}>
              <Sparkles size={15} color="#fde047" /> {t.loadDemo}
            </button>
            <button className="btn btn-sm" onClick={() => void handleImportBackup()}>
              <Upload size={14} /> {t.importBackup}
            </button>
            {backupStatus && <div style={{ color: '#34d399', fontSize: 12.5 }}>{backupStatus}</div>}
            {releases.length > 0 && (
              <button className="btn btn-sm" onClick={() => setView('graph')}>Back to Graph</button>
            )}
          </div>
        </div>
        {splashEl}
      </>
    );
  }

  return (
    <div className="app-shell">
      <GraphView
        nodes={graph.nodes}
        edges={graph.edges}
        selectedNodeId={selectedNodeId}
        showAll={showAll}
        labelSize={fpCfg.labelSize}
        labelWeight={fpCfg.labelWeight}
        resolvedTheme={resolvedTheme}
        palette={livePaletteColors}
        focusRequest={focusRequest}
        onSelectNode={(id) => {
          navigateToNode(id);
          if (id) {
            setFilterOpen(false);
            setRecOpen(false);
            setIsAutoSpotlight(false);
          }
        }}
      />

      {/* 上部バー */}
      <div className="topbar">
        <button className="btn btn-sm" onClick={() => { setFilterOpen((v) => !v); setSelectedNodeId(null); setRecOpen(false); }}>
          <SlidersHorizontal size={15} /> {t.filters}
        </button>
        <div style={{ position: 'relative', flex: 1 }}>
          <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
          <input className="text-input" style={{ padding: '7px 10px 7px 30px' }} placeholder={t.searchPlaceholder} value={search} onChange={(e) => setSearch(e.target.value)} />
          {searchResults.length > 0 && (
            <div style={{ position: 'absolute', top: 'calc(100% + 6px)', left: 0, right: 0, background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 10, padding: 4, zIndex: 40 }}>
              {searchResults.map((m) => (
                <button key={m.id} className="chip-row" style={{ border: 'none', marginBottom: 2 }} onClick={() => { navigateToNode(m.id, true); setSearch(''); setFilterOpen(false); setRecOpen(false); }}>
                  <span>{m.label}</span>
                  <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>{m.weight}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <button className="btn btn-sm" onClick={() => void runRecommendations(selectedNode, false)} aria-label={t.recommend}>
          <Sparkles size={15} color="#fde047" />
        </button>
      </div>

      {/* バックグラウンド同期ピル */}
      {(isSyncing || hasUnfinished) && (
        <div className="bg-sync-pill">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: isSyncing ? '#38bdf8' : '#fbbf24' }}>
              {progress.phase === 'masters' ? t.bgMasters : isSyncing ? t.bgDetails : t.bgPaused}
              {progress.total > 0 && ` (${progress.completed}/${progress.total})`}
            </span>
            {isSyncing ? (
              <button className="btn btn-sm" onClick={() => { stopRef.current = true; }}><Pause size={12} /> {t.pause}</button>
            ) : (
              <button className="btn btn-sm" onClick={() => void startSync(true)}><Play size={12} /> {t.resume}</button>
            )}
          </div>
          {progress.total > 0 && (
            <div className="progress-track"><div className="progress-fill" style={{ width: `${Math.min(100, Math.round((progress.completed / Math.max(1, progress.total)) * 100))}%` }} /></div>
          )}
        </div>
      )}

      {/* フィルタボトムシート */}
      {filterOpen && (
        <div className="bottom-sheet">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong>{t.filters}</strong>
            <button className="btn btn-sm" onClick={() => setFilterOpen(false)}><X size={16} /></button>
          </div>
          <div>
            <p className="section-h">{t.themeMode}</p>
            <div className="segmented">
              {(['system', 'light', 'dark'] as ThemeMode[]).map((m) => (
                <button key={m} className={settings.themeMode === m ? 'active' : ''} onClick={() => setSettings(saveSettings({ themeMode: m }))}>
                  {t[m]}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="section-h">{t.fontSize}</p>
            <div className="segmented">
              {(['normal', 'large', 'xlarge', 'xxlarge'] as FontPreset[]).map((fp) => (
                <button key={fp} className={settings.fontPreset === fp ? 'active' : ''} onClick={() => setSettings(saveSettings({ fontPreset: fp }))}>
                  {t[FONT_CONFIG[fp].key]}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <p className="section-h" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Palette size={13} /> {t.colorSet}
              </p>
              <button className="btn btn-sm" style={{ padding: '4px 9px', fontSize: 11.5 }} onClick={() => setPaletteEditorOpen((v) => !v)}>
                {paletteEditorOpen ? t.closeEditor : t.customEdit}
              </button>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {[...PRESET_COLOR_PALETTES, ...customPalettes].map((pal) => {
                const active = activePaletteId === pal.id;
                return (
                  <div key={pal.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                    <button
                      className={`axis-chip ${active ? 'active' : ''}`}
                      onClick={() => handleSelectPalette(pal.id)}
                      style={{ gap: 5 }}
                    >
                      <span style={{ display: 'inline-flex', gap: 2 }}>
                        <span className="dot" style={{ background: pal.colors.artist, width: 6, height: 6 }} />
                        <span className="dot" style={{ background: pal.colors.producer, width: 6, height: 6 }} />
                        <span className="dot" style={{ background: pal.colors.decade, width: 6, height: 6 }} />
                        <span className="dot" style={{ background: pal.colors.label, width: 6, height: 6 }} />
                      </span>
                      <span>{pal.name}</span>
                    </button>
                    {pal.isCustom && (
                      <button
                        className="btn btn-sm"
                        style={{ padding: 5, borderRadius: 8 }}
                        onClick={() => handleDeleteCustomPalette(pal.id)}
                        aria-label={`Delete ${pal.name}`}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            {paletteEditorOpen && (
              <div style={{ marginTop: 8, padding: 10, borderRadius: 10, background: 'var(--bg-input)', border: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  {PALETTE_ELEMENT_KEYS.filter((el) => el.key !== 'recommendation').map((el) => (
                    <label key={el.key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, fontSize: 12, color: 'var(--text-secondary)' }}>
                      <span>{isJaUi ? el.labelJa : el.labelEn}</span>
                      <input
                        type="color"
                        value={livePaletteColors[el.key]}
                        onChange={(e) => setLivePaletteColors((prev) => ({ ...prev, [el.key]: e.target.value }))}
                        style={{ width: 28, height: 24, padding: 0, border: '1px solid var(--border)', borderRadius: 6, background: 'transparent' }}
                      />
                    </label>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="text-input"
                    style={{ padding: '7px 10px', fontSize: 12.5 }}
                    placeholder={t.customNamePlaceholder}
                    value={customPaletteName}
                    onChange={(e) => setCustomPaletteName(e.target.value)}
                  />
                  <button
                    className="btn btn-sm"
                    disabled={!customPaletteName.trim()}
                    onClick={() => {
                      const trimmed = customPaletteName.trim();
                      if (trimmed) handleSaveCustomPalette(trimmed);
                    }}
                  >
                    <Check size={13} /> {t.savePalette}
                  </button>
                </div>
              </div>
            )}
          </div>
          <div>
            <p className="section-h">{t.axes}</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {axesMeta.map((a) => {
                const active = axes.includes(a.id);
                return (
                  <button key={a.id} className={`axis-chip ${active ? 'active' : ''}`} onClick={() => setAxes((prev) => prev.includes(a.id) ? (prev.length > 1 ? prev.filter((x) => x !== a.id) : prev) : [...prev, a.id])}>
                    <span className="dot" style={{ background: active ? a.color : '#64748b' }} /> {a.label}
                  </button>
                );
              })}
            </div>
          </div>
          <label className="chip-row"><span>{t.showAll}</span><input type="checkbox" checked={showAll} onChange={() => setShowAll((v) => !v)} /></label>
          <label className="chip-row"><span>{t.otherCredits}</span><input type="checkbox" checked={includeOther} onChange={() => setIncludeOther((v) => !v)} /></label>
          <label className="chip-row"><span>{t.various}</span><input type="checkbox" checked={includeVarious} onChange={() => setIncludeVarious((v) => !v)} /></label>
          <label className="chip-row"><span>{t.idleSpotlight}</span><input type="checkbox" checked={idleSpotlightEnabled} onChange={() => { lastActivityRef.current = Date.now(); setSettings(saveSettings({ idleSpotlight: !idleSpotlightEnabled })); }} /></label>
          {graph.topProducers.length > 0 && (
            <div>
              <p className="section-h">{t.topProducers}</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                {graph.topProducers.slice(0, 5).map((p) => (
                  <button key={p.id} className="chip-row" onClick={() => { setSelectedNodeId(p.id); setFilterOpen(false); }}>
                    <span>{p.label}</span><span style={{ color: '#f59e0b', fontWeight: 700 }}>{p.count}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div style={{ padding: 10, borderRadius: 10, background: 'var(--bg-input)', border: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 7 }}>
            <p className="section-h" style={{ margin: 0 }}>{t.backupTitle}</p>
            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 11.5, color: 'var(--text-secondary)' }}>
              <span>{t.includeTokenLabel}</span>
              <input type="checkbox" checked={includeTokenBackup} onChange={() => setIncludeTokenBackup((v) => !v)} />
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              <button className="btn btn-sm" onClick={() => void handleExportBackup()}>
                <Download size={13} /> {t.exportBackup}
              </button>
              <button className="btn btn-sm" onClick={() => void handleImportBackup()}>
                <Upload size={13} /> {t.importBackup}
              </button>
            </div>
            {backupStatus && <div style={{ fontSize: 11.5, color: '#34d399' }}>{backupStatus}</div>}
          </div>
          <button className="btn" onClick={() => { setFilterOpen(false); setView('setup'); }}>{t.settings}</button>
        </div>
      )}

      {/* 詳細ボトムシート */}
      {selectedNode && !filterOpen && !recOpen && (
        <div className="bottom-sheet">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 17 }}>{selectedNode.label}</h2>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                {t.connections}: {selectedNode.weight}
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              {nodeHistory.length > 0 && (
                <button className="btn btn-sm" onClick={handleBackNode} aria-label={t.back} title={t.back}>
                  <ArrowLeft size={16} />
                </button>
              )}
              <button className="btn btn-sm" onClick={() => { setSelectedNodeId(null); setNodeHistory([]); }} aria-label={t.close} title={t.close}><X size={16} /></button>
            </div>
          </div>
          {selectedNode.type === 'work' && (
            selectedNode.coverUrl || selectedNode.thumbUrl
              ? <img className="cover-square" src={selectedNode.coverUrl || selectedNode.thumbUrl || ''} alt={selectedNode.label} />
              : <div className="cover-square" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 6, color: 'var(--text-muted)' }}><Disc3 size={32} />{t.noCover}</div>
          )}
          {selectedNode.type === 'work' && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <div className="chip-row" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
                <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{t.origYear}</span>
                <strong>{selectedNode.year ?? '—'}</strong>
              </div>
              <div className="chip-row" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
                <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{t.pressYear}</span>
                <strong>{selectedNode.releaseYear ?? '—'}</strong>
              </div>
            </div>
          )}
          {relatedNeighbors.length > 0 && (
            <div>
              <p className="section-h">{t.related}</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                {relatedNeighbors.map((n) => (
                  <button key={n.id} className="chip-row" onClick={() => navigateToNode(n.id, true)}>
                    <span>{n.label}</span><span style={{ color: 'var(--text-muted)', fontSize: 11 }}>{n.type}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {selectedNode.discogsId && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button className="btn btn-primary" onClick={() => void runRecommendations(selectedNode, false)}>
                <Sparkles size={14} /> {t.recommend}
              </button>
              <a
                className="btn"
                style={{ textDecoration: 'none' }}
                href={
                  selectedNode.type === 'person'
                    ? `https://www.discogs.com/artist/${selectedNode.discogsId}`
                    : selectedNode.type === 'label'
                      ? `https://www.discogs.com/label/${selectedNode.discogsId}`
                      : selectedNode.id.startsWith('work:m:')
                        ? `https://www.discogs.com/master/${selectedNode.discogsId}`
                        : `https://www.discogs.com/release/${selectedNode.discogsId}`
                }
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink size={14} /> {t.openDiscogs}
              </a>
            </div>
          )}
        </div>
      )}

      {/* おすすめ3枚ボトムシート */}
      {recOpen && !filterOpen && (
        <div className="bottom-sheet">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Sparkles size={17} color="#fde047" />
              <strong style={{ fontSize: 16 }}>{t.recTitle}</strong>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {selectedNode && (
                <button className="btn btn-sm" onClick={() => { setRecOpen(false); setIsAutoSpotlight(false); }} aria-label={t.back} title={t.back}>
                  <ArrowLeft size={16} />
                </button>
              )}
              <button className="btn btn-sm" onClick={() => { setRecOpen(false); setIsAutoSpotlight(false); }} aria-label={t.close} title={t.close}><X size={16} /></button>
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {isAutoSpotlight && (
              <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 999, background: 'rgba(253,224,71,0.16)', color: '#fde047', border: '1px solid rgba(253,224,71,0.4)' }}>
                {t.recAutoBadge}
              </span>
            )}
            <span style={{ fontSize: 11, padding: '3px 8px', borderRadius: 999, background: 'var(--bg-input)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}>
              {t.recBasis}: {recResult?.basisLabel ?? selectedNode?.label ?? '—'}
            </span>
          </div>
          {recResult?.isOfflineOrDemo && (
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{t.recOfflineHint}</div>
          )}
          {recLoading ? (
            <div style={{ padding: '18px 0', textAlign: 'center', color: 'var(--text-secondary)', fontSize: 13 }}>{t.recLoading}</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {(recResult?.items ?? []).map((item) => {
                const slotLabel = item.slot === 'classic' ? t.slotClassic : item.slot === 'producer_link' ? t.slotProducer : t.slotDiscovery;
                const slotColor = item.slot === 'classic' ? '#38bdf8' : item.slot === 'producer_link' ? '#f59e0b' : '#34d399';
                return (
                  <a
                    key={item.id}
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ textDecoration: 'none', color: 'inherit', display: 'flex', gap: 10, padding: 10, borderRadius: 12, background: 'var(--bg-input)', border: '1px solid var(--border)', alignItems: 'center' }}
                  >
                    {item.thumbUrl ? (
                      <img src={item.thumbUrl} alt={item.title} style={{ width: 58, height: 58, objectFit: 'cover', borderRadius: 8, flexShrink: 0 }} />
                    ) : (
                      <div style={{ width: 58, height: 58, borderRadius: 8, background: 'rgba(148,163,184,0.14)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        <Disc3 size={22} color={slotColor} />
                      </div>
                    )}
                    <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <span style={{ fontSize: 10.5, fontWeight: 700, color: slotColor }}>{slotLabel}</span>
                      <span style={{ fontSize: 13.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.title}</span>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.artist}{item.year ? ` (${item.year})` : ''}
                      </span>
                      <span style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.35 }}>{item.reason}</span>
                    </div>
                    <ExternalLink size={14} color="var(--text-muted)" />
                  </a>
                );
              })}
            </div>
          )}
          <button className="btn btn-sm" disabled={recLoading} onClick={() => void runRecommendations(selectedNode, false)}>
            <Sparkles size={13} /> {t.recReroll}
          </button>
        </div>
      )}

      {/* 右下常時表示 Kinkogs ロゴ */}
      {!filterOpen && !selectedNode && !recOpen && (
        <div className="brand-watermark"><img src="./kinkogs-logo.png" alt="Kinkogs" /></div>
      )}

      {splashEl}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, Disc3, ExternalLink, Palette, Search, SlidersHorizontal, Sparkles, Trash2, X } from 'lucide-react';
import {
  DEFAULT_PALETTE_ID,
  PALETTE_ELEMENT_KEYS,
  PRESET_COLOR_PALETTES,
  resolveActivePalette,
  type ElementColorPalette,
  type NamedColorPalette,
} from '@discogs-graph/shared';
import {
  clearFocusNodeRequest,
  DEFAULT_SYNC_STATUS,
  getAllReleases,
  getSessionReturnState,
  loadSettings,
  loadSyncStatus,
  saveSettings,
  type BackgroundSyncStatus,
  type ExtensionSettings,
  type FontPreset,
  type SessionReturnState,
  type StoredRelease,
  type ThemeMode,
} from './storage';
import { buildExtGraph, type ExtNode, type ExtNodeType } from './graph';
import { getExtRecommendations, type ExtRecResult } from './recommender';
import { GraphView } from './components/GraphView';
import { getMessages } from './i18n';

const FONT_CONFIG: Record<FontPreset, { uiScale: number; labelSize: number; labelWeight: string; nameKey: 'fontNormal' | 'fontLarge' | 'fontXLarge' | 'fontXXLarge' }> = {
  normal: { uiScale: 1, labelSize: 13, labelWeight: 'normal', nameKey: 'fontNormal' },
  large: { uiScale: 1.15, labelSize: 16, labelWeight: '500', nameKey: 'fontLarge' },
  xlarge: { uiScale: 1.3, labelSize: 19, labelWeight: '600', nameKey: 'fontXLarge' },
  xxlarge: { uiScale: 1.4, labelSize: 22, labelWeight: '800', nameKey: 'fontXXLarge' },
};

const AXES_META: Array<{ id: ExtNodeType; labelKey: 'axisPerson' | 'axisDecade' | 'axisLabel' | 'axisStyle' | 'axisWork' }> = [
  { id: 'person', labelKey: 'axisPerson' },
  { id: 'decade', labelKey: 'axisDecade' },
  { id: 'label', labelKey: 'axisLabel' },
  { id: 'style', labelKey: 'axisStyle' },
  { id: 'work', labelKey: 'axisWork' },
];

export function FullApp() {
  const t = useMemo(() => getMessages(), []);
  const [settings, setSettings] = useState<ExtensionSettings | null>(null);
  const [releases, setReleases] = useState<StoredRelease[]>([]);
  const [returnState, setReturnState] = useState<SessionReturnState>({
    returnTabId: null,
    returnWindowId: null,
    focusNodeId: null,
  });
  const [axes, setAxes] = useState<ExtNodeType[]>(['work', 'person', 'label', 'decade', 'style']);
  const [showAll, setShowAll] = useState(false);
  const [includeOther, setIncludeOther] = useState(false);
  const [includeVarious, setIncludeVarious] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(true);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [nodeHistory, setNodeHistory] = useState<string[]>([]);
  const [focusRequest, setFocusRequest] = useState<{ nodeId: string; seq: number } | null>(null);
  const [paletteEditorOpen, setPaletteEditorOpen] = useState(false);
  const [customPaletteName, setCustomPaletteName] = useState('');
  const [livePaletteColors, setLivePaletteColors] = useState<ElementColorPalette>(
    () => resolveActivePalette(DEFAULT_PALETTE_ID, []).colors
  );
  const [recOpen, setRecOpen] = useState(false);
  const [recLoading, setRecLoading] = useState(false);
  const [recResult, setRecResult] = useState<ExtRecResult | null>(null);
  const [isAutoSpotlight, setIsAutoSpotlight] = useState(false);
  const [search, setSearch] = useState('');
  const [syncStatus, setSyncStatus] = useState<BackgroundSyncStatus>(DEFAULT_SYNC_STATUS);
  const lastVersionRef = useRef(0);
  const focusSeqRef = useRef(0);
  const lastActivityRef = useRef(Date.now());
  const lastSpotlightAtRef = useRef(0);
  const lastSpotlightNodeIdRef = useRef<string | null>(null);
  const isJaUi = typeof navigator !== 'undefined' && (navigator.language || '').toLowerCase().startsWith('ja');
  const [systemLight, setSystemLight] = useState(
    () => window.matchMedia?.('(prefers-color-scheme: light)').matches ?? false
  );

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

  useEffect(() => {
    (async () => {
      const [cfg, rels, ret, curTab, st] = await Promise.all([
        loadSettings(),
        getAllReleases(),
        getSessionReturnState(),
        chrome.tabs.getCurrent(),
        loadSyncStatus(),
      ]);
      setSettings(cfg);
      setReleases(rels);
      setSyncStatus(st);
      setLivePaletteColors({ ...resolveActivePalette(cfg.activePaletteId, cfg.customPalettes).colors });
      lastVersionRef.current = st.dataVersion;
      setReturnState({
        ...ret,
        returnWindowId: ret.returnWindowId ?? curTab?.windowId ?? null,
      });
      if (ret.focusNodeId) {
        setSelectedNodeId(ret.focusNodeId);
        await clearFocusNodeRequest();
      }
    })();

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
      if (next.dataVersion > lastVersionRef.current) {
        lastVersionRef.current = next.dataVersion;
        void getAllReleases().then(setReleases);
      }
    };
    chrome.storage.onChanged.addListener(onStorageChange);
    return () => chrome.storage.onChanged.removeListener(onStorageChange);
  }, []);

  const graph = useMemo(
    () => buildExtGraph(releases, { axes, includeOtherCredits: includeOther, includeVarious }),
    [releases, axes, includeOther, includeVarious]
  );

  const nodeById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);
  const selectedNode: ExtNode | null = selectedNodeId ? nodeById.get(selectedNodeId) ?? null : null;
  const relatedNeighbors = useMemo(() => {
    if (!selectedNode) return [];
    const list: ExtNode[] = [];
    const seen = new Set<string>();
    for (const e of graph.edges) {
      const otherId = e.source === selectedNode.id ? e.target : e.target === selectedNode.id ? e.source : null;
      if (!otherId || seen.has(otherId)) continue;
      seen.add(otherId);
      const o = nodeById.get(otherId);
      if (o) list.push(o);
    }
    return list.sort((a, b) => b.weight - a.weight).slice(0, 18);
  }, [selectedNode, graph.edges, nodeById]);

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

  const runRecommendations = async (targetNode: ExtNode | null, auto: boolean) => {
    setRecOpen(true);
    setRecLoading(true);
    setIsAutoSpotlight(auto);
    try {
      const res = await getExtRecommendations({
        releases,
        anchorNode: targetNode,
        token: settings?.token ?? '',
        isDemo: Boolean(settings?.isDemo),
      });
      setRecResult(res);
    } finally {
      setRecLoading(false);
    }
  };

  const idleSpotlightEnabled = settings?.idleSpotlight !== false;

  useEffect(() => {
    if (!idleSpotlightEnabled) return;
    const markActive = () => { lastActivityRef.current = Date.now(); };
    let lastMoveStamp = 0;
    const onMove = () => {
      const now = Date.now();
      if (now - lastMoveStamp > 400) { lastMoveStamp = now; lastActivityRef.current = now; }
    };
    window.addEventListener('pointerdown', markActive, { passive: true });
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('wheel', markActive, { passive: true });
    window.addEventListener('keydown', markActive, { passive: true });

    const interval = window.setInterval(() => {
      if (document.hidden || recLoading || graph.nodes.length === 0) return;
      const now = Date.now();
      if (now - Math.max(lastActivityRef.current, lastSpotlightAtRef.current) < 60_000) return;
      const workNodes = graph.nodes.filter((n) => n.type === 'work');
      const pool = workNodes.length > 0 ? workNodes : graph.nodes;
      const candidates = pool.length > 1 ? pool.filter((n) => n.id !== lastSpotlightNodeIdRef.current) : pool;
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
      window.removeEventListener('wheel', markActive);
      window.removeEventListener('keydown', markActive);
    };
  }, [idleSpotlightEnabled, graph.nodes, recLoading, releases, settings?.token, settings?.isDemo]);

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

  const searchMatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return graph.nodes.filter((n) => n.label.toLowerCase().includes(q)).slice(0, 8);
  }, [search, graph.nodes]);

  const toggleAxis = (a: ExtNodeType) => {
    setAxes((prev) => (prev.includes(a) ? (prev.length > 1 ? prev.filter((x) => x !== a) : prev) : [...prev, a]));
  };

  const updateTheme = async (mode: ThemeMode) => {
    setSettings(await saveSettings({ themeMode: mode }));
  };

  const updateFont = async (fp: FontPreset) => {
    setSettings(await saveSettings({ fontPreset: fp }));
  };

  /**
   * 重要: sidePanel.open() はユーザージェスチャー内（最初の await の前）で同期呼び出しする必要があるため、
   * 事前に state に読み込んだ returnWindowId を使って即座に開く。
   */
  const handleBackToSidePanel = () => {
    const winId = returnState.returnWindowId;
    const tabId = returnState.returnTabId;

    // ユーザージェスチャー内（await 前）で sidePanel.open を同期呼び出し
    const openPromise = winId !== null ? chrome.sidePanel.open({ windowId: winId }) : undefined;

    void (async () => {
      try {
        if (openPromise) await openPromise;
        if (tabId !== null) {
          await chrome.tabs.update(tabId, { active: true });
        }
        if (winId !== null) {
          await chrome.windows.update(winId, { focused: true });
        }
      } catch (err) {
        console.error('Back to side panel failed:', err);
      } finally {
        await chrome.runtime.sendMessage({ type: 'CLOSE_SELF_TAB' });
      }
    })();
  };

  const fpCfg = FONT_CONFIG[settings?.fontPreset ?? 'large'];

  return (
    <div className="full-shell">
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
          if (id) { setRecOpen(false); setIsAutoSpotlight(false); }
        }}
      />

      {/* 上部バー：左フィルタ・検索 / 右に大きめ「Back」ボタン */}
      <header className="full-topbar">
        <div className="glass-bar">
          <button className="btn btn-sm" onClick={() => setControlsOpen((v) => !v)}>
            <SlidersHorizontal size={14} /> {t.filters}
          </button>
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            <Search size={14} style={{ position: 'absolute', left: 9, color: 'var(--text-muted)' }} />
            <input
              className="text-input"
              style={{ paddingLeft: 28, width: 220 }}
              placeholder={t.searchPlaceholder}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {searchMatches.length > 0 && (
              <div
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 6px)',
                  left: 0,
                  right: 0,
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--border)',
                  borderRadius: 9,
                  padding: 4,
                  zIndex: 40,
                }}
              >
                {searchMatches.map((m) => (
                  <button
                    key={m.id}
                    className="hub-chip"
                    style={{ width: '100%', border: 'none', marginBottom: 2 }}
                    onClick={() => {
                      navigateToNode(m.id, true);
                      setRecOpen(false);
                      setSearch('');
                    }}
                  >
                    <span>{m.label}</span>
                    <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>{m.weight}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <button className="btn btn-sm" onClick={() => void runRecommendations(selectedNode, false)}>
            <Sparkles size={14} color="#fde047" /> {t.recommend}
          </button>
          <span style={{ fontSize: 12, color: 'var(--text-secondary)', padding: '0 6px' }}>
            {graph.totalReleases.toLocaleString()}{t.discsSuffix}
            {settings?.isDemo && <span style={{ color: '#fde047', marginLeft: 5 }}>DEMO</span>}
            {syncStatus.running && syncStatus.total > 0 && (
              <span style={{ color: '#38bdf8', marginLeft: 8 }}>
                {syncStatus.phase === 'masters' ? t.bgMasters : t.bgCredits} {syncStatus.completed}/{syncStatus.total}
              </span>
            )}
          </span>
        </div>

        {/* 右上：大き目の「Back」ボタン（押すとサイドパネルに戻る） */}
        <button className="btn-back-large" onClick={handleBackToSidePanel}>
          <ArrowLeft size={22} />
          Back
        </button>
      </header>

      {/* 左コントロール */}
      {controlsOpen && (
        <aside className="full-left">
          <div>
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
          </div>

          <div>
            <p className="section-h">{t.fontSize}</p>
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
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <p className="section-h" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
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
              <div style={{ marginTop: 6, padding: 8, borderRadius: 9, background: 'var(--bg-input)', border: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 6 }}>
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
          </div>

          <div>
            <p className="section-h">{t.axesTitle}</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {AXES_META.map((a) => {
                const active = axes.includes(a.id);
                const col =
                  a.id === 'person' ? livePaletteColors.both
                    : a.id === 'decade' ? livePaletteColors.decade
                      : a.id === 'label' ? livePaletteColors.label
                        : a.id === 'style' ? livePaletteColors.style
                          : livePaletteColors.work;
                return (
                  <button
                    key={a.id}
                    className={`axis-chip ${active ? 'active' : ''}`}
                    onClick={() => toggleAxis(a.id)}
                  >
                    <span className="dot" style={{ background: active ? col : '#64748b' }} />
                    {t[a.labelKey]}
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 }}>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}>
              <span>{t.showAllNodes}</span>
              <input type="checkbox" checked={showAll} onChange={() => setShowAll((v) => !v)} />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}>
              <span>{t.showOtherCredits}</span>
              <input type="checkbox" checked={includeOther} onChange={() => setIncludeOther((v) => !v)} />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}>
              <span>{t.showVarious}</span>
              <input type="checkbox" checked={includeVarious} onChange={() => setIncludeVarious((v) => !v)} />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}>
              <span>{t.idleSpotlight}</span>
              <input
                type="checkbox"
                checked={idleSpotlightEnabled}
                onChange={() => {
                  lastActivityRef.current = Date.now();
                  void saveSettings({ idleSpotlight: !idleSpotlightEnabled }).then(setSettings);
                }}
              />
            </label>
          </div>

          {graph.topProducers.length > 0 && (
            <div>
              <p className="section-h">{t.topProducers}</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {graph.topProducers.slice(0, 6).map((p) => (
                  <button key={p.id} className="hub-chip" onClick={() => navigateToNode(p.id, true)}>
                    <span>{p.label}</span>
                    <span style={{ color: livePaletteColors.producer, fontWeight: 700 }}>{p.count}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>
      )}

      {/* 右側詳細ドロワー（← 戻るボタン付き） */}
      {selectedNode && !recOpen && (
        <aside className="full-left" style={{ left: 'auto', right: 16, width: 310 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
            <div style={{ minWidth: 0 }}>
              <h2 style={{ margin: 0, fontSize: 16, wordBreak: 'break-word' }}>{selectedNode.label}</h2>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                {t.connections}: {selectedNode.weight}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
              {nodeHistory.length > 0 && (
                <button className="btn btn-sm" onClick={handleBackNode} aria-label={t.back} title={t.back}>
                  <ArrowLeft size={15} />
                </button>
              )}
              <button className="btn btn-sm" onClick={() => { setSelectedNodeId(null); setNodeHistory([]); }} aria-label={t.close} title={t.close}>
                <X size={15} />
              </button>
            </div>
          </div>
          {selectedNode.type === 'work' && (selectedNode.coverUrl || selectedNode.thumbUrl) && (
            <img
              src={selectedNode.coverUrl || selectedNode.thumbUrl || ''}
              alt={selectedNode.label}
              style={{ width: '100%', aspectRatio: '1 / 1', objectFit: 'cover', borderRadius: 10 }}
            />
          )}
          <button className="btn btn-sm" onClick={() => void runRecommendations(selectedNode, false)}>
            <Sparkles size={13} color="#fde047" /> {t.recommend}
          </button>
          {relatedNeighbors.length > 0 && (
            <div>
              <p className="section-h">{t.related}</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {relatedNeighbors.map((n) => (
                  <button key={n.id} className="hub-chip" onClick={() => navigateToNode(n.id, true)}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.label}</span>
                    <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>{n.type}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {selectedNode.discogsId && (
            <a
              className="btn btn-sm"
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
              <ExternalLink size={13} /> {t.openDiscogs}
            </a>
          )}
        </aside>
      )}

      {/* 右側おすすめ3枚ドロワー */}
      {recOpen && (
        <aside className="full-left" style={{ left: 'auto', right: 16, width: 320 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Sparkles size={16} color="#fde047" />
              <strong style={{ fontSize: 15 }}>{t.recTitle}</strong>
            </div>
            <div style={{ display: 'flex', gap: 4 }}>
              {selectedNode && (
                <button className="btn btn-sm" onClick={() => { setRecOpen(false); setIsAutoSpotlight(false); }} aria-label={t.back} title={t.back}>
                  <ArrowLeft size={15} />
                </button>
              )}
              <button className="btn btn-sm" onClick={() => { setRecOpen(false); setIsAutoSpotlight(false); }} aria-label={t.close} title={t.close}>
                <X size={15} />
              </button>
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {isAutoSpotlight && (
              <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: 'rgba(253,224,71,0.16)', color: '#fde047', border: '1px solid rgba(253,224,71,0.4)' }}>
                {t.recAutoBadge}
              </span>
            )}
            <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, background: 'var(--bg-input)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}>
              {t.recBasis}: {recResult?.basisLabel ?? selectedNode?.label ?? '—'}
            </span>
          </div>
          {recResult?.isOfflineOrDemo && (
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{t.recOfflineHint}</div>
          )}
          {recLoading ? (
            <div style={{ padding: '14px 0', textAlign: 'center', fontSize: 12.5, color: 'var(--text-secondary)' }}>{t.recLoading}</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
              {(recResult?.items ?? []).map((item) => {
                const slotLabel = item.slot === 'classic' ? t.slotClassic : item.slot === 'producer_link' ? t.slotProducer : t.slotDiscovery;
                const slotColor = item.slot === 'classic' ? '#38bdf8' : item.slot === 'producer_link' ? '#f59e0b' : '#34d399';
                return (
                  <a
                    key={item.id}
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ textDecoration: 'none', color: 'inherit', display: 'flex', gap: 9, padding: 9, borderRadius: 10, background: 'var(--bg-input)', border: '1px solid var(--border)', alignItems: 'center' }}
                  >
                    {item.thumbUrl ? (
                      <img src={item.thumbUrl} alt={item.title} style={{ width: 52, height: 52, objectFit: 'cover', borderRadius: 7, flexShrink: 0 }} />
                    ) : (
                      <div style={{ width: 52, height: 52, borderRadius: 7, background: 'rgba(148,163,184,0.14)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        <Disc3 size={20} color={slotColor} />
                      </div>
                    )}
                    <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <span style={{ fontSize: 10, fontWeight: 700, color: slotColor }}>{slotLabel}</span>
                      <span style={{ fontSize: 12.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.title}</span>
                      <span style={{ fontSize: 11, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.artist}{item.year ? ` (${item.year})` : ''}</span>
                      <span style={{ fontSize: 10.5, color: 'var(--text-muted)', lineHeight: 1.3 }}>{item.reason}</span>
                    </div>
                  </a>
                );
              })}
            </div>
          )}
          <button className="btn btn-sm" disabled={recLoading} onClick={() => void runRecommendations(selectedNode, false)}>
            <Sparkles size={13} color="#fde047" /> {t.recReroll}
          </button>
        </aside>
      )}

      {/* 右下常時表示 Kinkogs ロゴ（2倍サイズ） */}
      <div className="brand-watermark">
        <img src="./kinkogs-logo.png" alt="Kinkogs" />
      </div>
    </div>
  );
}

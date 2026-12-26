import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SlidersHorizontal, Search, Sparkles, Disc3 } from 'lucide-react';
import {
  DEFAULT_PALETTE_ID,
  resolveActivePalette,
  type ConfigStatusDTO,
  type CountUnit,
  type ElementColorPalette,
  type GraphNodeDTO,
  type GraphResponse,
  type NamedColorPalette,
  type NodeType,
  type RecommendationResponseDTO,
  type RecommendScope,
  type SyncStatusDTO,
  type YearBin,
} from '@discogs-graph/shared';
import { api, formatUnitShort } from './api';
import { SyncScreen } from './components/SyncScreen';
import { GraphCanvas } from './components/GraphCanvas';
import { ControlBar, type FontPreset, type ThemeMode } from './components/ControlBar';
import { DetailPanel } from './components/DetailPanel';
import { RecommendPanel } from './components/RecommendPanel';

const DEFAULT_AXES: NodeType[] = ['work', 'person', 'label', 'decade', 'style'];

const FONT_PRESET_CONFIG: Record<
  FontPreset,
  { label: string; uiScale: number; graphLabelSize: number; graphLabelWeight: string }
> = {
  normal: { label: '標準', uiScale: 1, graphLabelSize: 13, graphLabelWeight: 'normal' },
  large: { label: '大', uiScale: 1.15, graphLabelSize: 16, graphLabelWeight: '500' },
  xlarge: { label: '特大', uiScale: 1.3, graphLabelSize: 19, graphLabelWeight: '600' },
  xxlarge: { label: '超特太', uiScale: 1.4, graphLabelSize: 22, graphLabelWeight: '800' },
};

const FONT_PRESET_ORDER: FontPreset[] = ['normal', 'large', 'xlarge', 'xxlarge'];

function loadSavedFontPreset(): FontPreset {
  try {
    const v = window.localStorage.getItem('discogs-graph:fontPreset');
    if (v === 'normal' || v === 'large' || v === 'xlarge' || v === 'xxlarge') return v;
  } catch {
    // ignore storage errors
  }
  return 'large'; // デフォルトは見やすさ重視の「大きめ」
}

function loadSavedThemeMode(): ThemeMode {
  try {
    const v = window.localStorage.getItem('discogs-graph:themeMode');
    if (v === 'system' || v === 'light' || v === 'dark') return v;
  } catch {
    // ignore storage errors
  }
  return 'system';
}

function loadSavedIdleSpotlight(): boolean {
  try {
    const v = window.localStorage.getItem('discogs-graph:idleSpotlight');
    if (v === 'false') return false;
    if (v === 'true') return true;
  } catch {
    // ignore storage errors
  }
  return true; // デフォルト ON
}

function loadSavedActivePaletteId(): string {
  try {
    return window.localStorage.getItem('discogs-graph:activePaletteId') || DEFAULT_PALETTE_ID;
  } catch {
    return DEFAULT_PALETTE_ID;
  }
}

function loadSavedCustomPalettes(): NamedColorPalette[] {
  try {
    const raw = window.localStorage.getItem('discogs-graph:customPalettes');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function App() {
  const [view, setView] = useState<'loading' | 'sync' | 'graph'>('loading');
  const [previewMode, setPreviewMode] = useState(false);
  const [config, setConfig] = useState<ConfigStatusDTO | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatusDTO | null>(null);

  // グラフクエリ状態
  const [axes, setAxes] = useState<NodeType[]>(DEFAULT_AXES);
  const [yearBin, setYearBin] = useState<YearBin>('decade');
  const [unit, setUnit] = useState<CountUnit>('master');
  const [includeVarious, setIncludeVarious] = useState(false);
  const [includeOtherCredits, setIncludeOtherCredits] = useState(false);
  const [showAllNodes, setShowAllNodes] = useState(false);
  const [bounds, setBounds] = useState<{ min: number; max: number }>({ min: 1950, max: 2026 });
  const [yearRange, setYearRange] = useState<{ min: number; max: number }>({ min: 1950, max: 2026 });
  const [yearFilterActive, setYearFilterActive] = useState(false);

  const [graphData, setGraphData] = useState<GraphResponse | null>(null);
  const [loadingGraph, setLoadingGraph] = useState(false);

  // 文字サイズ設定（localStorage に永続保存）
  const [fontPreset, setFontPreset] = useState<FontPreset>(loadSavedFontPreset);

  useEffect(() => {
    const cfg = FONT_PRESET_CONFIG[fontPreset];
    document.documentElement.style.setProperty('--ui-scale', String(cfg.uiScale));
    document.documentElement.dataset.fontPreset = fontPreset;
    try {
      window.localStorage.setItem('discogs-graph:fontPreset', fontPreset);
    } catch {
      // ignore storage errors
    }
  }, [fontPreset]);

  const cycleFontPreset = () => {
    setFontPreset((prev) => {
      const idx = FONT_PRESET_ORDER.indexOf(prev);
      return FONT_PRESET_ORDER[(idx + 1) % FONT_PRESET_ORDER.length];
    });
  };

  // 表示モード（システム / ライト / ダーク、localStorage に永続保存）
  const [themeMode, setThemeMode] = useState<ThemeMode>(loadSavedThemeMode);
  const [systemPrefersLight, setSystemPrefersLight] = useState<boolean>(
    () => window.matchMedia?.('(prefers-color-scheme: light)').matches ?? false
  );

  useEffect(() => {
    const mql = window.matchMedia?.('(prefers-color-scheme: light)');
    if (!mql) return;
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersLight(e.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  const resolvedTheme: 'dark' | 'light' =
    themeMode === 'system' ? (systemPrefersLight ? 'light' : 'dark') : themeMode;

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    try {
      window.localStorage.setItem('discogs-graph:themeMode', themeMode);
    } catch {
      // ignore storage errors
    }
  }, [themeMode, resolvedTheme]);

  // 起動スプラッシュ画面（Kinkogs ロゴ）
  const [splashState, setSplashState] = useState<'show' | 'fading' | 'hidden'>('show');

  useEffect(() => {
    const fadeTimer = window.setTimeout(() => setSplashState('fading'), 1150);
    const hideTimer = window.setTimeout(() => setSplashState('hidden'), 1620);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(hideTimer);
    };
  }, []);

  const dismissSplash = () => {
    setSplashState((prev) => (prev === 'hidden' ? prev : 'fading'));
    window.setTimeout(() => setSplashState('hidden'), 320);
  };

  // UIパネル状態
  const [controlsOpen, setControlsOpen] = useState(() => window.innerWidth > 900);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [nodeHistory, setNodeHistory] = useState<string[]>([]);
  const [focusRequest, setFocusRequest] = useState<{ nodeId: string; seq: number } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);

  // おすすめ3枚状態
  const [recOpen, setRecOpen] = useState(false);
  const [recScope, setRecScope] = useState<RecommendScope>('global');
  const [recVinylOnly, setRecVinylOnly] = useState(true);
  const [recShowOnGraph, setRecShowOnGraph] = useState(true);
  const [recData, setRecData] = useState<RecommendationResponseDTO | null>(null);
  const [recLoading, setRecLoading] = useState(false);
  const [recError, setRecError] = useState<string | null>(null);
  const [recExcludedIds, setRecExcludedIds] = useState<string[]>([]);
  const [idleSpotlight, setIdleSpotlight] = useState<boolean>(loadSavedIdleSpotlight);
  const [isAutoSpotlight, setIsAutoSpotlight] = useState(false);

  // カラーパレット（Discogs Top 5 ジャンル＋名前付きカスタム保存）
  const [activePaletteId, setActivePaletteId] = useState<string>(loadSavedActivePaletteId);
  const [customPalettes, setCustomPalettes] = useState<NamedColorPalette[]>(loadSavedCustomPalettes);
  const [livePaletteColors, setLivePaletteColors] = useState<ElementColorPalette>(() =>
    resolveActivePalette(loadSavedActivePaletteId(), loadSavedCustomPalettes()).colors
  );

  useEffect(() => {
    try {
      window.localStorage.setItem('discogs-graph:activePaletteId', activePaletteId);
      window.localStorage.setItem('discogs-graph:customPalettes', JSON.stringify(customPalettes));
    } catch {
      // ignore storage errors
    }
  }, [activePaletteId, customPalettes]);

  const handleSelectPalette = (id: string) => {
    const resolved = resolveActivePalette(id, customPalettes);
    setActivePaletteId(resolved.id);
    setLivePaletteColors({ ...resolved.colors });
  };

  const handleChangeLiveColor = (key: keyof ElementColorPalette, hex: string) => {
    setLivePaletteColors((prev) => ({ ...prev, [key]: hex }));
  };

  const handleSaveCustomPalette = (name: string, colors: ElementColorPalette) => {
    const existing = customPalettes.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      const updated = customPalettes.map((p) =>
        p.id === existing.id ? { ...p, name, colors: { ...colors } } : p
      );
      setCustomPalettes(updated);
      setActivePaletteId(existing.id);
    } else {
      const newPal: NamedColorPalette = {
        id: `custom:${Date.now()}`,
        name,
        colors: { ...colors },
        isCustom: true,
      };
      setCustomPalettes((prev) => [...prev, newPal]);
      setActivePaletteId(newPal.id);
    }
  };

  const handleDeleteCustomPalette = (id: string) => {
    const next = customPalettes.filter((p) => p.id !== id);
    setCustomPalettes(next);
    if (activePaletteId === id) {
      const fallback = resolveActivePalette(DEFAULT_PALETTE_ID, next);
      setActivePaletteId(fallback.id);
      setLivePaletteColors({ ...fallback.colors });
    }
  };

  const seqRef = useRef(0);
  const fetchReqIdRef = useRef(0);
  const lastActivityRef = useRef(Date.now());
  const lastSpotlightAtRef = useRef(0);
  const lastSpotlightNodeIdRef = useRef<string | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem('discogs-graph:idleSpotlight', String(idleSpotlight));
    } catch {
      // ignore storage errors
    }
  }, [idleSpotlight]);

  const activeYearMin = yearFilterActive ? yearRange.min : undefined;
  const activeYearMax = yearFilterActive ? yearRange.max : undefined;
  const axesKey = axes.join(',');

  const refreshConfigAndSync = useCallback(async () => {
    const [cfg, st] = await Promise.all([api.getConfig(), api.getSyncStatus()]);
    setConfig(cfg);
    setSyncStatus(st);
    return { cfg, st };
  }, []);

  // 初回ロード + SSE購読
  useEffect(() => {
    let es: EventSource | null = null;
    refreshConfigAndSync()
      .then(({ cfg, st }) => {
        if (cfg.hasCachedData && (st.phase === 'done' || st.phase === 'idle')) {
          setView('graph');
        } else {
          setView('sync');
        }
      })
      .catch(() => setView('sync'));

    es = new EventSource('/api/sync/stream');
    es.onmessage = (ev) => {
      try {
        const st = JSON.parse(ev.data) as SyncStatusDTO;
        setSyncStatus(st);
        if (st.phase === 'done' && !st.running) {
          void api.getConfig().then(setConfig);
        }
      } catch {
        // ignore parse errors
      }
    };

    return () => {
      es?.close();
    };
  }, [refreshConfigAndSync]);

  // グラフ取得（yearRange オブジェクトではなくプリミティブ値に依存して無限再取得を防止）
  const fetchGraph = useCallback(async () => {
    const reqId = ++fetchReqIdRef.current;
    setLoadingGraph(true);
    try {
      const data = await api.getGraph({
        yearBin,
        unit,
        includeVarious,
        includeOtherCredits,
        axes: axesKey.split(',').filter(Boolean) as NodeType[],
        yearMin: activeYearMin,
        yearMax: activeYearMax,
        preview: previewMode,
      });
      if (reqId !== fetchReqIdRef.current) return;
      setGraphData(data);
      if (activeYearMin === undefined && activeYearMax === undefined && data.stats.minYear && data.stats.maxYear) {
        const nextMin = data.stats.minYear;
        const nextMax = data.stats.maxYear;
        setBounds((prev) => (prev.min === nextMin && prev.max === nextMax ? prev : { min: nextMin, max: nextMax }));
        setYearRange((prev) => (prev.min === nextMin && prev.max === nextMax ? prev : { min: nextMin, max: nextMax }));
      }
    } finally {
      if (reqId === fetchReqIdRef.current) {
        setLoadingGraph(false);
      }
    }
  }, [yearBin, unit, includeVarious, includeOtherCredits, axesKey, activeYearMin, activeYearMax, previewMode]);

  useEffect(() => {
    if (view !== 'graph') return;
    const timer = window.setTimeout(() => {
      void fetchGraph();
    }, activeYearMin !== undefined || activeYearMax !== undefined ? 120 : 0);
    return () => window.clearTimeout(timer);
  }, [view, fetchGraph, activeYearMin, activeYearMax]);

  const nodesById = useMemo(() => {
    const map = new Map<string, GraphNodeDTO>();
    for (const n of graphData?.nodes ?? []) map.set(n.id, n);
    return map;
  }, [graphData]);

  const selectedNode = selectedNodeId ? nodesById.get(selectedNodeId) ?? null : null;

  // 検索候補
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !graphData) return [];
    return graphData.nodes
      .filter((n) => n.label.toLowerCase().includes(q) || (n.subtitle && n.subtitle.toLowerCase().includes(q)))
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 12);
  }, [searchQuery, graphData]);

  const navigateToNode = useCallback((nodeId: string | null) => {
    if (!nodeId) {
      setSelectedNodeId(null);
      setNodeHistory([]);
      return;
    }
    setSelectedNodeId((prev) => {
      if (prev && prev !== nodeId) {
        setNodeHistory((h) => (h[h.length - 1] === prev ? h : [...h.slice(-29), prev]));
      }
      return nodeId;
    });
  }, []);

  const focusNode = useCallback((nodeId: string) => {
    navigateToNode(nodeId);
    setRecOpen(false);
    seqRef.current += 1;
    setFocusRequest({ nodeId, seq: seqRef.current });
  }, [navigateToNode]);

  const handleBackNode = useCallback(() => {
    setNodeHistory((prev) => {
      if (prev.length === 0) return prev;
      const targetId = prev[prev.length - 1];
      setSelectedNodeId(targetId);
      setRecOpen(false);
      seqRef.current += 1;
      setFocusRequest({ nodeId: targetId, seq: seqRef.current });
      return prev.slice(0, -1);
    });
  }, []);

  const handleToggleAxis = (axis: NodeType) => {
    setAxes((prev) => {
      if (prev.includes(axis)) {
        if (prev.length === 1) return prev;
        return prev.filter((a) => a !== axis);
      }
      return [...prev, axis];
    });
  };

  const handleYearRange = (min: number, max: number) => {
    setYearRange({ min, max });
    setYearFilterActive(min > bounds.min || max < bounds.max);
  };

  // おすすめ3枚取得
  const fetchRecommendations = useCallback(
    async (opts: { scope: RecommendScope; nodeId?: string; excludeIds?: string[]; vinylOnly?: boolean; unitOverride?: CountUnit }) => {
      setRecOpen(true);
      setRecLoading(true);
      setRecError(null);
      try {
        const res = await api.getRecommendations({
          scope: opts.scope,
          scopeNodeId: opts.scope === 'node' ? opts.nodeId : undefined,
          yearMin: opts.scope === 'filter' && yearFilterActive ? yearRange.min : undefined,
          yearMax: opts.scope === 'filter' && yearFilterActive ? yearRange.max : undefined,
          unit: opts.unitOverride ?? unit,
          vinylOnly: opts.vinylOnly ?? recVinylOnly,
          excludeIds: opts.excludeIds ?? [],
        });
        setRecData(res);
      } catch (err) {
        setRecError(err instanceof Error ? err.message : String(err));
      } finally {
        setRecLoading(false);
      }
    },
    [yearFilterActive, yearRange, unit, recVinylOnly]
  );

  const openRecommendations = (scopeOverride?: RecommendScope, nodeOverride?: GraphNodeDTO) => {
    setIsAutoSpotlight(false);
    const targetNode = nodeOverride ?? selectedNode;
    const nextScope: RecommendScope =
      scopeOverride ?? (targetNode ? 'node' : yearFilterActive ? 'filter' : 'global');
    setRecScope(nextScope);
    setRecExcludedIds([]);
    if (window.innerWidth <= 820) setControlsOpen(false);
    void fetchRecommendations({
      scope: nextScope,
      nodeId: targetNode?.id,
      excludeIds: [],
    });
  };

  // 無操作 1 分ごとのランダムフォーカス & おすすめ3枚自動提示
  useEffect(() => {
    if (view !== 'graph' || !idleSpotlight) return;

    const markActive = () => {
      lastActivityRef.current = Date.now();
    };
    let lastMoveStamp = 0;
    const onPointerMove = () => {
      const now = Date.now();
      if (now - lastMoveStamp > 400) {
        lastMoveStamp = now;
        lastActivityRef.current = now;
      }
    };

    window.addEventListener('pointerdown', markActive, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('wheel', markActive, { passive: true });
    window.addEventListener('keydown', markActive, { passive: true });
    window.addEventListener('touchstart', markActive, { passive: true });

    const interval = window.setInterval(() => {
      if (document.hidden || recLoading) return;
      const now = Date.now();
      if (now - Math.max(lastActivityRef.current, lastSpotlightAtRef.current) < 60_000) return;
      const allNodes = graphData?.nodes ?? [];
      if (allNodes.length === 0) return;

      const workNodes = allNodes.filter((n) => n.type === 'work');
      const pool = workNodes.length > 0 ? workNodes : allNodes;
      const candidates =
        pool.length > 1 ? pool.filter((n) => n.id !== lastSpotlightNodeIdRef.current) : pool;
      const picked = candidates[Math.floor(Math.random() * candidates.length)];
      if (!picked) return;

      lastSpotlightAtRef.current = now;
      lastSpotlightNodeIdRef.current = picked.id;
      setSelectedNodeId(picked.id);
      seqRef.current += 1;
      setFocusRequest({ nodeId: picked.id, seq: seqRef.current });
      setRecScope('node');
      setRecExcludedIds([]);
      setIsAutoSpotlight(true);
      if (window.innerWidth <= 820) setControlsOpen(false);
      void fetchRecommendations({
        scope: 'node',
        nodeId: picked.id,
        excludeIds: [],
      });
    }, 2000);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('pointerdown', markActive);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('wheel', markActive);
      window.removeEventListener('keydown', markActive);
      window.removeEventListener('touchstart', markActive);
    };
  }, [view, idleSpotlight, graphData, recLoading, fetchRecommendations]);

  const handleReroll = () => {
    const nextExcluded = [...recExcludedIds, ...(recData?.items.map((i) => i.id) ?? [])];
    setRecExcludedIds(nextExcluded);
    void fetchRecommendations({
      scope: recScope,
      nodeId: selectedNode?.id,
      excludeIds: nextExcluded,
    });
  };

  const handleChangeRecScope = (nextScope: RecommendScope) => {
    setRecScope(nextScope);
    setRecExcludedIds([]);
    void fetchRecommendations({
      scope: nextScope,
      nodeId: selectedNode?.id,
      excludeIds: [],
    });
  };

  const handleToggleVinylOnly = () => {
    const next = !recVinylOnly;
    setRecVinylOnly(next);
    setRecExcludedIds([]);
    void fetchRecommendations({
      scope: recScope,
      nodeId: selectedNode?.id,
      excludeIds: [],
      vinylOnly: next,
    });
  };

  // おすすめボタン横に表示する現在の基準ショートテキスト
  const recButtonHint = selectedNode
    ? `選択中`
    : yearFilterActive
      ? `${yearRange.min}–${yearRange.max}`
      : '全体';

  if (view === 'loading' || !config || !syncStatus) {
    return (
      <div className="sync-screen">
        <div className="sync-card glass-panel" style={{ textAlign: 'center' }}>
          <Disc3 size={32} color="#38bdf8" />
          <p style={{ color: 'var(--text-secondary)', fontSize: 13.5 }}>起動中…</p>
        </div>
      </div>
    );
  }

  const splashElement = splashState !== 'hidden' && (
    <div
      className={`splash-overlay ${splashState === 'fading' ? 'fading' : ''}`}
      onClick={dismissSplash}
      role="dialog"
      aria-label="Kinkogs 起動画面"
    >
      <img className="splash-logo" src="/kinkogs-logo.png" alt="Kinkogs" />
      <div className="splash-tagline">from Your Discogs Collection</div>
    </div>
  );

  if (view === 'sync') {
    return (
      <>
        <SyncScreen
          config={config}
          syncStatus={syncStatus}
          onConfigSaved={() => void refreshConfigAndSync()}
          onEnterGraph={(preview) => {
            setPreviewMode(preview);
            setView('graph');
          }}
          onDemoLoaded={() => {
            setPreviewMode(false);
            setYearFilterActive(false);
            void refreshConfigAndSync().then(() => setView('graph'));
          }}
        />
        {splashElement}
      </>
    );
  }

  const hasRightDrawer = Boolean((selectedNode && !recOpen) || recOpen);

  return (
    <div className={`app-shell ${hasRightDrawer ? 'has-right-drawer' : ''}`}>
      {/* WebGL グラフ本体 */}
      {graphData && (
        <GraphCanvas
          nodes={graphData.nodes}
          edges={graphData.edges}
          selectedNodeId={selectedNodeId}
          showAllNodes={showAllNodes}
          labelSize={FONT_PRESET_CONFIG[fontPreset].graphLabelSize}
          labelWeight={FONT_PRESET_CONFIG[fontPreset].graphLabelWeight}
          resolvedTheme={resolvedTheme}
          palette={livePaletteColors}
          recommendations={recData?.items ?? []}
          showRecommendations={recShowOnGraph && (recData?.items.length ?? 0) > 0}
          onSelectNode={(id) => {
            if (id && id.startsWith('rec:')) {
              setRecOpen(true);
              return;
            }
            navigateToNode(id);
            if (id) setRecOpen(false);
          }}
          focusRequest={focusRequest}
        />
      )}

      {/* 上部フローティングバー */}
      <header className="top-bar">
        <div className="top-bar-group glass-panel">
          <button
            className="btn btn-sm btn-ghost"
            onClick={() => setControlsOpen((v) => !v)}
            title="フィルタ表示切替"
          >
            <SlidersHorizontal size={15} />
            <span className="hide-mobile">フィルタ</span>
          </button>

          <div className="search-wrap">
            <Search size={14} className="search-icon" />
            <input
              className="search-input"
              type="search"
              placeholder="アーティスト・プロデューサー…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 160)}
            />
            {searchFocused && searchResults.length > 0 && (
              <div className="search-results glass-panel">
                {searchResults.map((item) => (
                  <button
                    key={item.id}
                    className="search-result-item"
                    onMouseDown={() => {
                      focusNode(item.id);
                      setSearchQuery('');
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.label}
                    </span>
                    <span style={{ fontSize: 10.5, color: 'var(--text-muted)', flexShrink: 0 }}>
                      {item.subtitle || item.type}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* 文字サイズワンタップ切替 & おすすめ3枚トリガー */}
        <div className="top-bar-group glass-panel">
          <button
            className="btn btn-sm btn-ghost"
            onClick={cycleFontPreset}
            title="文字サイズを切替（標準 → 大 → 特大 → 超特太）"
            aria-label="文字サイズを切替"
          >
            <span style={{ fontWeight: 700 }}>Aa</span>
            <span className="hide-mobile">{FONT_PRESET_CONFIG[fontPreset].label}</span>
          </button>
          <span className="badge badge-unit hide-mobile">{formatUnitShort(unit)}</span>
          <button
            className="btn btn-rec btn-sm"
            onClick={() => openRecommendations()}
          >
            <Sparkles size={14} />
            <span>おすすめ3枚</span>
            <span style={{ opacity: 0.78, fontSize: 11 }} className="hide-mobile">
              ({recButtonHint})
            </span>
          </button>
        </div>
      </header>

      {/* 左サイドフィルタ */}
      <ControlBar
        open={controlsOpen}
        onClose={() => setControlsOpen(false)}
        axes={axes}
        onToggleAxis={handleToggleAxis}
        yearBin={yearBin}
        onChangeYearBin={setYearBin}
        unit={unit}
        onChangeUnit={(next) => {
          setUnit(next);
          if (recOpen) {
            void fetchRecommendations({
              scope: recScope,
              nodeId: selectedNode?.id,
              excludeIds: [],
              unitOverride: next,
            });
          }
        }}
        fontPreset={fontPreset}
        onChangeFontPreset={setFontPreset}
        themeMode={themeMode}
        onChangeThemeMode={setThemeMode}
        activePaletteId={activePaletteId}
        activePaletteColors={livePaletteColors}
        customPalettes={customPalettes}
        onSelectPalette={handleSelectPalette}
        onSaveCustomPalette={handleSaveCustomPalette}
        onDeleteCustomPalette={handleDeleteCustomPalette}
        onChangeLiveColor={handleChangeLiveColor}
        includeVarious={includeVarious}
        onToggleVarious={() => setIncludeVarious((v) => !v)}
        includeOtherCredits={includeOtherCredits}
        onToggleOtherCredits={() => setIncludeOtherCredits((v) => !v)}
        showAllNodes={showAllNodes}
        onToggleShowAllNodes={() => setShowAllNodes((v) => !v)}
        idleSpotlight={idleSpotlight}
        onToggleIdleSpotlight={() => {
          lastActivityRef.current = Date.now();
          setIdleSpotlight((v) => !v);
        }}
        yearMin={yearRange.min}
        yearMax={yearRange.max}
        boundsMin={bounds.min}
        boundsMax={bounds.max}
        onChangeYearRange={handleYearRange}
        stats={graphData?.stats ?? null}
        onSelectNode={focusNode}
        onOpenSync={() => setView('sync')}
      />

      {/* 右詳細パネル（ノード選択時 & おすすめ閉） */}
      {selectedNode && !recOpen && (
        <DetailPanel
          node={selectedNode}
          allNodesById={nodesById}
          edges={graphData?.edges ?? []}
          unit={unit}
          canGoBack={nodeHistory.length > 0}
          onBack={handleBackNode}
          onClose={() => {
            setSelectedNodeId(null);
            setNodeHistory([]);
          }}
          onSelectNode={focusNode}
          onRecommendFromNode={(n) => openRecommendations('node', n)}
        />
      )}

      {/* 右おすすめ3枚パネル */}
      <RecommendPanel
        open={recOpen}
        loading={recLoading}
        error={recError}
        data={recData}
        scope={recScope}
        selectedNode={selectedNode}
        unit={unit}
        vinylOnly={recVinylOnly}
        hasYearFilter={yearFilterActive}
        yearRangeLabel={`${yearRange.min}–${yearRange.max}`}
        showOnGraph={recShowOnGraph}
        isAutoSpotlight={isAutoSpotlight}
        onClose={() => {
          setIsAutoSpotlight(false);
          setRecOpen(false);
        }}
        onChangeScope={handleChangeRecScope}
        onToggleVinylOnly={handleToggleVinylOnly}
        onToggleShowOnGraph={() => setRecShowOnGraph((v) => !v)}
        onReroll={handleReroll}
        onFocusAnchor={focusNode}
      />

      {/* 下部ステータスHUD（更新中も幅がガタつかないよう件数を維持） */}
      <div className="hud-pill glass-panel tabular">
        {previewMode && <span style={{ color: '#fbbf24' }}>途中プレビュー</span>}
        {config.isDemoData && <span style={{ color: '#fde047' }}>DEMO</span>}
        {graphData ? (
          <>
            <span>盤 {graphData.stats.totalReleases.toLocaleString()}</span>
            <span>ノード {graphData.nodes.length.toLocaleString()}</span>
            <span className="hide-mobile">
              {showAllNodes ? '全表示' : 'LODハブ表示（拡大で展開）'}
            </span>
          </>
        ) : (
          <span>読み込み中…</span>
        )}
        {loadingGraph && graphData && (
          <span style={{ color: '#38bdf8' }}>更新中…</span>
        )}
      </div>

      {/* 常時表示ロゴ（最下部右） */}
      <div className="brand-watermark" aria-label="Kinkogs">
        <img src="/kinkogs-logo.png" alt="Kinkogs" />
      </div>

      {splashElement}
    </div>
  );
}

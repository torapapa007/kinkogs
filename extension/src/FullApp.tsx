import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Search, SlidersHorizontal } from 'lucide-react';
import { NODE_COLORS, PERSON_KIND_COLORS } from '@discogs-graph/shared';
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
import { buildExtGraph, type ExtNodeType } from './graph';
import { GraphView } from './components/GraphView';
import { getMessages } from './i18n';

const FONT_CONFIG: Record<FontPreset, { uiScale: number; labelSize: number; labelWeight: string; nameKey: 'fontNormal' | 'fontLarge' | 'fontXLarge' | 'fontXXLarge' }> = {
  normal: { uiScale: 1, labelSize: 13, labelWeight: 'normal', nameKey: 'fontNormal' },
  large: { uiScale: 1.15, labelSize: 16, labelWeight: '500', nameKey: 'fontLarge' },
  xlarge: { uiScale: 1.3, labelSize: 19, labelWeight: '600', nameKey: 'fontXLarge' },
  xxlarge: { uiScale: 1.4, labelSize: 22, labelWeight: '800', nameKey: 'fontXXLarge' },
};

const AXES_META: Array<{ id: ExtNodeType; labelKey: 'axisPerson' | 'axisDecade' | 'axisLabel' | 'axisStyle' | 'axisWork'; color: string }> = [
  { id: 'person', labelKey: 'axisPerson', color: PERSON_KIND_COLORS.both },
  { id: 'decade', labelKey: 'axisDecade', color: NODE_COLORS.decade },
  { id: 'label', labelKey: 'axisLabel', color: NODE_COLORS.label },
  { id: 'style', labelKey: 'axisStyle', color: NODE_COLORS.style },
  { id: 'work', labelKey: 'axisWork', color: NODE_COLORS.work },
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
  const [search, setSearch] = useState('');
  const [syncStatus, setSyncStatus] = useState<BackgroundSyncStatus>(DEFAULT_SYNC_STATUS);
  const lastVersionRef = useRef(0);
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
      if (areaName !== 'local' || !changes.kinkogsSyncStatus?.newValue) return;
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
        onSelectNode={setSelectedNodeId}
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
                      setSelectedNodeId(m.id);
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
            <p className="section-h">{t.axesTitle}</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {AXES_META.map((a) => {
                const active = axes.includes(a.id);
                return (
                  <button
                    key={a.id}
                    className={`axis-chip ${active ? 'active' : ''}`}
                    onClick={() => toggleAxis(a.id)}
                  >
                    <span className="dot" style={{ background: active ? a.color : '#64748b' }} />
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
          </div>

          {graph.topProducers.length > 0 && (
            <div>
              <p className="section-h">{t.topProducers}</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {graph.topProducers.slice(0, 6).map((p) => (
                  <button key={p.id} className="hub-chip" onClick={() => setSelectedNodeId(p.id)}>
                    <span>{p.label}</span>
                    <span style={{ color: '#f59e0b', fontWeight: 700 }}>{p.count}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>
      )}

      {/* 右下常時表示 Kinkogs ロゴ（2倍サイズ） */}
      <div className="brand-watermark">
        <img src="./kinkogs-logo.png" alt="Kinkogs" />
      </div>
    </div>
  );
}

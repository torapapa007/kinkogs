import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Search, SlidersHorizontal } from 'lucide-react';
import { NODE_COLORS, PERSON_KIND_COLORS } from '@discogs-graph/shared';
import {
  clearFocusNodeRequest,
  getAllReleases,
  getSessionReturnState,
  loadSettings,
  saveSettings,
  type ExtensionSettings,
  type FontPreset,
  type SessionReturnState,
  type StoredRelease,
  type ThemeMode,
} from './storage';
import { buildExtGraph, type ExtNodeType } from './graph';
import { GraphView } from './components/GraphView';

const FONT_CONFIG: Record<FontPreset, { uiScale: number; labelSize: number; labelWeight: string; name: string }> = {
  normal: { uiScale: 1, labelSize: 13, labelWeight: 'normal', name: '標準' },
  large: { uiScale: 1.15, labelSize: 16, labelWeight: '500', name: '大' },
  xlarge: { uiScale: 1.3, labelSize: 19, labelWeight: '600', name: '特大' },
  xxlarge: { uiScale: 1.4, labelSize: 22, labelWeight: '800', name: '超特太' },
};

const AXES_META: Array<{ id: ExtNodeType; label: string; color: string }> = [
  { id: 'person', label: '人物 (Artist/Producer)', color: PERSON_KIND_COLORS.both },
  { id: 'decade', label: '年代', color: NODE_COLORS.decade },
  { id: 'label', label: 'レーベル', color: NODE_COLORS.label },
  { id: 'style', label: 'スタイル', color: NODE_COLORS.style },
  { id: 'work', label: 'レコード盤', color: NODE_COLORS.work },
];

export function FullApp() {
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
      const [cfg, rels, ret, curTab] = await Promise.all([
        loadSettings(),
        getAllReleases(),
        getSessionReturnState(),
        chrome.tabs.getCurrent(),
      ]);
      setSettings(cfg);
      setReleases(rels);
      setReturnState({
        ...ret,
        returnWindowId: ret.returnWindowId ?? curTab?.windowId ?? null,
      });
      if (ret.focusNodeId) {
        setSelectedNodeId(ret.focusNodeId);
        await clearFocusNodeRequest();
      }
    })();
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
            <SlidersHorizontal size={14} /> フィルタ
          </button>
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            <Search size={14} style={{ position: 'absolute', left: 9, color: 'var(--text-muted)' }} />
            <input
              className="text-input"
              style={{ paddingLeft: 28, width: 220 }}
              placeholder="アーティスト・プロデューサー…"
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
            {graph.totalReleases.toLocaleString()}枚
            {settings?.isDemo && <span style={{ color: '#fde047', marginLeft: 5 }}>DEMO</span>}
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
          </div>

          <div>
            <p className="section-h">文字サイズ</p>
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
          </div>

          <div>
            <p className="section-h">表示する軸</p>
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
                    {a.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 }}>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}>
              <span>全ノード展開（個別盤含む）</span>
              <input type="checkbox" checked={showAll} onChange={() => setShowAll((v) => !v)} />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}>
              <span>エンジニア・演奏者等</span>
              <input type="checkbox" checked={includeOther} onChange={() => setIncludeOther((v) => !v)} />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}>
              <span>Various Artists</span>
              <input type="checkbox" checked={includeVarious} onChange={() => setIncludeVarious((v) => !v)} />
            </label>
          </div>

          {graph.topProducers.length > 0 && (
            <div>
              <p className="section-h">よく持つプロデューサー</p>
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

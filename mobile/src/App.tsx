import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Check, ExternalLink, Pause, Play, Search, SlidersHorizontal, Sparkles, X, Disc3 } from 'lucide-react';
import { NODE_COLORS, PERSON_KIND_COLORS } from '@discogs-graph/shared';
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
  const [splash, setSplash] = useState<'show' | 'fading' | 'hidden'>('show');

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
  const [search, setSearch] = useState('');
  const [systemLight, setSystemLight] = useState(() => window.matchMedia?.('(prefers-color-scheme: light)').matches ?? false);
  const stopRef = useRef(false);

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

  const graph = useMemo(
    () => buildMobileGraph(releases, { axes, includeOtherCredits: includeOther, includeVarious }),
    [releases, axes, includeOther, includeVarious]
  );

  const nodeById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);
  const selectedNode: MobNode | null = selectedNodeId ? nodeById.get(selectedNodeId) ?? null : null;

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
    { id: 'person', label: t.person, color: PERSON_KIND_COLORS.both },
    { id: 'decade', label: t.decade, color: NODE_COLORS.decade },
    { id: 'label', label: t.label, color: NODE_COLORS.label },
    { id: 'style', label: t.style, color: NODE_COLORS.style },
    { id: 'work', label: t.work, color: NODE_COLORS.work },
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
        onSelectNode={(id) => {
          setSelectedNodeId(id);
          if (id) setFilterOpen(false);
        }}
      />

      {/* 上部バー */}
      <div className="topbar">
        <button className="btn btn-sm" onClick={() => { setFilterOpen((v) => !v); setSelectedNodeId(null); }}>
          <SlidersHorizontal size={15} /> {t.filters}
        </button>
        <div style={{ position: 'relative', flex: 1 }}>
          <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
          <input className="text-input" style={{ padding: '7px 10px 7px 30px' }} placeholder={t.searchPlaceholder} value={search} onChange={(e) => setSearch(e.target.value)} />
          {searchResults.length > 0 && (
            <div style={{ position: 'absolute', top: 'calc(100% + 6px)', left: 0, right: 0, background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 10, padding: 4, zIndex: 40 }}>
              {searchResults.map((m) => (
                <button key={m.id} className="chip-row" style={{ border: 'none', marginBottom: 2 }} onClick={() => { setSelectedNodeId(m.id); setSearch(''); setFilterOpen(false); }}>
                  <span>{m.label}</span>
                  <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>{m.weight}</span>
                </button>
              ))}
            </div>
          )}
        </div>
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
          <button className="btn" onClick={() => { setFilterOpen(false); setView('setup'); }}>{t.settings}</button>
        </div>
      )}

      {/* 詳細ボトムシート */}
      {selectedNode && !filterOpen && (
        <div className="bottom-sheet">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 17 }}>{selectedNode.label}</h2>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                {t.connections}: {selectedNode.weight}
              </div>
            </div>
            <button className="btn btn-sm" onClick={() => setSelectedNodeId(null)}><X size={16} /></button>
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
                  <button key={n.id} className="chip-row" onClick={() => setSelectedNodeId(n.id)}>
                    <span>{n.label}</span><span style={{ color: 'var(--text-muted)', fontSize: 11 }}>{n.type}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {selectedNode.discogsId && (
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
          )}
        </div>
      )}

      {/* 右下常時表示 Kinkogs ロゴ */}
      {!filterOpen && !selectedNode && (
        <div className="brand-watermark"><img src="./kinkogs-logo.png" alt="Kinkogs" /></div>
      )}

      {splashEl}
    </div>
  );
}

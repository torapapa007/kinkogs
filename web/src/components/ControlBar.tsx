import { X, RefreshCw, Database } from 'lucide-react';
import { PERSON_KIND_COLORS, NODE_COLORS, type CountUnit, type GraphStats, type NodeType, type YearBin } from '@discogs-graph/shared';

export type FontPreset = 'normal' | 'large' | 'xlarge' | 'xxlarge';
export type ThemeMode = 'system' | 'light' | 'dark';

interface ControlBarProps {
  open: boolean;
  onClose: () => void;
  axes: NodeType[];
  onToggleAxis: (axis: NodeType) => void;
  yearBin: YearBin;
  onChangeYearBin: (bin: YearBin) => void;
  unit: CountUnit;
  onChangeUnit: (unit: CountUnit) => void;
  fontPreset: FontPreset;
  onChangeFontPreset: (preset: FontPreset) => void;
  themeMode: ThemeMode;
  onChangeThemeMode: (mode: ThemeMode) => void;
  includeVarious: boolean;
  onToggleVarious: () => void;
  includeOtherCredits: boolean;
  onToggleOtherCredits: () => void;
  showAllNodes: boolean;
  onToggleShowAllNodes: () => void;
  idleSpotlight: boolean;
  onToggleIdleSpotlight: () => void;
  yearMin: number;
  yearMax: number;
  boundsMin: number;
  boundsMax: number;
  onChangeYearRange: (min: number, max: number) => void;
  stats: GraphStats | null;
  onSelectNode: (id: string) => void;
  onOpenSync: () => void;
}

const AXIS_META: Array<{ id: NodeType; label: string; color: string }> = [
  { id: 'person', label: '人物 (Artist/Producer)', color: PERSON_KIND_COLORS.both },
  { id: 'decade', label: '年代', color: NODE_COLORS.decade },
  { id: 'label', label: 'レーベル', color: NODE_COLORS.label },
  { id: 'style', label: 'スタイル', color: NODE_COLORS.style },
  { id: 'work', label: 'レコード盤', color: NODE_COLORS.work },
];

export function ControlBar({
  open,
  onClose,
  axes,
  onToggleAxis,
  yearBin,
  onChangeYearBin,
  unit,
  onChangeUnit,
  fontPreset,
  onChangeFontPreset,
  themeMode,
  onChangeThemeMode,
  includeVarious,
  onToggleVarious,
  includeOtherCredits,
  onToggleOtherCredits,
  showAllNodes,
  onToggleShowAllNodes,
  idleSpotlight,
  onToggleIdleSpotlight,
  yearMin,
  yearMax,
  boundsMin,
  boundsMax,
  onChangeYearRange,
  stats,
  onSelectNode,
  onOpenSync,
}: ControlBarProps) {
  if (!open) return null;

  const maxDist = Math.max(1, ...(stats?.yearDistribution.map((d) => d.count) ?? [1]));

  return (
    <aside className="left-drawer glass-panel" aria-label="グラフフィルタ">
      <div className="panel-header">
        <strong style={{ fontSize: 13.5 }}>表示・フィルタ</strong>
        <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="閉じる">
          <X size={15} />
        </button>
      </div>

      {/* 表示モード（システム / ライト / ダーク） */}
      <div>
        <p className="section-heading">表示モード</p>
        <div className="segmented">
          <button className={themeMode === 'system' ? 'active' : ''} onClick={() => onChangeThemeMode('system')}>
            システム
          </button>
          <button className={themeMode === 'light' ? 'active' : ''} onClick={() => onChangeThemeMode('light')}>
            ライト
          </button>
          <button className={themeMode === 'dark' ? 'active' : ''} onClick={() => onChangeThemeMode('dark')}>
            ダーク
          </button>
        </div>
      </div>

      {/* 文字サイズ（UI & グラフラベル） */}
      <div>
        <p className="section-heading">文字サイズ（画面 & グラフ）</p>
        <div className="segmented">
          <button className={fontPreset === 'normal' ? 'active' : ''} onClick={() => onChangeFontPreset('normal')}>
            標準
          </button>
          <button className={fontPreset === 'large' ? 'active' : ''} onClick={() => onChangeFontPreset('large')}>
            大きめ
          </button>
          <button className={fontPreset === 'xlarge' ? 'active' : ''} onClick={() => onChangeFontPreset('xlarge')}>
            特大
          </button>
          <button className={fontPreset === 'xxlarge' ? 'active' : ''} onClick={() => onChangeFontPreset('xxlarge')}>
            超特太
          </button>
        </div>
      </div>

      {/* 関係軸ON/OFF */}
      <div>
        <p className="section-heading">表示する軸</p>
        <div className="axis-grid">
          {AXIS_META.map((a) => {
            const active = axes.includes(a.id);
            return (
              <button
                key={a.id}
                type="button"
                className={`axis-chip ${active ? 'active' : ''}`}
                onClick={() => onToggleAxis(a.id)}
              >
                <span className="dot" style={{ background: active ? a.color : '#475569' }} />
                {a.label}
              </button>
            );
          })}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 8, fontSize: 10.5, color: 'var(--text-muted)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span className="dot" style={{ background: PERSON_KIND_COLORS.artist, width: 7, height: 7 }} /> Artist
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span className="dot" style={{ background: PERSON_KIND_COLORS.producer, width: 7, height: 7 }} /> Producer
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span className="dot" style={{ background: PERSON_KIND_COLORS.both, width: 7, height: 7 }} /> 兼任
          </span>
        </div>
      </div>

      {/* 年代粒度 */}
      <div>
        <p className="section-heading">年代ノードの粒度</p>
        <div className="segmented">
          <button className={yearBin === 'decade' ? 'active' : ''} onClick={() => onChangeYearBin('decade')}>
            10年
          </button>
          <button className={yearBin === '5y' ? 'active' : ''} onClick={() => onChangeYearBin('5y')}>
            5年
          </button>
          <button className={yearBin === '1y' ? 'active' : ''} onClick={() => onChangeYearBin('1y')}>
            1年
          </button>
        </div>
      </div>

      {/* 年代スライダー */}
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <p className="section-heading" style={{ marginBottom: 4 }}>オリジナル発売年</p>
          <span className="tabular" style={{ fontSize: 11.5, color: '#fda4af' }}>
            {yearMin} – {yearMax}
          </span>
        </div>
        {stats && stats.yearDistribution.length > 0 && (
          <div className="mini-bars" aria-hidden="true">
            {stats.yearDistribution.slice(0, 32).map((d) => (
              <div
                key={d.bucket}
                className="mini-bar"
                title={`${d.bucket}: ${d.count}`}
                style={{ height: `${Math.max(8, (d.count / maxDist) * 100)}%` }}
              />
            ))}
          </div>
        )}
        <input
          className="range-slider"
          type="range"
          min={boundsMin}
          max={boundsMax}
          value={yearMin}
          onChange={(e) => onChangeYearRange(Math.min(Number(e.target.value), yearMax), yearMax)}
          aria-label="開始年"
        />
        <input
          className="range-slider"
          type="range"
          min={boundsMin}
          max={boundsMax}
          value={yearMax}
          onChange={(e) => onChangeYearRange(yearMin, Math.max(Number(e.target.value), yearMin))}
          aria-label="終了年"
        />
      </div>

      {/* 集計単位（マスター / リリース） */}
      <div>
        <p className="section-heading">集計単位（おすすめにも連動）</p>
        <div className="segmented">
          <button className={unit === 'master' ? 'active' : ''} onClick={() => onChangeUnit('master')}>
            マスター統合
          </button>
          <button className={unit === 'release' ? 'active' : ''} onClick={() => onChangeUnit('release')}>
            物理枚数
          </button>
        </div>
      </div>

      {/* 詳細トグル */}
      <div>
        <p className="section-heading">表示オプション</p>
        <label className="toggle-row">
          <span>全ノード展開（1枚のみ・個別盤）</span>
          <input type="checkbox" checked={showAllNodes} onChange={onToggleShowAllNodes} />
        </label>
        <label className="toggle-row">
          <span>エンジニア・演奏者等も表示</span>
          <input type="checkbox" checked={includeOtherCredits} onChange={onToggleOtherCredits} />
        </label>
        <label className="toggle-row">
          <span>Various Artists を表示</span>
          <input type="checkbox" checked={includeVarious} onChange={onToggleVarious} />
        </label>
        <label className="toggle-row">
          <span>無操作1分ごとにランダムフォーカス&amp;おすすめ</span>
          <input type="checkbox" checked={idleSpotlight} onChange={onToggleIdleSpotlight} />
        </label>
      </div>

      {/* 上位プロデューサー / アーティスト */}
      {stats && stats.topProducers.length > 0 && (
        <div>
          <p className="section-heading">よく持つプロデューサー</p>
          <div className="rank-list">
            {stats.topProducers.slice(0, 5).map((p) => (
              <button key={p.id} className="rank-item" onClick={() => onSelectNode(p.id)}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.label}</span>
                <span className="tabular" style={{ color: '#fbbf24' }}>{p.count}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {stats && stats.topArtists.length > 0 && (
        <div>
          <p className="section-heading">よく持つアーティスト</p>
          <div className="rank-list">
            {stats.topArtists.slice(0, 5).map((a) => (
              <button key={a.id} className="rank-item" onClick={() => onSelectNode(a.id)}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.label}</span>
                <span className="tabular" style={{ color: '#38bdf8' }}>{a.count}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div style={{ marginTop: 'auto', paddingTop: 8, borderTop: '1px solid var(--border)', display: 'flex', gap: 6 }}>
        <button className="btn btn-sm" style={{ flex: 1 }} onClick={onOpenSync}>
          <RefreshCw size={12} /> 同期 / 設定
        </button>
        {stats && (
          <span className="badge tabular" title="所持リリース数">
            <Database size={11} /> {stats.totalReleases}
          </span>
        )}
      </div>
    </aside>
  );
}

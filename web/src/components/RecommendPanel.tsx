import { Disc3, ExternalLink, Heart, RefreshCw, Sparkles, X, Eye, EyeOff } from 'lucide-react';
import type {
  CountUnit,
  GraphNodeDTO,
  RecommendationResponseDTO,
  RecommendScope,
} from '@discogs-graph/shared';
import { formatUnitShort } from '../api';

interface RecommendPanelProps {
  open: boolean;
  loading: boolean;
  error: string | null;
  data: RecommendationResponseDTO | null;
  scope: RecommendScope;
  selectedNode: GraphNodeDTO | null;
  unit: CountUnit;
  vinylOnly: boolean;
  hasYearFilter: boolean;
  yearRangeLabel: string;
  showOnGraph: boolean;
  isAutoSpotlight?: boolean;
  onClose: () => void;
  onChangeScope: (scope: RecommendScope) => void;
  onToggleVinylOnly: () => void;
  onToggleShowOnGraph: () => void;
  onReroll: () => void;
  onFocusAnchor: (nodeId: string) => void;
}

const SLOT_COLOR: Record<string, string> = {
  classic: '#38bdf8',
  producer_link: '#f59e0b',
  discovery: '#34d399',
};

export function RecommendPanel({
  open,
  loading,
  error,
  data,
  scope,
  selectedNode,
  unit,
  vinylOnly,
  hasYearFilter,
  yearRangeLabel,
  showOnGraph,
  isAutoSpotlight = false,
  onClose,
  onChangeScope,
  onToggleVinylOnly,
  onToggleShowOnGraph,
  onReroll,
  onFocusAnchor,
}: RecommendPanelProps) {
  if (!open) return null;

  const activeBasisText =
    data?.basisLabel ||
    (scope === 'node' && selectedNode
      ? `選択${selectedNode.type === 'work' ? 'レコード' : 'ノード'}基準（${selectedNode.label}）`
      : scope === 'filter' && hasYearFilter
        ? `絞り込み基準（${yearRangeLabel}）`
        : '全体コレクション基準');

  const activeUnitText = data?.unitLabel || formatUnitShort(unit);

  return (
    <aside className="right-drawer glass-panel" aria-label="おすすめ3枚">
      <div className="panel-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Sparkles size={18} color="#fde047" />
          <strong style={{ fontSize: 15 }}>次のおすすめ 3枚</strong>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="閉じる">
          <X size={16} />
        </button>
      </div>

      {/* 根拠スコープ・データ単位の常時明示ボックス（Q18/Q19 要件） */}
      <div className="rec-basis-box">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {isAutoSpotlight && <span className="badge badge-rec">自動スポットライト</span>}
          <span className="badge badge-scope">根拠: {activeBasisText}</span>
          <span className="badge badge-unit">単位: {activeUnitText}</span>
          {vinylOnly && <span className="badge">Vinyl優先</span>}
          {data?.isDemo && <span className="badge badge-rec">デモ候補</span>}
        </div>

        {/* ワンタップ根拠切替 */}
        <div className="segmented">
          <button
            className={scope === 'global' ? 'active' : ''}
            onClick={() => onChangeScope('global')}
          >
            全体ベース
          </button>
          <button
            className={scope === 'node' ? 'active' : ''}
            disabled={!selectedNode}
            title={selectedNode ? `「${selectedNode.label}」を元に選ぶ` : 'グラフ上でノードを選択すると使えます'}
            onClick={() => onChangeScope('node')}
          >
            選択ノード
          </button>
          <button
            className={scope === 'filter' ? 'active' : ''}
            disabled={!hasYearFilter}
            title="年代スライダーで絞り込んでいる範囲を元に選ぶ"
            onClick={() => onChangeScope('filter')}
          >
            絞り込み
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <label className="toggle-row" style={{ fontSize: 12, padding: 0 }}>
            <input type="checkbox" checked={vinylOnly} onChange={onToggleVinylOnly} />
            <span>Vinyl（レコード）優先</span>
          </label>
          <button className="btn btn-ghost btn-sm" onClick={onToggleShowOnGraph}>
            {showOnGraph ? <Eye size={13} /> : <EyeOff size={13} />}
            仮ノード{showOnGraph ? 'ON' : 'OFF'}
          </button>
        </div>
      </div>

      {data?.warnings && data.warnings.length > 0 && (
        <div style={{ fontSize: 11.5, color: '#fde68a', lineHeight: 1.5, padding: '6px 8px', borderRadius: 6, background: 'rgba(250, 204, 21, 0.08)' }}>
          {data.warnings.map((w, i) => (
            <div key={i}>※ {w}</div>
          ))}
        </div>
      )}

      {error && (
        <div style={{ fontSize: 12.5, color: '#fda4af' }}>取得エラー: {error}</div>
      )}

      {loading && (
        <div className="cover-placeholder" style={{ height: 140 }}>
          <RefreshCw size={22} className="spin" />
          Discogs からおすすめ候補を探索・検証中…
        </div>
      )}

      {!loading && data && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {data.items.length === 0 && (
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              条件に一致する未所持のおすすめが見つかりませんでした。基準やリロールを変えて試してください。
            </div>
          )}

          {data.items.map((item) => {
            const slotCol = SLOT_COLOR[item.slot] || '#fde047';
            return (
              <div key={item.id} className="rec-card">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                  <span className="badge" style={{ borderColor: slotCol, color: slotCol }}>
                    {item.slotLabel}
                  </span>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {item.inWantlist && (
                      <span className="badge badge-want">
                        <Heart size={10} /> Wantlist
                      </span>
                    )}
                    {item.year && <span className="badge tabular">{item.year}</span>}
                  </div>
                </div>

                <div className="rec-card-top">
                  {item.thumbUrl ? (
                    <img className="rec-thumb" src={item.thumbUrl} alt={item.title} />
                  ) : (
                    <div
                      className="rec-thumb"
                      style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}
                    >
                      <Disc3 size={22} />
                    </div>
                  )}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, lineHeight: 1.3 }}>{item.title}</div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 }}>{item.artist}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }} className="tabular">
                      Have {item.communityHave.toLocaleString()} / Want {item.communityWant.toLocaleString()}
                    </div>
                  </div>
                </div>

                <div className="rec-reason">{item.reason}</div>

                {item.anchorNodeIds.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {item.anchorNodeIds.map((aid, idx) => (
                      <button
                        key={aid}
                        className="btn btn-sm"
                        style={{ fontSize: 11, padding: '3px 8px' }}
                        onClick={() => onFocusAnchor(aid)}
                      >
                        ↳ {item.anchorLabels[idx] || aid}
                      </button>
                    ))}
                  </div>
                )}

                <a
                  className="btn btn-sm"
                  href={item.discogsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ textDecoration: 'none' }}
                >
                  <ExternalLink size={12} /> Discogs で開く
                </a>
              </div>
            );
          })}
        </div>
      )}

      <button className="btn btn-rec" disabled={loading} onClick={onReroll} style={{ marginTop: 'auto' }}>
        <RefreshCw size={14} /> もう3枚引く
      </button>
    </aside>
  );
}

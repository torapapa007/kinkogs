import { useEffect, useState } from 'react';
import { ArrowLeft, Disc3, ExternalLink, Sparkles, X, Heart } from 'lucide-react';
import {
  NODE_COLORS,
  PERSON_KIND_COLORS,
  type CountUnit,
  type GraphEdgeDTO,
  type GraphNodeDTO,
  type ReleaseDetailDTO,
} from '@discogs-graph/shared';
import { api, formatUnitShort } from '../api';

interface DetailPanelProps {
  node: GraphNodeDTO;
  allNodesById: Map<string, GraphNodeDTO>;
  edges: GraphEdgeDTO[];
  unit: CountUnit;
  canGoBack?: boolean;
  onBack?: () => void;
  onClose: () => void;
  onSelectNode: (id: string) => void;
  onRecommendFromNode: (node: GraphNodeDTO) => void;
}

const TYPE_JP: Record<GraphNodeDTO['type'], string> = {
  work: 'レコード / 作品',
  person: '人物',
  label: 'レーベル',
  decade: '年代',
  style: 'ジャンル / スタイル',
  recommendation: 'おすすめ候補',
};

export function DetailPanel({
  node,
  allNodesById,
  edges,
  unit,
  canGoBack = false,
  onBack,
  onClose,
  onSelectNode,
  onRecommendFromNode,
}: DetailPanelProps) {
  const [workDetail, setWorkDetail] = useState<ReleaseDetailDTO | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (node.type !== 'work') {
      setWorkDetail(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    api
      .getWorkDetail(node.id)
      .then((d) => {
        if (!cancelled) setWorkDetail(d);
      })
      .catch(() => {
        if (!cancelled) setWorkDetail(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [node.id, node.type]);

  // 隣接ノード集計
  const neighbors: Array<{ node: GraphNodeDTO; role: string }> = [];
  if (node.type !== 'work') {
    for (const e of edges) {
      const otherId = e.source === node.id ? e.target : e.target === node.id ? e.source : null;
      if (!otherId) continue;
      const other = allNodesById.get(otherId);
      if (!other) continue;
      neighbors.push({
        node: other,
        role: e.roles?.[0] || e.category,
      });
    }
    neighbors.sort((a, b) => b.node.weight - a.node.weight);
  }

  const accentColor =
    node.type === 'person' && node.personKind
      ? PERSON_KIND_COLORS[node.personKind]
      : NODE_COLORS[node.type];

  const discogsUrl =
    node.type === 'work' && workDetail
      ? workDetail.discogsUrl
      : node.type === 'person' && node.discogsId
        ? `https://www.discogs.com/artist/${node.discogsId}`
        : node.type === 'label' && node.discogsId
          ? `https://www.discogs.com/label/${node.discogsId}`
          : null;

  return (
    <aside className="right-drawer glass-panel" aria-label="ノード詳細">
      <div className="panel-header">
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, flexWrap: 'wrap' }}>
            <span className="badge" style={{ borderColor: accentColor, color: accentColor }}>
              <span className="dot" style={{ background: accentColor, width: 7, height: 7 }} />
              {node.type === 'person' && node.subtitle ? node.subtitle : TYPE_JP[node.type]}
            </span>
            {node.inWantlist && (
              <span className="badge badge-want">
                <Heart size={10} /> Wantlist
              </span>
            )}
            {node.type === 'work' && (node.ownedCount ?? 1) > 1 && (
              <span className="badge tabular">{node.ownedCount}枚所持</span>
            )}
          </div>
          <h2 style={{ margin: 0, fontSize: 16.5, fontWeight: 700, lineHeight: 1.35, wordBreak: 'break-word' }}>
            {node.label}
          </h2>
          {node.type !== 'work' && (
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }} className="tabular">
              接続数: {node.weight} ({formatUnitShort(unit)})
            </div>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          {canGoBack && onBack && (
            <button className="btn btn-ghost btn-sm" onClick={onBack} title="前の要素へ戻る" aria-label="戻る">
              <ArrowLeft size={16} />
            </button>
          )}
          <button className="btn btn-ghost btn-sm" onClick={onClose} title="閉じる" aria-label="閉じる">
            <X size={16} />
          </button>
        </div>
      </div>

      {/* このノード起点でおすすめ3枚 */}
      <button className="btn btn-rec" onClick={() => onRecommendFromNode(node)}>
        <Sparkles size={14} />
        この{node.type === 'work' ? 'レコード' : 'ノード'}を元におすすめ3枚
      </button>

      {/* レコード詳細 */}
      {node.type === 'work' && (
        <>
          {loading ? (
            <div className="cover-placeholder">詳細を読み込み中…</div>
          ) : workDetail?.coverUrl || workDetail?.thumbUrl ? (
            <img
              className="cover-hero"
              src={workDetail.coverUrl || workDetail.thumbUrl || ''}
              alt={workDetail.title}
            />
          ) : (
            <div className="cover-placeholder">
              <Disc3 size={28} />
              ジャケット画像なし
            </div>
          )}

          {workDetail && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div className="metric-box">
                  <div className="metric-label">オリジナル発売年</div>
                  <div className="metric-value" style={{ fontSize: 14, color: '#fb7185' }}>
                    {workDetail.originalYear ?? '不明'}
                    {workDetail.yearSource === 'release' && (
                      <span style={{ fontSize: 10, color: 'var(--text-muted)', marginLeft: 4 }}>(盤年)</span>
                    )}
                  </div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">所有プレス年</div>
                  <div className="metric-value" style={{ fontSize: 14 }}>
                    {workDetail.releaseYear ?? '不明'}
                  </div>
                </div>
              </div>

              {(workDetail.styles.length > 0 || workDetail.genres.length > 0) && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {[...workDetail.genres, ...workDetail.styles].map((tag) => (
                    <button
                      key={tag}
                      className="badge"
                      style={{ cursor: 'pointer' }}
                      onClick={() => onSelectNode(`style:${tag}`)}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              )}

              {workDetail.labels.length > 0 && (
                <div>
                  <p className="section-heading">レーベル</p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {workDetail.labels.map((l) => (
                      <button key={l.id} className="credit-row" onClick={() => onSelectNode(l.id)}>
                        <span style={{ color: '#34d399' }}>{l.name}</span>
                        {l.catno && <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>{l.catno}</span>}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {workDetail.credits.length > 0 && (
                <div>
                  <p className="section-heading">参加クレジット</p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {workDetail.credits.map((c, idx) => {
                      const col =
                        c.category === 'primary_artist'
                          ? PERSON_KIND_COLORS.artist
                          : c.category === 'core_production'
                            ? PERSON_KIND_COLORS.producer
                            : PERSON_KIND_COLORS.other;
                      return (
                        <button
                          key={`${c.personId}-${idx}`}
                          className="credit-row"
                          onClick={() => onSelectNode(c.personId)}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <span className="dot" style={{ background: col, width: 7, height: 7 }} />
                            {c.name}
                          </span>
                          <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>{c.roleRaw}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* ハブノード（人物・レーベル・年代・スタイル）の関連作品一覧 */}
      {node.type !== 'work' && neighbors.length > 0 && (
        <div>
          <p className="section-heading">関連ノード（上位 {Math.min(30, neighbors.length)} / {neighbors.length}）</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {neighbors.slice(0, 30).map((n, idx) => (
              <button
                key={`${n.node.id}-${idx}`}
                className="credit-row"
                onClick={() => onSelectNode(n.node.id)}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {n.node.label}
                  {n.node.year ? ` (${n.node.year})` : ''}
                </span>
                <span style={{ color: 'var(--text-muted)', fontSize: 10.5, flexShrink: 0 }}>
                  {n.role === 'primary_artist'
                    ? 'Artist'
                    : n.role === 'core_production'
                      ? 'Producer'
                      : n.role === 'label'
                        ? 'Label'
                        : n.role}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {discogsUrl && (
        <a
          className="btn"
          href={discogsUrl}
          target="_blank"
          rel="noopener noreferrer"
          style={{ textDecoration: 'none', marginTop: 'auto' }}
        >
          <ExternalLink size={14} /> Discogs で開く
        </a>
      )}
    </aside>
  );
}

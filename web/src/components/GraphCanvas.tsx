import { useEffect, useMemo, useRef, useState } from 'react';
import Graph from 'graphology';
import Sigma from 'sigma';
import { Maximize2, Minus, Plus } from 'lucide-react';
import {
  getPaletteNodeColor,
  hexToRgba,
  type ElementColorPalette,
  type GraphEdgeDTO,
  type GraphNodeDTO,
  type RecommendationItemDTO,
} from '@discogs-graph/shared';
import type { LayoutWorkerInput, LayoutWorkerOutput } from '../workers/layout.worker';

interface GraphCanvasProps {
  nodes: GraphNodeDTO[];
  edges: GraphEdgeDTO[];
  selectedNodeId: string | null;
  showAllNodes: boolean;
  labelSize: number;
  labelWeight: string;
  resolvedTheme: 'dark' | 'light';
  palette: ElementColorPalette;
  recommendations: RecommendationItemDTO[];
  showRecommendations: boolean;
  onSelectNode: (id: string | null) => void;
  focusRequest: { nodeId: string; seq: number } | null;
}

interface DashedOverlaySegment {
  key: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface DriftParams {
  baseX: number;
  baseY: number;
  ampX: number;
  ampY: number;
  freqX: number;
  freqY: number;
  phaseX: number;
  phaseY: number;
}

/** ノードIDから決定論的な疑似乱数 [0, 1) を生成 */
function hashToUnit(str: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

/** 控えめで上品な不均衡浮遊パラメータをグラフ全体の広がりに合わせて算出 */
function buildDriftParams(graph: Graph, targetNodeIds?: string[]): Map<string, DriftParams> {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  graph.forEachNode((_, attrs) => {
    const x = attrs.x as number;
    const y = attrs.y as number;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  });
  const span = Math.max(120, maxX - minX, maxY - minY);
  const map = new Map<string, DriftParams>();

  const register = (id: string) => {
    if (!graph.hasNode(id)) return;
    const attrs = graph.getNodeAttributes(id);
    const t = attrs.nodeType as GraphNodeDTO['type'];
    const r1 = hashToUnit(id, 11);
    const r2 = hashToUnit(id, 29);
    const r3 = hashToUnit(id, 47);
    const r4 = hashToUnit(id, 71);
    const r5 = hashToUnit(id, 97);
    const r6 = hashToUnit(id, 131);

    // 種別ごとに振幅と周期をずらし、全体が呼吸するような不均衡な動きにする
    const ampScale =
      t === 'decade'
        ? 0.0085 + r1 * 0.005
        : t === 'label' || t === 'style'
          ? 0.007 + r1 * 0.005
          : t === 'person'
            ? 0.0065 + r1 * 0.0045
            : t === 'recommendation'
              ? 0.008 + r1 * 0.004
              : 0.003 + r1 * 0.0035;

    const ampYScale = ampScale * (0.65 + r2 * 0.65);
    const freqX = 0.28 + r3 * 0.36; // 約 10〜22 秒周期
    const freqY = 0.24 + r4 * 0.38;

    map.set(id, {
      baseX: attrs.x as number,
      baseY: attrs.y as number,
      ampX: span * ampScale,
      ampY: span * ampYScale,
      freqX,
      freqY,
      phaseX: r5 * Math.PI * 2,
      phaseY: r6 * Math.PI * 2,
    });
  };

  if (targetNodeIds) {
    for (const id of targetNodeIds) register(id);
  } else {
    graph.forEachNode((id) => register(id));
  }
  return map;
}

function getEdgeBaseColor(palette: ElementColorPalette, category: GraphEdgeDTO['category']): string {
  switch (category) {
    case 'core_production': return hexToRgba(palette.producer, 0.42);
    case 'label': return hexToRgba(palette.label, 0.30);
    case 'year': return hexToRgba(palette.decade, 0.28);
    case 'style': return hexToRgba(palette.style, 0.28);
    case 'other_credit': return 'rgba(148, 163, 184, 0.25)';
    case 'recommendation': return hexToRgba(palette.recommendation, 0.92);
    default: return hexToRgba(palette.artist, 0.34);
  }
}

function getEdgeFocusColor(palette: ElementColorPalette, category: GraphEdgeDTO['category']): string {
  switch (category) {
    case 'core_production': return hexToRgba(palette.producer, 0.92);
    case 'label': return hexToRgba(palette.label, 0.86);
    case 'year': return hexToRgba(palette.decade, 0.86);
    case 'style': return hexToRgba(palette.style, 0.86);
    case 'recommendation': return hexToRgba(palette.recommendation, 0.96);
    default: return hexToRgba(palette.artist, 0.86);
  }
}

function getNodeSize(n: GraphNodeDTO): number {
  if (n.type === 'recommendation') return 11;
  if (n.type === 'work') return Math.min(8, 3.2 + Math.log2(1 + (n.ownedCount ?? 1)) * 1.6);
  if (n.type === 'decade') return Math.min(20, 7 + Math.log2(1 + n.weight) * 2.2);
  return Math.min(18, 4.2 + Math.log2(1 + n.weight) * 2.4);
}

/** 初期座標を決定論的な円環・黄金角配置にする（ForceAtlas2収束が速い） */
function seedInitialPosition(idx: number, total: number, type: GraphNodeDTO['type']): { x: number; y: number } {
  const goldenAngle = 2.399963229728653;
  const r =
    type === 'decade'
      ? 120
      : type === 'style'
        ? 180
        : type === 'person'
          ? 240 + Math.sqrt(idx + 1) * 14
          : type === 'label'
            ? 280 + Math.sqrt(idx + 1) * 12
            : 320 + Math.sqrt(idx + 1) * 16;
  const angle = idx * goldenAngle + (idx / Math.max(1, total)) * 0.5;
  return { x: Math.cos(angle) * r, y: Math.sin(angle) * r };
}

/** ズームアウト時でもハブ同士の関係が綺麗に見えるよう、work経由の共起エッジを派生生成 */
function buildDerivedHubEdges(nodes: GraphNodeDTO[], edges: GraphEdgeDTO[]): GraphEdgeDTO[] {
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const workNeighbors = new Map<string, string[]>();

  for (const e of edges) {
    const s = nodeById.get(e.source);
    const t = nodeById.get(e.target);
    if (!s || !t) continue;
    if (s.type === 'work' && t.type !== 'work' && t.isHub) {
      const arr = workNeighbors.get(s.id);
      if (arr) arr.push(t.id);
      else workNeighbors.set(s.id, [t.id]);
    } else if (t.type === 'work' && s.type !== 'work' && s.isHub) {
      const arr = workNeighbors.get(t.id);
      if (arr) arr.push(s.id);
      else workNeighbors.set(t.id, [s.id]);
    }
  }

  const pairCount = new Map<string, number>();
  for (const hubIds of workNeighbors.values()) {
    const uniq = [...new Set(hubIds)].slice(0, 8);
    for (let i = 0; i < uniq.length; i++) {
      for (let j = i + 1; j < uniq.length; j++) {
        const [a, b] = uniq[i] < uniq[j] ? [uniq[i], uniq[j]] : [uniq[j], uniq[i]];
        const key = `${a}|${b}`;
        pairCount.set(key, (pairCount.get(key) ?? 0) + 1);
      }
    }
  }

  // 上位ペアに絞ってヘアボール化を防止（最大 2,200 本）
  const sorted = [...pairCount.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2200);

  return sorted.map(([key]) => {
    const [source, target] = key.split('|');
    return {
      id: `hub:${key}`,
      source,
      target,
      category: 'primary_artist',
      label: 'hub_link',
    };
  });
}

/** テーマに応じたカスタムラベル描画（エッジ上でも読みやすいよう縁取りを付与） */
function createDrawNodeLabel(isLightRef: { current: boolean }) {
  return function drawThemedNodeLabel(
    context: CanvasRenderingContext2D,
    data: { x: number; y: number; size: number; label: string | null; color: string },
    settings: { labelSize: number; labelFont: string; labelWeight: string }
  ): void {
    if (!data.label) return;
    const isLight = isLightRef.current;
    const size = settings.labelSize;
    context.font = `${settings.labelWeight} ${size}px ${settings.labelFont}`;
    context.textBaseline = 'middle';
    const x = data.x + data.size + 4;
    const y = data.y;

    context.lineJoin = 'round';
    context.miterLimit = 2;
    context.strokeStyle = isLight ? 'rgba(248, 250, 252, 0.96)' : 'rgba(11, 14, 20, 0.94)';
    context.lineWidth = Math.max(3.5, size * 0.28);
    context.strokeText(data.label, x, y);

    context.fillStyle = isLight ? '#0f172a' : '#f8fafc';
    context.fillText(data.label, x, y);
  };
}

/** テーマに応じたカスタムホバー描画（白帯問題を解消し、ピル＋発光リング＋高コントラスト文字に） */
function createDrawNodeHover(isLightRef: { current: boolean }) {
  return function drawThemedNodeHover(
    context: CanvasRenderingContext2D,
    data: { x: number; y: number; size: number; label: string | null; color: string },
    settings: { labelSize: number; labelFont: string; labelWeight: string }
  ): void {
    const isLight = isLightRef.current;
    const size = settings.labelSize;
    const hoverWeight = settings.labelWeight === '800' ? '800' : '600';
    const font = `${hoverWeight} ${size + 1}px ${settings.labelFont}`;
    context.font = font;

    // 発光する外枠リング
    context.save();
    context.beginPath();
    context.arc(data.x, data.y, data.size + 4.5, 0, Math.PI * 2);
    context.fillStyle = isLight ? 'rgba(255, 255, 255, 0.95)' : 'rgba(11, 14, 20, 0.9)';
    context.fill();
    context.lineWidth = 2.5;
    context.strokeStyle = data.color;
    context.shadowColor = data.color;
    context.shadowBlur = isLight ? 8 : 12;
    context.stroke();
    context.restore();

    // ノード本体を描き直して輪郭をくっきりさせる
    context.beginPath();
    context.arc(data.x, data.y, data.size, 0, Math.PI * 2);
    context.fillStyle = data.color;
    context.fill();

    if (!data.label) return;

    const textWidth = context.measureText(data.label).width;
    const padX = 9;
    const padY = 5;
    const boxH = size + padY * 2 + 2;
    const boxW = textWidth + padX * 2;
    const boxX = data.x + data.size + 9;
    const boxY = data.y - boxH / 2;
    const radius = 7;

    context.save();
    context.shadowColor = isLight ? 'rgba(15, 23, 42, 0.22)' : 'rgba(0, 0, 0, 0.65)';
    context.shadowBlur = 14;
    context.shadowOffsetY = 3;
    context.beginPath();
    context.roundRect(boxX, boxY, boxW, boxH, radius);
    context.fillStyle = isLight ? 'rgba(255, 255, 255, 0.98)' : 'rgba(15, 20, 32, 0.96)';
    context.fill();
    context.restore();

    context.beginPath();
    context.roundRect(boxX, boxY, boxW, boxH, radius);
    context.lineWidth = 1.5;
    context.strokeStyle = data.color;
    context.stroke();

    context.font = font;
    context.textBaseline = 'middle';
    context.fillStyle = isLight ? '#0f172a' : '#f8fafc';
    context.fillText(data.label, boxX + padX, data.y + 0.5);
  };
}

export function GraphCanvas({
  nodes,
  edges,
  selectedNodeId,
  showAllNodes,
  labelSize,
  labelWeight,
  resolvedTheme,
  palette,
  recommendations,
  showRecommendations,
  onSelectNode,
  focusRequest,
}: GraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sigmaRef = useRef<Sigma | null>(null);
  const graphRef = useRef<Graph | null>(null);
  const hoveredRef = useRef<string | null>(null);
  const selectedRef = useRef<string | null>(selectedNodeId);
  const showAllRef = useRef(showAllNodes);
  const labelSizeRef = useRef(labelSize);
  const labelWeightRef = useRef(labelWeight);
  const isLightRef = useRef(resolvedTheme === 'light');
  const paletteRef = useRef(palette);
  const onSelectRef = useRef(onSelectNode);
  const [computingLayout, setComputingLayout] = useState(false);
  const [dashedLines, setDashedLines] = useState<DashedOverlaySegment[]>([]);
  const [cameraZoomedIn, setCameraZoomedIn] = useState(false);
  const cameraZoomedInRef = useRef(false);

  selectedRef.current = selectedNodeId;
  showAllRef.current = showAllNodes;
  labelSizeRef.current = labelSize;
  labelWeightRef.current = labelWeight;
  isLightRef.current = resolvedTheme === 'light';
  paletteRef.current = palette;
  onSelectRef.current = onSelectNode;

  const recLinksRef = useRef<Array<{ recId: string; anchorId: string }>>([]);
  const driftRef = useRef<Map<string, DriftParams>>(new Map());
  const driftReadyRef = useRef(false);

  // ハブ間派生エッジをメモ化
  const derivedHubEdges = useMemo(() => buildDerivedHubEdges(nodes, edges), [nodes, edges]);

  // 1. Sigma + Graphology の生成 & Web Worker ForceAtlas2 計算
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const graph = new Graph({ multi: false, allowSelfLoops: false, type: 'undirected' });
    graphRef.current = graph;

    const hasWorks = nodes.some((n) => n.type === 'work');

    nodes.forEach((n, idx) => {
      const pos = seedInitialPosition(idx, nodes.length, n.type);
      const col = getPaletteNodeColor(paletteRef.current, n.type, n.personKind);
      graph.addNode(n.id, {
        label: n.label,
        x: pos.x,
        y: pos.y,
        size: getNodeSize(n),
        color: col,
        nodeType: n.type,
        isHub: n.isHub,
        weight: n.weight,
        personKind: n.personKind,
        baseColor: col,
      });
    });

    // 元エッジ登録
    for (const e of edges) {
      if (e.source !== e.target && graph.hasNode(e.source) && graph.hasNode(e.target)) {
        if (!graph.hasEdge(e.source, e.target)) {
          graph.addEdge(e.source, e.target, {
            color: getEdgeBaseColor(paletteRef.current, e.category),
            size: 0.7,
            category: e.category,
            isDerivedHub: false,
          });
        }
      }
    }

    // ズームアウト時用のハブ間派生エッジ登録
    if (hasWorks) {
      for (const e of derivedHubEdges) {
        if (e.source !== e.target && graph.hasNode(e.source) && graph.hasNode(e.target)) {
          if (!graph.hasEdge(e.source, e.target)) {
            graph.addEdge(e.source, e.target, {
              color: 'rgba(148, 163, 184, 0.22)',
              size: 0.9,
              category: 'primary_artist',
              isDerivedHub: true,
            });
          }
        }
      }
    }

    // フォーカス状態（1〜2ホップ計算）
    const getFocusSets = (focusId: string | null) => {
      const hop1 = new Set<string>();
      const hop2 = new Set<string>();
      if (!focusId || !graph.hasNode(focusId)) return { hop1, hop2 };
      hop1.add(focusId);
      graph.forEachNeighbor(focusId, (nb) => {
        hop1.add(nb);
      });
      // 大規模時でも高速に収まるよう2ホップは最大80ノードから制限展開
      let expanded = 0;
      for (const n1 of hop1) {
        if (expanded > 80) break;
        if (n1 === focusId) continue;
        graph.forEachNeighbor(n1, (nb2) => {
          if (!hop1.has(nb2)) hop2.add(nb2);
        });
        expanded++;
      }
      return { hop1, hop2 };
    };

    const renderer = new Sigma(graph, container, {
      renderLabels: true,
      labelColor: { color: isLightRef.current ? '#0f172a' : '#f1f5f9' },
      labelFont: 'Inter, Hiragino Kaku Gothic ProN, sans-serif',
      labelSize: labelSizeRef.current,
      labelWeight: labelWeightRef.current,
      labelDensity: 0.14,
      labelRenderedSizeThreshold: 5,
      defaultDrawNodeLabel: createDrawNodeLabel(isLightRef),
      defaultDrawNodeHover: createDrawNodeHover(isLightRef),
      defaultEdgeColor: 'rgba(148, 163, 184, 0.25)',
      enableEdgeEvents: false,
      allowInvalidContainer: true,
      zIndex: true,
      nodeReducer: (nodeId, data) => {
        const res = { ...data };
        const focusId = hoveredRef.current ?? selectedRef.current;
        const zoomedIn = cameraZoomedInRef.current;
        const showAll = showAllRef.current;
        const isRec = data.nodeType === 'recommendation';
        const isWork = data.nodeType === 'work';
        const isHub = Boolean(data.isHub);

        // LOD: ズームアウトかつ全ノードOFF時はハブとおすすめ仮ノード（＋選択関連）を主役にする
        if (!showAll && !zoomedIn && !isRec && !isHub) {
          if (!focusId) {
            res.hidden = true;
            return res;
          }
        }
        if (!showAll && !zoomedIn && isWork && !focusId) {
          res.hidden = true;
          return res;
        }

        if (focusId && graph.hasNode(focusId)) {
          const { hop1, hop2 } = getFocusSets(focusId);
          if (nodeId === focusId) {
            res.highlighted = true;
            res.zIndex = 3;
            res.forceLabel = true;
          } else if (hop1.has(nodeId)) {
            res.zIndex = 2;
            res.hidden = false;
            res.forceLabel = graph.degree(focusId) <= 40 || isHub || isRec;
          } else if (hop2.has(nodeId)) {
            res.color = isLightRef.current ? 'rgba(100, 116, 139, 0.35)' : 'rgba(148, 163, 184, 0.35)';
            res.label = '';
            if (!showAll && !zoomedIn && !isHub && !isRec) res.hidden = true;
          } else {
            res.color = isLightRef.current ? 'rgba(148, 163, 184, 0.28)' : 'rgba(51, 65, 85, 0.28)';
            res.label = '';
            if (!showAll && !zoomedIn && !isHub && !isRec) res.hidden = true;
          }
        } else if (isRec) {
          res.forceLabel = true;
          res.zIndex = 4;
        }

        return res;
      },
      edgeReducer: (edgeId, data) => {
        const res = { ...data };
        const [source, target] = graph.extremities(edgeId);
        const focusId = hoveredRef.current ?? selectedRef.current;
        const showAll = showAllRef.current;
        const zoomedIn = cameraZoomedInRef.current;

        // ズームアウト時: 派生ハブエッジだけ見せる（work 軸あり & 全表示OFFのとき）
        if (data.isDerivedHub) {
          if (showAll || zoomedIn) {
            res.hidden = true;
            return res;
          }
          if (focusId && source !== focusId && target !== focusId) {
            res.color = isLightRef.current ? 'rgba(148, 163, 184, 0.14)' : 'rgba(51, 65, 85, 0.08)';
          } else if (focusId) {
            res.color = hexToRgba(paletteRef.current.artist, 0.68);
            res.size = 1.6;
          } else if (isLightRef.current) {
            res.color = 'rgba(100, 116, 139, 0.28)';
          }
          return res;
        }

        // 通常エッジ
        if (!showAll && !zoomedIn && !focusId) {
          const sType = graph.getNodeAttribute(source, 'nodeType');
          const tType = graph.getNodeAttribute(target, 'nodeType');
          if (sType === 'work' || tType === 'work') {
            res.hidden = true;
            return res;
          }
        }

        if (focusId && graph.hasNode(focusId)) {
          if (source === focusId || target === focusId) {
            res.color = getEdgeFocusColor(paletteRef.current, data.category as GraphEdgeDTO['category']);
            res.size = 1.8;
            res.hidden = false;
          } else {
            res.color = isLightRef.current ? 'rgba(148, 163, 184, 0.12)' : 'rgba(51, 65, 85, 0.06)';
          }
        }
        return res;
      },
    });

    sigmaRef.current = renderer;

    const updateDashedOverlay = () => {
      const links = recLinksRef.current;
      if (links.length === 0) {
        setDashedLines((prev) => (prev.length === 0 ? prev : []));
        return;
      }
      const segments: DashedOverlaySegment[] = [];
      for (const l of links) {
        if (!graph.hasNode(l.recId) || !graph.hasNode(l.anchorId)) continue;
        const p1 = renderer.graphToViewport({
          x: graph.getNodeAttribute(l.recId, 'x') as number,
          y: graph.getNodeAttribute(l.recId, 'y') as number,
        });
        const p2 = renderer.graphToViewport({
          x: graph.getNodeAttribute(l.anchorId, 'x') as number,
          y: graph.getNodeAttribute(l.anchorId, 'y') as number,
        });
        segments.push({
          key: `${l.recId}|${l.anchorId}`,
          x1: p1.x,
          y1: p1.y,
          x2: p2.x,
          y2: p2.y,
        });
      }
      setDashedLines(segments);
    };

    renderer.getCamera().on('updated', (state) => {
      const nextZoomed = state.ratio < 0.58;
      if (nextZoomed !== cameraZoomedInRef.current) {
        cameraZoomedInRef.current = nextZoomed;
        setCameraZoomedIn(nextZoomed);
        renderer.refresh({ skipIndexation: true });
      }
    });

    renderer.on('afterRender', updateDashedOverlay);

    renderer.on('enterNode', ({ node }) => {
      hoveredRef.current = node;
      renderer.refresh({ skipIndexation: true });
    });

    renderer.on('leaveNode', () => {
      hoveredRef.current = null;
      renderer.refresh({ skipIndexation: true });
    });

    renderer.on('clickNode', ({ node }) => {
      onSelectRef.current(node);
    });

    renderer.on('clickStage', () => {
      onSelectRef.current(null);
    });

    // ForceAtlas2 を Web Worker で実行
    const worker = new Worker(new URL('../workers/layout.worker.ts', import.meta.url), {
      type: 'module',
    });

    let rafId = 0;
    let lastFrameTime = 0;
    const startTime = performance.now();
    driftRef.current = new Map();
    driftReadyRef.current = false;

    const tickDrift = (now: number) => {
      rafId = window.requestAnimationFrame(tickDrift);
      if (document.hidden || !driftReadyRef.current) return;
      if (now - lastFrameTime < 34) return; // 約 30fps で滑らかかつ省電力
      lastFrameTime = now;

      const t = (now - startTime) / 1000;
      const focusId = hoveredRef.current ?? selectedRef.current;
      const zoomedIn = cameraZoomedInRef.current;
      const showAll = showAllRef.current;

      graph.forEachNode((id, attrs) => {
        const dp = driftRef.current.get(id);
        if (!dp) return;
        // ホバー中・選択中のノードはクリック／視認の邪魔をしないよう停止
        if (id === focusId) {
          if (attrs.x !== dp.baseX || attrs.y !== dp.baseY) {
            graph.setNodeAttribute(id, 'x', dp.baseX);
            graph.setNodeAttribute(id, 'y', dp.baseY);
          }
          return;
        }
        // 非表示中の work ノードは計算をスキップして軽量化
        if (!showAll && !zoomedIn && !attrs.isHub && attrs.nodeType !== 'recommendation' && !focusId) {
          return;
        }
        const nx = dp.baseX + Math.sin(t * dp.freqX + dp.phaseX) * dp.ampX;
        const ny = dp.baseY + Math.cos(t * dp.freqY + dp.phaseY) * dp.ampY;
        graph.setNodeAttribute(id, 'x', nx);
        graph.setNodeAttribute(id, 'y', ny);
      });

      renderer.refresh({ skipIndexation: true });
    };

    if (nodes.length > 1) {
      setComputingLayout(true);
      const layoutNodes = nodes.map((n) => ({
        id: n.id,
        x: graph.getNodeAttribute(n.id, 'x') as number,
        y: graph.getNodeAttribute(n.id, 'y') as number,
        size: graph.getNodeAttribute(n.id, 'size') as number,
      }));
      const layoutEdges: Array<{ source: string; target: string }> = [];
      graph.forEachEdge((_, __, source, target) => {
        layoutEdges.push({ source, target });
      });

      const iterations = nodes.length > 4000 ? 45 : nodes.length > 1000 ? 70 : 120;
      const msg: LayoutWorkerInput = { nodes: layoutNodes, edges: layoutEdges, iterations };

      worker.onmessage = (ev: MessageEvent<LayoutWorkerOutput>) => {
        const { positions } = ev.data;
        graph.forEachNode((id) => {
          const p = positions[id];
          if (p) {
            graph.setNodeAttribute(id, 'x', p.x);
            graph.setNodeAttribute(id, 'y', p.y);
          }
        });
        driftRef.current = buildDriftParams(graph);
        driftReadyRef.current = true;
        renderer.refresh();
        renderer.getCamera().animatedReset({ duration: 400 });
        setComputingLayout(false);
        updateDashedOverlay();
        rafId = window.requestAnimationFrame(tickDrift);
      };
      worker.postMessage(msg);
    } else if (nodes.length === 1) {
      driftRef.current = buildDriftParams(graph);
      driftReadyRef.current = true;
      rafId = window.requestAnimationFrame(tickDrift);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      driftReadyRef.current = false;
      worker.terminate();
      renderer.kill();
      sigmaRef.current = null;
      graphRef.current = null;
    };
  }, [nodes, edges, derivedHubEdges]);

  // 2. 選択・LOD切替時にリフレッシュ
  useEffect(() => {
    sigmaRef.current?.refresh({ skipIndexation: true });
  }, [selectedNodeId, showAllNodes, cameraZoomedIn]);

  // 2b. ラベル文字サイズ・太さ・テーマ変更は再レイアウトなしで即座に反映
  useEffect(() => {
    const renderer = sigmaRef.current;
    if (!renderer) return;
    renderer.setSetting('labelSize', labelSize);
    renderer.setSetting('labelWeight', labelWeight);
    renderer.setSetting('labelColor', { color: resolvedTheme === 'light' ? '#0f172a' : '#f1f5f9' });
    renderer.setSetting('labelRenderedSizeThreshold', labelSize >= 18 ? 4 : 5);
    renderer.refresh({ skipIndexation: true });
  }, [labelSize, labelWeight, resolvedTheme]);

  // 2c. カラーパレット変更は再レイアウトなしで即座に全ノード・エッジへ反映
  useEffect(() => {
    const graph = graphRef.current;
    const renderer = sigmaRef.current;
    if (!graph || !renderer) return;
    graph.forEachNode((id, attrs) => {
      const col = getPaletteNodeColor(
        palette,
        attrs.nodeType as GraphNodeDTO['type'],
        attrs.personKind as GraphNodeDTO['personKind']
      );
      graph.setNodeAttribute(id, 'color', col);
      graph.setNodeAttribute(id, 'baseColor', col);
    });
    graph.forEachEdge((eid, attrs) => {
      if (!attrs.isDerivedHub) {
        graph.setEdgeAttribute(eid, 'color', getEdgeBaseColor(palette, attrs.category as GraphEdgeDTO['category']));
      }
    });
    renderer.refresh({ skipIndexation: true });
  }, [palette]);

  // 3. おすすめ仮ノードの追加・削除＋点線オーバーレイ座標更新
  useEffect(() => {
    const graph = graphRef.current;
    const renderer = sigmaRef.current;
    if (!graph || !renderer) return;

    // 既存仮ノード削除
    const toRemove: string[] = [];
    graph.forEachNode((id, attrs) => {
      if (attrs.nodeType === 'recommendation') toRemove.push(id);
    });
    for (const id of toRemove) {
      graph.dropNode(id);
      driftRef.current.delete(id);
    }

    const nextLinks: Array<{ recId: string; anchorId: string }> = [];
    const addedRecIds: string[] = [];

    if (showRecommendations && recommendations.length > 0) {
      recommendations.forEach((rec, idx) => {
        const recId = `rec:${rec.id}`;
        const validAnchors = rec.anchorNodeIds.filter((aid) => graph.hasNode(aid));

        let cx = 0;
        let cy = 0;
        if (validAnchors.length > 0) {
          for (const aid of validAnchors) {
            cx += graph.getNodeAttribute(aid, 'x') as number;
            cy += graph.getNodeAttribute(aid, 'y') as number;
          }
          cx /= validAnchors.length;
          cy /= validAnchors.length;
        }
        // アンカーの近くに少しずつオフセット配置
        const angle = (idx / Math.max(1, recommendations.length)) * Math.PI * 2 + 0.6;
        const dist = validAnchors.length > 0 ? 110 : 200;
        const rx = cx + Math.cos(angle) * dist;
        const ry = cy + Math.sin(angle) * dist;

        if (!graph.hasNode(recId)) {
          const recCol = paletteRef.current.recommendation;
          graph.addNode(recId, {
            label: `★ ${rec.title}`,
            x: rx,
            y: ry,
            size: 11,
            color: recCol,
            nodeType: 'recommendation',
            isHub: true,
            weight: 3,
            baseColor: recCol,
            forceLabel: true,
          });
          addedRecIds.push(recId);
        }

        for (const aid of validAnchors) {
          nextLinks.push({ recId, anchorId: aid });
        }
      });
    }

    if (addedRecIds.length > 0 && driftReadyRef.current) {
      const recDrifts = buildDriftParams(graph, addedRecIds);
      for (const [id, dp] of recDrifts.entries()) driftRef.current.set(id, dp);
    }

    recLinksRef.current = nextLinks;
    renderer.refresh();

    // オーバーレイ即時更新
    const segments: DashedOverlaySegment[] = [];
    for (const l of nextLinks) {
      if (!graph.hasNode(l.recId) || !graph.hasNode(l.anchorId)) continue;
      const p1 = renderer.graphToViewport({
        x: graph.getNodeAttribute(l.recId, 'x') as number,
        y: graph.getNodeAttribute(l.recId, 'y') as number,
      });
      const p2 = renderer.graphToViewport({
        x: graph.getNodeAttribute(l.anchorId, 'x') as number,
        y: graph.getNodeAttribute(l.anchorId, 'y') as number,
      });
      segments.push({ key: `${l.recId}|${l.anchorId}`, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y });
    }
    setDashedLines(segments);
  }, [recommendations, showRecommendations, computingLayout]);

  // 4. 外部からのフォーカス指示（検索結果・関連ノード・アンカークリック）
  useEffect(() => {
    if (!focusRequest) return;
    const renderer = sigmaRef.current;
    const graph = graphRef.current;
    if (!renderer || !graph || !graph.hasNode(focusRequest.nodeId)) return;
    const pos = renderer.getNodeDisplayData(focusRequest.nodeId);
    if (pos) {
      renderer.getCamera().animate(
        { x: pos.x, y: pos.y, ratio: 0.42 },
        { duration: 480 }
      );
    }
  }, [focusRequest]);

  return (
    <div className="graph-stage">
      <div ref={containerRef} className="sigma-container" />

      {/* おすすめ仮ノードと根拠ハブを結ぶ点線 SVG オーバーレイ */}
      {dashedLines.length > 0 && (
        <svg className="rec-svg-overlay" aria-hidden="true">
          {dashedLines.map((s) => (
            <line
              key={s.key}
              className="rec-dashed-line"
              x1={s.x1}
              y1={s.y1}
              x2={s.x2}
              y2={s.y2}
              stroke={palette.recommendation}
              strokeWidth={2}
              strokeOpacity={0.85}
              strokeDasharray="6 8"
              strokeLinecap="round"
            />
          ))}
        </svg>
      )}

      {computingLayout && (
        <div className="layout-toast glass-panel">
          物理レイアウト計算中（{nodes.length.toLocaleString()} ノード）…
        </div>
      )}

      <div className="zoom-controls">
        <button
          className="btn btn-sm"
          title="拡大"
          onClick={() => sigmaRef.current?.getCamera().animatedZoom({ duration: 200 })}
        >
          <Plus size={15} />
        </button>
        <button
          className="btn btn-sm"
          title="縮小"
          onClick={() => sigmaRef.current?.getCamera().animatedUnzoom({ duration: 200 })}
        >
          <Minus size={15} />
        </button>
        <button
          className="btn btn-sm"
          title="全体表示"
          onClick={() => sigmaRef.current?.getCamera().animatedReset({ duration: 300 })}
        >
          <Maximize2 size={14} />
        </button>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useRef } from 'react';
import Graph from 'graphology';
import Sigma from 'sigma';
import { getPaletteNodeColor, hexToRgba, type ElementColorPalette } from '@discogs-graph/shared';
import type { ExtEdge, ExtNode } from '../graph';

interface GraphViewProps {
  nodes: ExtNode[];
  edges: ExtEdge[];
  selectedNodeId: string | null;
  highlightIds?: Set<string>;
  showAll?: boolean;
  labelSize: number;
  labelWeight: string;
  resolvedTheme: 'dark' | 'light';
  palette?: ElementColorPalette;
  focusRequest?: { nodeId: string; seq: number } | null;
  onSelectNode?: (id: string | null) => void;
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

function hashToUnit(str: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

function buildDriftParams(graph: Graph): Map<string, DriftParams> {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  graph.forEachNode((_, attrs) => {
    const x = attrs.x as number;
    const y = attrs.y as number;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  });
  const span = Math.max(120, maxX - minX, maxY - minY);
  const map = new Map<string, DriftParams>();
  graph.forEachNode((id, attrs) => {
    const t = attrs.nodeType as ExtNode['type'];
    const r1 = hashToUnit(id, 11);
    const r2 = hashToUnit(id, 29);
    const r3 = hashToUnit(id, 47);
    const r4 = hashToUnit(id, 71);
    const r5 = hashToUnit(id, 97);
    const r6 = hashToUnit(id, 131);
    const ampScale =
      t === 'decade' ? 0.0085 + r1 * 0.0045
        : t === 'label' || t === 'style' ? 0.007 + r1 * 0.0045
          : t === 'person' ? 0.0065 + r1 * 0.004
            : 0.003 + r1 * 0.003;
    const ampYScale = ampScale * (0.65 + r2 * 0.65);
    map.set(id, {
      baseX: attrs.x as number,
      baseY: attrs.y as number,
      ampX: span * ampScale,
      ampY: span * ampYScale,
      freqX: 0.28 + r3 * 0.36,
      freqY: 0.24 + r4 * 0.38,
      phaseX: r5 * Math.PI * 2,
      phaseY: r6 * Math.PI * 2,
    });
  });
  return map;
}

function getSize(n: ExtNode): number {
  if (n.type === 'work') return 3.8;
  if (n.type === 'decade') return Math.min(18, 7 + Math.log2(1 + n.weight) * 2.2);
  return Math.min(16, 4.5 + Math.log2(1 + n.weight) * 2.2);
}

function buildHubEdges(nodes: ExtNode[], edges: ExtEdge[]): Array<{ source: string; target: string }> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const workHubs = new Map<string, string[]>();
  for (const e of edges) {
    const s = byId.get(e.source);
    const t = byId.get(e.target);
    if (!s || !t) continue;
    if (s.type === 'work' && t.isHub) {
      const a = workHubs.get(s.id); if (a) a.push(t.id); else workHubs.set(s.id, [t.id]);
    } else if (t.type === 'work' && s.isHub) {
      const a = workHubs.get(t.id); if (a) a.push(s.id); else workHubs.set(t.id, [s.id]);
    }
  }
  const counts = new Map<string, number>();
  for (const arr of workHubs.values()) {
    const uniq = [...new Set(arr)].slice(0, 7);
    for (let i = 0; i < uniq.length; i++) {
      for (let j = i + 1; j < uniq.length; j++) {
        const k = uniq[i] < uniq[j] ? `${uniq[i]}|${uniq[j]}` : `${uniq[j]}|${uniq[i]}`;
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 1200)
    .map(([k]) => {
      const [source, target] = k.split('|');
      return { source, target };
    });
}

export function GraphView({
  nodes,
  edges,
  selectedNodeId,
  highlightIds,
  showAll = false,
  labelSize,
  labelWeight,
  resolvedTheme,
  palette,
  focusRequest,
  onSelectNode,
}: GraphViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sigmaRef = useRef<Sigma | null>(null);
  const graphRef = useRef<Graph | null>(null);
  const driftRef = useRef<Map<string, DriftParams>>(new Map());
  const hoverRef = useRef<string | null>(null);
  const selectedRef = useRef<string | null>(selectedNodeId);
  const showAllRef = useRef(showAll);
  const isLightRef = useRef(resolvedTheme === 'light');
  const paletteRef = useRef<ElementColorPalette>({
    artist: '#38bdf8', producer: '#f59e0b', both: '#c084fc', label: '#34d399',
    decade: '#fb7185', style: '#818cf8', work: '#e2e8f0', recommendation: '#fde047',
  });
  if (palette) paletteRef.current = palette;
  const onSelectRef = useRef(onSelectNode);
  const highlightRef = useRef(highlightIds);

  selectedRef.current = selectedNodeId;
  showAllRef.current = showAll;
  isLightRef.current = resolvedTheme === 'light';
  onSelectRef.current = onSelectNode;
  highlightRef.current = highlightIds;

  const hubEdges = useMemo(() => buildHubEdges(nodes, edges), [nodes, edges]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || nodes.length === 0) return;

    const g = new Graph({ multi: false, allowSelfLoops: false, type: 'undirected' });
    graphRef.current = g;
    const golden = 2.399963229728653;
    nodes.forEach((n, idx) => {
      const r = 100 + Math.sqrt(idx + 1) * 18;
      g.addNode(n.id, {
        label: n.label,
        x: Math.cos(idx * golden) * r,
        y: Math.sin(idx * golden) * r,
        size: getSize(n),
        color: getPaletteNodeColor(paletteRef.current, n.type, n.personKind),
        nodeType: n.type,
        personKind: n.personKind,
        isHub: n.isHub,
      });
    });

    for (const e of edges) {
      if (e.source !== e.target && g.hasNode(e.source) && g.hasNode(e.target) && !g.hasEdge(e.source, e.target)) {
        g.addEdge(e.source, e.target, { isDerivedHub: false, category: e.category, size: 0.7 });
      }
    }
    for (const e of hubEdges) {
      if (e.source !== e.target && g.hasNode(e.source) && g.hasNode(e.target) && !g.hasEdge(e.source, e.target)) {
        g.addEdge(e.source, e.target, { isDerivedHub: true, category: 'primary_artist', size: 0.9 });
      }
    }

    const drawLabel = (
      ctx: CanvasRenderingContext2D,
      data: { x: number; y: number; size: number; label: string | null; color: string },
      settings: { labelSize: number; labelFont: string; labelWeight: string }
    ) => {
      if (!data.label) return;
      const isLight = isLightRef.current;
      ctx.font = `${settings.labelWeight} ${settings.labelSize}px ${settings.labelFont}`;
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = isLight ? 'rgba(248,250,252,0.96)' : 'rgba(11,14,20,0.94)';
      ctx.lineWidth = Math.max(3.5, settings.labelSize * 0.28);
      ctx.strokeText(data.label, data.x + data.size + 4, data.y);
      ctx.fillStyle = isLight ? '#0f172a' : '#f8fafc';
      ctx.fillText(data.label, data.x + data.size + 4, data.y);
    };

    const drawHover = (
      ctx: CanvasRenderingContext2D,
      data: { x: number; y: number; size: number; label: string | null; color: string },
      settings: { labelSize: number; labelFont: string; labelWeight: string }
    ) => {
      const isLight = isLightRef.current;
      const fw = settings.labelWeight === '800' ? '800' : '600';
      ctx.font = `${fw} ${settings.labelSize + 1}px ${settings.labelFont}`;
      ctx.save();
      ctx.beginPath();
      ctx.arc(data.x, data.y, data.size + 4, 0, Math.PI * 2);
      ctx.strokeStyle = data.color;
      ctx.lineWidth = 2.5;
      ctx.shadowColor = data.color;
      ctx.shadowBlur = 10;
      ctx.stroke();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(data.x, data.y, data.size, 0, Math.PI * 2);
      ctx.fillStyle = data.color;
      ctx.fill();

      if (!data.label) return;
      const tw = ctx.measureText(data.label).width;
      const bh = settings.labelSize + 12;
      const bx = data.x + data.size + 8;
      const by = data.y - bh / 2;
      ctx.beginPath();
      ctx.roundRect(bx, by, tw + 16, bh, 7);
      ctx.fillStyle = isLight ? 'rgba(255,255,255,0.98)' : 'rgba(15,20,32,0.96)';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = data.color;
      ctx.stroke();
      ctx.fillStyle = isLight ? '#0f172a' : '#f8fafc';
      ctx.textBaseline = 'middle';
      ctx.fillText(data.label, bx + 8, data.y + 0.5);
    };

    const renderer = new Sigma(g, container, {
      renderLabels: true,
      labelSize,
      labelWeight,
      labelColor: { color: isLightRef.current ? '#0f172a' : '#f8fafc' },
      labelDensity: 0.16,
      labelRenderedSizeThreshold: 4,
      defaultDrawNodeLabel: drawLabel,
      defaultDrawNodeHover: drawHover,
      enableEdgeEvents: false,
      allowInvalidContainer: true,
      zIndex: true,
      nodeReducer: (id, data) => {
        const res = { ...data };
        const focus = hoverRef.current ?? selectedRef.current;
        const hl = highlightRef.current;
        if (!showAllRef.current && !data.isHub && id !== focus && !(hl && hl.has(id))) {
          res.hidden = true;
          return res;
        }
        if (focus && g.hasNode(focus)) {
          if (id === focus) { res.highlighted = true; res.forceLabel = true; res.zIndex = 3; }
          else if (g.areNeighbors(focus, id)) { res.zIndex = 2; res.forceLabel = Boolean(data.isHub); }
          else { res.color = isLightRef.current ? 'rgba(148,163,184,0.28)' : 'rgba(51,65,85,0.28)'; res.label = ''; }
        } else if (hl && hl.size > 0) {
          if (hl.has(id)) { res.highlighted = true; res.forceLabel = true; res.zIndex = 3; }
          else { res.color = isLightRef.current ? 'rgba(148,163,184,0.32)' : 'rgba(51,65,85,0.32)'; }
        }
        return res;
      },
      edgeReducer: (eid, data) => {
        const res = { ...data };
        const [s, t] = g.extremities(eid);
        const focus = hoverRef.current ?? selectedRef.current;
        if (data.isDerivedHub && showAllRef.current) { res.hidden = true; return res; }
        if (!data.isDerivedHub && !showAllRef.current && !focus) { res.hidden = true; return res; }
        if (focus && g.hasNode(focus)) {
          if (s === focus || t === focus) { res.color = hexToRgba(paletteRef.current.producer, 0.88); res.size = 1.8; res.hidden = false; }
          else { res.color = isLightRef.current ? 'rgba(148,163,184,0.1)' : 'rgba(51,65,85,0.06)'; }
        } else {
          res.color = isLightRef.current ? 'rgba(100,116,139,0.28)' : 'rgba(148,163,184,0.22)';
        }
        return res;
      },
    });
    sigmaRef.current = renderer;

    renderer.on('enterNode', ({ node }) => { hoverRef.current = node; renderer.refresh({ skipIndexation: true }); });
    renderer.on('leaveNode', () => { hoverRef.current = null; renderer.refresh({ skipIndexation: true }); });
    renderer.on('clickNode', ({ node }) => onSelectRef.current?.(node));
    renderer.on('clickStage', () => onSelectRef.current?.(null));

    const worker = new Worker(new URL('../layout.worker.ts', import.meta.url), { type: 'module' });
    let rafId = 0;
    let lastFrameTime = 0;
    let driftReady = false;
    const startTime = performance.now();
    driftRef.current = new Map();

    const tickDrift = (now: number) => {
      rafId = window.requestAnimationFrame(tickDrift);
      if (document.hidden || !driftReady) return;
      if (now - lastFrameTime < 34) return;
      lastFrameTime = now;

      const t = (now - startTime) / 1000;
      const focus = hoverRef.current ?? selectedRef.current;
      const showAllNow = showAllRef.current;
      g.forEachNode((id, attrs) => {
        const dp = driftRef.current.get(id);
        if (!dp) return;
        if (id === focus) {
          if (attrs.x !== dp.baseX || attrs.y !== dp.baseY) {
            g.setNodeAttribute(id, 'x', dp.baseX);
            g.setNodeAttribute(id, 'y', dp.baseY);
          }
          return;
        }
        if (!showAllNow && !attrs.isHub && !focus) return;
        g.setNodeAttribute(id, 'x', dp.baseX + Math.sin(t * dp.freqX + dp.phaseX) * dp.ampX);
        g.setNodeAttribute(id, 'y', dp.baseY + Math.cos(t * dp.freqY + dp.phaseY) * dp.ampY);
      });
      renderer.refresh({ skipIndexation: true });
    };

    const lNodes = nodes.map((n) => ({
      id: n.id,
      x: g.getNodeAttribute(n.id, 'x') as number,
      y: g.getNodeAttribute(n.id, 'y') as number,
      size: g.getNodeAttribute(n.id, 'size') as number,
    }));
    const lEdges: Array<{ source: string; target: string }> = [];
    g.forEachEdge((_, __, source, target) => lEdges.push({ source, target }));
    worker.onmessage = (ev: MessageEvent<{ positions: Record<string, { x: number; y: number }> }>) => {
      g.forEachNode((id) => {
        const p = ev.data.positions[id];
        if (p) { g.setNodeAttribute(id, 'x', p.x); g.setNodeAttribute(id, 'y', p.y); }
      });
      driftRef.current = buildDriftParams(g);
      driftReady = true;
      renderer.refresh();
      renderer.getCamera().animatedReset({ duration: 300 });
      rafId = window.requestAnimationFrame(tickDrift);
    };
    worker.postMessage({ nodes: lNodes, edges: lEdges, iterations: nodes.length > 1000 ? 50 : 95 });

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      driftReady = false;
      worker.terminate();
      renderer.kill();
      sigmaRef.current = null;
      graphRef.current = null;
    };
  }, [nodes, edges, hubEdges]);

  useEffect(() => {
    if (!focusRequest) return;
    const r = sigmaRef.current;
    const g = graphRef.current;
    if (!r || !g || !g.hasNode(focusRequest.nodeId)) return;
    const dp = driftRef.current.get(focusRequest.nodeId);
    if (dp) {
      g.setNodeAttribute(focusRequest.nodeId, 'x', dp.baseX);
      g.setNodeAttribute(focusRequest.nodeId, 'y', dp.baseY);
    }
    const pos = r.getNodeDisplayData(focusRequest.nodeId);
    if (pos) r.getCamera().animate({ x: pos.x, y: pos.y, ratio: 0.44 }, { duration: 480 });
  }, [focusRequest]);

  useEffect(() => {
    const r = sigmaRef.current;
    const g = graphRef.current;
    if (!r || !g) return;
    r.setSetting('labelSize', labelSize);
    r.setSetting('labelWeight', labelWeight);
    r.setSetting('labelColor', { color: resolvedTheme === 'light' ? '#0f172a' : '#f8fafc' });
    g.forEachNode((id, attrs) => {
      g.setNodeAttribute(
        id,
        'color',
        getPaletteNodeColor(paletteRef.current, attrs.nodeType as ExtNode['type'], attrs.personKind as ExtNode['personKind'])
      );
    });
    r.refresh({ skipIndexation: true });
  }, [selectedNodeId, showAll, highlightIds, labelSize, labelWeight, resolvedTheme, palette]);

  return <div ref={containerRef} style={{ width: '100%', height: '100%' }} />;
}

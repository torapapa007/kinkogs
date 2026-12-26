import Graph from 'graphology';
import forceAtlas2 from 'graphology-layout-forceatlas2';

self.onmessage = (ev: MessageEvent<{ nodes: Array<{ id: string; x: number; y: number; size: number }>; edges: Array<{ source: string; target: string }>; iterations: number }>) => {
  const { nodes, edges, iterations } = ev.data;
  const g = new Graph({ multi: false, allowSelfLoops: false, type: 'undirected' });
  for (const n of nodes) if (!g.hasNode(n.id)) g.addNode(n.id, { x: n.x, y: n.y, size: n.size });
  for (const e of edges) {
    if (e.source !== e.target && g.hasNode(e.source) && g.hasNode(e.target) && !g.hasEdge(e.source, e.target)) {
      g.addEdge(e.source, e.target);
    }
  }
  if (g.order > 1) {
    const inferred = forceAtlas2.inferSettings(g);
    forceAtlas2.assign(g, {
      iterations,
      settings: { ...inferred, gravity: 1.2, scalingRatio: 7, barnesHutOptimize: g.order > 350, slowDown: 2 },
    });
  }
  const positions: Record<string, { x: number; y: number }> = {};
  g.forEachNode((id, a) => { positions[id] = { x: a.x as number, y: a.y as number }; });
  self.postMessage({ positions });
};

import Graph from 'graphology';
import forceAtlas2 from 'graphology-layout-forceatlas2';

export interface LayoutWorkerInput {
  nodes: Array<{ id: string; x: number; y: number; size: number }>;
  edges: Array<{ source: string; target: string }>;
  iterations: number;
}

export interface LayoutWorkerOutput {
  positions: Record<string, { x: number; y: number }>;
}

self.onmessage = (event: MessageEvent<LayoutWorkerInput>) => {
  const { nodes, edges, iterations } = event.data;
  const graph = new Graph({ multi: false, allowSelfLoops: false, type: 'undirected' });

  for (const n of nodes) {
    if (!graph.hasNode(n.id)) {
      graph.addNode(n.id, { x: n.x, y: n.y, size: n.size });
    }
  }
  for (const e of edges) {
    if (e.source !== e.target && graph.hasNode(e.source) && graph.hasNode(e.target)) {
      if (!graph.hasEdge(e.source, e.target)) {
        graph.addEdge(e.source, e.target);
      }
    }
  }

  if (graph.order > 1) {
    const inferred = forceAtlas2.inferSettings(graph);
    forceAtlas2.assign(graph, {
      iterations,
      settings: {
        ...inferred,
        gravity: graph.order > 1500 ? 1.8 : 1.1,
        scalingRatio: graph.order > 1500 ? 10 : 6,
        barnesHutOptimize: graph.order > 400,
        strongGravityMode: false,
        slowDown: graph.order > 1500 ? 3 : 2,
      },
    });
  }

  const positions: Record<string, { x: number; y: number }> = {};
  graph.forEachNode((id, attrs) => {
    positions[id] = { x: attrs.x as number, y: attrs.y as number };
  });

  const out: LayoutWorkerOutput = { positions };
  self.postMessage(out);
};

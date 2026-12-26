import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import type {
  ConfigStatusDTO,
  CountUnit,
  NodeType,
  RecommendationRequestDTO,
  YearBin,
} from '@discogs-graph/shared';
import {
  clearCollectionData,
  getSetting,
  maskToken,
  openDatabase,
  setSetting,
} from './db.js';
import { SyncEngine } from './syncEngine.js';
import { buildGraph, getWorkDetail } from './graphBuilder.js';
import { getRecommendations } from './recommender.js';
import { seedDemoDatabase } from './seedDemo.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || '0.0.0.0';

const db = openDatabase();
const syncEngine = new SyncEngine({ db });

const app = Fastify({ logger: true });

await app.register(cors, { origin: true });

// ===== 設定API =====
app.get('/api/config', async (): Promise<ConfigStatusDTO> => {
  const token = getSetting(db, 'token');
  const syncedCount = (
    db.prepare('SELECT COUNT(*) AS c FROM releases WHERE detail_synced_at IS NOT NULL').get() as { c: number }
  ).c;
  return {
    username: getSetting(db, 'username'),
    hasToken: Boolean(token),
    tokenMasked: maskToken(token),
    hasCachedData: syncedCount > 0,
    isDemoData: getSetting(db, 'is_demo_data') === '1',
  };
});

app.post<{ Body: { username?: string; token?: string } }>('/api/config', async (req, reply) => {
  const username = req.body?.username?.trim();
  const token = req.body?.token?.trim();
  if (username) setSetting(db, 'username', username);
  if (token) setSetting(db, 'token', token);
  if (!getSetting(db, 'username') || !getSetting(db, 'token')) {
    return reply.code(400).send({ error: 'ユーザー名と Personal Access Token の両方が必要です。' });
  }
  const savedToken = getSetting(db, 'token');
  return {
    username: getSetting(db, 'username'),
    hasToken: true,
    tokenMasked: maskToken(savedToken),
  };
});

// ===== デモデータ投入API =====
app.post<{ Body: { count?: number } }>('/api/demo/load', async (req) => {
  if (syncEngine.getStatus().running) {
    syncEngine.pauseSync();
  }
  const count = Math.min(5000, Math.max(20, Number(req.body?.count) || 180));
  seedDemoDatabase(db, count);
  return { ok: true, count, status: syncEngine.getStatus() };
});

app.delete('/api/cache', async () => {
  syncEngine.pauseSync();
  clearCollectionData(db);
  return { ok: true };
});

// ===== 同期API & SSE =====
app.get('/api/sync/status', async () => syncEngine.getStatus());

app.get('/api/sync/stream', async (req, reply) => {
  reply.raw.setHeader('Content-Type', 'text/event-stream');
  reply.raw.setHeader('Cache-Control', 'no-cache');
  reply.raw.setHeader('Connection', 'keep-alive');
  reply.raw.flushHeaders();

  const send = () => {
    reply.raw.write(`data: ${JSON.stringify(syncEngine.getStatus())}\n\n`);
  };
  send();

  const onStatus = () => send();
  syncEngine.on('status', onStatus);

  const heartbeat = setInterval(() => {
    reply.raw.write(': ping\n\n');
  }, 15_000);

  req.raw.on('close', () => {
    clearInterval(heartbeat);
    syncEngine.off('status', onStatus);
  });

  return reply;
});

app.post<{ Body: { mode?: 'full' | 'diff' } }>('/api/sync/start', async (req, reply) => {
  try {
    const mode = req.body?.mode === 'diff' ? 'diff' : 'full';
    await syncEngine.startSync(mode);
    return syncEngine.getStatus();
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/sync/pause', async () => {
  syncEngine.pauseSync();
  return syncEngine.getStatus();
});

app.post('/api/sync/resume', async (_, reply) => {
  try {
    syncEngine.resumeSync();
    return syncEngine.getStatus();
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
  }
});

// ===== グラフAPI =====
const ALL_AXES: NodeType[] = ['work', 'person', 'label', 'decade', 'style'];

app.get<{
  Querystring: {
    yearBin?: string;
    unit?: string;
    includeVarious?: string;
    includeOtherCredits?: string;
    axes?: string;
    yearMin?: string;
    yearMax?: string;
    preview?: string;
  };
}>('/api/graph', async (req) => {
  const q = req.query;
  const yearBin: YearBin = q.yearBin === '5y' || q.yearBin === '1y' ? q.yearBin : 'decade';
  const unit: CountUnit = q.unit === 'release' ? 'release' : 'master';
  const axes = q.axes
    ? (q.axes
        .split(',')
        .map((s) => s.trim())
        .filter((s): s is NodeType => ALL_AXES.includes(s as NodeType)) as NodeType[])
    : ALL_AXES;

  const yearMin = q.yearMin && !Number.isNaN(Number(q.yearMin)) ? Number(q.yearMin) : undefined;
  const yearMax = q.yearMax && !Number.isNaN(Number(q.yearMax)) ? Number(q.yearMax) : undefined;

  return buildGraph(db, {
    yearBin,
    unit,
    includeVarious: q.includeVarious === 'true',
    includeOtherCredits: q.includeOtherCredits === 'true',
    axes: axes.length > 0 ? axes : ALL_AXES,
    yearMin,
    yearMax,
    preview: q.preview === 'true',
  });
});

app.get<{ Params: { id: string } }>('/api/works/:id', async (req, reply) => {
  const detail = getWorkDetail(db, decodeURIComponent(req.params.id));
  if (!detail) return reply.code(404).send({ error: 'Not found' });
  return detail;
});

// ===== おすすめ3枚API =====
app.post<{ Body: RecommendationRequestDTO }>('/api/recommendations', async (req, reply) => {
  try {
    const body = req.body ?? ({} as RecommendationRequestDTO);
    const payload: RecommendationRequestDTO = {
      scope: body.scope === 'node' || body.scope === 'filter' ? body.scope : 'global',
      scopeNodeId: body.scopeNodeId,
      yearMin: body.yearMin,
      yearMax: body.yearMax,
      unit: body.unit === 'release' ? 'release' : 'master',
      vinylOnly: Boolean(body.vinylOnly),
      excludeIds: Array.isArray(body.excludeIds) ? body.excludeIds : [],
    };
    return await getRecommendations(db, payload);
  } catch (err) {
    return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) });
  }
});

// ===== 本番静的配信（web/dist が存在する場合） =====
const webDist = path.resolve(__dirname, '..', '..', 'web', 'dist');
if (fs.existsSync(webDist)) {
  await app.register(fastifyStatic, { root: webDist, prefix: '/' });
  app.setNotFoundHandler(async (req, reply) => {
    if (req.url.startsWith('/api/')) {
      return reply.code(404).send({ error: 'API route not found' });
    }
    return reply.sendFile('index.html');
  });
}

await app.listen({ port: PORT, host: HOST });
app.log.info(`Discogs Link Graph server listening on http://${HOST}:${PORT}`);

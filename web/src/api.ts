import type {
  ConfigStatusDTO,
  CountUnit,
  GraphQueryParams,
  GraphResponse,
  RecommendationRequestDTO,
  RecommendationResponseDTO,
  ReleaseDetailDTO,
  SyncStatusDTO,
} from '@discogs-graph/shared';

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getConfig: () => fetchJson<ConfigStatusDTO>('/api/config'),
  saveConfig: (username: string, token: string) =>
    fetchJson<{ username: string; hasToken: boolean; tokenMasked: string }>('/api/config', {
      method: 'POST',
      body: JSON.stringify({ username, token }),
    }),
  loadDemo: (count = 180) =>
    fetchJson<{ ok: boolean; count: number; status: SyncStatusDTO }>('/api/demo/load', {
      method: 'POST',
      body: JSON.stringify({ count }),
    }),
  clearCache: () => fetchJson<{ ok: boolean }>('/api/cache', { method: 'DELETE' }),
  getSyncStatus: () => fetchJson<SyncStatusDTO>('/api/sync/status'),
  startSync: (mode: 'full' | 'diff') =>
    fetchJson<SyncStatusDTO>('/api/sync/start', {
      method: 'POST',
      body: JSON.stringify({ mode }),
    }),
  pauseSync: () => fetchJson<SyncStatusDTO>('/api/sync/pause', { method: 'POST' }),
  resumeSync: () => fetchJson<SyncStatusDTO>('/api/sync/resume', { method: 'POST' }),
  getGraph: (params: GraphQueryParams) => {
    const q = new URLSearchParams({
      yearBin: params.yearBin,
      unit: params.unit,
      includeVarious: String(params.includeVarious),
      includeOtherCredits: String(params.includeOtherCredits),
      axes: params.axes.join(','),
    });
    if (params.yearMin !== undefined) q.set('yearMin', String(params.yearMin));
    if (params.yearMax !== undefined) q.set('yearMax', String(params.yearMax));
    if (params.preview) q.set('preview', 'true');
    return fetchJson<GraphResponse>(`/api/graph?${q.toString()}`);
  },
  getWorkDetail: (workId: string) =>
    fetchJson<ReleaseDetailDTO>(`/api/works/${encodeURIComponent(workId)}`),
  getRecommendations: (req: RecommendationRequestDTO) =>
    fetchJson<RecommendationResponseDTO>('/api/recommendations', {
      method: 'POST',
      body: JSON.stringify(req),
    }),
};

export function formatEta(seconds: number | null): string {
  if (seconds === null || seconds < 0) return '計算中…';
  if (seconds === 0) return 'まもなく完了';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `残り 約${h}時間${m}分`;
  if (m > 0) return `残り 約${m}分${s > 0 ? `${s}秒` : ''}`;
  return `残り 約${s}秒`;
}

export function formatUnitShort(unit: CountUnit): string {
  return unit === 'master' ? 'マスター基準' : 'リリース基準';
}

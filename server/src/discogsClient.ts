export interface DiscogsRateInfo {
  limit: number | null;
  used: number | null;
  remaining: number | null;
}

export interface DiscogsBasicArtist {
  id: number;
  name: string;
  role?: string;
  tracks?: string;
}

export interface DiscogsLabelRef {
  id: number;
  name: string;
  catno?: string;
}

export interface DiscogsCollectionItem {
  id: number;
  instance_id: number;
  date_added: string;
  rating?: number;
  basic_information: {
    id: number;
    master_id: number | null;
    title: string;
    year: number;
    thumb?: string;
    cover_image?: string;
    artists?: DiscogsBasicArtist[];
    labels?: DiscogsLabelRef[];
    formats?: Array<{ name: string; descriptions?: string[] }>;
    genres?: string[];
    styles?: string[];
  };
}

export interface DiscogsCollectionPage {
  pagination: { page: number; pages: number; per_page: number; items: number };
  releases: DiscogsCollectionItem[];
}

export interface DiscogsReleaseDetail {
  id: number;
  master_id?: number;
  title: string;
  year?: number;
  thumb?: string;
  images?: Array<{ type: string; uri: string; uri150: string }>;
  artists?: DiscogsBasicArtist[];
  extraartists?: DiscogsBasicArtist[];
  tracklist?: Array<{
    position?: string;
    title?: string;
    extraartists?: DiscogsBasicArtist[];
  }>;
  labels?: DiscogsLabelRef[];
  formats?: Array<{ name: string; descriptions?: string[] }>;
  genres?: string[];
  styles?: string[];
  community?: { have?: number; want?: number };
  uri?: string;
}

export interface DiscogsMasterDetail {
  id: number;
  title: string;
  year?: number;
  main_release?: number;
  uri?: string;
}

export interface DiscogsSearchResult {
  id: number;
  master_id?: number;
  type: string;
  title: string;
  year?: string | number;
  thumb?: string;
  cover_image?: string;
  uri?: string;
  genre?: string[];
  style?: string[];
  label?: string[];
  format?: string[];
  community?: { have?: number; want?: number };
}

export interface DiscogsSearchResponse {
  pagination: { page: number; pages: number; per_page: number; items: number };
  results: DiscogsSearchResult[];
}

export interface DiscogsWantlistResponse {
  pagination: { page: number; pages: number; per_page: number; items: number };
  wants: Array<{
    id: number;
    basic_information: {
      id: number;
      master_id: number | null;
      title: string;
    };
  }>;
}

export class DiscogsHttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public retryAfterMs?: number
  ) {
    super(message);
    this.name = 'DiscogsHttpError';
  }
}

export interface DiscogsClientOptions {
  token: string;
  userAgent?: string;
  baseUrl?: string;
  minIntervalMs?: number;
  fetchImpl?: typeof fetch;
  onRateUpdate?: (rate: DiscogsRateInfo) => void;
}

const DEFAULT_BASE_URL = 'https://api.discogs.com';
const DEFAULT_USER_AGENT = 'DiscogsLinkGraphApp/0.1 (+http://localhost:3001)';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class DiscogsClient {
  private readonly token: string;
  private readonly userAgent: string;
  private readonly baseUrl: string;
  private readonly minIntervalMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly onRateUpdate?: (rate: DiscogsRateInfo) => void;
  private lastRequestAt = 0;
  public rate: DiscogsRateInfo = { limit: null, used: null, remaining: null };

  constructor(options: DiscogsClientOptions) {
    this.token = options.token;
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    // 認証済み 60 req/min の上限に対して余裕を持たせて基本 1,050ms 間隔
    this.minIntervalMs = options.minIntervalMs ?? 1050;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.onRateUpdate = options.onRateUpdate;
  }

  private async throttle(): Promise<void> {
    let targetGap = this.minIntervalMs;
    if (this.rate.remaining !== null) {
      if (this.rate.remaining <= 2) {
        targetGap = Math.max(targetGap, 6000);
      } else if (this.rate.remaining <= 8) {
        targetGap = Math.max(targetGap, 2500);
      }
    }
    const elapsed = Date.now() - this.lastRequestAt;
    if (elapsed < targetGap) {
      await sleep(targetGap - elapsed);
    }
    this.lastRequestAt = Date.now();
  }

  private updateRateHeaders(headers: Headers): void {
    const parseNum = (v: string | null) => (v !== null && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : null);
    const limit = parseNum(headers.get('X-Discogs-Ratelimit'));
    const used = parseNum(headers.get('X-Discogs-Ratelimit-Used'));
    const remaining = parseNum(headers.get('X-Discogs-Ratelimit-Remaining'));
    if (limit !== null || used !== null || remaining !== null) {
      this.rate = {
        limit: limit ?? this.rate.limit,
        used: used ?? this.rate.used,
        remaining: remaining ?? this.rate.remaining,
      };
      this.onRateUpdate?.(this.rate);
    }
  }

  async requestJson<T>(pathWithQuery: string, maxRetries = 4): Promise<T> {
    const url = pathWithQuery.startsWith('http')
      ? pathWithQuery
      : `${this.baseUrl}${pathWithQuery.startsWith('/') ? '' : '/'}${pathWithQuery}`;

    let lastErr: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      await this.throttle();

      const res = await this.fetchImpl(url, {
        headers: {
          Authorization: `Discogs token=${this.token}`,
          'User-Agent': this.userAgent,
          Accept: 'application/vnd.discogs.v2.discogs+json',
        },
      });

      this.updateRateHeaders(res.headers);

      if (res.status === 429) {
        const retryAfterHeader = res.headers.get('Retry-After');
        const retryAfterMs = retryAfterHeader
          ? Number(retryAfterHeader) * 1000
          : Math.min(60_000, 5_000 * Math.pow(2, attempt));
        lastErr = new DiscogsHttpError(429, 'Discogs API rate limit exceeded', retryAfterMs);
        if (attempt < maxRetries) {
          await sleep(retryAfterMs);
          continue;
        }
        throw lastErr;
      }

      if (res.status >= 500 && res.status < 600) {
        lastErr = new DiscogsHttpError(res.status, `Discogs API server error: ${res.status}`);
        if (attempt < maxRetries) {
          await sleep(Math.min(20_000, 2_000 * Math.pow(2, attempt)));
          continue;
        }
        throw lastErr;
      }

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new DiscogsHttpError(
          res.status,
          `Discogs API error ${res.status}: ${body.slice(0, 200)}`
        );
      }

      return (await res.json()) as T;
    }

    throw lastErr instanceof Error ? lastErr : new Error('Discogs API request failed');
  }

  getCollectionPage(username: string, page = 1, perPage = 100): Promise<DiscogsCollectionPage> {
    const q = new URLSearchParams({
      page: String(page),
      per_page: String(perPage),
      sort: 'added',
      sort_order: 'desc',
    });
    return this.requestJson<DiscogsCollectionPage>(
      `/users/${encodeURIComponent(username)}/collection/folders/0/releases?${q.toString()}`
    );
  }

  getRelease(releaseId: number): Promise<DiscogsReleaseDetail> {
    return this.requestJson<DiscogsReleaseDetail>(`/releases/${releaseId}`);
  }

  getMaster(masterId: number): Promise<DiscogsMasterDetail> {
    return this.requestJson<DiscogsMasterDetail>(`/masters/${masterId}`);
  }

  getWantlistPage(username: string, page = 1, perPage = 100): Promise<DiscogsWantlistResponse> {
    const q = new URLSearchParams({ page: String(page), per_page: String(perPage) });
    return this.requestJson<DiscogsWantlistResponse>(
      `/users/${encodeURIComponent(username)}/wants?${q.toString()}`
    );
  }

  searchDatabase(params: Record<string, string | number | undefined>): Promise<DiscogsSearchResponse> {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') {
        q.set(k, String(v));
      }
    }
    return this.requestJson<DiscogsSearchResponse>(`/database/search?${q.toString()}`);
  }
}

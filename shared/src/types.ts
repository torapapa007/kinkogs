export type NodeType =
  | 'work'
  | 'person'
  | 'label'
  | 'decade'
  | 'style'
  | 'recommendation';

export type EdgeCategory =
  | 'primary_artist'
  | 'core_production'
  | 'other_credit'
  | 'label'
  | 'year'
  | 'style'
  | 'recommendation';

export type YearBin = 'decade' | '5y' | '1y';
export type CountUnit = 'master' | 'release';
export type RecommendScope = 'global' | 'node' | 'filter';
export type RecommendSlot = 'classic' | 'producer_link' | 'discovery';

export interface GraphNodeDTO {
  id: string;
  label: string;
  type: NodeType;
  discogsId?: number;
  /** Number of owned connections (master count or physical count depending on unit) */
  weight: number;
  /** Number of distinct physical copies for work nodes */
  ownedCount?: number;
  /** Person subtype computed from connected credits */
  personKind?: 'artist' | 'producer' | 'both' | 'other';
  /** Original release year (or pressing year fallback) */
  year?: number | null;
  yearSource?: 'master' | 'release' | 'unknown';
  releaseYear?: number | null;
  releaseId?: number;
  masterId?: number | null;
  thumbUrl?: string | null;
  coverUrl?: string | null;
  inWantlist?: boolean;
  /** True when node has weight >= 2 or is a main hub */
  isHub: boolean;
  /** Optional subtitle for search & panel */
  subtitle?: string;
}

export interface GraphEdgeDTO {
  id: string;
  source: string;
  target: string;
  category: EdgeCategory;
  /** Specific raw Discogs role(s), e.g., "Producer, Mixed By" */
  roles?: string[];
  label?: string;
}

export interface GraphStats {
  totalReleases: number;
  totalMasters: number;
  totalPersons: number;
  totalLabels: number;
  minYear: number | null;
  maxYear: number | null;
  yearDistribution: Array<{ bucket: string; count: number }>;
  topArtists: Array<{ id: string; label: string; count: number }>;
  topProducers: Array<{ id: string; label: string; count: number }>;
  topLabels: Array<{ id: string; label: string; count: number }>;
  topStyles: Array<{ id: string; label: string; count: number }>;
  isPreview: boolean;
  syncedReleases: number;
}

export interface GraphResponse {
  nodes: GraphNodeDTO[];
  edges: GraphEdgeDTO[];
  stats: GraphStats;
  params: GraphQueryParams;
}

export interface GraphQueryParams {
  yearBin: YearBin;
  unit: CountUnit;
  includeVarious: boolean;
  includeOtherCredits: boolean;
  axes: NodeType[];
  yearMin?: number;
  yearMax?: number;
  preview?: boolean;
}

export interface ReleaseDetailDTO {
  workId: string;
  title: string;
  releaseId: number;
  masterId: number | null;
  originalYear: number | null;
  yearSource: 'master' | 'release' | 'unknown';
  releaseYear: number | null;
  ownedCount: number;
  thumbUrl: string | null;
  coverUrl: string | null;
  formats: string[];
  genres: string[];
  styles: string[];
  labels: Array<{ id: string; discogsId: number; name: string; catno?: string }>;
  credits: Array<{
    personId: string;
    discogsId: number;
    name: string;
    category: 'primary_artist' | 'core_production' | 'other_credit';
    roleRaw: string;
    tracks?: string;
  }>;
  discogsUrl: string;
  inWantlist: boolean;
  dateAdded: string | null;
}

export type SyncPhase =
  | 'idle'
  | 'collection_pages'
  | 'releases'
  | 'masters'
  | 'wantlist'
  | 'done'
  | 'error';

export interface SyncStatusDTO {
  phase: SyncPhase;
  running: boolean;
  paused: boolean;
  totalReleases: number;
  syncedReleases: number;
  totalMasters: number;
  syncedMasters: number;
  totalQueue: number;
  completedQueue: number;
  errorCount: number;
  etaSeconds: number | null;
  rateRemaining: number | null;
  rateLimit: number | null;
  lastItemTitle: string | null;
  lastItemThumb: string | null;
  lastError: string | null;
  canPreview: boolean;
  lastFullSyncAt: string | null;
  lastDiffSyncAt: string | null;
  mode: 'full' | 'diff' | null;
  recentCovers: Array<{ title: string; thumbUrl: string }>;
}

export interface ConfigStatusDTO {
  username: string | null;
  hasToken: boolean;
  tokenMasked: string | null;
  hasCachedData: boolean;
  isDemoData: boolean;
}

export interface RecommendationItemDTO {
  id: string;
  slot: RecommendSlot;
  slotLabel: string;
  title: string;
  artist: string;
  year: number | null;
  thumbUrl: string | null;
  coverUrl: string | null;
  discogsUrl: string;
  releaseId: number;
  masterId: number | null;
  inWantlist: boolean;
  communityHave: number;
  communityWant: number;
  reason: string;
  anchorNodeIds: string[];
  anchorLabels: string[];
  formatHints: string[];
  verifiedRoles?: string[];
}

export interface RecommendationRequestDTO {
  scope: RecommendScope;
  scopeNodeId?: string;
  yearMin?: number;
  yearMax?: number;
  unit: CountUnit;
  vinylOnly: boolean;
  excludeIds: string[];
}

export interface RecommendationResponseDTO {
  items: RecommendationItemDTO[];
  scope: RecommendScope;
  basisLabel: string;
  unit: CountUnit;
  unitLabel: string;
  vinylOnly: boolean;
  isDemo: boolean;
  warnings: string[];
}

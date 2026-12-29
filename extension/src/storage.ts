import { DEFAULT_PALETTE_ID, type NamedColorPalette } from '@discogs-graph/shared';

export type ThemeMode = 'system' | 'light' | 'dark';
export type FontPreset = 'normal' | 'large' | 'xlarge' | 'xxlarge';

export interface StoredCredit {
  discogsId: number;
  name: string;
  entityType: 'person' | 'label';
  category: 'primary_artist' | 'core_production' | 'other_credit' | 'label';
  roleRaw: string;
}

export interface StoredRelease {
  releaseId: number;
  masterId: number | null;
  title: string;
  releaseYear: number | null;
  originalYear: number | null;
  thumbUrl: string | null;
  coverUrl: string | null;
  styles: string[];
  genres: string[];
  credits: StoredCredit[];
  /** true when GET /releases/{id} extraartists (producers) have been fetched */
  creditsSynced?: boolean;
  /** true when GET /masters/{id} original year has been resolved */
  masterSynced?: boolean;
  isDemo?: boolean;
}

export interface ExtensionSettings {
  username: string;
  token: string;
  themeMode: ThemeMode;
  fontPreset: FontPreset;
  idleSpotlight?: boolean;
  activePaletteId?: string;
  customPalettes?: NamedColorPalette[];
  isDemo: boolean;
  lastSyncedAt: string | null;
}

export interface BackgroundSyncStatus {
  phase: 'idle' | 'list' | 'details' | 'masters' | 'paused' | 'done' | 'error';
  running: boolean;
  completed: number;
  total: number;
  detailsDone: number;
  detailsTotal: number;
  mastersDone: number;
  mastersTotal: number;
  currentTitle: string;
  error: string | null;
  dataVersion: number;
  updatedAt: number;
}

export const DEFAULT_SYNC_STATUS: BackgroundSyncStatus = {
  phase: 'idle',
  running: false,
  completed: 0,
  total: 0,
  detailsDone: 0,
  detailsTotal: 0,
  mastersDone: 0,
  mastersTotal: 0,
  currentTitle: '',
  error: null,
  dataVersion: 0,
  updatedAt: 0,
};

const DB_NAME = 'kinkogs_ext_db';
const DB_VERSION = 1;
const STORE_RELEASES = 'releases';

const DEFAULT_SETTINGS: ExtensionSettings = {
  username: '',
  token: '',
  themeMode: 'system',
  fontPreset: 'large',
  idleSpotlight: true,
  activePaletteId: DEFAULT_PALETTE_ID,
  customPalettes: [],
  isDemo: false,
  lastSyncedAt: null,
};

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_RELEASES)) {
        db.createObjectStore(STORE_RELEASES, { keyPath: 'releaseId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadSettings(): Promise<ExtensionSettings> {
  const res = await chrome.storage.local.get('kinkogsSettings');
  return {
    ...DEFAULT_SETTINGS,
    ...(res?.kinkogsSettings as Partial<ExtensionSettings> | undefined),
  };
}

export async function saveSettings(patch: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const prev = await loadSettings();
  const next = { ...prev, ...patch };
  await chrome.storage.local.set({ kinkogsSettings: next });
  return next;
}

export async function loadSyncStatus(): Promise<BackgroundSyncStatus> {
  const res = await chrome.storage.local.get('kinkogsSyncStatus');
  return {
    ...DEFAULT_SYNC_STATUS,
    ...(res?.kinkogsSyncStatus as Partial<BackgroundSyncStatus> | undefined),
  };
}

export async function saveSyncStatus(patch: Partial<BackgroundSyncStatus>): Promise<BackgroundSyncStatus> {
  const prev = await loadSyncStatus();
  const next: BackgroundSyncStatus = { ...prev, ...patch, updatedAt: Date.now() };
  await chrome.storage.local.set({ kinkogsSyncStatus: next });
  return next;
}

export async function loadSyncFlags(): Promise<{ stopRequested: boolean }> {
  const res = await chrome.storage.local.get('kinkogsSyncStop');
  return { stopRequested: Boolean(res?.kinkogsSyncStop) };
}

export async function setStopRequested(flag: boolean): Promise<void> {
  await chrome.storage.local.set({ kinkogsSyncStop: flag });
}

export async function getAllReleases(): Promise<StoredRelease[]> {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_RELEASES, 'readonly');
    const req = tx.objectStore(STORE_RELEASES).getAll();
    req.onsuccess = () => resolve(req.result as StoredRelease[]);
    req.onerror = () => reject(req.error);
  });
}

export async function replaceAllReleases(items: StoredRelease[]): Promise<void> {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_RELEASES, 'readwrite');
    const store = tx.objectStore(STORE_RELEASES);
    store.clear();
    for (const item of items) {
      store.put(item);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function upsertReleases(items: StoredRelease[]): Promise<void> {
  if (items.length === 0) return;
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_RELEASES, 'readwrite');
    const store = tx.objectStore(STORE_RELEASES);
    for (const item of items) {
      store.put(item);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export interface SessionReturnState {
  returnTabId: number | null;
  returnWindowId: number | null;
  focusNodeId: string | null;
}

export async function getSessionReturnState(): Promise<SessionReturnState> {
  const res = await chrome.storage.session.get(['returnTabId', 'returnWindowId', 'focusNodeId']);
  return {
    returnTabId: typeof res.returnTabId === 'number' ? res.returnTabId : null,
    returnWindowId: typeof res.returnWindowId === 'number' ? res.returnWindowId : null,
    focusNodeId: typeof res.focusNodeId === 'string' ? res.focusNodeId : null,
  };
}

export async function clearFocusNodeRequest(): Promise<void> {
  await chrome.storage.session.remove('focusNodeId');
}

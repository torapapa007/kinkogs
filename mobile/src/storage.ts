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
  creditsSynced?: boolean;
  masterSynced?: boolean;
  isDemo?: boolean;
}

export interface MobileSettings {
  username: string;
  token: string;
  themeMode: ThemeMode;
  fontPreset: FontPreset;
  idleSpotlight: boolean;
  activePaletteId?: string;
  customPalettes?: NamedColorPalette[];
  isDemo: boolean;
  lastSyncedAt: string | null;
}

const DB_NAME = 'kinkogs_mobile_db';
const DB_VERSION = 1;
const STORE_RELEASES = 'releases';
const SETTINGS_KEY = 'kinkogs:mobile:settings';

const DEFAULT_SETTINGS: MobileSettings = {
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

export function loadSettings(): MobileSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(patch: Partial<MobileSettings>): MobileSettings {
  const next = { ...loadSettings(), ...patch };
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch { /* ignore */ }
  return next;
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
    for (const item of items) store.put(item);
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
    for (const item of items) store.put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

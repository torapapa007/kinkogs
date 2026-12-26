import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  getAllReleases,
  loadSettings,
  replaceAllReleases,
  saveSettings,
  type MobileSettings,
  type StoredRelease,
} from './storage';

interface BackupIONative {
  exportJson(opts: { filename: string; content: string }): Promise<{ saved: boolean; cancelled: boolean; bytes?: number }>;
  importJson(): Promise<{ cancelled: boolean; content?: string }>;
}

const BackupIO = registerPlugin<BackupIONative>('BackupIO');

export interface KinkogsBackupPayload {
  app: 'kinkogs-mobile';
  version: 1;
  exportedAt: string;
  releases: StoredRelease[];
  settings: Partial<MobileSettings>;
}

function buildFilename(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `kinkogs-backup-${y}${m}${day}.json`;
}

export async function exportKinkogsBackup(includeToken: boolean): Promise<{ saved: boolean; cancelled: boolean; count: number }> {
  const releases = await getAllReleases();
  const settings = loadSettings();
  const exportedSettings: Partial<MobileSettings> = {
    username: settings.username,
    themeMode: settings.themeMode,
    fontPreset: settings.fontPreset,
    idleSpotlight: settings.idleSpotlight,
    activePaletteId: settings.activePaletteId,
    customPalettes: settings.customPalettes,
    isDemo: settings.isDemo,
    lastSyncedAt: settings.lastSyncedAt,
  };
  if (includeToken && settings.token) {
    exportedSettings.token = settings.token;
  }

  const payload: KinkogsBackupPayload = {
    app: 'kinkogs-mobile',
    version: 1,
    exportedAt: new Date().toISOString(),
    releases,
    settings: exportedSettings,
  };
  const content = JSON.stringify(payload);
  const filename = buildFilename();

  if (Capacitor.isNativePlatform()) {
    const res = await BackupIO.exportJson({ filename, content });
    return { saved: res.saved, cancelled: res.cancelled, count: releases.length };
  }

  // Web プレビュー用フォールバック
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  return { saved: true, cancelled: false, count: releases.length };
}

function readWebFile(): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) { resolve(null); return; }
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsText(file);
    };
    input.click();
  });
}

export async function importKinkogsBackup(): Promise<{
  restored: boolean;
  cancelled: boolean;
  count: number;
  releases?: StoredRelease[];
  settings?: MobileSettings;
}> {
  let content: string | undefined | null;
  if (Capacitor.isNativePlatform()) {
    const res = await BackupIO.importJson();
    if (res.cancelled || !res.content) {
      return { restored: false, cancelled: true, count: 0 };
    }
    content = res.content;
  } else {
    content = await readWebFile();
    if (!content) return { restored: false, cancelled: true, count: 0 };
  }

  const parsed = JSON.parse(content) as Partial<KinkogsBackupPayload>;
  if (!parsed || !Array.isArray(parsed.releases)) {
    throw new Error('Invalid backup JSON file.');
  }

  const validReleases = parsed.releases.filter(
    (r): r is StoredRelease => Boolean(r && typeof r.releaseId === 'number' && typeof r.title === 'string')
  );
  await replaceAllReleases(validReleases);

  const patch: Partial<MobileSettings> = {};
  if (parsed.settings && typeof parsed.settings === 'object') {
    if (typeof parsed.settings.username === 'string') patch.username = parsed.settings.username;
    if (typeof parsed.settings.token === 'string' && parsed.settings.token) patch.token = parsed.settings.token;
    if (parsed.settings.themeMode) patch.themeMode = parsed.settings.themeMode;
    if (parsed.settings.fontPreset) patch.fontPreset = parsed.settings.fontPreset;
    if (typeof parsed.settings.idleSpotlight === 'boolean') patch.idleSpotlight = parsed.settings.idleSpotlight;
    if (typeof parsed.settings.activePaletteId === 'string') patch.activePaletteId = parsed.settings.activePaletteId;
    if (Array.isArray(parsed.settings.customPalettes)) patch.customPalettes = parsed.settings.customPalettes;
    if (typeof parsed.settings.isDemo === 'boolean') patch.isDemo = parsed.settings.isDemo;
    if (parsed.settings.lastSyncedAt !== undefined) patch.lastSyncedAt = parsed.settings.lastSyncedAt;
  }
  const nextSettings = saveSettings(patch);
  return { restored: true, cancelled: false, count: validReleases.length, releases: validReleases, settings: nextSettings };
}

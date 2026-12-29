import {
  getAllReleases,
  loadSettings,
  replaceAllReleases,
  saveSettings,
  type ExtensionSettings,
  type StoredRelease,
} from './storage';

interface KinkogsExtBackup {
  app: 'kinkogs-extension' | 'kinkogs-mobile';
  version: 1;
  exportedAt: string;
  releases: StoredRelease[];
  settings: Partial<ExtensionSettings>;
}

export async function exportExtBackup(includeToken: boolean): Promise<{ count: number }> {
  const [releases, settings] = await Promise.all([getAllReleases(), loadSettings()]);
  const exportedSettings: Partial<ExtensionSettings> = {
    username: settings.username,
    themeMode: settings.themeMode,
    fontPreset: settings.fontPreset,
    idleSpotlight: settings.idleSpotlight,
    activePaletteId: settings.activePaletteId,
    customPalettes: settings.customPalettes,
    isDemo: settings.isDemo,
    lastSyncedAt: settings.lastSyncedAt,
  };
  if (includeToken && settings.token) exportedSettings.token = settings.token;

  const payload: KinkogsExtBackup = {
    app: 'kinkogs-extension',
    version: 1,
    exportedAt: new Date().toISOString(),
    releases,
    settings: exportedSettings,
  };
  const d = new Date();
  const fname = `kinkogs-backup-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
  const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fname;
  a.click();
  URL.revokeObjectURL(url);
  return { count: releases.length };
}

function pickJsonFile(): Promise<string | null> {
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

export async function importExtBackup(): Promise<{
  restored: boolean;
  count: number;
  releases?: StoredRelease[];
  settings?: ExtensionSettings;
}> {
  const content = await pickJsonFile();
  if (!content) return { restored: false, count: 0 };
  const parsed = JSON.parse(content) as Partial<KinkogsExtBackup>;
  if (!parsed || !Array.isArray(parsed.releases)) throw new Error('Invalid backup JSON file.');
  const valid = parsed.releases.filter(
    (r): r is StoredRelease => Boolean(r && typeof r.releaseId === 'number' && typeof r.title === 'string')
  );
  await replaceAllReleases(valid);

  const patch: Partial<ExtensionSettings> = {};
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
  const nextSettings = await saveSettings(patch);
  return { restored: true, count: valid.length, releases: valid, settings: nextSettings };
}

import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { classifyExtraArtistRole, cleanDiscogsName } from '@discogs-graph/shared';
import {
  getAllReleases,
  replaceAllReleases,
  saveSettings,
  upsertReleases,
  type StoredCredit,
  type StoredRelease,
} from './storage';
import { startSyncKeepAlive, stopSyncKeepAlive, updateSyncKeepAlive } from './keepAlive';

const API_BASE = 'https://api.discogs.com';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface SyncProgress {
  phase: 'idle' | 'list' | 'details' | 'masters' | 'paused' | 'done' | 'error';
  completed: number;
  total: number;
  currentTitle: string;
  error?: string | null;
}

export async function discogsGet<T>(path: string, token: string): Promise<T> {
  const url = `${API_BASE}${path}`;
  const headers: Record<string, string> = {
    Authorization: `Discogs token=${token}`,
    Accept: 'application/vnd.discogs.v2.discogs+json',
    'User-Agent': 'KinkogsAndroid/1.0 (+https://github.com/torapapa007/kinkogs)',
  };

  for (let attempt = 0; attempt < 4; attempt++) {
    let status = 0;
    let data: unknown = null;

    if (Capacitor.isNativePlatform()) {
      // Android WebView の CORS 制限を回避するためネイティブ HTTP を使用
      const res = await CapacitorHttp.get({ url, headers });
      status = res.status;
      data = res.data;
    } else {
      const res = await fetch(url, { headers });
      status = res.status;
      if (res.ok) data = await res.json();
    }

    if (status === 429) {
      await sleep(Math.min(45_000, 5_000 * Math.pow(2, attempt)));
      continue;
    }
    if (status < 200 || status >= 300) {
      throw new Error(`Discogs API ${status}`);
    }
    return data as T;
  }
  throw new Error('Discogs API rate limit exceeded.');
}

interface CollectionPage {
  pagination: { page: number; pages: number; items: number };
  releases: Array<{
    basic_information: {
      id: number;
      master_id: number | null;
      title: string;
      year: number;
      thumb?: string;
      cover_image?: string;
      artists?: Array<{ id: number; name: string }>;
      labels?: Array<{ id: number; name: string }>;
      genres?: string[];
      styles?: string[];
    };
  }>;
}

interface ReleaseDetail {
  id: number;
  master_id?: number;
  title: string;
  year?: number;
  thumb?: string;
  images?: Array<{ type: string; uri: string; uri150: string }>;
  artists?: Array<{ id: number; name: string }>;
  extraartists?: Array<{ id: number; name: string; role?: string }>;
  labels?: Array<{ id: number; name: string }>;
  genres?: string[];
  styles?: string[];
}

export async function runMobileProgressiveSync(opts: {
  username: string;
  token: string;
  resumeOnly: boolean;
  shouldStop: () => boolean;
  onProgress: (p: SyncProgress) => void;
  onDataUpdated: (releases: StoredRelease[], isInitialListReady: boolean) => void;
}): Promise<void> {
  const { username, token, resumeOnly, shouldStop, onProgress, onDataUpdated } = opts;
  const isJa = typeof navigator !== 'undefined' && (navigator.language || '').toLowerCase().startsWith('ja');
  let lastNotifAt = 0;
  const notify = (text: string, force = false) => {
    const now = Date.now();
    if (!force && now - lastNotifAt < 3000) return;
    lastNotifAt = now;
    void updateSyncKeepAlive('Kinkogs', text);
  };

  await startSyncKeepAlive(
    'Kinkogs',
    isJa ? 'バックグラウンドで同期を開始しています…' : 'Starting background Discogs sync…'
  );

  try {
  let allReleases = await getAllReleases();

  if (!resumeOnly || allReleases.length === 0 || allReleases.every((r) => r.isDemo)) {
    const basicList: CollectionPage['releases'] = [];
    let page = 1;
    let totalPages = 1;

    while (page <= totalPages) {
      if (shouldStop()) {
        onProgress({ phase: 'paused', completed: basicList.length, total: basicList.length, currentTitle: '' });
        return;
      }
      const data = await discogsGet<CollectionPage>(
        `/users/${encodeURIComponent(username)}/collection/folders/0/releases?page=${page}&per_page=100&sort=added&sort_order=desc`,
        token
      );
      totalPages = data.pagination.pages;
      basicList.push(...data.releases);
      onProgress({ phase: 'list', completed: basicList.length, total: data.pagination.items, currentTitle: `Page ${page} / ${totalPages}` });
      notify(isJa ? `一覧取得中 (${basicList.length}/${data.pagination.items})` : `Loading list (${basicList.length}/${data.pagination.items})`);
      page++;
      await sleep(1020);
    }

    const existingMap = new Map(
      allReleases.filter((r) => !r.isDemo && r.creditsSynced).map((r) => [r.releaseId, r])
    );
    const seen = new Set<number>();
    const initial: StoredRelease[] = [];

    for (const item of basicList) {
      const b = item.basic_information;
      if (seen.has(b.id)) continue;
      seen.add(b.id);
      const prev = existingMap.get(b.id);
      if (prev) {
        initial.push(prev);
        continue;
      }
      const credits: StoredCredit[] = [];
      for (const a of b.artists ?? []) {
        if (!a.id) continue;
        credits.push({ discogsId: a.id, name: cleanDiscogsName(a.name), entityType: 'person', category: 'primary_artist', roleRaw: 'Artist' });
      }
      for (const l of b.labels ?? []) {
        if (!l.id) continue;
        credits.push({ discogsId: l.id, name: cleanDiscogsName(l.name), entityType: 'label', category: 'label', roleRaw: 'Label' });
      }
      initial.push({
        releaseId: b.id,
        masterId: b.master_id && b.master_id > 0 ? b.master_id : null,
        title: b.title,
        releaseYear: b.year > 0 ? b.year : null,
        originalYear: b.year > 0 ? b.year : null,
        thumbUrl: b.thumb || null,
        coverUrl: b.cover_image || b.thumb || null,
        styles: b.styles ?? [],
        genres: b.genres ?? [],
        credits,
        creditsSynced: false,
        masterSynced: false,
      });
    }

    await replaceAllReleases(initial);
    saveSettings({ isDemo: false, lastSyncedAt: new Date().toISOString() });
    allReleases = initial;
    // 一覧完了直後にグラフを即表示！
    onDataUpdated([...allReleases], true);
  }

  // 詳細クレジット（プロデューサー等）をバックグラウンド補完
  const pendingDetails = allReleases.filter((r) => !r.creditsSynced);
  let detailsDone = allReleases.length - pendingDetails.length;
  let batch: StoredRelease[] = [];

  for (let i = 0; i < pendingDetails.length; i++) {
    if (shouldStop()) {
      if (batch.length > 0) await upsertReleases(batch);
      onDataUpdated([...allReleases], false);
      onProgress({ phase: 'paused', completed: detailsDone, total: allReleases.length, currentTitle: '' });
      return;
    }

    const rel = pendingDetails[i];
    try {
      const detail = await discogsGet<ReleaseDetail>(`/releases/${rel.releaseId}`, token);
      const credits: StoredCredit[] = [];
      for (const a of detail.artists ?? []) {
        if (!a.id) continue;
        credits.push({ discogsId: a.id, name: cleanDiscogsName(a.name), entityType: 'person', category: 'primary_artist', roleRaw: 'Artist' });
      }
      for (const ea of detail.extraartists ?? []) {
        if (!ea.id || !ea.role) continue;
        credits.push({ discogsId: ea.id, name: cleanDiscogsName(ea.name), entityType: 'person', category: classifyExtraArtistRole(ea.role), roleRaw: ea.role.trim() });
      }
      for (const l of detail.labels ?? []) {
        if (!l.id) continue;
        credits.push({ discogsId: l.id, name: cleanDiscogsName(l.name), entityType: 'label', category: 'label', roleRaw: 'Label' });
      }
      const primaryImg = detail.images?.find((x) => x.type === 'primary') ?? detail.images?.[0];
      rel.masterId = detail.master_id && detail.master_id > 0 ? detail.master_id : rel.masterId;
      rel.releaseYear = detail.year && detail.year > 0 ? detail.year : rel.releaseYear;
      rel.thumbUrl = detail.thumb || primaryImg?.uri150 || rel.thumbUrl;
      rel.coverUrl = primaryImg?.uri || rel.coverUrl;
      rel.styles = detail.styles ?? rel.styles;
      rel.genres = detail.genres ?? rel.genres;
      if (credits.length > 0) rel.credits = credits;
      rel.creditsSynced = true;
    } catch {
      rel.creditsSynced = true;
    }

    detailsDone++;
    batch.push(rel);
    if (batch.length >= 5 || i === pendingDetails.length - 1) {
      await upsertReleases(batch);
      batch = [];
      // バックグラウンド中は WebGL 再構築を保留して省電力化し、復帰時に一括反映する
      if ((detailsDone % 20 === 0 || i === pendingDetails.length - 1) && (typeof document === 'undefined' || !document.hidden)) {
        onDataUpdated([...allReleases], false);
      }
    }
    onProgress({ phase: 'details', completed: detailsDone, total: allReleases.length, currentTitle: rel.title });
    notify(isJa ? `クレジット取得中 (${detailsDone}/${allReleases.length})` : `Syncing credits (${detailsDone}/${allReleases.length})`);
    await sleep(1030);
  }

  // オリジナル発売年（masters）を重複除外して補完
  const masterMap = new Map<number, StoredRelease[]>();
  for (const r of allReleases) {
    if (r.masterId && !r.masterSynced) {
      const arr = masterMap.get(r.masterId);
      if (arr) arr.push(r); else masterMap.set(r.masterId, [r]);
    }
  }
  const masterIds = [...masterMap.keys()];
  let mastersDone = 0;

  for (let i = 0; i < masterIds.length; i++) {
    if (shouldStop()) {
      onDataUpdated([...allReleases], false);
      onProgress({ phase: 'paused', completed: mastersDone, total: masterIds.length, currentTitle: '' });
      return;
    }
    const mid = masterIds[i];
    const targets = masterMap.get(mid)!;
    try {
      const m = await discogsGet<{ year?: number }>(`/masters/${mid}`, token);
      const origYear = m.year && m.year > 0 ? m.year : null;
      for (const t of targets) {
        if (origYear) t.originalYear = origYear;
        t.masterSynced = true;
      }
    } catch {
      for (const t of targets) t.masterSynced = true;
    }
    await upsertReleases(targets);
    mastersDone++;
    if ((mastersDone % 20 === 0 || i === masterIds.length - 1) && (typeof document === 'undefined' || !document.hidden)) {
      onDataUpdated([...allReleases], false);
    }
    onProgress({ phase: 'masters', completed: mastersDone, total: masterIds.length, currentTitle: `Master #${mid}` });
    notify(isJa ? `オリジナル年を補完中 (${mastersDone}/${masterIds.length})` : `Resolving years (${mastersDone}/${masterIds.length})`);
    await sleep(1030);
  }

  saveSettings({ lastSyncedAt: new Date().toISOString() });
  onDataUpdated([...allReleases], false);
  onProgress({ phase: 'done', completed: allReleases.length, total: allReleases.length, currentTitle: 'Done' });
  } finally {
    await stopSyncKeepAlive();
  }
}

export function buildDemoReleases(count = 160): StoredRelease[] {
  const artists = [
    { id: 8024, name: 'Janet Jackson' },
    { id: 15885, name: 'Michael Jackson' },
    { id: 20897, name: 'Teddy Riley' },
    { id: 1001, name: 'Miles Davis' },
    { id: 1002, name: 'Herbie Hancock' },
    { id: 1009, name: 'Stevie Wonder' },
    { id: 1010, name: 'Marvin Gaye' },
    { id: 1011, name: 'Curtis Mayfield' },
    { id: 1013, name: 'J Dilla' },
    { id: 1018, name: 'Tatsuro Yamashita' },
    { id: 1023, name: 'Brian Eno' },
    { id: 1024, name: 'Talking Heads' },
  ];
  const producers = [
    { id: 60375, name: 'Jimmy Jam & Terry Lewis', role: 'Producer' },
    { id: 277890, name: 'Tom Tom 84', role: 'Arranged By' },
    { id: 72440, name: 'Gene Page', role: 'Producer' },
    { id: 2006, name: 'Quincy Jones', role: 'Producer' },
    { id: 2001, name: 'Teo Macero', role: 'Producer' },
    { id: 1023, name: 'Brian Eno', role: 'Producer' },
    { id: 1013, name: 'J Dilla', role: 'Producer' },
    { id: 2007, name: 'Rudy Van Gelder', role: 'Recorded By' },
  ];
  const labels = [
    { id: 1866, name: 'Columbia' },
    { id: 1005, name: 'Epic' },
    { id: 681, name: 'Atlantic' },
    { id: 1723, name: 'Motown' },
    { id: 3001, name: 'Blue Note' },
    { id: 362, name: 'Arista' },
  ];
  const styles = ['Soul', 'Disco', 'Funk', 'Boogie', 'Contemporary R&B', 'Hard Bop', 'City Pop', 'Jazz-Rap'];
  const wordsA = ['Midnight', 'Velvet', 'Electric', 'Solar', 'Blue', 'Golden', 'Cosmic', 'Neon'];
  const wordsB = ['Grooves', 'Control', 'Sketches', 'Echoes', 'Dreams', 'Sessions', 'Moods', 'Waves'];

  let seed = 777123;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const out: StoredRelease[] = [];
  for (let i = 0; i < count; i++) {
    const artist = artists[Math.floor(Math.pow(rnd(), 1.25) * artists.length)];
    const prod = producers[Math.floor(Math.pow(rnd(), 1.35) * producers.length)];
    const label = labels[Math.floor(Math.pow(rnd(), 1.2) * labels.length)];
    const style = styles[Math.floor(rnd() * styles.length)];
    const year = 1970 + Math.floor(Math.pow(rnd(), 0.9) * 45);
    out.push({
      releaseId: 900000 + i,
      masterId: 800000 + (i < 12 ? i : rnd() < 0.14 ? Math.floor(rnd() * 12) : i),
      title: `${wordsA[i % wordsA.length]} ${wordsB[Math.floor(i / 2 + rnd() * 4) % wordsB.length]}`,
      releaseYear: rnd() < 0.3 ? Math.min(2025, year + 22) : year,
      originalYear: year,
      thumbUrl: null,
      coverUrl: null,
      styles: [style],
      genres: [style === 'Hard Bop' ? 'Jazz' : 'Funk / Soul'],
      credits: [
        { discogsId: artist.id, name: artist.name, entityType: 'person', category: 'primary_artist', roleRaw: 'Artist' },
        { discogsId: prod.id, name: prod.name, entityType: 'person', category: classifyExtraArtistRole(prod.role), roleRaw: prod.role },
        { discogsId: label.id, name: label.name, entityType: 'label', category: 'label', roleRaw: 'Label' },
      ],
      creditsSynced: true,
      masterSynced: true,
      isDemo: true,
    });
  }
  return out;
}

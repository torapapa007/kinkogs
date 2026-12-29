import { classifyExtraArtistRole, cleanDiscogsName } from '@discogs-graph/shared';
import {
  getAllReleases,
  loadSettings,
  loadSyncFlags,
  loadSyncStatus,
  replaceAllReleases,
  saveSettings,
  saveSyncStatus,
  setStopRequested,
  upsertReleases,
  type StoredCredit,
  type StoredRelease,
} from './storage';

const API_BASE = 'https://api.discogs.com';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function discogsFetch<T>(path: string, token: string): Promise<T> {
  const url = `${API_BASE}${path}`;
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(url, {
      headers: {
        Authorization: `Discogs token=${token}`,
        Accept: 'application/vnd.discogs.v2.discogs+json',
      },
    });
    if (res.status === 429) {
      await sleep(Math.min(45_000, 5_000 * Math.pow(2, attempt)));
      continue;
    }
    if (!res.ok) {
      throw new Error(`Discogs API ${res.status}`);
    }
    return (await res.json()) as T;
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

/**
 * 段階的バックグラウンド同期:
 * 1) 一覧(list)完了直後に IndexedDB へ全件保存 → グラフが数秒〜十数秒で即表示される！
 * 2) その後、詳細クレジット(details)とオリジナル年(masters)をバックグラウンドで少しずつ補完し、
 *    サイドパネルを閉じても Service Worker 内で継続・中断/再開が可能。
 */
export async function runProgressiveSync(resumeOnly: boolean): Promise<void> {
  const settings = await loadSettings();
  const { username, token } = settings;
  if (!username || !token) {
    await saveSyncStatus({
      phase: 'error',
      running: false,
      error: 'Discogs credentials are missing.',
    });
    return;
  }

  await setStopRequested(false);
  const currentStatus = await loadSyncStatus();
  let dataVersion = currentStatus.dataVersion;

  try {
    let allReleases = await getAllReleases();

    // 1. 新規同期 or 一覧が空なら最初に一覧を取得して即保存・即表示！
    if (!resumeOnly || allReleases.length === 0 || allReleases.every((r) => r.isDemo)) {
      const basicList: CollectionPage['releases'] = [];
      let page = 1;
      let totalPages = 1;

      await saveSyncStatus({
        phase: 'list',
        running: true,
        error: null,
        completed: 0,
        total: 0,
        detailsDone: 0,
        detailsTotal: 0,
        mastersDone: 0,
        mastersTotal: 0,
        currentTitle: 'Page 1…',
      });

      while (page <= totalPages) {
        if ((await loadSyncFlags()).stopRequested) {
          await saveSyncStatus({ phase: 'paused', running: false });
          return;
        }
        const data = await discogsFetch<CollectionPage>(
          `/users/${encodeURIComponent(username)}/collection/folders/0/releases?page=${page}&per_page=100&sort=added&sort_order=desc`,
          token
        );
        totalPages = data.pagination.pages;
        basicList.push(...data.releases);
        await saveSyncStatus({
          phase: 'list',
          running: true,
          completed: basicList.length,
          total: data.pagination.items,
          currentTitle: `Page ${page} / ${totalPages}`,
        });
        page++;
        await sleep(1020);
      }

      // 既存の取得済み詳細クレジットがあれば引き継ぐ
      const existingById = new Map(
        allReleases.filter((r) => !r.isDemo && r.creditsSynced).map((r) => [r.releaseId, r])
      );

      const seen = new Set<number>();
      const initialReleases: StoredRelease[] = [];
      for (const item of basicList) {
        const b = item.basic_information;
        if (seen.has(b.id)) continue;
        seen.add(b.id);
        const existing = existingById.get(b.id);
        if (existing) {
          initialReleases.push(existing);
          continue;
        }
        const credits: StoredCredit[] = [];
        for (const a of b.artists ?? []) {
          if (!a.id) continue;
          credits.push({
            discogsId: a.id,
            name: cleanDiscogsName(a.name),
            entityType: 'person',
            category: 'primary_artist',
            roleRaw: 'Artist',
          });
        }
        for (const l of b.labels ?? []) {
          if (!l.id) continue;
          credits.push({
            discogsId: l.id,
            name: cleanDiscogsName(l.name),
            entityType: 'label',
            category: 'label',
            roleRaw: 'Label',
          });
        }
        initialReleases.push({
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

      await replaceAllReleases(initialReleases);
      await saveSettings({ isDemo: false, lastSyncedAt: new Date().toISOString() });
      allReleases = initialReleases;
      dataVersion += 1;

      await saveSyncStatus({
        phase: 'details',
        running: true,
        dataVersion,
        detailsDone: allReleases.filter((r) => r.creditsSynced).length,
        detailsTotal: allReleases.length,
        completed: allReleases.filter((r) => r.creditsSynced).length,
        total: allReleases.length,
        currentTitle: 'Graph ready — enriching credits…',
      });
    }

    // 2. バックグラウンド詳細クレジット取得（プロデューサー等）
    const pendingDetails = allReleases.filter((r) => !r.creditsSynced);
    let detailsDone = allReleases.length - pendingDetails.length;
    const detailsTotal = allReleases.length;
    let batch: StoredRelease[] = [];

    for (let i = 0; i < pendingDetails.length; i++) {
      if ((await loadSyncFlags()).stopRequested) {
        if (batch.length > 0) await upsertReleases(batch);
        await saveSyncStatus({
          phase: 'paused',
          running: false,
          detailsDone,
          detailsTotal,
          completed: detailsDone,
          total: detailsTotal,
          dataVersion: dataVersion + (batch.length > 0 ? 1 : 0),
        });
        return;
      }

      const rel = pendingDetails[i];
      try {
        const detail = await discogsFetch<ReleaseDetail>(`/releases/${rel.releaseId}`, token);
        const credits: StoredCredit[] = [];
        for (const a of detail.artists ?? []) {
          if (!a.id) continue;
          credits.push({
            discogsId: a.id,
            name: cleanDiscogsName(a.name),
            entityType: 'person',
            category: 'primary_artist',
            roleRaw: 'Artist',
          });
        }
        for (const ea of detail.extraartists ?? []) {
          if (!ea.id || !ea.role) continue;
          credits.push({
            discogsId: ea.id,
            name: cleanDiscogsName(ea.name),
            entityType: 'person',
            category: classifyExtraArtistRole(ea.role),
            roleRaw: ea.role.trim(),
          });
        }
        for (const l of detail.labels ?? []) {
          if (!l.id) continue;
          credits.push({
            discogsId: l.id,
            name: cleanDiscogsName(l.name),
            entityType: 'label',
            category: 'label',
            roleRaw: 'Label',
          });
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
        // 一部失敗でも完了扱いにして先に進める（次回再同期で拾える）
        rel.creditsSynced = true;
      }

      detailsDone++;
      batch.push(rel);

      // 5件ごとに IndexedDB 保存 & 進捗更新（UIを重くせず確実に永続化）
      if (batch.length >= 5 || i === pendingDetails.length - 1) {
        await upsertReleases(batch);
        batch = [];
        // 15件ごとにグラフ描画を滑らかにリフレッシュ通知
        if (detailsDone % 15 === 0 || i === pendingDetails.length - 1) {
          dataVersion += 1;
        }
      }

      await saveSyncStatus({
        phase: 'details',
        running: true,
        detailsDone,
        detailsTotal,
        completed: detailsDone,
        total: detailsTotal,
        currentTitle: rel.title,
        dataVersion,
      });

      await sleep(1030);
    }

    // 3. マスターのオリジナル発売年を重複除外してバックグラウンド補完
    const masterMap = new Map<number, StoredRelease[]>();
    for (const r of allReleases) {
      if (r.masterId && !r.masterSynced) {
        const list = masterMap.get(r.masterId);
        if (list) list.push(r);
        else masterMap.set(r.masterId, [r]);
      }
    }
    const masterIds = [...masterMap.keys()];
    const mastersTotal = masterIds.length;
    let mastersDone = 0;

    for (let i = 0; i < masterIds.length; i++) {
      if ((await loadSyncFlags()).stopRequested) {
        await saveSyncStatus({
          phase: 'paused',
          running: false,
          mastersDone,
          mastersTotal,
          dataVersion,
        });
        return;
      }
      const mid = masterIds[i];
      const targets = masterMap.get(mid)!;
      try {
        const m = await discogsFetch<{ year?: number }>(`/masters/${mid}`, token);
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
      if (mastersDone % 15 === 0 || i === masterIds.length - 1) {
        dataVersion += 1;
      }
      await saveSyncStatus({
        phase: 'masters',
        running: true,
        mastersDone,
        mastersTotal,
        completed: mastersDone,
        total: mastersTotal,
        currentTitle: `Master #${mid}`,
        dataVersion,
      });
      await sleep(1030);
    }

    await saveSettings({ lastSyncedAt: new Date().toISOString() });
    await saveSyncStatus({
      phase: 'done',
      running: false,
      currentTitle: 'Done',
      dataVersion: dataVersion + 1,
    });
  } catch (err) {
    await saveSyncStatus({
      phase: 'error',
      running: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** トークンなしですぐ試せるデモデータ（160枚） */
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
    const credits: StoredCredit[] = [
      { discogsId: artist.id, name: artist.name, entityType: 'person', category: 'primary_artist', roleRaw: 'Artist' },
      { discogsId: prod.id, name: prod.name, entityType: 'person', category: classifyExtraArtistRole(prod.role), roleRaw: prod.role },
      { discogsId: label.id, name: label.name, entityType: 'label', category: 'label', roleRaw: 'Label' },
    ];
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
      credits,
      creditsSynced: true,
      masterSynced: true,
      isDemo: true,
    });
  }
  return out;
}

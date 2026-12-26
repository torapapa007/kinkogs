import { classifyExtraArtistRole, cleanDiscogsName } from '@discogs-graph/shared';
import type { StoredCredit, StoredRelease } from './storage';

const API_BASE = 'https://api.discogs.com';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface SyncProgress {
  phase: 'list' | 'details' | 'masters' | 'done';
  completed: number;
  total: number;
  currentTitle: string;
}

async function discogsFetch<T>(path: string, token: string): Promise<T> {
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
  throw new Error('Discogs API レート制限のため取得に失敗しました。');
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

export async function syncCollectionFromDiscogs(
  username: string,
  token: string,
  onProgress: (p: SyncProgress) => void,
  shouldStop: () => boolean
): Promise<StoredRelease[]> {
  const basicList: CollectionPage['releases'] = [];
  let page = 1;
  let totalPages = 1;

  while (page <= totalPages) {
    if (shouldStop()) throw new Error('同期を中断しました');
    const data = await discogsFetch<CollectionPage>(
      `/users/${encodeURIComponent(username)}/collection/folders/0/releases?page=${page}&per_page=100&sort=added&sort_order=desc`,
      token
    );
    totalPages = data.pagination.pages;
    basicList.push(...data.releases);
    onProgress({
      phase: 'list',
      completed: basicList.length,
      total: data.pagination.items,
      currentTitle: `一覧ページ ${page} / ${totalPages}`,
    });
    page++;
    await sleep(1050);
  }

  // 詳細クレジット（プロデューサー等）を1枚ずつ取得（重複release_idは除外）
  const uniqueIds = [...new Set(basicList.map((r) => r.basic_information.id))];
  const basicMap = new Map(basicList.map((r) => [r.basic_information.id, r.basic_information]));
  const releases: StoredRelease[] = [];
  const masterYearCache = new Map<number, number | null>();

  for (let i = 0; i < uniqueIds.length; i++) {
    if (shouldStop()) throw new Error('同期を中断しました');
    const rid = uniqueIds[i];
    const basic = basicMap.get(rid)!;
    onProgress({
      phase: 'details',
      completed: i + 1,
      total: uniqueIds.length,
      currentTitle: basic.title,
    });

    try {
      const detail = await discogsFetch<ReleaseDetail>(`/releases/${rid}`, token);
      const credits: StoredCredit[] = [];
      for (const a of detail.artists ?? basic.artists ?? []) {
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
      for (const l of detail.labels ?? basic.labels ?? []) {
        if (!l.id) continue;
        credits.push({
          discogsId: l.id,
          name: cleanDiscogsName(l.name),
          entityType: 'label',
          category: 'label',
          roleRaw: 'Label',
        });
      }

      const masterId = detail.master_id && detail.master_id > 0 ? detail.master_id : basic.master_id || null;
      const primaryImg = detail.images?.find((x) => x.type === 'primary') ?? detail.images?.[0];

      releases.push({
        releaseId: rid,
        masterId,
        title: detail.title || basic.title,
        releaseYear: detail.year && detail.year > 0 ? detail.year : basic.year > 0 ? basic.year : null,
        originalYear: null,
        thumbUrl: detail.thumb || basic.thumb || primaryImg?.uri150 || null,
        coverUrl: primaryImg?.uri || basic.cover_image || basic.thumb || null,
        styles: detail.styles ?? basic.styles ?? [],
        genres: detail.genres ?? basic.genres ?? [],
        credits,
      });
      await sleep(1050);
    } catch {
      // 個別失敗時もスキップして続行
      await sleep(1200);
    }
  }

  // マスターのオリジナル発売年取得（重複 master_id は1回のみ）
  const uniqueMasters = [
    ...new Set(releases.map((r) => r.masterId).filter((m): m is number => Boolean(m && m > 0))),
  ];
  for (let i = 0; i < uniqueMasters.length; i++) {
    if (shouldStop()) throw new Error('同期を中断しました');
    const mid = uniqueMasters[i];
    onProgress({
      phase: 'masters',
      completed: i + 1,
      total: uniqueMasters.length,
      currentTitle: `Master #${mid}`,
    });
    try {
      const m = await discogsFetch<{ year?: number }>(`/masters/${mid}`, token);
      masterYearCache.set(mid, m.year && m.year > 0 ? m.year : null);
      await sleep(1050);
    } catch {
      masterYearCache.set(mid, null);
    }
  }

  for (const r of releases) {
    if (r.masterId && masterYearCache.has(r.masterId)) {
      r.originalYear = masterYearCache.get(r.masterId) ?? r.releaseYear;
    } else {
      r.originalYear = r.releaseYear;
    }
  }

  onProgress({ phase: 'done', completed: releases.length, total: releases.length, currentTitle: '同期完了' });
  return releases;
}

/** トークンなしですぐ試せるデモデータ（180枚） */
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
      isDemo: true,
    });
  }
  return out;
}

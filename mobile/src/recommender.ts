import { isVariousArtist } from '@discogs-graph/shared';
import { discogsGet } from './discogs';
import type { MobNode } from './graph';
import type { StoredRelease } from './storage';

export interface MobileRecItem {
  id: string;
  slot: 'classic' | 'producer_link' | 'discovery';
  title: string;
  artist: string;
  year: number | null;
  thumbUrl: string | null;
  reason: string;
  url: string;
  isSearchFallback?: boolean;
}

export interface MobileRecResult {
  basisLabel: string;
  items: MobileRecItem[];
  isOfflineOrDemo: boolean;
}

interface SearchResult {
  id: number;
  master_id?: number;
  title: string;
  year?: string;
  thumb?: string;
  cover_image?: string;
  type?: string;
  community?: { want?: number; have?: number };
}

interface SearchResponse {
  results?: SearchResult[];
}

function splitTitle(full: string): { artist: string; title: string } {
  const idx = full.indexOf(' - ');
  if (idx === -1) return { artist: '', title: full };
  return { artist: full.slice(0, idx).trim(), title: full.slice(idx + 3).trim() };
}

function findAnchorRelease(node: MobNode | null, releases: StoredRelease[]): StoredRelease | null {
  if (!node || node.type !== 'work') return null;
  return (
    releases.find((r) => (r.masterId ? `work:m:${r.masterId}` : `work:r:${r.releaseId}`) === node.id) ??
    null
  );
}

function pickLocalFallback(
  releases: StoredRelease[],
  anchorRelease: StoredRelease | null,
  anchorNode: MobNode | null,
  isJa: boolean
): MobileRecResult {
  const year = anchorRelease?.originalYear ?? anchorRelease?.releaseYear ?? anchorNode?.year ?? 1980;
  const decade = `${Math.floor(year / 10) * 10}s`;
  const primaryArtist =
    anchorRelease?.credits.find((c) => c.category === 'primary_artist' && !isVariousArtist(c.discogsId, c.name))?.name ??
    (anchorNode?.type === 'person' ? anchorNode.label : '');
  const producer =
    anchorRelease?.credits.find((c) => c.category === 'core_production' && !isVariousArtist(c.discogsId, c.name))?.name ??
    '';
  const label =
    anchorRelease?.credits.find((c) => c.entityType === 'label')?.name ??
    (anchorNode?.type === 'label' ? anchorNode.label : '');
  const style = anchorRelease?.styles?.[0] ?? anchorRelease?.genres?.[0] ?? (anchorNode?.type === 'style' ? anchorNode.label : 'Soul');

  // 他リリースから未選択の関連キーワードも補完
  const topProdFallback =
    producer ||
    releases
      .flatMap((r) => r.credits)
      .find((c) => c.category === 'core_production' && !isVariousArtist(c.discogsId, c.name))?.name ||
    primaryArtist;

  const q1 = [primaryArtist || style, style, 'vinyl'].filter(Boolean).join(' ');
  const q2 = [topProdFallback, 'producer'].filter(Boolean).join(' ');
  const q3 = [label || style, decade.replace('s', '')].filter(Boolean).join(' ');

  return {
    basisLabel: anchorNode ? anchorNode.label : isJa ? '全体コレクション' : 'All Collection',
    isOfflineOrDemo: true,
    items: [
      {
        id: `fb:classic:${encodeURIComponent(q1)}`,
        slot: 'classic',
        title: primaryArtist ? `${primaryArtist} (${style})` : `${decade} ${style}`,
        artist: isJa ? 'Discogs で関連盤を探索' : 'Explore on Discogs',
        year: year > 1900 ? year : null,
        thumbUrl: null,
        reason: isJa
          ? `「${anchorNode?.label ?? decade}」に近い王道スタイル（${style}）から検索`
          : `Classic ${style} matches near ${anchorNode?.label ?? decade}`,
        url: `https://www.discogs.com/search/?q=${encodeURIComponent(q1)}&type=master&format_exact=Vinyl`,
        isSearchFallback: true,
      },
      {
        id: `fb:prod:${encodeURIComponent(q2)}`,
        slot: 'producer_link',
        title: topProdFallback || style,
        artist: isJa ? 'プロデューサー繋がりで探索' : 'Producer Link Search',
        year: null,
        thumbUrl: null,
        reason: isJa
          ? `制作陣「${topProdFallback || style}」が関わった別作品を Discogs で検索`
          : `Search other works credited to ${topProdFallback || style}`,
        url: `https://www.discogs.com/search/?credit=${encodeURIComponent(topProdFallback || style)}&type=release`,
        isSearchFallback: true,
      },
      {
        id: `fb:disc:${encodeURIComponent(q3)}`,
        slot: 'discovery',
        title: label ? `${label} (${decade})` : `${decade} ${style}`,
        artist: isJa ? 'レーベル・年代の発見' : 'Label & Era Discovery',
        year: year > 1900 ? year : null,
        thumbUrl: null,
        reason: isJa
          ? `同時代（${decade}）${label ? `・レーベル「${label}」` : ''}の隠れ名盤を探索`
          : `Dig hidden gems from ${decade}${label ? ` on ${label}` : ''}`,
        url: `https://www.discogs.com/search/?q=${encodeURIComponent(q3)}&type=master`,
        isSearchFallback: true,
      },
    ],
  };
}

export async function getMobileRecommendations(opts: {
  releases: StoredRelease[];
  anchorNode: MobNode | null;
  token: string;
  isDemo: boolean;
}): Promise<MobileRecResult> {
  const isJa = typeof navigator !== 'undefined' && (navigator.language || '').toLowerCase().startsWith('ja');
  const { releases, anchorNode, token, isDemo } = opts;
  const anchorRelease = findAnchorRelease(anchorNode, releases);

  if (isDemo || !token.trim() || releases.length === 0) {
    return pickLocalFallback(releases, anchorRelease, anchorNode, isJa);
  }

  const ownedReleases = new Set(releases.map((r) => r.releaseId));
  const ownedMasters = new Set(releases.filter((r) => r.masterId).map((r) => r.masterId!));
  const pickedIds = new Set<string>();

  const isOwned = (res: SearchResult) => {
    if (res.type === 'master' && ownedMasters.has(res.id)) return true;
    if (res.master_id && ownedMasters.has(res.master_id)) return true;
    if (ownedReleases.has(res.id)) return true;
    return false;
  };

  const toItem = (
    res: SearchResult,
    slot: MobileRecItem['slot'],
    reason: string
  ): MobileRecItem => {
    const sp = splitTitle(res.title);
    const idKey = `${res.type ?? 'r'}:${res.id}`;
    pickedIds.add(idKey);
    const isMaster = res.type === 'master';
    return {
      id: idKey,
      slot,
      title: sp.title || res.title,
      artist: sp.artist,
      year: res.year ? Number.parseInt(res.year, 10) || null : null,
      thumbUrl: res.cover_image || res.thumb || null,
      reason,
      url: isMaster ? `https://www.discogs.com/master/${res.id}` : `https://www.discogs.com/release/${res.id}`,
    };
  };

  const pickBest = (list: SearchResult[], sortByWantRatio: boolean): SearchResult | null => {
    const candidates = list.filter((r) => r.id && !isOwned(r) && !pickedIds.has(`${r.type ?? 'r'}:${r.id}`));
    if (candidates.length === 0) return null;
    if (sortByWantRatio) {
      candidates.sort((a, b) => {
        const ra = (a.community?.want ?? 0) / ((a.community?.have ?? 0) + 5);
        const rb = (b.community?.want ?? 0) / ((b.community?.have ?? 0) + 5);
        return rb - ra;
      });
    }
    return candidates[Math.floor(Math.random() * Math.min(4, candidates.length))] ?? candidates[0];
  };

  const primaryArtist =
    anchorRelease?.credits.find((c) => c.category === 'primary_artist' && !isVariousArtist(c.discogsId, c.name))?.name ??
    (anchorNode?.type === 'person' ? anchorNode.label : '');
  const producer =
    anchorRelease?.credits.find((c) => c.category === 'core_production' && !isVariousArtist(c.discogsId, c.name))?.name ??
    '';
  const label =
    anchorRelease?.credits.find((c) => c.entityType === 'label')?.name ??
    (anchorNode?.type === 'label' ? anchorNode.label : '');
  const style = anchorRelease?.styles?.[0] ?? anchorRelease?.genres?.[0] ?? (anchorNode?.type === 'style' ? anchorNode.label : '');
  const year = anchorRelease?.originalYear ?? anchorRelease?.releaseYear ?? anchorNode?.year ?? null;
  const decadeStr = year ? `${Math.floor(year / 10) * 10}s` : '';

  const items: MobileRecItem[] = [];

  try {
    // 1. 王道ドンピシャ（同一アーティスト or スタイル×年代）
    const p1 = primaryArtist
      ? `/database/search?artist=${encodeURIComponent(primaryArtist)}&type=master&format=Vinyl&per_page=15`
      : style
        ? `/database/search?style=${encodeURIComponent(style)}&type=master&format=Vinyl&per_page=15`
        : `/database/search?q=${encodeURIComponent(anchorNode?.label ?? 'Soul')}&type=master&per_page=15`;
    const r1 = await discogsGet<SearchResponse>(p1, token);
    const best1 = pickBest(r1.results ?? [], false);
    if (best1) {
      items.push(
        toItem(
          best1,
          'classic',
          isJa
            ? `「${primaryArtist || style || anchorNode?.label}」直結の未所持マスト盤`
            : `Essential unowned pick linked to ${primaryArtist || style || anchorNode?.label}`
        )
      );
    }

    // 2. プロデューサー繋がり（credit= は人物名文字列を指定）
    if (producer) {
      const r2 = await discogsGet<SearchResponse>(
        `/database/search?credit=${encodeURIComponent(producer)}&type=release&format=Vinyl&per_page=15`,
        token
      );
      const best2 = pickBest(r2.results ?? [], true);
      if (best2) {
        items.push(
          toItem(
            best2,
            'producer_link',
            isJa ? `プロデューサー「${producer}」繋がりの別作品` : `Connected via producer ${producer}`
          )
        );
      }
    }

    // 3. レーベル・年代の発見（want/have 比率高め）
    const qParts: string[] = [];
    if (label) qParts.push(`label=${encodeURIComponent(label)}`);
    if (style) qParts.push(`style=${encodeURIComponent(style)}`);
    if (year && year > 1950) qParts.push(`year=${year}`);
    const p3 =
      qParts.length > 0
        ? `/database/search?${qParts.slice(0, 2).join('&')}&type=master&per_page=18`
        : `/database/search?q=${encodeURIComponent(decadeStr || 'Jazz')}&type=master&per_page=15`;
    const r3 = await discogsGet<SearchResponse>(p3, token);
    const best3 = pickBest(r3.results ?? [], true);
    if (best3) {
      items.push(
        toItem(
          best3,
          'discovery',
          isJa
            ? `${label ? `レーベル「${label}」` : ''}${style ? ` × ${style}` : ''} の高 Want 盤`
            : `High-want discovery${label ? ` on ${label}` : ''}${style ? ` · ${style}` : ''}`
        )
      );
    }
  } catch {
    // レート制限やオフライン時は検索リンク案へフォールバック
  }

  if (items.length === 0) {
    return pickLocalFallback(releases, anchorRelease, anchorNode, isJa);
  }

  // 3枚に満たない分をフォールバックで補完
  if (items.length < 3) {
    const fb = pickLocalFallback(releases, anchorRelease, anchorNode, isJa);
    for (const f of fb.items) {
      if (items.length >= 3) break;
      if (!items.some((x) => x.slot === f.slot)) items.push(f);
    }
  }

  return {
    basisLabel: anchorNode?.label ?? (isJa ? '全体コレクション' : 'All Collection'),
    items: items.slice(0, 3),
    isOfflineOrDemo: false,
  };
}

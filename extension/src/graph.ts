import { isVariousArtist } from '@discogs-graph/shared';
import type { StoredRelease } from './storage';

export type ExtNodeType = 'work' | 'person' | 'label' | 'decade' | 'style';

export interface ExtNode {
  id: string;
  label: string;
  type: ExtNodeType;
  discogsId?: number;
  weight: number;
  personKind?: 'artist' | 'producer' | 'both' | 'other';
  year?: number | null;
  thumbUrl?: string | null;
  coverUrl?: string | null;
  isHub: boolean;
}

export interface ExtEdge {
  source: string;
  target: string;
  category: 'primary_artist' | 'core_production' | 'other_credit' | 'label' | 'year' | 'style';
}

export interface ExtGraph {
  nodes: ExtNode[];
  edges: ExtEdge[];
  totalReleases: number;
  peakEra: string | null;
  topProducers: Array<{ id: string; label: string; count: number }>;
  topArtists: Array<{ id: string; label: string; count: number }>;
}

export function buildExtGraph(
  releases: StoredRelease[],
  opts: { includeVarious?: boolean; includeOtherCredits?: boolean; axes?: ExtNodeType[] } = {}
): ExtGraph {
  const axes = new Set<ExtNodeType>(opts.axes ?? ['work', 'person', 'label', 'decade', 'style']);
  const nodeMap = new Map<string, ExtNode>();
  const edgeMap = new Map<string, ExtEdge>();
  const weightSets = new Map<string, Set<string>>();
  const personFlags = new Map<string, { artist: boolean; producer: boolean; other: boolean }>();
  const eraCounts = new Map<string, number>();

  const bump = (id: string, workKey: string) => {
    let set = weightSets.get(id);
    if (!set) {
      set = new Set();
      weightSets.set(id, set);
    }
    set.add(workKey);
  };

  for (const r of releases) {
    const workId = r.masterId ? `work:m:${r.masterId}` : `work:r:${r.releaseId}`;
    const year = r.originalYear ?? r.releaseYear;
    if (axes.has('work') && !nodeMap.has(workId)) {
      nodeMap.set(workId, {
        id: workId,
        label: r.title,
        type: 'work',
        discogsId: r.masterId ?? r.releaseId,
        weight: 1,
        year,
        thumbUrl: r.thumbUrl,
        coverUrl: r.coverUrl,
        isHub: false,
      });
    }

    for (const c of r.credits) {
      if (c.entityType === 'person') {
        if (!axes.has('person')) continue;
        if (c.category === 'other_credit' && !opts.includeOtherCredits) continue;
        if (!opts.includeVarious && isVariousArtist(c.discogsId, c.name)) continue;

        const id = `person:${c.discogsId}`;
        if (!nodeMap.has(id)) {
          nodeMap.set(id, { id, label: c.name, type: 'person', discogsId: c.discogsId, weight: 0, isHub: false });
        }
        let fl = personFlags.get(id);
        if (!fl) {
          fl = { artist: false, producer: false, other: false };
          personFlags.set(id, fl);
        }
        if (c.category === 'primary_artist') fl.artist = true;
        else if (c.category === 'core_production') fl.producer = true;
        else fl.other = true;

        bump(id, workId);
        if (axes.has('work')) {
          const ek = `${workId}|${id}|${c.category}`;
          if (!edgeMap.has(ek)) edgeMap.set(ek, { source: workId, target: id, category: c.category });
        }
      } else if (c.entityType === 'label' && axes.has('label')) {
        const id = `label:${c.discogsId}`;
        if (!nodeMap.has(id)) {
          nodeMap.set(id, { id, label: c.name, type: 'label', discogsId: c.discogsId, weight: 0, isHub: false });
        }
        bump(id, workId);
        if (axes.has('work')) {
          const ek = `${workId}|${id}|label`;
          if (!edgeMap.has(ek)) edgeMap.set(ek, { source: workId, target: id, category: 'label' });
        }
      }
    }

    if (year) {
      const decade = `${Math.floor(year / 10) * 10}s`;
      eraCounts.set(decade, (eraCounts.get(decade) ?? 0) + 1);
      if (axes.has('decade')) {
        const id = `decade:${decade}`;
        if (!nodeMap.has(id)) {
          nodeMap.set(id, { id, label: decade, type: 'decade', year, weight: 0, isHub: true });
        }
        bump(id, workId);
        if (axes.has('work')) {
          const ek = `${workId}|${id}|year`;
          if (!edgeMap.has(ek)) edgeMap.set(ek, { source: workId, target: id, category: 'year' });
        }
      }
    }

    if (axes.has('style')) {
      for (const s of r.styles.length > 0 ? r.styles : r.genres) {
        const id = `style:${s}`;
        if (!nodeMap.has(id)) {
          nodeMap.set(id, { id, label: s, type: 'style', weight: 0, isHub: false });
        }
        bump(id, workId);
        if (axes.has('work')) {
          const ek = `${workId}|${id}|style`;
          if (!edgeMap.has(ek)) edgeMap.set(ek, { source: workId, target: id, category: 'style' });
        }
      }
    }
  }

  const topProducers: Array<{ id: string; label: string; count: number }> = [];
  const topArtists: Array<{ id: string; label: string; count: number }> = [];

  for (const n of nodeMap.values()) {
    if (n.type !== 'work') {
      n.weight = weightSets.get(n.id)?.size ?? 0;
      n.isHub = n.type === 'decade' ? n.weight >= 1 : n.weight >= 2;
    }
    if (n.type === 'person') {
      const fl = personFlags.get(n.id);
      if (fl?.artist && fl?.producer) n.personKind = 'both';
      else if (fl?.producer) n.personKind = 'producer';
      else if (fl?.artist) n.personKind = 'artist';
      else n.personKind = 'other';

      if (fl?.producer) topProducers.push({ id: n.id, label: n.label, count: n.weight });
      if (fl?.artist) topArtists.push({ id: n.id, label: n.label, count: n.weight });
    }
  }

  const peakEra = [...eraCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  topProducers.sort((a, b) => b.count - a.count);
  topArtists.sort((a, b) => b.count - a.count);

  return {
    nodes: [...nodeMap.values()],
    edges: [...edgeMap.values()],
    totalReleases: releases.length,
    peakEra,
    topProducers: topProducers.slice(0, 8),
    topArtists: topArtists.slice(0, 8),
  };
}

export interface DiscogsTabMatch {
  kind: 'release' | 'master' | 'artist' | 'label' | 'other';
  id: number | null;
  title: string;
  url: string;
  ownedMatches: StoredRelease[];
  matchedHubs: Array<{ id: string; label: string; count: number; kind: string }>;
}

/** 現在開いている Discogs タブ URL から自分のコレクションとの繋がりを照合 */
export function matchActiveDiscogsTab(
  url: string,
  tabTitle: string,
  releases: StoredRelease[],
  graph: ExtGraph
): DiscogsTabMatch {
  const cleanTitle = tabTitle.replace(/\s*\|\s*Discogs\s*$/i, '').trim();
  const relMatch = url.match(/discogs\.com\/(?:[a-z]{2}\/)?release\/(\d+)/i);
  const masMatch = url.match(/discogs\.com\/(?:[a-z]{2}\/)?master\/(\d+)/i);
  const artMatch = url.match(/discogs\.com\/(?:[a-z]{2}\/)?artist\/(\d+)/i);
  const lblMatch = url.match(/discogs\.com\/(?:[a-z]{2}\/)?label\/(\d+)/i);

  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const hubs: DiscogsTabMatch['matchedHubs'] = [];
  let ownedMatches: StoredRelease[] = [];

  if (relMatch) {
    const id = Number(relMatch[1]);
    ownedMatches = releases.filter((r) => r.releaseId === id);
    if (ownedMatches.length === 0) {
      // タイトル部分一致で関連ヒントを出す
      const tLow = cleanTitle.toLowerCase();
      ownedMatches = releases.filter((r) => r.credits.some((c) => tLow.includes(c.name.toLowerCase()))).slice(0, 5);
    }
    for (const r of ownedMatches) {
      for (const c of r.credits) {
        const nid = c.entityType === 'label' ? `label:${c.discogsId}` : `person:${c.discogsId}`;
        const n = nodeById.get(nid);
        if (n && !hubs.some((h) => h.id === n.id)) {
          hubs.push({ id: n.id, label: n.label, count: n.weight, kind: c.category === 'core_production' ? 'Producer' : c.entityType === 'label' ? 'Label' : 'Artist' });
        }
      }
    }
    return { kind: 'release', id, title: cleanTitle, url, ownedMatches, matchedHubs: hubs.sort((a, b) => b.count - a.count).slice(0, 6) };
  }

  if (masMatch) {
    const id = Number(masMatch[1]);
    ownedMatches = releases.filter((r) => r.masterId === id);
    return { kind: 'master', id, title: cleanTitle, url, ownedMatches, matchedHubs: hubs };
  }

  if (artMatch) {
    const id = Number(artMatch[1]);
    const n = nodeById.get(`person:${id}`);
    if (n) {
      hubs.push({ id: n.id, label: n.label, count: n.weight, kind: n.personKind === 'producer' ? 'Producer' : n.personKind === 'both' ? 'Artist & Producer' : 'Artist' });
    }
    ownedMatches = releases.filter((r) => r.credits.some((c) => c.entityType === 'person' && c.discogsId === id));
    return { kind: 'artist', id, title: cleanTitle, url, ownedMatches, matchedHubs: hubs };
  }

  if (lblMatch) {
    const id = Number(lblMatch[1]);
    const n = nodeById.get(`label:${id}`);
    if (n) hubs.push({ id: n.id, label: n.label, count: n.weight, kind: 'Label' });
    ownedMatches = releases.filter((r) => r.credits.some((c) => c.entityType === 'label' && c.discogsId === id));
    return { kind: 'label', id, title: cleanTitle, url, ownedMatches, matchedHubs: hubs };
  }

  return { kind: 'other', id: null, title: cleanTitle || 'Discogs 以外のタブ', url, ownedMatches: [], matchedHubs: [] };
}

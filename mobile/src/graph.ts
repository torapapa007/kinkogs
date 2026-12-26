import { isVariousArtist } from '@discogs-graph/shared';
import type { StoredRelease } from './storage';

export type MobNodeType = 'work' | 'person' | 'label' | 'decade' | 'style';

export interface MobNode {
  id: string;
  label: string;
  type: MobNodeType;
  discogsId?: number;
  weight: number;
  personKind?: 'artist' | 'producer' | 'both' | 'other';
  year?: number | null;
  releaseYear?: number | null;
  thumbUrl?: string | null;
  coverUrl?: string | null;
  isHub: boolean;
}

export interface MobEdge {
  source: string;
  target: string;
  category: 'primary_artist' | 'core_production' | 'other_credit' | 'label' | 'year' | 'style';
  roleRaw?: string;
}

export interface MobGraph {
  nodes: MobNode[];
  edges: MobEdge[];
  totalReleases: number;
  peakEra: string | null;
  topProducers: Array<{ id: string; label: string; count: number }>;
  topArtists: Array<{ id: string; label: string; count: number }>;
}

export function buildMobileGraph(
  releases: StoredRelease[],
  opts: { includeVarious?: boolean; includeOtherCredits?: boolean; axes?: MobNodeType[] } = {}
): MobGraph {
  const axes = new Set<MobNodeType>(opts.axes ?? ['work', 'person', 'label', 'decade', 'style']);
  const nodeMap = new Map<string, MobNode>();
  const edgeMap = new Map<string, MobEdge>();
  const weightSets = new Map<string, Set<string>>();
  const personFlags = new Map<string, { artist: boolean; producer: boolean; other: boolean }>();
  const eraCounts = new Map<string, number>();

  const bump = (id: string, workKey: string) => {
    let set = weightSets.get(id);
    if (!set) { set = new Set(); weightSets.set(id, set); }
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
        releaseYear: r.releaseYear,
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
        if (!fl) { fl = { artist: false, producer: false, other: false }; personFlags.set(id, fl); }
        if (c.category === 'primary_artist') fl.artist = true;
        else if (c.category === 'core_production') fl.producer = true;
        else fl.other = true;

        bump(id, workId);
        if (axes.has('work')) {
          const ek = `${workId}|${id}|${c.category}`;
          if (!edgeMap.has(ek)) edgeMap.set(ek, { source: workId, target: id, category: c.category, roleRaw: c.roleRaw });
        }
      } else if (c.entityType === 'label' && axes.has('label')) {
        const id = `label:${c.discogsId}`;
        if (!nodeMap.has(id)) {
          nodeMap.set(id, { id, label: c.name, type: 'label', discogsId: c.discogsId, weight: 0, isHub: false });
        }
        bump(id, workId);
        if (axes.has('work')) {
          const ek = `${workId}|${id}|label`;
          if (!edgeMap.has(ek)) edgeMap.set(ek, { source: workId, target: id, category: 'label', roleRaw: 'Label' });
        }
      }
    }

    if (year) {
      const decade = `${Math.floor(year / 10) * 10}s`;
      eraCounts.set(decade, (eraCounts.get(decade) ?? 0) + 1);
      if (axes.has('decade')) {
        const id = `decade:${decade}`;
        if (!nodeMap.has(id)) nodeMap.set(id, { id, label: decade, type: 'decade', year, weight: 0, isHub: true });
        bump(id, workId);
        if (axes.has('work')) {
          const ek = `${workId}|${id}|year`;
          if (!edgeMap.has(ek)) edgeMap.set(ek, { source: workId, target: id, category: 'year', roleRaw: decade });
        }
      }
    }

    if (axes.has('style')) {
      for (const s of r.styles.length > 0 ? r.styles : r.genres) {
        const id = `style:${s}`;
        if (!nodeMap.has(id)) nodeMap.set(id, { id, label: s, type: 'style', weight: 0, isHub: false });
        bump(id, workId);
        if (axes.has('work')) {
          const ek = `${workId}|${id}|style`;
          if (!edgeMap.has(ek)) edgeMap.set(ek, { source: workId, target: id, category: 'style', roleRaw: s });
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

  topProducers.sort((a, b) => b.count - a.count);
  topArtists.sort((a, b) => b.count - a.count);

  return {
    nodes: [...nodeMap.values()],
    edges: [...edgeMap.values()],
    totalReleases: releases.length,
    peakEra: [...eraCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    topProducers: topProducers.slice(0, 8),
    topArtists: topArtists.slice(0, 8),
  };
}

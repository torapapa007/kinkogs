import {
  isVariousArtist,
  type GraphEdgeDTO,
  type GraphNodeDTO,
  type GraphQueryParams,
  type GraphResponse,
  type ReleaseDetailDTO,
  type YearBin,
} from '@discogs-graph/shared';
import type { AppDatabase } from './db.js';

export function formatYearBucket(year: number, bin: YearBin): string {
  if (bin === 'decade') {
    const start = Math.floor(year / 10) * 10;
    return `${start}s`;
  }
  if (bin === '5y') {
    const start = Math.floor(year / 5) * 5;
    return `${start}-${String((start + 4) % 100).padStart(2, '0')}`;
  }
  return String(year);
}

interface ReleaseRow {
  instance_id: number;
  release_id: number;
  master_id: number | null;
  title: string;
  release_year: number | null;
  original_year: number | null;
  date_added: string | null;
  thumb_url: string | null;
  cover_url: string | null;
  formats_json: string;
  genres_json: string;
  styles_json: string;
  detail_synced_at: string | null;
}

interface CreditRow {
  release_id: number;
  entity_key: string;
  discogs_id: number;
  entity_type: 'person' | 'label';
  name: string;
  category: 'primary_artist' | 'core_production' | 'other_credit' | 'label';
  role_raw: string;
  tracks: string | null;
  catno: string | null;
}

function safeJsonArray(raw: string): string[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function resolveYear(row: ReleaseRow): { year: number | null; source: 'master' | 'release' | 'unknown' } {
  if (row.original_year && row.original_year > 0) {
    return { year: row.original_year, source: 'master' };
  }
  if (row.release_year && row.release_year > 0) {
    return { year: row.release_year, source: 'release' };
  }
  return { year: null, source: 'unknown' };
}

export function buildGraph(db: AppDatabase, params: GraphQueryParams): GraphResponse {
  const axesSet = new Set(params.axes);
  const allReleases = db
    .prepare(
      `SELECT instance_id, release_id, master_id, title, release_year, original_year,
              date_added, thumb_url, cover_url, formats_json, genres_json, styles_json, detail_synced_at
         FROM releases
        WHERE detail_synced_at IS NOT NULL
        ORDER BY instance_id ASC`
    )
    .all() as unknown as ReleaseRow[];

  const syncedReleases = allReleases.length;

  // Wantlist 照合用
  const wantRows = db
    .prepare('SELECT release_id, master_id FROM wantlist')
    .all() as Array<{ release_id: number; master_id: number | null }>;
  const wantReleaseIds = new Set(wantRows.map((w) => w.release_id));
  const wantMasterIds = new Set(wantRows.map((w) => w.master_id).filter((x): x is number => x !== null));

  // 全クレジット一括取得（SQLite の高速読み込み）
  const creditRows = db
    .prepare(
      `SELECT rc.release_id, rc.entity_key, e.discogs_id, e.entity_type, e.name,
              rc.category, rc.role_raw, rc.tracks, rc.catno
         FROM release_credits rc
         JOIN entities e ON e.entity_key = rc.entity_key`
    )
    .all() as unknown as CreditRow[];

  const creditsByRelease = new Map<number, CreditRow[]>();
  for (const c of creditRows) {
    const arr = creditsByRelease.get(c.release_id);
    if (arr) arr.push(c);
    else creditsByRelease.set(c.release_id, [c]);
  }

  // unit=master のとき同一 master_id を 1 work ノードに統合
  interface WorkGroup {
    workId: string;
    representative: ReleaseRow;
    releaseIds: Set<number>;
    instanceCount: number;
    year: number | null;
    yearSource: 'master' | 'release' | 'unknown';
    styles: Set<string>;
    genres: Set<string>;
  }

  const workGroups = new Map<string, WorkGroup>();
  let minYear: number | null = null;
  let maxYear: number | null = null;
  const distinctMasters = new Set<number>();

  for (const r of allReleases) {
    if (r.master_id) distinctMasters.add(r.master_id);
    const { year, source } = resolveYear(r);
    if (year !== null) {
      if (minYear === null || year < minYear) minYear = year;
      if (maxYear === null || year > maxYear) maxYear = year;
    }

    // 年代スライダーフィルタ
    if (params.yearMin !== undefined && (year === null || year < params.yearMin)) continue;
    if (params.yearMax !== undefined && (year === null || year > params.yearMax)) continue;

    const workId =
      params.unit === 'master' && r.master_id
        ? `work:m:${r.master_id}`
        : `work:r:${r.release_id}`;

    const existing = workGroups.get(workId);
    if (existing) {
      existing.instanceCount++;
      existing.releaseIds.add(r.release_id);
      if (existing.year === null && year !== null) {
        existing.year = year;
        existing.yearSource = source;
      }
      if (!existing.representative.thumb_url && r.thumb_url) {
        existing.representative = r;
      }
      for (const s of safeJsonArray(r.styles_json)) existing.styles.add(s);
      for (const g of safeJsonArray(r.genres_json)) existing.genres.add(g);
    } else {
      workGroups.set(workId, {
        workId,
        representative: r,
        releaseIds: new Set([r.release_id]),
        instanceCount: 1,
        year,
        yearSource: source,
        styles: new Set(safeJsonArray(r.styles_json)),
        genres: new Set(safeJsonArray(r.genres_json)),
      });
    }
  }

  const nodeMap = new Map<string, GraphNodeDTO>();
  const edgeMap = new Map<string, GraphEdgeDTO>();
  const personRoleFlags = new Map<string, { artist: boolean; producer: boolean; other: boolean }>();
  const hubWeightCounter = new Map<string, Set<string>>();
  const yearDistMap = new Map<string, number>();

  const bumpWeight = (nodeId: string, workKey: string, count: number) => {
    let set = hubWeightCounter.get(nodeId);
    if (!set) {
      set = new Set();
      hubWeightCounter.set(nodeId, set);
    }
    // unit=release のときは複数インスタンスの重みをそのまま加算できるようユニーク識別子を入れる
    if (params.unit === 'release') {
      for (let i = 0; i < count; i++) set.add(`${workKey}#${i}`);
    } else {
      set.add(workKey);
    }
  };

  const ensureNode = (dto: GraphNodeDTO) => {
    if (!nodeMap.has(dto.id)) {
      nodeMap.set(dto.id, dto);
    }
  };

  const addEdge = (
    source: string,
    target: string,
    category: GraphEdgeDTO['category'],
    roleRaw?: string
  ) => {
    const id = `${source}|${target}|${category}`;
    const existing = edgeMap.get(id);
    if (existing) {
      if (roleRaw && existing.roles && !existing.roles.includes(roleRaw)) {
        existing.roles.push(roleRaw);
      }
      return;
    }
    edgeMap.set(id, {
      id,
      source,
      target,
      category,
      roles: roleRaw ? [roleRaw] : undefined,
    });
  };

  for (const wg of workGroups.values()) {
    const rep = wg.representative;
    const workWeight = params.unit === 'release' ? wg.instanceCount : 1;

    // 作品に紐づくクレジット統合
    const mergedCredits: CreditRow[] = [];
    for (const rid of wg.releaseIds) {
      const list = creditsByRelease.get(rid);
      if (list) mergedCredits.push(...list);
    }

    const artistNames: string[] = [];
    for (const c of mergedCredits) {
      if (c.category === 'primary_artist') {
        if (!params.includeVarious && isVariousArtist(c.discogs_id, c.name)) continue;
        if (!artistNames.includes(c.name)) artistNames.push(c.name);
      }
    }

    const inWantlist =
      wantReleaseIds.has(rep.release_id) ||
      (rep.master_id !== null && wantMasterIds.has(rep.master_id));

    if (axesSet.has('work')) {
      ensureNode({
        id: wg.workId,
        label: rep.title,
        type: 'work',
        discogsId: rep.master_id ?? rep.release_id,
        weight: workWeight,
        ownedCount: wg.instanceCount,
        year: wg.year,
        yearSource: wg.yearSource,
        releaseYear: rep.release_year,
        releaseId: rep.release_id,
        masterId: rep.master_id,
        thumbUrl: rep.thumb_url,
        coverUrl: rep.cover_url,
        inWantlist,
        isHub: wg.instanceCount >= 2,
        subtitle: artistNames.slice(0, 2).join(', ') || (wg.year ? String(wg.year) : undefined),
      });
    }

    // 1. 人物ノード（アーティスト・プロデューサー統合）
    if (axesSet.has('person')) {
      for (const c of mergedCredits) {
        if (c.entity_type !== 'person') continue;
        if (c.category === 'other_credit' && !params.includeOtherCredits) continue;
        if (!params.includeVarious && isVariousArtist(c.discogs_id, c.name)) continue;

        ensureNode({
          id: c.entity_key,
          label: c.name,
          type: 'person',
          discogsId: c.discogs_id,
          weight: 0,
          isHub: false,
        });

        let flags = personRoleFlags.get(c.entity_key);
        if (!flags) {
          flags = { artist: false, producer: false, other: false };
          personRoleFlags.set(c.entity_key, flags);
        }
        if (c.category === 'primary_artist') flags.artist = true;
        else if (c.category === 'core_production') flags.producer = true;
        else flags.other = true;

        bumpWeight(c.entity_key, wg.workId, workWeight);
        if (axesSet.has('work')) {
          addEdge(wg.workId, c.entity_key, c.category, c.role_raw);
        }
      }
    }

    // 2. レーベルノード
    if (axesSet.has('label')) {
      for (const c of mergedCredits) {
        if (c.entity_type !== 'label') continue;
        ensureNode({
          id: c.entity_key,
          label: c.name,
          type: 'label',
          discogsId: c.discogs_id,
          weight: 0,
          isHub: false,
        });
        bumpWeight(c.entity_key, wg.workId, workWeight);
        if (axesSet.has('work')) {
          addEdge(wg.workId, c.entity_key, 'label', 'Label');
        }
      }
    }

    // 3. 年代ノード
    if (wg.year !== null) {
      const bucket = formatYearBucket(wg.year, params.yearBin);
      yearDistMap.set(bucket, (yearDistMap.get(bucket) ?? 0) + workWeight);
      if (axesSet.has('decade')) {
        const decadeId = `decade:${bucket}`;
        ensureNode({
          id: decadeId,
          label: bucket,
          type: 'decade',
          weight: 0,
          year: wg.year,
          isHub: true,
        });
        bumpWeight(decadeId, wg.workId, workWeight);
        if (axesSet.has('work')) {
          addEdge(wg.workId, decadeId, 'year', bucket);
        }
      }
    }

    // 4. スタイル / ジャンルノード（スタイルがあれば優先、なければジャンル）
    const styleLabels = wg.styles.size > 0 ? [...wg.styles] : [...wg.genres];
    if (axesSet.has('style')) {
      for (const s of styleLabels) {
        const styleId = `style:${s}`;
        ensureNode({
          id: styleId,
          label: s,
          type: 'style',
          weight: 0,
          isHub: false,
        });
        bumpWeight(styleId, wg.workId, workWeight);
        if (axesSet.has('work')) {
          addEdge(wg.workId, styleId, 'style', s);
        }
      }
    }

    // work 軸がオフのときはハブ同士の共起エッジで繋ぐ
    if (!axesSet.has('work')) {
      const hubIds: string[] = [];
      for (const c of mergedCredits) {
        if (c.category === 'other_credit' && !params.includeOtherCredits) continue;
        if (!params.includeVarious && c.entity_type === 'person' && isVariousArtist(c.discogs_id, c.name)) continue;
        if (c.entity_type === 'person' && axesSet.has('person')) hubIds.push(c.entity_key);
        if (c.entity_type === 'label' && axesSet.has('label')) hubIds.push(c.entity_key);
      }
      if (wg.year !== null && axesSet.has('decade')) {
        hubIds.push(`decade:${formatYearBucket(wg.year, params.yearBin)}`);
      }
      if (axesSet.has('style')) {
        for (const s of styleLabels) hubIds.push(`style:${s}`);
      }
      const uniqueHubs = [...new Set(hubIds)].slice(0, 12);
      for (let i = 0; i < uniqueHubs.length; i++) {
        for (let j = i + 1; j < uniqueHubs.length; j++) {
          const [a, b] = uniqueHubs[i] < uniqueHubs[j]
            ? [uniqueHubs[i], uniqueHubs[j]]
            : [uniqueHubs[j], uniqueHubs[i]];
          addEdge(a, b, 'primary_artist');
        }
      }
    }
  }

  // ノードの weight・personKind・isHub 確定
  const nodes: GraphNodeDTO[] = [];
  const artistsList: Array<{ id: string; label: string; count: number }> = [];
  const producersList: Array<{ id: string; label: string; count: number }> = [];
  const labelsList: Array<{ id: string; label: string; count: number }> = [];
  const stylesList: Array<{ id: string; label: string; count: number }> = [];

  for (const node of nodeMap.values()) {
    if (node.type !== 'work') {
      const w = hubWeightCounter.get(node.id)?.size ?? 0;
      node.weight = w;
      node.isHub = node.type === 'decade' ? w >= 1 : w >= 2;
    }

    if (node.type === 'person') {
      const flags = personRoleFlags.get(node.id);
      if (flags?.artist && flags?.producer) {
        node.personKind = 'both';
        node.subtitle = 'Artist & Producer';
      } else if (flags?.producer) {
        node.personKind = 'producer';
        node.subtitle = 'Producer / Core Production';
      } else if (flags?.artist) {
        node.personKind = 'artist';
        node.subtitle = 'Artist';
      } else {
        node.personKind = 'other';
        node.subtitle = 'Credit';
      }
      if (flags?.artist) artistsList.push({ id: node.id, label: node.label, count: node.weight });
      if (flags?.producer) producersList.push({ id: node.id, label: node.label, count: node.weight });
    } else if (node.type === 'label') {
      labelsList.push({ id: node.id, label: node.label, count: node.weight });
    } else if (node.type === 'style') {
      stylesList.push({ id: node.id, label: node.label, count: node.weight });
    }

    nodes.push(node);
  }

  const byCountDesc = (a: { count: number }, b: { count: number }) => b.count - a.count;
  const yearDistribution = [...yearDistMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([bucket, count]) => ({ bucket, count }));

  return {
    nodes,
    edges: [...edgeMap.values()],
    stats: {
      totalReleases: allReleases.length,
      totalMasters: distinctMasters.size,
      totalPersons: nodes.filter((n) => n.type === 'person').length,
      totalLabels: nodes.filter((n) => n.type === 'label').length,
      minYear,
      maxYear,
      yearDistribution,
      topArtists: artistsList.sort(byCountDesc).slice(0, 12),
      topProducers: producersList.sort(byCountDesc).slice(0, 12),
      topLabels: labelsList.sort(byCountDesc).slice(0, 12),
      topStyles: stylesList.sort(byCountDesc).slice(0, 12),
      isPreview: Boolean(params.preview),
      syncedReleases,
    },
    params,
  };
}

export function getWorkDetail(db: AppDatabase, workId: string): ReleaseDetailDTO | null {
  let rows: ReleaseRow[] = [];
  if (workId.startsWith('work:m:')) {
    const masterId = Number(workId.slice('work:m:'.length));
    rows = db
      .prepare('SELECT * FROM releases WHERE master_id = ? ORDER BY date_added DESC')
      .all(masterId) as unknown as ReleaseRow[];
  } else if (workId.startsWith('work:r:')) {
    const releaseId = Number(workId.slice('work:r:'.length));
    rows = db
      .prepare('SELECT * FROM releases WHERE release_id = ? ORDER BY date_added DESC')
      .all(releaseId) as unknown as ReleaseRow[];
  }
  if (rows.length === 0) return null;

  const rep = rows.find((r) => r.thumb_url) ?? rows[0];
  const { year, source } = resolveYear(rep);

  const creditRows = db
    .prepare(
      `SELECT rc.entity_key, e.discogs_id, e.entity_type, e.name, rc.category, rc.role_raw, rc.tracks, rc.catno
         FROM release_credits rc
         JOIN entities e ON e.entity_key = rc.entity_key
        WHERE rc.release_id = ?`
    )
    .all(rep.release_id) as unknown as Array<Omit<CreditRow, 'release_id'>>;

  const wantRow = db
    .prepare('SELECT 1 FROM wantlist WHERE release_id = ? OR (master_id IS NOT NULL AND master_id = ?) LIMIT 1')
    .get(rep.release_id, rep.master_id ?? -1);

  return {
    workId,
    title: rep.title,
    releaseId: rep.release_id,
    masterId: rep.master_id,
    originalYear: year,
    yearSource: source,
    releaseYear: rep.release_year,
    ownedCount: rows.length,
    thumbUrl: rep.thumb_url,
    coverUrl: rep.cover_url,
    formats: safeJsonArray(rep.formats_json),
    genres: safeJsonArray(rep.genres_json),
    styles: safeJsonArray(rep.styles_json),
    labels: creditRows
      .filter((c) => c.entity_type === 'label')
      .map((c) => ({
        id: c.entity_key,
        discogsId: c.discogs_id,
        name: c.name,
        catno: c.catno ?? undefined,
      })),
    credits: creditRows
      .filter((c) => c.entity_type === 'person')
      .map((c) => ({
        personId: c.entity_key,
        discogsId: c.discogs_id,
        name: c.name,
        category: c.category as 'primary_artist' | 'core_production' | 'other_credit',
        roleRaw: c.role_raw,
        tracks: c.tracks ?? undefined,
      })),
    discogsUrl: rep.master_id
      ? `https://www.discogs.com/master/${rep.master_id}`
      : `https://www.discogs.com/release/${rep.release_id}`,
    inWantlist: Boolean(wantRow),
    dateAdded: rep.date_added,
  };
}

import {
  cleanDiscogsName,
  isCoreProductionRole,
  isVariousArtist,
  type RecommendationItemDTO,
  type RecommendationRequestDTO,
  type RecommendationResponseDTO,
} from '@discogs-graph/shared';
import { getSetting, type AppDatabase } from './db.js';
import { DiscogsClient, type DiscogsSearchResult } from './discogsClient.js';
import { formatYearBucket } from './graphBuilder.js';

interface RankedEntity {
  id: string;
  discogsId: number;
  name: string;
  count: number;
}

interface BasisProfile {
  basisLabel: string;
  unitLabel: string;
  topArtists: RankedEntity[];
  topProducers: RankedEntity[];
  topLabels: RankedEntity[];
  topStyles: Array<{ name: string; count: number }>;
  topDecadeStart: number | null;
  ownedMasterIds: Set<number>;
  ownedReleaseIds: Set<number>;
  ownedTitles: Set<string>;
  wantMasterIds: Set<number>;
  wantReleaseIds: Set<number>;
}

function normalizeTitle(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9faf]+/g, '');
}

function isVinylFormat(formats: string[] | undefined): boolean {
  if (!formats) return false;
  return formats.some((f) => /vinyl|lp|12"|7"|10"/i.test(f));
}

function splitArtistTitle(raw: string): { artist: string; title: string } {
  const idx = raw.indexOf(' - ');
  if (idx === -1) return { artist: 'Unknown Artist', title: raw };
  return { artist: raw.slice(0, idx).trim(), title: raw.slice(idx + 3).trim() };
}

function parseYear(raw: string | number | undefined): number | null {
  if (raw === undefined || raw === null) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 1900 && n < 2100 ? n : null;
}

/** 現在のスコープ（全体 / 選択ノード / 年代フィルタ）に応じた傾向プロファイルを作成 */
export function buildBasisProfile(
  db: AppDatabase,
  req: RecommendationRequestDTO
): BasisProfile {
  const unitLabel = req.unit === 'master' ? 'マスター基準（再発統合）' : 'リリース基準（個別プレス盤）';

  const allReleases = db
    .prepare(
      `SELECT instance_id, release_id, master_id, title, release_year, original_year, styles_json, genres_json
         FROM releases
        WHERE detail_synced_at IS NOT NULL`
    )
    .all() as Array<{
      instance_id: number;
      release_id: number;
      master_id: number | null;
      title: string;
      release_year: number | null;
      original_year: number | null;
      styles_json: string;
      genres_json: string;
    }>;

  const ownedMasterIds = new Set<number>();
  const ownedReleaseIds = new Set<number>();
  const ownedTitles = new Set<string>();
  for (const r of allReleases) {
    if (r.master_id) ownedMasterIds.add(r.master_id);
    ownedReleaseIds.add(r.release_id);
    ownedTitles.add(normalizeTitle(r.title));
  }

  const wants = db
    .prepare('SELECT release_id, master_id FROM wantlist')
    .all() as Array<{ release_id: number; master_id: number | null }>;
  const wantReleaseIds = new Set(wants.map((w) => w.release_id));
  const wantMasterIds = new Set(wants.map((w) => w.master_id).filter((x): x is number => x !== null));

  // スコープ対象リリースを抽出
  let scopedReleases = allReleases;
  let basisLabel = '全体コレクション基準';

  if (req.scope === 'filter' && (req.yearMin !== undefined || req.yearMax !== undefined)) {
    scopedReleases = allReleases.filter((r) => {
      const y = r.original_year ?? r.release_year;
      if (y === null) return false;
      if (req.yearMin !== undefined && y < req.yearMin) return false;
      if (req.yearMax !== undefined && y > req.yearMax) return false;
      return true;
    });
    const minLabel = req.yearMin ?? '';
    const maxLabel = req.yearMax ?? '';
    basisLabel = `絞り込み基準（${minLabel}–${maxLabel}）`;
  } else if (req.scope === 'node' && req.scopeNodeId) {
    const id = req.scopeNodeId;
    if (id.startsWith('work:m:')) {
      const masterId = Number(id.slice('work:m:'.length));
      scopedReleases = allReleases.filter((r) => r.master_id === masterId);
      const t = scopedReleases[0]?.title ?? `Master ${masterId}`;
      basisLabel = `選択レコード基準（《${t}》）`;
    } else if (id.startsWith('work:r:')) {
      const releaseId = Number(id.slice('work:r:'.length));
      scopedReleases = allReleases.filter((r) => r.release_id === releaseId);
      const t = scopedReleases[0]?.title ?? `Release ${releaseId}`;
      basisLabel = `選択レコード基準（《${t}》）`;
    } else if (id.startsWith('person:') || id.startsWith('label:')) {
      const ent = db
        .prepare('SELECT name FROM entities WHERE entity_key = ?')
        .get(id) as { name: string } | undefined;
      const relIds = new Set(
        (
          db
            .prepare('SELECT DISTINCT release_id FROM release_credits WHERE entity_key = ?')
            .all(id) as Array<{ release_id: number }>
        ).map((x) => x.release_id)
      );
      scopedReleases = allReleases.filter((r) => relIds.has(r.release_id));
      basisLabel = `選択ノード基準（${ent?.name ?? id}）`;
    } else if (id.startsWith('decade:')) {
      const bucket = id.slice('decade:'.length);
      scopedReleases = allReleases.filter((r) => {
        const y = r.original_year ?? r.release_year;
        if (!y) return false;
        return (
          formatYearBucket(y, 'decade') === bucket ||
          formatYearBucket(y, '5y') === bucket ||
          formatYearBucket(y, '1y') === bucket
        );
      });
      basisLabel = `選択年代基準（${bucket}）`;
    } else if (id.startsWith('style:')) {
      const styleName = id.slice('style:'.length);
      scopedReleases = allReleases.filter((r) => {
        const styles = JSON.parse(r.styles_json || '[]') as string[];
        const genres = JSON.parse(r.genres_json || '[]') as string[];
        return styles.includes(styleName) || genres.includes(styleName);
      });
      basisLabel = `選択スタイル基準（${styleName}）`;
    }
  }

  if (scopedReleases.length === 0) {
    scopedReleases = allReleases;
    basisLabel = '全体コレクション基準（選択範囲が0件のためフォールバック）';
  }

  const scopedRelIds = new Set(scopedReleases.map((r) => r.release_id));
  const artistMap = new Map<string, RankedEntity>();
  const producerMap = new Map<string, RankedEntity>();
  const labelMap = new Map<string, RankedEntity>();
  const styleMap = new Map<string, number>();
  const decadeMap = new Map<number, number>();

  // 集計用（master 単位時は同一 master_id で二重カウントしない）
  const releaseWeightKey = new Map<number, string>();
  for (const r of scopedReleases) {
    releaseWeightKey.set(
      r.release_id,
      req.unit === 'master' && r.master_id ? `m:${r.master_id}` : `i:${r.instance_id}`
    );
    const y = r.original_year ?? r.release_year;
    if (y) {
      const d = Math.floor(y / 10) * 10;
      decadeMap.set(d, (decadeMap.get(d) ?? 0) + 1);
    }
    const styles = JSON.parse(r.styles_json || '[]') as string[];
    const genres = JSON.parse(r.genres_json || '[]') as string[];
    for (const s of styles.length > 0 ? styles : genres) {
      styleMap.set(s, (styleMap.get(s) ?? 0) + 1);
    }
  }

  const creditRows = db
    .prepare(
      `SELECT rc.release_id, rc.entity_key, e.discogs_id, e.entity_type, e.name, rc.category
         FROM release_credits rc
         JOIN entities e ON e.entity_key = rc.entity_key`
    )
    .all() as Array<{
      release_id: number;
      entity_key: string;
      discogs_id: number;
      entity_type: string;
      name: string;
      category: string;
    }>;

  const seenCountKeys = new Set<string>();
  for (const c of creditRows) {
    if (!scopedRelIds.has(c.release_id)) continue;
    if (c.entity_type === 'person' && isVariousArtist(c.discogs_id, c.name)) continue;

    const dedupe = `${c.entity_key}|${c.category}|${releaseWeightKey.get(c.release_id)}`;
    if (seenCountKeys.has(dedupe)) continue;
    seenCountKeys.add(dedupe);

    const targetMap =
      c.category === 'primary_artist'
        ? artistMap
        : c.category === 'core_production'
          ? producerMap
          : c.category === 'label'
            ? labelMap
            : null;
    if (!targetMap) continue;

    const prev = targetMap.get(c.entity_key);
    if (prev) prev.count++;
    else targetMap.set(c.entity_key, { id: c.entity_key, discogsId: c.discogs_id, name: c.name, count: 1 });
  }

  const byDesc = <T extends { count: number }>(a: T, b: T) => b.count - a.count;
  const topDecade = [...decadeMap.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  return {
    basisLabel,
    unitLabel,
    topArtists: [...artistMap.values()].sort(byDesc).slice(0, 6),
    topProducers: [...producerMap.values()].sort(byDesc).slice(0, 6),
    topLabels: [...labelMap.values()].sort(byDesc).slice(0, 6),
    topStyles: [...styleMap.entries()].map(([name, count]) => ({ name, count })).sort(byDesc).slice(0, 5),
    topDecadeStart: topDecade,
    ownedMasterIds,
    ownedReleaseIds,
    ownedTitles,
    wantMasterIds,
    wantReleaseIds,
  };
}

/** デモデータ利用時に API トークン不要で動作するおすすめ3枚生成 */
function buildDemoRecommendations(
  profile: BasisProfile,
  req: RecommendationRequestDTO
): RecommendationResponseDTO {
  const topArtist = profile.topArtists[0];
  const topProducer = profile.topProducers[0];
  const topLabel = profile.topLabels[0];
  const topStyle = profile.topStyles[0]?.name ?? 'Jazz';
  const decade = profile.topDecadeStart ?? 1970;

  const catalog: Array<{
    key: string;
    slot: RecommendationItemDTO['slot'];
    slotLabel: string;
    title: string;
    artist: string;
    year: number;
    releaseId: number;
    masterId: number;
    have: number;
    want: number;
    formats: string[];
    reasonFn: () => string;
    anchorsFn: () => Array<{ id: string; label: string }>;
  }> = [
    {
      key: 'demo-classic-1',
      slot: 'classic',
      slotLabel: '王道ドンピシャ',
      title: 'Speak No Evil',
      artist: topArtist?.name ?? 'Wayne Shorter',
      year: decade + 4,
      releaseId: 900001,
      masterId: 800001,
      have: 14200,
      want: 6800,
      formats: ['Vinyl', 'LP'],
      reasonFn: () =>
        `王道枠: ${topArtist ? `所持数上位アーティスト「${topArtist.name}」` : `${decade}s × ${topStyle}`} の高評価・定番未所持盤`,
      anchorsFn: () => [
        ...(topArtist ? [{ id: topArtist.id, label: topArtist.name }] : []),
        { id: `decade:${decade}s`, label: `${decade}s` },
        ...(profile.topStyles[0] ? [{ id: `style:${topStyle}`, label: topStyle }] : []),
      ],
    },
    {
      key: 'demo-classic-2',
      slot: 'classic',
      slotLabel: '王道ドンピシャ',
      title: 'Empyrean Isles',
      artist: topArtist?.name ?? 'Herbie Hancock',
      year: decade + 2,
      releaseId: 900002,
      masterId: 800002,
      have: 11800,
      want: 5100,
      formats: ['Vinyl', 'LP'],
      reasonFn: () => `王道枠: ${decade}s × ${topStyle} の中心に近い定番未所持マスター`,
      anchorsFn: () => [
        { id: `decade:${decade}s`, label: `${decade}s` },
        ...(profile.topStyles[0] ? [{ id: `style:${topStyle}`, label: topStyle }] : []),
      ],
    },
    {
      key: 'demo-prod-1',
      slot: 'producer_link',
      slotLabel: 'プロデューサー繋がり',
      title: 'Inner Mounting Flame',
      artist: 'Mahavishnu Orchestra',
      year: decade + 1,
      releaseId: 900003,
      masterId: 800003,
      have: 18400,
      want: 4200,
      formats: ['Vinyl', 'LP'],
      reasonFn: () =>
        topProducer
          ? `制作陣繋がり: 共通プロデューサー「${topProducer.name}」が Producer として参加した別アーティスト作品`
          : `制作陣繋がり: ${decade}s 制作コア陣による別アーティスト作品`,
      anchorsFn: () => [
        ...(topProducer ? [{ id: topProducer.id, label: topProducer.name }] : []),
        { id: `decade:${decade}s`, label: `${decade}s` },
      ],
    },
    {
      key: 'demo-prod-2',
      slot: 'producer_link',
      slotLabel: 'プロデューサー繋がり',
      title: 'Super Fly',
      artist: 'Curtis Mayfield',
      year: decade + 2,
      releaseId: 900004,
      masterId: 800004,
      have: 21500,
      want: 7900,
      formats: ['Vinyl', 'LP'],
      reasonFn: () =>
        topProducer
          ? `制作陣繋がり: 「${topProducer.name}」の Arranged By / Producer クレジット経由の推薦`
          : `制作陣繋がり: 関連制作陣経由の推薦`,
      anchorsFn: () => (topProducer ? [{ id: topProducer.id, label: topProducer.name }] : []),
    },
    {
      key: 'demo-disc-1',
      slot: 'discovery',
      slotLabel: 'レーベル・年代の発見',
      title: 'Cosmic Echoes',
      artist: 'Lonnie Liston Smith',
      year: decade + 5,
      releaseId: 900005,
      masterId: 800005,
      have: 3800,
      want: 5900,
      formats: ['Vinyl', 'LP'],
      reasonFn: () =>
        topLabel
          ? `発見枠: 得意レーベル「${topLabel.name}」× ${decade}s × ${topStyle} の Want 比率が高い隠れ名盤`
          : `発見枠: ${decade}s × ${topStyle} の Want 比率が高い1枚`,
      anchorsFn: () => [
        ...(topLabel ? [{ id: topLabel.id, label: topLabel.name }] : []),
        { id: `decade:${decade}s`, label: `${decade}s` },
      ],
    },
    {
      key: 'demo-disc-2',
      slot: 'discovery',
      slotLabel: 'レーベル・年代の発見',
      title: 'Expansions',
      artist: 'Lonnie Liston Smith & The Cosmic Echoes',
      year: decade + 5,
      releaseId: 900006,
      masterId: 800006,
      have: 5400,
      want: 6200,
      formats: ['Vinyl', 'LP'],
      reasonFn: () =>
        topLabel
          ? `発見枠: レーベル「${topLabel.name}」周辺からまだ持っていない1枚`
          : `発見枠: ${decade}s 周辺の掘り出し1枚`,
      anchorsFn: () => (topLabel ? [{ id: topLabel.id, label: topLabel.name }] : []),
    },
  ];

  const excluded = new Set(req.excludeIds);
  const pickSlot = (slot: RecommendationItemDTO['slot']): RecommendationItemDTO | null => {
    const candidates = catalog.filter((c) => c.slot === slot && !excluded.has(c.key));
    const chosen = candidates[0] ?? catalog.find((c) => c.slot === slot);
    if (!chosen) return null;
    const anchors = chosen.anchorsFn();
    return {
      id: chosen.key,
      slot: chosen.slot,
      slotLabel: chosen.slotLabel,
      title: chosen.title,
      artist: chosen.artist,
      year: chosen.year,
      thumbUrl: null,
      coverUrl: null,
      discogsUrl: `https://www.discogs.com/search/?q=${encodeURIComponent(`${chosen.artist} ${chosen.title}`)}`,
      releaseId: chosen.releaseId,
      masterId: chosen.masterId,
      inWantlist: chosen.slot === 'discovery',
      communityHave: chosen.have,
      communityWant: chosen.want,
      reason: chosen.reasonFn(),
      anchorNodeIds: anchors.map((a) => a.id),
      anchorLabels: anchors.map((a) => a.label),
      formatHints: chosen.formats,
      verifiedRoles: chosen.slot === 'producer_link' ? ['Producer'] : undefined,
    };
  };

  return {
    items: [pickSlot('classic'), pickSlot('producer_link'), pickSlot('discovery')].filter(
      (x): x is RecommendationItemDTO => x !== null
    ),
    scope: req.scope,
    basisLabel: profile.basisLabel,
    unit: req.unit,
    unitLabel: profile.unitLabel,
    vinylOnly: req.vinylOnly,
    isDemo: true,
    warnings: ['現在はデモデータのため、サンプルのおすすめ3枚を表示しています（Discogsトークン設定後は実API検索に切り替わります）。'],
  };
}

function isOwned(item: DiscogsSearchResult, profile: BasisProfile): boolean {
  const { title } = splitArtistTitle(item.title);
  if (item.master_id && profile.ownedMasterIds.has(item.master_id)) return true;
  if (item.type === 'master' && profile.ownedMasterIds.has(item.id)) return true;
  if (item.type === 'release' && profile.ownedReleaseIds.has(item.id)) return true;
  if (profile.ownedTitles.has(normalizeTitle(title))) return true;
  return false;
}

function toRecommendationItem(
  r: DiscogsSearchResult,
  slot: RecommendationItemDTO['slot'],
  slotLabel: string,
  reason: string,
  anchors: Array<{ id: string; label: string }>,
  profile: BasisProfile,
  verifiedRoles?: string[]
): RecommendationItemDTO {
  const { artist, title } = splitArtistTitle(r.title);
  const masterId = r.type === 'master' ? r.id : r.master_id ?? null;
  const releaseId = r.type === 'release' ? r.id : r.master_id ?? r.id;
  const inWantlist =
    (masterId !== null && profile.wantMasterIds.has(masterId)) ||
    profile.wantReleaseIds.has(releaseId);

  return {
    id: `${r.type}:${r.id}`,
    slot,
    slotLabel,
    title,
    artist: cleanDiscogsName(artist),
    year: parseYear(r.year),
    thumbUrl: r.thumb || null,
    coverUrl: r.cover_image || r.thumb || null,
    discogsUrl: r.uri
      ? `https://www.discogs.com${r.uri}`
      : masterId
        ? `https://www.discogs.com/master/${masterId}`
        : `https://www.discogs.com/release/${releaseId}`,
    releaseId,
    masterId,
    inWantlist,
    communityHave: r.community?.have ?? 0,
    communityWant: r.community?.want ?? 0,
    reason,
    anchorNodeIds: anchors.map((a) => a.id),
    anchorLabels: anchors.map((a) => a.label),
    formatHints: r.format ?? [],
    verifiedRoles,
  };
}

export async function getRecommendations(
  db: AppDatabase,
  req: RecommendationRequestDTO
): Promise<RecommendationResponseDTO> {
  const profile = buildBasisProfile(db, req);
  const isDemo = getSetting(db, 'is_demo_data') === '1';
  const token = getSetting(db, 'token');

  if (isDemo || !token) {
    return buildDemoRecommendations(profile, req);
  }

  const client = new DiscogsClient({ token });
  const excluded = new Set(req.excludeIds);
  const warnings: string[] = [];
  const items: RecommendationItemDTO[] = [];
  const searchType = req.unit === 'master' ? 'master' : 'release';
  const baseFormat = req.vinylOnly ? 'Vinyl' : undefined;

  const filterUnowned = (results: DiscogsSearchResult[]) =>
    results.filter((r) => {
      const key = `${r.type}:${r.id}`;
      if (excluded.has(key)) return false;
      if (isOwned(r, profile)) return false;
      if (req.vinylOnly && !isVinylFormat(r.format)) return false;
      return true;
    });

  // 1. 王道ドンピシャ枠
  try {
    const artist = profile.topArtists[0];
    const style = profile.topStyles[0]?.name;
    const res = await client.searchDatabase({
      type: searchType,
      artist: artist?.name,
      style: !artist ? style : undefined,
      format: baseFormat,
      per_page: 20,
    });
    let candidates = filterUnowned(res.results).sort(
      (a, b) => (b.community?.have ?? 0) - (a.community?.have ?? 0)
    );
    if (candidates.length === 0 && style) {
      const fallback = await client.searchDatabase({
        type: searchType,
        style,
        format: baseFormat,
        per_page: 20,
      });
      candidates = filterUnowned(fallback.results).sort(
        (a, b) => (b.community?.have ?? 0) - (a.community?.have ?? 0)
      );
    }
    const chosen = candidates[0];
    if (chosen) {
      const anchors = [
        ...(artist ? [{ id: artist.id, label: artist.name }] : []),
        ...(profile.topDecadeStart ? [{ id: `decade:${profile.topDecadeStart}s`, label: `${profile.topDecadeStart}s` }] : []),
      ];
      const item = toRecommendationItem(
        chosen,
        'classic',
        '王道ドンピシャ',
        artist
          ? `所持数上位アーティスト「${artist.name}」周辺の定番未所持${req.unit === 'master' ? 'マスター' : 'リリース'}`
          : `上位スタイル「${style ?? '全般'}」の定番未所持盤`,
        anchors,
        profile
      );
      items.push(item);
      excluded.add(item.id);
    }
  } catch (err) {
    warnings.push(`王道枠の検索に失敗: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 2. プロデューサー繋がり枠（Discogs /database/search?credit=<id> は役割絞り込み不可のため /releases/{id} で検証）
  try {
    const producer = profile.topProducers[0];
    if (producer) {
      const res = await client.searchDatabase({
        type: 'release',
        credit: producer.name,
        format: baseFormat,
        per_page: 20,
      });
      const candidates = filterUnowned(res.results)
        .filter((r) => {
          const { artist } = splitArtistTitle(r.title);
          return normalizeTitle(artist) !== normalizeTitle(producer.name);
        })
        .sort((a, b) => (b.community?.want ?? 0) - (a.community?.want ?? 0));

      let verified: { r: DiscogsSearchResult; roles: string[] } | null = null;
      // レート制限配慮のため上位4件だけ詳細検証
      for (const c of candidates.slice(0, 4)) {
        try {
          const rel = await client.getRelease(c.id);
          const matchedRoles = (rel.extraartists ?? [])
            .filter((ea) => ea.id === producer.discogsId && ea.role && isCoreProductionRole(ea.role))
            .map((ea) => ea.role!.trim());
          if (matchedRoles.length > 0) {
            verified = { r: c, roles: [...new Set(matchedRoles)] };
            break;
          }
        } catch {
          // 個別検証失敗時はスキップ
        }
      }

      if (verified) {
        const anchors = [{ id: producer.id, label: producer.name }];
        const item = toRecommendationItem(
          verified.r,
          'producer_link',
          'プロデューサー繋がり',
          `共通プロデューサー「${producer.name}」の ${verified.roles.join(', ')} 参加作（クレジット検証済み）`,
          anchors,
          profile,
          verified.roles
        );
        items.push(item);
        excluded.add(item.id);
      } else {
        warnings.push(`「${producer.name}」の制作コア役割が確認できる別作品が見つかりませんでした。`);
      }
    }
  } catch (err) {
    warnings.push(`プロデューサー枠の検索に失敗: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 3. レーベル・年代の発見枠
  try {
    const label = profile.topLabels[0];
    const style = profile.topStyles[0]?.name;
    const res = await client.searchDatabase({
      type: searchType,
      label: label?.name,
      style,
      format: baseFormat,
      per_page: 25,
    });
    const candidates = filterUnowned(res.results)
      .filter((r) => (r.community?.have ?? 0) >= 50)
      .sort((a, b) => {
        const ratioA = (a.community?.want ?? 0) / Math.max(100, a.community?.have ?? 100);
        const ratioB = (b.community?.want ?? 0) / Math.max(100, b.community?.have ?? 100);
        return ratioB - ratioA;
      });

    const chosen = candidates[0];
    if (chosen) {
      const anchors = [
        ...(label ? [{ id: label.id, label: label.name }] : []),
        ...(style ? [{ id: `style:${style}`, label: style }] : []),
      ];
      const item = toRecommendationItem(
        chosen,
        'discovery',
        'レーベル・年代の発見',
        `レーベル「${label?.name ?? '周辺'}」×「${style ?? '全般'}」から Want 比率が高い未所持の1枚`,
        anchors,
        profile
      );
      items.push(item);
    }
  } catch (err) {
    warnings.push(`発見枠の検索に失敗: ${err instanceof Error ? err.message : String(err)}`);
  }

  return {
    items,
    scope: req.scope,
    basisLabel: profile.basisLabel,
    unit: req.unit,
    unitLabel: profile.unitLabel,
    vinylOnly: req.vinylOnly,
    isDemo: false,
    warnings,
  };
}

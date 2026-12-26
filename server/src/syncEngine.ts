import { EventEmitter } from 'node:events';
import {
  classifyExtraArtistRole,
  cleanDiscogsName,
  type SyncPhase,
  type SyncStatusDTO,
} from '@discogs-graph/shared';
import {
  type AppDatabase,
  clearCollectionData,
  deleteSetting,
  getSetting,
  setSetting,
} from './db.js';
import {
  DiscogsClient,
  DiscogsHttpError,
  type DiscogsReleaseDetail,
} from './discogsClient.js';

export interface SyncEngineOptions {
  db: AppDatabase;
  createClient?: (token: string, onRateUpdate: (r: { limit: number | null; remaining: number | null }) => void) => DiscogsClient;
}

const PREVIEW_TOTAL_THRESHOLD = 500;
const PREVIEW_MIN_SYNCED = 50;

/** Discogs の詳細クレジット・レーベルを正規化して保存する */
export function saveReleaseDetail(db: AppDatabase, detail: DiscogsReleaseDetail): void {
  const releaseId = detail.id;
  const masterId = detail.master_id && detail.master_id > 0 ? detail.master_id : null;
  const releaseYear = detail.year && detail.year > 0 ? detail.year : null;

  const primaryImage = detail.images?.find((i) => i.type === 'primary') ?? detail.images?.[0];
  const thumbUrl = detail.thumb || primaryImage?.uri150 || null;
  const coverUrl = primaryImage?.uri || detail.thumb || null;

  const formats = (detail.formats ?? []).map((f) => {
    const desc = f.descriptions?.slice(0, 2).join(', ');
    return desc ? `${f.name} (${desc})` : f.name;
  });

  db.prepare(
    `UPDATE releases
        SET master_id = COALESCE(?, master_id),
            release_year = COALESCE(?, release_year),
            thumb_url = COALESCE(?, thumb_url),
            cover_url = COALESCE(?, cover_url),
            formats_json = ?,
            genres_json = ?,
            styles_json = ?,
            detail_synced_at = datetime('now')
      WHERE release_id = ?`
  ).run(
    masterId,
    releaseYear,
    thumbUrl,
    coverUrl,
    JSON.stringify(formats),
    JSON.stringify(detail.genres ?? []),
    JSON.stringify(detail.styles ?? []),
    releaseId
  );

  // 既存クレジットを置き換え（重複を防ぐ）
  db.prepare('DELETE FROM release_credits WHERE release_id = ?').run(releaseId);

  const upsertEntity = db.prepare(
    `INSERT INTO entities (entity_key, discogs_id, entity_type, name)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(entity_key) DO UPDATE SET name = excluded.name`
  );
  const insertCredit = db.prepare(
    `INSERT INTO release_credits (release_id, entity_key, category, role_raw, tracks, catno)
     VALUES (?, ?, ?, ?, ?, ?)`
  );

  // 1. メインアーティスト
  const seenPrimary = new Set<number>();
  for (const artist of detail.artists ?? []) {
    if (!artist.id || seenPrimary.has(artist.id)) continue;
    seenPrimary.add(artist.id);
    const key = `person:${artist.id}`;
    upsertEntity.run(key, artist.id, 'person', cleanDiscogsName(artist.name));
    insertCredit.run(releaseId, key, 'primary_artist', 'Artist', null, null);
  }

  // 2. extraartists（リリース全体＋トラック別）
  const extraList = [
    ...(detail.extraartists ?? []),
    ...(detail.tracklist ?? []).flatMap((t) => t.extraartists ?? []),
  ];
  const seenExtra = new Set<string>();
  for (const extra of extraList) {
    if (!extra.id || !extra.role) continue;
    const category = classifyExtraArtistRole(extra.role);
    const dedupeKey = `${extra.id}|${category}|${extra.role.trim()}`;
    if (seenExtra.has(dedupeKey)) continue;
    seenExtra.add(dedupeKey);
    const key = `person:${extra.id}`;
    upsertEntity.run(key, extra.id, 'person', cleanDiscogsName(extra.name));
    insertCredit.run(
      releaseId,
      key,
      category,
      extra.role.trim(),
      extra.tracks?.trim() || null,
      null
    );
  }

  // 3. レーベル
  const seenLabels = new Set<number>();
  for (const label of detail.labels ?? []) {
    if (!label.id || seenLabels.has(label.id)) continue;
    seenLabels.add(label.id);
    const key = `label:${label.id}`;
    upsertEntity.run(key, label.id, 'label', cleanDiscogsName(label.name));
    insertCredit.run(releaseId, key, 'label', 'Label', null, label.catno ?? null);
  }

  // マスターが未取得ならキューに追加（重複は UNIQUE 制約で自動排除）
  if (masterId) {
    const cachedMaster = db
      .prepare('SELECT original_year FROM masters WHERE master_id = ?')
      .get(masterId) as { original_year: number | null } | undefined;

    if (cachedMaster) {
      db.prepare('UPDATE releases SET original_year = ? WHERE master_id = ?').run(
        cachedMaster.original_year,
        masterId
      );
    } else {
      db.prepare(
        `INSERT OR IGNORE INTO sync_queue (job_type, target_id, status)
         VALUES ('master', ?, 'pending')`
      ).run(masterId);
    }
  }
}

export class SyncEngine extends EventEmitter {
  private readonly db: AppDatabase;
  private readonly createClient: NonNullable<SyncEngineOptions['createClient']>;
  private running = false;
  private paused = false;
  private stopRequested = false;
  private recentCovers: Array<{ title: string; thumbUrl: string }> = [];
  private requestDurationsMs: number[] = [];

  constructor(options: SyncEngineOptions) {
    super();
    this.db = options.db;
    this.createClient =
      options.createClient ??
      ((token, onRateUpdate) =>
        new DiscogsClient({
          token,
          onRateUpdate: (r) => onRateUpdate({ limit: r.limit, remaining: r.remaining }),
        }));

    // 起動時に前回の途中状態があれば paused として反映（自動再開または手動再開を選択可）
    const state = this.getStateRow();
    this.paused = state.paused === 1;
  }

  private getStateRow(): {
    phase: SyncPhase;
    mode: 'full' | 'diff' | null;
    paused: number;
    total_releases: number;
    synced_releases: number;
    total_masters: number;
    synced_masters: number;
    rate_remaining: number | null;
    rate_limit: number | null;
    last_item_title: string | null;
    last_item_thumb: string | null;
    last_error: string | null;
  } {
    return this.db.prepare('SELECT * FROM sync_state WHERE id = 1').get() as ReturnType<
      SyncEngine['getStateRow']
    >;
  }

  private updateState(patch: Record<string, string | number | null>): void {
    const entries = Object.entries(patch);
    if (entries.length === 0) return;
    const setSql = entries.map(([k]) => `${k} = ?`).join(', ');
    this.db
      .prepare(`UPDATE sync_state SET ${setSql}, updated_at = datetime('now') WHERE id = 1`)
      .run(...entries.map(([, v]) => v));
    this.emit('status', this.getStatus());
  }

  private computeEtaSeconds(remainingJobs: number): number | null {
    if (remainingJobs <= 0) return 0;
    const avgMs =
      this.requestDurationsMs.length > 0
        ? this.requestDurationsMs.reduce((a, b) => a + b, 0) / this.requestDurationsMs.length
        : 1080; // 60 req/min に対して少し安全側の初期推定
    return Math.ceil((remainingJobs * avgMs) / 1000);
  }

  getStatus(): SyncStatusDTO {
    const state = this.getStateRow();
    const queueCounts = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done,
           SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
           SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errors
         FROM sync_queue`
      )
      .get() as { total: number; done: number | null; pending: number | null; errors: number | null };

    const relCounts = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN detail_synced_at IS NOT NULL THEN 1 ELSE 0 END) AS synced
         FROM releases`
      )
      .get() as { total: number; synced: number | null };

    const masterCounts = this.db
      .prepare(
        `SELECT
           COUNT(DISTINCT master_id) AS total
         FROM releases
         WHERE master_id IS NOT NULL AND master_id > 0`
      )
      .get() as { total: number };

    const syncedMasters = (
      this.db.prepare('SELECT COUNT(*) AS c FROM masters').get() as { c: number }
    ).c;

    const totalReleases = Math.max(state.total_releases, relCounts.total);
    const syncedReleases = relCounts.synced ?? 0;
    const totalMasters = Math.max(state.total_masters, masterCounts.total);
    const pendingJobs = queueCounts.pending ?? 0;

    // まだ release ジョブが残っている間は、後続で発生する未キャッシュ master 分も ETA に加味
    const pendingReleaseJobs = (
      this.db
        .prepare("SELECT COUNT(*) AS c FROM sync_queue WHERE job_type = 'release' AND status = 'pending'")
        .get() as { c: number }
    ).c;
    const estimatedRemainingRequests =
      state.phase === 'collection_pages'
        ? Math.max(0, totalReleases - syncedReleases) * 2
        : pendingJobs + (pendingReleaseJobs > 0 ? Math.max(0, totalMasters - syncedMasters) : 0);

    const canPreview =
      state.phase === 'done' ||
      (totalReleases >= PREVIEW_TOTAL_THRESHOLD && syncedReleases >= PREVIEW_MIN_SYNCED);

    return {
      phase: state.phase,
      running: this.running,
      paused: this.paused,
      totalReleases,
      syncedReleases,
      totalMasters,
      syncedMasters,
      totalQueue: queueCounts.total,
      completedQueue: queueCounts.done ?? 0,
      errorCount: queueCounts.errors ?? 0,
      etaSeconds:
        state.phase === 'done' || state.phase === 'idle'
          ? 0
          : this.computeEtaSeconds(estimatedRemainingRequests),
      rateRemaining: state.rate_remaining,
      rateLimit: state.rate_limit,
      lastItemTitle: state.last_item_title,
      lastItemThumb: state.last_item_thumb,
      lastError: state.last_error,
      canPreview,
      lastFullSyncAt: getSetting(this.db, 'last_full_sync_at'),
      lastDiffSyncAt: getSetting(this.db, 'last_diff_sync_at'),
      mode: state.mode,
      recentCovers: [...this.recentCovers],
    };
  }

  /** 前回中断した pending キューがあるか */
  hasPendingWork(): boolean {
    const state = this.getStateRow();
    if (state.phase === 'collection_pages') return true;
    const row = this.db
      .prepare("SELECT COUNT(*) AS c FROM sync_queue WHERE status = 'pending'")
      .get() as { c: number };
    return row.c > 0;
  }

  async startSync(mode: 'full' | 'diff'): Promise<void> {
    if (this.running) return;
    const username = getSetting(this.db, 'username');
    const token = getSetting(this.db, 'token');
    if (!username || !token) {
      throw new Error('Discogs のユーザー名と Personal Access Token を設定してください。');
    }

    if (mode === 'full') {
      clearCollectionData(this.db);
      this.recentCovers = [];
    } else {
      deleteSetting(this.db, 'is_demo_data');
    }

    this.paused = false;
    this.stopRequested = false;
    this.updateState({
      phase: 'collection_pages',
      mode,
      paused: 0,
      last_error: null,
      started_at: new Date().toISOString(),
    });

    void this.runLoop(username, token, mode, true);
  }

  resumeSync(): void {
    if (this.running) return;
    const username = getSetting(this.db, 'username');
    const token = getSetting(this.db, 'token');
    if (!username || !token) {
      throw new Error('Discogs の認証情報が設定されていません。');
    }
    const state = this.getStateRow();
    if (!this.hasPendingWork() && state.phase !== 'wantlist') {
      return;
    }
    this.paused = false;
    this.stopRequested = false;
    this.updateState({ paused: 0, last_error: null });
    void this.runLoop(username, token, state.mode ?? 'diff', state.phase === 'collection_pages');
  }

  pauseSync(): void {
    this.paused = true;
    this.stopRequested = true;
    this.updateState({ paused: 1 });
  }

  private pushRecentCover(title: string, thumbUrl: string | null): void {
    if (!thumbUrl) return;
    this.recentCovers.unshift({ title, thumbUrl });
    if (this.recentCovers.length > 10) this.recentCovers.pop();
  }

  private recordDuration(ms: number): void {
    this.requestDurationsMs.push(ms);
    if (this.requestDurationsMs.length > 30) {
      this.requestDurationsMs.shift();
    }
  }

  private async runLoop(
    username: string,
    token: string,
    mode: 'full' | 'diff',
    fetchCollection: boolean
  ): Promise<void> {
    this.running = true;
    this.emit('status', this.getStatus());

    const client = this.createClient(token, (rate) => {
      this.updateState({
        rate_limit: rate.limit,
        rate_remaining: rate.remaining,
      });
    });

    try {
      // Phase 1: コレクション一覧ページ取得
      if (fetchCollection) {
        const seenInstances = new Set<number>();
        let page = 1;
        let totalPages = 1;

        while (page <= totalPages) {
          if (this.stopRequested) return;
          const t0 = Date.now();
          const res = await client.getCollectionPage(username, page, 100);
          this.recordDuration(Date.now() - t0);
          totalPages = res.pagination.pages;

          this.updateState({
            phase: 'collection_pages',
            total_releases: res.pagination.items,
            last_item_title: `一覧ページ ${page} / ${totalPages}`,
          });

          const upsertRel = this.db.prepare(
            `INSERT INTO releases (
               instance_id, release_id, master_id, title, release_year, date_added,
               thumb_url, cover_url, formats_json, genres_json, styles_json, raw_basic_json
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(instance_id) DO UPDATE SET
               master_id = COALESCE(excluded.master_id, releases.master_id),
               date_added = excluded.date_added,
               thumb_url = COALESCE(excluded.thumb_url, releases.thumb_url),
               cover_url = COALESCE(excluded.cover_url, releases.cover_url)`
          );
          const enqueue = this.db.prepare(
            `INSERT OR IGNORE INTO sync_queue (job_type, target_id, status)
             VALUES ('release', ?, 'pending')`
          );

          for (const item of res.releases) {
            seenInstances.add(item.instance_id);
            const info = item.basic_information;
            const masterId = info.master_id && info.master_id > 0 ? info.master_id : null;
            const formats = (info.formats ?? []).map((f) => f.name);
            upsertRel.run(
              item.instance_id,
              info.id,
              masterId,
              info.title,
              info.year > 0 ? info.year : null,
              item.date_added || null,
              info.thumb || null,
              info.cover_image || info.thumb || null,
              JSON.stringify(formats),
              JSON.stringify(info.genres ?? []),
              JSON.stringify(info.styles ?? []),
              JSON.stringify(info)
            );

            // 未取得の release_id のみキュー投入（差分同期では既存をスキップ）
            const alreadySynced = this.db
              .prepare(
                'SELECT detail_synced_at FROM releases WHERE release_id = ? AND detail_synced_at IS NOT NULL LIMIT 1'
              )
              .get(info.id) as { detail_synced_at: string } | undefined;

            if (!alreadySynced) {
              enqueue.run(info.id);
            }
          }

          page++;
        }

        // 差分同期時はコレクションから削除された instance を整理
        if (mode === 'diff' && seenInstances.size > 0) {
          const allInstances = this.db
            .prepare('SELECT instance_id, release_id FROM releases')
            .all() as Array<{ instance_id: number; release_id: number }>;
          for (const row of allInstances) {
            if (!seenInstances.has(row.instance_id)) {
              this.db.prepare('DELETE FROM releases WHERE instance_id = ?').run(row.instance_id);
              const stillExists = this.db
                .prepare('SELECT 1 FROM releases WHERE release_id = ? LIMIT 1')
                .get(row.release_id);
              if (!stillExists) {
                this.db.prepare('DELETE FROM release_credits WHERE release_id = ?').run(row.release_id);
              }
            }
          }
        }
      }

      // Phase 2: releases 詳細クレジット取得（extraartists）
      this.updateState({ phase: 'releases' });
      while (true) {
        if (this.stopRequested) return;
        const job = this.db
          .prepare(
            `SELECT id, target_id, attempts
               FROM sync_queue
              WHERE job_type = 'release' AND status = 'pending'
              ORDER BY id ASC
              LIMIT 1`
          )
          .get() as { id: number; target_id: number; attempts: number } | undefined;
        if (!job) break;

        try {
          const t0 = Date.now();
          const detail = await client.getRelease(job.target_id);
          this.recordDuration(Date.now() - t0);
          saveReleaseDetail(this.db, detail);
          this.db.prepare("UPDATE sync_queue SET status = 'done', last_error = NULL WHERE id = ?").run(job.id);
          const thumb = detail.thumb || detail.images?.[0]?.uri150 || null;
          this.pushRecentCover(detail.title, thumb);
          this.updateState({
            last_item_title: detail.title,
            last_item_thumb: thumb,
            last_error: null,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const status = err instanceof DiscogsHttpError ? err.status : 0;
          if (status === 404 || job.attempts >= 3) {
            this.db
              .prepare(
                "UPDATE sync_queue SET status = 'error', attempts = attempts + 1, last_error = ? WHERE id = ?"
              )
              .run(msg, job.id);
            this.updateState({ last_error: `release ${job.target_id}: ${msg}` });
          } else {
            this.db
              .prepare('UPDATE sync_queue SET attempts = attempts + 1, last_error = ? WHERE id = ?')
              .run(msg, job.id);
          }
        }
      }

      // Phase 3: masters オリジナル発売年取得（重複 master_id は1回のみ）
      this.updateState({ phase: 'masters' });
      while (true) {
        if (this.stopRequested) return;
        const job = this.db
          .prepare(
            `SELECT id, target_id, attempts
               FROM sync_queue
              WHERE job_type = 'master' AND status = 'pending'
              ORDER BY id ASC
              LIMIT 1`
          )
          .get() as { id: number; target_id: number; attempts: number } | undefined;
        if (!job) break;

        try {
          const t0 = Date.now();
          const master = await client.getMaster(job.target_id);
          this.recordDuration(Date.now() - t0);
          const origYear = master.year && master.year > 0 ? master.year : null;
          this.db
            .prepare(
              `INSERT INTO masters (master_id, original_year, main_release_id, title, synced_at)
               VALUES (?, ?, ?, ?, datetime('now'))
               ON CONFLICT(master_id) DO UPDATE SET
                 original_year = excluded.original_year,
                 main_release_id = excluded.main_release_id,
                 title = excluded.title,
                 synced_at = datetime('now')`
            )
            .run(master.id, origYear, master.main_release ?? null, master.title ?? null);

          this.db
            .prepare('UPDATE releases SET original_year = ? WHERE master_id = ?')
            .run(origYear, master.id);

          this.db.prepare("UPDATE sync_queue SET status = 'done', last_error = NULL WHERE id = ?").run(job.id);
          this.updateState({
            last_item_title: `Master: ${master.title} (${origYear ?? '年不明'})`,
            last_error: null,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const status = err instanceof DiscogsHttpError ? err.status : 0;
          if (status === 404 || job.attempts >= 3) {
            this.db
              .prepare(
                "UPDATE sync_queue SET status = 'error', attempts = attempts + 1, last_error = ? WHERE id = ?"
              )
              .run(msg, job.id);
            this.updateState({ last_error: `master ${job.target_id}: ${msg}` });
          } else {
            this.db
              .prepare('UPDATE sync_queue SET attempts = attempts + 1, last_error = ? WHERE id = ?')
              .run(msg, job.id);
          }
        }
      }

      // Phase 4: Wantlist（バッジ表示用）
      this.updateState({ phase: 'wantlist', last_item_title: 'Wantlist を同期中...' });
      try {
        this.db.exec('DELETE FROM wantlist;');
        let page = 1;
        let totalPages = 1;
        while (page <= totalPages) {
          if (this.stopRequested) return;
          const res = await client.getWantlistPage(username, page, 100);
          totalPages = res.pagination.pages;
          const ins = this.db.prepare(
            `INSERT OR REPLACE INTO wantlist (release_id, master_id, title, synced_at)
             VALUES (?, ?, ?, datetime('now'))`
          );
          for (const w of res.wants) {
            ins.run(
              w.basic_information.id,
              w.basic_information.master_id && w.basic_information.master_id > 0
                ? w.basic_information.master_id
                : null,
              w.basic_information.title
            );
          }
          page++;
        }
      } catch (err) {
        // Wantlist が非公開等でも同期全体は成功させる
        const msg = err instanceof Error ? err.message : String(err);
        this.updateState({ last_error: `Wantlist skip: ${msg}` });
      }

      const nowIso = new Date().toISOString();
      if (mode === 'full') {
        setSetting(this.db, 'last_full_sync_at', nowIso);
      }
      setSetting(this.db, 'last_diff_sync_at', nowIso);
      this.db.exec('DELETE FROM recommendations_cache;');
      this.updateState({
        phase: 'done',
        paused: 0,
        last_item_title: '同期完了',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.updateState({ phase: 'error', last_error: msg });
    } finally {
      this.running = false;
      this.emit('status', this.getStatus());
    }
  }
}

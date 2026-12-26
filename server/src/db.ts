import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';

export type AppDatabase = DatabaseSync;

const DEFAULT_DB_PATH = path.resolve(process.cwd(), 'data', 'discogs-graph.db');

export function openDatabase(dbPath: string = process.env.DB_PATH || DEFAULT_DB_PATH): AppDatabase {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  initSchema(db);
  return db;
}

export function initSchema(db: AppDatabase): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS releases (
      instance_id INTEGER PRIMARY KEY,
      release_id INTEGER NOT NULL,
      master_id INTEGER,
      title TEXT NOT NULL,
      release_year INTEGER,
      original_year INTEGER,
      date_added TEXT,
      thumb_url TEXT,
      cover_url TEXT,
      formats_json TEXT NOT NULL DEFAULT '[]',
      genres_json TEXT NOT NULL DEFAULT '[]',
      styles_json TEXT NOT NULL DEFAULT '[]',
      raw_basic_json TEXT,
      detail_synced_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_releases_release_id ON releases(release_id);
    CREATE INDEX IF NOT EXISTS idx_releases_master_id ON releases(master_id);
    CREATE INDEX IF NOT EXISTS idx_releases_detail_synced ON releases(detail_synced_at);

    CREATE TABLE IF NOT EXISTS masters (
      master_id INTEGER PRIMARY KEY,
      original_year INTEGER,
      main_release_id INTEGER,
      title TEXT,
      synced_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS entities (
      entity_key TEXT PRIMARY KEY,
      discogs_id INTEGER NOT NULL,
      entity_type TEXT NOT NULL CHECK(entity_type IN ('person', 'label')),
      name TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_entities_type ON entities(entity_type);

    CREATE TABLE IF NOT EXISTS release_credits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      release_id INTEGER NOT NULL,
      entity_key TEXT NOT NULL,
      category TEXT NOT NULL CHECK(category IN ('primary_artist', 'core_production', 'other_credit', 'label')),
      role_raw TEXT NOT NULL DEFAULT '',
      tracks TEXT,
      catno TEXT,
      FOREIGN KEY (entity_key) REFERENCES entities(entity_key)
    );

    CREATE INDEX IF NOT EXISTS idx_credits_release_id ON release_credits(release_id);
    CREATE INDEX IF NOT EXISTS idx_credits_entity_key ON release_credits(entity_key);
    CREATE INDEX IF NOT EXISTS idx_credits_category ON release_credits(category);

    CREATE TABLE IF NOT EXISTS wantlist (
      release_id INTEGER PRIMARY KEY,
      master_id INTEGER,
      title TEXT,
      synced_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_wantlist_master_id ON wantlist(master_id);

    CREATE TABLE IF NOT EXISTS sync_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_type TEXT NOT NULL CHECK(job_type IN ('release', 'master')),
      target_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'done', 'error')),
      attempts INTEGER NOT NULL DEFAULT 0,
      retry_at INTEGER,
      last_error TEXT,
      UNIQUE(job_type, target_id)
    );

    CREATE INDEX IF NOT EXISTS idx_sync_queue_status ON sync_queue(status, job_type);

    CREATE TABLE IF NOT EXISTS sync_state (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      phase TEXT NOT NULL DEFAULT 'idle',
      mode TEXT,
      paused INTEGER NOT NULL DEFAULT 0,
      total_releases INTEGER NOT NULL DEFAULT 0,
      synced_releases INTEGER NOT NULL DEFAULT 0,
      total_masters INTEGER NOT NULL DEFAULT 0,
      synced_masters INTEGER NOT NULL DEFAULT 0,
      rate_remaining INTEGER,
      rate_limit INTEGER,
      last_item_title TEXT,
      last_item_thumb TEXT,
      last_error TEXT,
      started_at TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    INSERT OR IGNORE INTO sync_state (id, phase) VALUES (1, 'idle');

    CREATE TABLE IF NOT EXISTS recommendations_cache (
      cache_key TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
}

export function getSetting(db: AppDatabase, key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : null;
}

export function setSetting(db: AppDatabase, key: string, value: string): void {
  db.prepare(
    `INSERT INTO settings (key, value, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
  ).run(key, value);
}

export function deleteSetting(db: AppDatabase, key: string): void {
  db.prepare('DELETE FROM settings WHERE key = ?').run(key);
}

export function maskToken(token: string | null): string | null {
  if (!token) return null;
  if (token.length <= 8) return '••••';
  return `${token.slice(0, 4)}••••${token.slice(-4)}`;
}

/** コレクション・キャッシュデータを全消去（設定は残すオプション付き） */
export function clearCollectionData(db: AppDatabase): void {
  db.exec(`
    DELETE FROM release_credits;
    DELETE FROM releases;
    DELETE FROM masters;
    DELETE FROM entities;
    DELETE FROM wantlist;
    DELETE FROM sync_queue;
    DELETE FROM recommendations_cache;
    UPDATE sync_state
       SET phase = 'idle',
           mode = NULL,
           paused = 0,
           total_releases = 0,
           synced_releases = 0,
           total_masters = 0,
           synced_masters = 0,
           last_item_title = NULL,
           last_item_thumb = NULL,
           last_error = NULL,
           started_at = NULL,
           updated_at = datetime('now')
     WHERE id = 1;
  `);
  deleteSetting(db, 'is_demo_data');
}

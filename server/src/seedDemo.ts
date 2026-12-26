import { clearCollectionData, openDatabase, setSetting, type AppDatabase } from './db.js';
import { saveReleaseDetail } from './syncEngine.js';
import type { DiscogsReleaseDetail } from './discogsClient.js';

/** 決定論的PRNG（テスト・シード再現性のため） */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEMO_ARTISTS = [
  { id: 1001, name: 'Miles Davis' },
  { id: 1002, name: 'Herbie Hancock' },
  { id: 1003, name: 'Wayne Shorter' },
  { id: 1004, name: 'John Coltrane' },
  { id: 1005, name: 'Art Blakey' },
  { id: 1006, name: 'Bill Evans' },
  { id: 1007, name: 'Lee Morgan' },
  { id: 1008, name: 'Joe Henderson' },
  { id: 1009, name: 'Stevie Wonder' },
  { id: 1010, name: 'Marvin Gaye' },
  { id: 1011, name: 'Curtis Mayfield' },
  { id: 1012, name: 'Sly & The Family Stone' },
  { id: 1013, name: 'J Dilla' },
  { id: 1014, name: 'A Tribe Called Quest' },
  { id: 1015, name: 'Common' },
  { id: 1016, name: 'Erykah Badu' },
  { id: 1017, name: "D'Angelo" },
  { id: 1018, name: 'Tatsuro Yamashita' },
  { id: 1019, name: 'Taeko Onuki' },
  { id: 1020, name: 'Haruomi Hosono' },
  { id: 1021, name: 'Yellow Magic Orchestra' },
  { id: 1022, name: 'Kraftwerk' },
  { id: 1023, name: 'Brian Eno' },
  { id: 1024, name: 'Talking Heads' },
  { id: 1025, name: 'David Bowie' },
  { id: 1026, name: 'Aphex Twin' },
  { id: 1027, name: 'Boards of Canada' },
  { id: 1028, name: 'Radiohead' },
  { id: 1029, name: 'Björk' },
  { id: 1030, name: 'Nujabes' },
  { id: 194, name: 'Various' },
];

const DEMO_PRODUCERS = [
  { id: 2001, name: 'Teo Macero', role: 'Producer' },
  { id: 2002, name: 'Alfred Lion', role: 'Producer' },
  { id: 2003, name: 'Bob Thiele', role: 'Producer' },
  { id: 2004, name: 'David Rubinson', role: 'Producer' },
  { id: 1023, name: 'Brian Eno', role: 'Producer' }, // アーティスト兼プロデューサー統合デモ！
  { id: 1013, name: 'J Dilla', role: 'Producer' }, // アーティスト兼プロデューサー統合デモ！
  { id: 1018, name: 'Tatsuro Yamashita', role: 'Arranged By' },
  { id: 1020, name: 'Haruomi Hosono', role: 'Producer' },
  { id: 2005, name: 'Nigel Godrich', role: 'Producer, Mixed By' },
  { id: 2006, name: 'Quincy Jones', role: 'Producer' },
  { id: 2007, name: 'Rudy Van Gelder', role: 'Recorded By' }, // other_credit デモ
  { id: 2008, name: 'Questlove', role: 'Co-producer' },
  { id: 2009, name: 'Norman Whitfield', role: 'Producer' },
  { id: 2010, name: 'Creed Taylor', role: 'Executive Producer' },
];

const DEMO_LABELS = [
  { id: 3001, name: 'Blue Note' },
  { id: 3002, name: 'Columbia' },
  { id: 3003, name: 'Impulse!' },
  { id: 3004, name: 'Tamla' },
  { id: 3005, name: 'Curtom' },
  { id: 3006, name: 'Jive' },
  { id: 3007, name: 'RCA' },
  { id: 3008, name: 'Alfa' },
  { id: 3009, name: 'Warp Records' },
  { id: 3010, name: 'Parlophone' },
  { id: 3011, name: 'Sire' },
  { id: 3012, name: 'Hydeout Productions' },
];

const DEMO_STYLES = [
  { genre: 'Jazz', style: 'Hard Bop' },
  { genre: 'Jazz', style: 'Modal' },
  { genre: 'Jazz', style: 'Fusion' },
  { genre: 'Funk / Soul', style: 'Soul' },
  { genre: 'Funk / Soul', style: 'City Pop' },
  { genre: 'Funk / Soul', style: 'Neo Soul' },
  { genre: 'Hip Hop', style: 'Jazz-Rap' },
  { genre: 'Hip Hop', style: 'Instrumental' },
  { genre: 'Electronic', style: 'Ambient' },
  { genre: 'Electronic', style: 'IDM' },
  { genre: 'Rock', style: 'Art Rock' },
  { genre: 'Rock', style: 'New Wave' },
];

const ALBUM_WORDS_A = [
  'Midnight', 'Blue', 'Solar', 'Electric', 'Cosmic', 'Velvet', 'Quiet', 'Inner',
  'Neon', 'Golden', 'Silent', 'Pacific', 'Tokyo', 'Future', 'Warm', 'Deep',
];
const ALBUM_WORDS_B = [
  'Echoes', 'Horizons', 'Sketches', 'Sessions', 'Dreams', 'Voices', 'Grooves', 'Lights',
  'Suites', 'Reflections', 'Passages', 'Circuits', 'Memories', 'Moods', 'Waves', 'Stories',
];

export function seedDemoDatabase(db: AppDatabase, count = 180): void {
  clearCollectionData(db);
  setSetting(db, 'username', 'demo_collector');
  setSetting(db, 'is_demo_data', '1');

  const rand = mulberry32(20261226);

  // スケールテスト用にアーティスト・プロデューサー・レーベルを追加生成
  const artistPool = [...DEMO_ARTISTS];
  const producerPool = [...DEMO_PRODUCERS];
  const labelPool = [...DEMO_LABELS];
  if (count > 300) {
    for (let i = 0; i < Math.floor(count / 8); i++) {
      artistPool.push({ id: 10000 + i, name: `Artist #${i + 1}` });
    }
    for (let i = 0; i < Math.floor(count / 15); i++) {
      producerPool.push({ id: 20000 + i, name: `Producer #${i + 1}`, role: i % 3 === 0 ? 'Mixed By' : 'Producer' });
    }
    for (let i = 0; i < Math.floor(count / 25); i++) {
      labelPool.push({ id: 30000 + i, name: `Label #${i + 1}` });
    }
  }

  db.exec('BEGIN TRANSACTION;');
  try {
    const insertRelease = db.prepare(
      `INSERT INTO releases (
         instance_id, release_id, master_id, title, release_year, original_year,
         date_added, formats_json, genres_json, styles_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const insertMaster = db.prepare(
      `INSERT OR IGNORE INTO masters (master_id, original_year, main_release_id, title)
       VALUES (?, ?, ?, ?)`
    );

    for (let i = 0; i < count; i++) {
      const releaseId = 500000 + i;
      const instanceId = 700000 + i;
      // 15% は同一マスターの別プレス再発盤（master 統合テスト用！）
      const reuseMaster = i > 10 && rand() < 0.15;
      const masterId = reuseMaster ? 400000 + Math.floor(rand() * Math.min(i, 40)) : 400000 + i;

      const artist =
        i % 35 === 0
          ? DEMO_ARTISTS[DEMO_ARTISTS.length - 1] // Various Artists
          : artistPool[Math.floor(Math.pow(rand(), 1.35) * (artistPool.length - 1))];

      const primaryProd = producerPool[Math.floor(Math.pow(rand(), 1.5) * producerPool.length)];
      const secondaryProd = rand() < 0.45 ? producerPool[Math.floor(rand() * producerPool.length)] : null;
      const engineer = DEMO_PRODUCERS.find((p) => p.role === 'Recorded By')!;
      const label = labelPool[Math.floor(Math.pow(rand(), 1.3) * labelPool.length)];
      const stylePair = DEMO_STYLES[Math.floor(Math.pow(rand(), 1.2) * DEMO_STYLES.length)];

      // オリジナル年と再発プレス年を意図的にずらす（1959〜2024）
      const originalYear =
        stylePair.genre === 'Jazz'
          ? 1958 + Math.floor(rand() * 20)
          : stylePair.style === 'City Pop'
            ? 1976 + Math.floor(rand() * 12)
            : stylePair.genre === 'Hip Hop'
              ? 1991 + Math.floor(rand() * 18)
              : 1970 + Math.floor(rand() * 52);
      const releaseYear = rand() < 0.35 ? Math.min(2025, originalYear + 20 + Math.floor(rand() * 25)) : originalYear;

      const title = `${ALBUM_WORDS_A[i % ALBUM_WORDS_A.length]} ${ALBUM_WORDS_B[Math.floor(i / 3 + rand() * 5) % ALBUM_WORDS_B.length]} ${count > 300 ? i + 1 : ''}`.trim();
      const addedDate = new Date(Date.now() - Math.floor(rand() * 365 * 4) * 86400_000).toISOString();

      insertRelease.run(
        instanceId,
        releaseId,
        masterId,
        title,
        releaseYear,
        originalYear,
        addedDate,
        JSON.stringify([rand() < 0.85 ? 'Vinyl' : 'CD']),
        JSON.stringify([stylePair.genre]),
        JSON.stringify([stylePair.style])
      );
      insertMaster.run(masterId, originalYear, releaseId, title);

      const extraartists = [{ id: primaryProd.id, name: primaryProd.name, role: primaryProd.role }];
      if (secondaryProd && secondaryProd.id !== primaryProd.id) {
        extraartists.push({ id: secondaryProd.id, name: secondaryProd.name, role: secondaryProd.role });
      }
      if (stylePair.genre === 'Jazz' && rand() < 0.4) {
        extraartists.push({ id: engineer.id, name: engineer.name, role: engineer.role });
      }

      const detail: DiscogsReleaseDetail = {
        id: releaseId,
        master_id: masterId,
        title,
        year: releaseYear,
        artists: [{ id: artist.id, name: artist.name }],
        extraartists,
        labels: [{ id: label.id, name: label.name, catno: `CAT-${100 + (i % 900)}` }],
        formats: [{ name: rand() < 0.85 ? 'Vinyl' : 'CD', descriptions: ['LP', 'Album'] }],
        genres: [stylePair.genre],
        styles: [stylePair.style],
      };

      saveReleaseDetail(db, detail);
    }

    // サンプル Wantlist
    db.prepare('INSERT INTO wantlist (release_id, master_id, title) VALUES (?, ?, ?)').run(
      900005,
      800005,
      'Cosmic Echoes'
    );

    db.prepare(
      `UPDATE sync_state
          SET phase = 'done',
              mode = 'full',
              paused = 0,
              total_releases = ?,
              synced_releases = ?,
              total_masters = (SELECT COUNT(*) FROM masters),
              synced_masters = (SELECT COUNT(*) FROM masters),
              last_item_title = 'デモデータ読み込み完了',
              updated_at = datetime('now')
        WHERE id = 1`
    ).run(count, count);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const nowIso = new Date().toISOString();
  setSetting(db, 'last_full_sync_at', nowIso);
  setSetting(db, 'last_diff_sync_at', nowIso);
}

// CLI 実行時: tsx src/seedDemo.ts --count=5000
if (process.argv[1] && process.argv[1].endsWith('seedDemo.ts')) {
  const arg = process.argv.find((a) => a.startsWith('--count='));
  const count = arg ? Number(arg.slice('--count='.length)) : 180;
  const db = openDatabase();
  const t0 = Date.now();
  seedDemoDatabase(db, Number.isFinite(count) && count > 0 ? count : 180);
  console.log(`Seeded ${count} demo releases in ${Date.now() - t0}ms`);
  db.close();
}

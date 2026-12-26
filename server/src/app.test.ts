import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyExtraArtistRole,
  isVariousArtist,
  cleanDiscogsName,
} from '@discogs-graph/shared';
import { openDatabase, setSetting } from './db.js';
import { saveReleaseDetail } from './syncEngine.js';
import { buildGraph, formatYearBucket } from './graphBuilder.js';
import { buildBasisProfile, getRecommendations } from './recommender.js';
import { seedDemoDatabase } from './seedDemo.js';

describe('shared role classification & name helpers', () => {
  it('classifies core production roles accurately', () => {
    assert.equal(classifyExtraArtistRole('Producer'), 'core_production');
    assert.equal(classifyExtraArtistRole('Co-producer, Mixed By'), 'core_production');
    assert.equal(classifyExtraArtistRole('Executive Producer'), 'core_production');
    assert.equal(classifyExtraArtistRole('Arranged By'), 'core_production');
    assert.equal(classifyExtraArtistRole('Recorded By'), 'other_credit');
    assert.equal(classifyExtraArtistRole('Mastered By'), 'other_credit');
    assert.equal(classifyExtraArtistRole('Associate Producer'), 'other_credit');
  });

  it('detects Various Artists', () => {
    assert.equal(isVariousArtist(194, 'Anything'), true);
    assert.equal(isVariousArtist(999, 'Various Artists'), true);
    assert.equal(isVariousArtist(999, 'Miles Davis'), false);
  });

  it('strips Discogs numeric suffixes', () => {
    assert.equal(cleanDiscogsName('John Smith (2)'), 'John Smith');
    assert.equal(cleanDiscogsName('Blue Note'), 'Blue Note');
  });
});

describe('graphBuilder & person/master aggregation', () => {
  it('merges artist and producer sharing the same Discogs person ID into one node', () => {
    const db = openDatabase(':memory:');
    db.prepare(
      `INSERT INTO releases (instance_id, release_id, master_id, title, release_year, original_year, formats_json, genres_json, styles_json)
       VALUES (1, 100, 10, 'Album A', 2020, 1975, '["Vinyl"]', '["Electronic"]', '["Ambient"]')`
    ).run();
    db.prepare(
      `INSERT INTO releases (instance_id, release_id, master_id, title, release_year, original_year, formats_json, genres_json, styles_json)
       VALUES (2, 101, 11, 'Album B', 1977, 1977, '["Vinyl"]', '["Rock"]', '["Art Rock"]')`
    ).run();

    saveReleaseDetail(db, {
      id: 100,
      master_id: 10,
      title: 'Album A',
      year: 2020,
      artists: [{ id: 1023, name: 'Brian Eno' }],
      extraartists: [{ id: 2001, name: 'Engineer Guy', role: 'Recorded By' }],
      labels: [{ id: 500, name: 'Island Records' }],
      genres: ['Electronic'],
      styles: ['Ambient'],
    });
    saveReleaseDetail(db, {
      id: 101,
      master_id: 11,
      title: 'Album B',
      year: 1977,
      artists: [{ id: 1024, name: 'Talking Heads' }],
      extraartists: [{ id: 1023, name: 'Brian Eno', role: 'Producer' }],
      labels: [{ id: 501, name: 'Sire' }],
      genres: ['Rock'],
      styles: ['Art Rock'],
    });

    const g = buildGraph(db, {
      yearBin: 'decade',
      unit: 'master',
      includeVarious: false,
      includeOtherCredits: false,
      axes: ['work', 'person', 'label', 'decade', 'style'],
    });

    const eno = g.nodes.find((n) => n.id === 'person:1023');
    assert.ok(eno, 'Brian Eno node should exist');
    assert.equal(eno.personKind, 'both');
    assert.equal(eno.weight, 2);

    // other_credit はデフォルト非表示
    assert.equal(g.nodes.find((n) => n.id === 'person:2001'), undefined);

    // トグルON時は表示
    const gWithOther = buildGraph(db, {
      yearBin: 'decade',
      unit: 'master',
      includeVarious: false,
      includeOtherCredits: true,
      axes: ['work', 'person', 'label', 'decade', 'style'],
    });
    assert.ok(gWithOther.nodes.find((n) => n.id === 'person:2001'));

    // オリジナル年 (1975) が再発年 (2020) より優先されること
    const workA = g.nodes.find((n) => n.id === 'work:m:10');
    assert.equal(workA?.year, 1975);
    assert.equal(workA?.yearSource, 'master');

    db.close();
  });

  it('aggregates duplicate masters in master unit and separates weight in release unit', () => {
    const db = openDatabase(':memory:');
    for (const [inst, rel] of [[1, 100], [2, 101]]) {
      db.prepare(
        `INSERT INTO releases (instance_id, release_id, master_id, title, release_year, original_year, formats_json, genres_json, styles_json)
         VALUES (?, ?, 99, 'Kind of Blue', 1959, 1959, '["Vinyl"]', '["Jazz"]', '["Modal"]')`
      ).run(inst, rel);
      saveReleaseDetail(db, {
        id: rel,
        master_id: 99,
        title: 'Kind of Blue',
        year: 1959,
        artists: [{ id: 1, name: 'Miles Davis' }],
        labels: [{ id: 2, name: 'Columbia' }],
        genres: ['Jazz'],
        styles: ['Modal'],
      });
    }

    const gMaster = buildGraph(db, {
      yearBin: 'decade',
      unit: 'master',
      includeVarious: false,
      includeOtherCredits: false,
      axes: ['work', 'person'],
    });
    assert.equal(gMaster.nodes.filter((n) => n.type === 'work').length, 1);
    assert.equal(gMaster.nodes.find((n) => n.id === 'work:m:99')?.ownedCount, 2);
    assert.equal(gMaster.nodes.find((n) => n.id === 'person:1')?.weight, 1);

    const gRelease = buildGraph(db, {
      yearBin: 'decade',
      unit: 'release',
      includeVarious: false,
      includeOtherCredits: false,
      axes: ['work', 'person'],
    });
    assert.equal(gRelease.nodes.filter((n) => n.type === 'work').length, 2);
    assert.equal(gRelease.nodes.find((n) => n.id === 'person:1')?.weight, 2);

    db.close();
  });

  it('formats year buckets correctly', () => {
    assert.equal(formatYearBucket(1974, 'decade'), '1970s');
    assert.equal(formatYearBucket(1974, '5y'), '1970-74');
    assert.equal(formatYearBucket(1974, '1y'), '1974');
  });

  it('excludes Various Artists by default', () => {
    const db = openDatabase(':memory:');
    db.prepare(
      `INSERT INTO releases (instance_id, release_id, master_id, title, release_year, original_year, formats_json, genres_json, styles_json)
       VALUES (1, 200, 20, 'Best Hits', 1980, 1980, '["Vinyl"]', '["Pop"]', '["Synth-pop"]')`
    ).run();
    saveReleaseDetail(db, {
      id: 200,
      master_id: 20,
      title: 'Best Hits',
      year: 1980,
      artists: [{ id: 194, name: 'Various' }],
      labels: [{ id: 2, name: 'Label X' }],
    });

    const gHidden = buildGraph(db, {
      yearBin: 'decade',
      unit: 'master',
      includeVarious: false,
      includeOtherCredits: false,
      axes: ['work', 'person'],
    });
    assert.equal(gHidden.nodes.find((n) => n.id === 'person:194'), undefined);

    const gShown = buildGraph(db, {
      yearBin: 'decade',
      unit: 'master',
      includeVarious: true,
      includeOtherCredits: false,
      axes: ['work', 'person'],
    });
    assert.ok(gShown.nodes.find((n) => n.id === 'person:194'));
    db.close();
  });
});

describe('recommender transparency & demo mode', () => {
  it('returns clear basis labels and unit labels for global and selected node scopes', async () => {
    const db = openDatabase(':memory:');
    seedDemoDatabase(db, 60);
    setSetting(db, 'is_demo_data', '1');

    const globalRec = await getRecommendations(db, {
      scope: 'global',
      unit: 'master',
      vinylOnly: true,
      excludeIds: [],
    });
    assert.equal(globalRec.items.length, 3);
    assert.match(globalRec.basisLabel, /全体コレクション基準/);
    assert.match(globalRec.unitLabel, /マスター基準/);

    const profile = buildBasisProfile(db, {
      scope: 'node',
      scopeNodeId: 'decade:1970s',
      unit: 'release',
      vinylOnly: false,
      excludeIds: [],
    });
    assert.match(profile.basisLabel, /1970s/);
    assert.match(profile.unitLabel, /リリース基準/);

    // 5000枚シード前の基本チェック: reroll 除外が効くこと
    const rerollRec = await getRecommendations(db, {
      scope: 'global',
      unit: 'master',
      vinylOnly: true,
      excludeIds: globalRec.items.map((i) => i.id),
    });
    assert.equal(rerollRec.items.length, 3);
    assert.notEqual(rerollRec.items[0].id, globalRec.items[0].id);

    db.close();
  });
});

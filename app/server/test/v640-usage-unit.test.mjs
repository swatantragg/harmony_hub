// SK-V6.4.0: counting which stretches of which source files went into edits,
// from the editors' timelines and the links the footage went out on. One
// describe per gap the design had to close. Pure logic over the in-memory
// working set: no server, no Mongo, no Drive.

import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';

process.env.GCLOUD_SKIP_DOTENV = '1';
process.env.JWT_SECRET ??= 'v640-unit-test-key-material-long-enough';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/v640-unit-never-connected';

const { db } = await import('../src/db.js');
const usage = await import('../src/services/usage.js');
const { refreshManifest, recordDownloads } = await import('../src/services/share-manifest.js');
const { findOutputs, scanAsset, needsScan, signatureOf } = await import('../src/services/timeline-scan.js');

const T0 = Date.parse('2026-12-01T10:00:00Z');
const at = (minutes) => new Date(T0 + minutes * 60_000).toISOString();

const folder = (id, name, parentId = null) => ({
  _id: id, name, parentId, tags: [], driveFolderId: `drv_${id}`, deletedAt: null, createdAt: at(0),
});
const file = (id, name, folderId, extra = {}) => ({
  assetId: id, displayName: name, originalName: name, family: 'Video', type: 'Reel', mimeType: 'video/mp4',
  folderId, tags: [], durationSec: 600, chapters: [],
  drive: { fileId: `d_${id}`, name, sizeBytes: 1000, revisionId: `rev_${id}`, createdAt: at(0), trashed: false },
  availability: { status: 'AVAILABLE' }, isCurrent: true, deletedAt: null, createdAt: at(0), ...extra,
});
const ref = (name, ranges, extra = {}) => ({
  key: `${name.toLowerCase()}|${extra.mediaDurationSec ?? ''}`, name, names: [name], path: null,
  mediaDurationSec: null, ranges, rangeKnown: ranges.length > 0, absoluteTc: false, tracks: ['video'], ...extra,
});
const timeline = (id, name, folderId, refs, extra = {}) => file(id, name, folderId, {
  family: 'Document', type: 'Document', mimeType: 'application/xml', durationSec: null,
  drive: { fileId: `d_${id}`, name, sizeBytes: 500, revisionId: `rev_${id}`, createdAt: extra.arrived ?? at(600), trashed: false },
  timeline: { status: 'PARSED', kind: 'fcp7_xml', refs, shareIds: [], ...(extra.timeline ?? {}) },
});
const share = (id, target, targetId, extra = {}) => ({
  _id: id, target, targetId, targetName: id, token: `tok_${id}`, createdAt: at(0), expiresAt: null, revokedAt: null,
  items: [], folders: [], allowedEmails: [], ...extra,
});

const reset = () => { for (const k of Object.keys(db)) db[k] = []; };
const link = (asset, ...shareIds) => { asset.timeline.shareIds = shareIds; };
const byKey = (match, name) => match.refs.find((r) => r.name === name);

beforeEach(reset);

describe('gap 1 — a folder link changes after it went out', () => {
  test('every file it ever carried is kept, dated', () => {
    db.folders = [folder('f1', 'Shoot')];
    db.unfiled = [file('a', 'Interview.mp4', 'f1')];
    const s = share('s1', 'FOLDER', 'f1');
    db.shares = [s];
    refreshManifest(s, { now: at(1) });
    assert.equal(s.manifest.entries[0].addedAt, at(0), 'what it carried from the start is dated to the link');

    db.unfiled.push(file('b', 'Crowd.mp4', 'f1'));
    db.unfiled[0].folderId = 'elsewhere';
    db.unfiled[0].displayName = 'Interview (final).mp4';
    refreshManifest(s, { now: at(60) });
    const [a, b] = s.manifest.entries;
    assert.equal(a.removedAt, at(60), 'moved out: removed, not forgotten');
    assert.equal(b.addedAt, at(60));

    db.unfiled[0].folderId = 'f1';
    refreshManifest(s, { now: at(90) });
    assert.equal(a.removedAt, null, 'put back');
    assert.deepEqual(a.names, ['Interview.mp4', 'Interview (final).mp4'], 'the name the editor downloaded is still known');
  });

  test('a revoked link’s manifest is frozen; an old link gets one reconstructed', () => {
    db.folders = [folder('f1', 'Shoot')];
    db.unfiled = [file('a', 'Interview.mp4', 'f1')];
    const s = share('s1', 'FOLDER', 'f1', { revokedAt: at(5) });
    db.shares = [s];
    refreshManifest(s, { now: at(500) });
    assert.equal(s.manifest.reconstructed, true);
    db.unfiled.push(file('b', 'Later.mp4', 'f1'));
    assert.equal(refreshManifest(s, { now: at(600) }), false);
    assert.equal(s.manifest.entries.length, 1);
  });

  test('a file added after the link went out and after the edit arrived cannot be in the edit', () => {
    db.folders = [folder('f1', 'Shoot'), folder('del', 'Delivery')];
    db.unfiled = [file('a', 'Interview.mp4', 'f1'), timeline('t', 'Cut.xml', 'del', [ref('Interview.mp4', [[0, 5]]), ref('Late.mp4', [[0, 5]])], { arrived: at(100) })];
    const s = share('s1', 'FOLDER', 'f1');
    db.shares = [s];
    refreshManifest(s, { now: at(1) });
    db.unfiled.push(file('late', 'Late.mp4', 'f1', { drive: { fileId: 'd_late', createdAt: at(200) } }));
    refreshManifest(s, { now: at(200) });
    const tl = db.unfiled.find((x) => x.assetId === 't');
    link(tl, 's1');
    const m = usage.matchTimeline(tl);
    assert.equal(byKey(m, 'Interview.mp4').status, 'matched');
    assert.equal(byKey(m, 'Late.mp4').status, 'unmatched');
  });

  test('downloads through a link are counted per file', () => {
    db.folders = [folder('f1', 'Shoot')];
    db.unfiled = [file('a', 'Interview.mp4', 'f1')];
    const s = share('s1', 'FOLDER', 'f1');
    db.shares = [s];
    recordDownloads(s, ['a'], { now: at(3) });
    recordDownloads(s, ['a'], { now: at(4) });
    assert.equal(s.manifest.entries[0].downloads, 2);
    assert.equal(s.manifest.entries[0].lastDownloadedAt, at(4));
  });
});

describe('gap 2 — the delivery is not a source', () => {
  test('the final video uploaded beside the timeline, even in the shared folder, is never matched', () => {
    db.folders = [folder('f1', 'Shoot')];
    db.unfiled = [
      file('a', 'Interview.mp4', 'f1'),
      file('out', 'Reel final.mp4', 'f1', { durationSec: 30, drive: { fileId: 'd_out', createdAt: at(599) } }),
      timeline('t', 'Reel final.xml', 'f1', [ref('Interview.mp4', [[0, 5]]), ref('Reel final.mp4', [[0, 30]])]),
    ];
    db.shares = [share('s1', 'FOLDER', 'f1')];
    const tl = db.unfiled[2];
    link(tl, 's1');
    const cands = usage.candidateSources(tl, ['s1']);
    assert.deepEqual([...cands.keys()], ['a']);
    assert.equal(usage.guessOutput(tl), 'out', 'and it is taken for the finished edit');
  });
});

describe('gap 3 — every version is an edit; only a final video is usage', () => {
  const setup = () => {
    db.folders = [folder('f1', 'Shoot'), folder('del', 'Delivery')];
    db.unfiled = [
      file('a', 'Interview.mp4', 'f1'),
      timeline('v1', 'Reel v1.xml', 'del', [ref('Interview.mp4', [[0, 10]])], { arrived: at(600) }),
      timeline('v2', 'Reel v2 FINAL.xml', 'del', [ref('Interview.mp4', [[100, 110]])], { arrived: at(900) }),
    ];
    db.shares = [share('s1', 'FOLDER', 'f1')];
    for (const id of ['v1', 'v2']) link(db.unfiled.find((x) => x.assetId === id), 's1');
    usage.chainDeliverables(db.unfiled[2]);
  };

  test('the versions are tied together, and each counts as an edit', () => {
    setup();
    const [, v1, v2] = db.unfiled;
    assert.equal(v1.timeline.supersededBy, 'v2');
    assert.equal(v1.timeline.deliverableId, v2.timeline.deliverableId);
    assert.equal(usage.timelineState(v1), 'SUPERSEDED');
    const u = usage.assetUsage(db.unfiled[0]);
    assert.equal(u.edits, 2);
    assert.equal(u.usage, 0, 'no final video yet');
    assert.deepEqual(u.segments, [{ startSec: 0, endSec: 10, count: 1, finals: 0 }, { startSec: 100, endSec: 110, count: 1, finals: 0 }]);
    assert.deepEqual(u.versions.map((v) => [v.timelineAssetId, v.versionNo, v.versionCount]), [['v2', 2, 2], ['v1', 1, 2]]);
  });

  test('delete a version and it stops counting', () => {
    setup();
    db.unfiled[2].deletedAt = at(1000);
    const u = usage.assetUsage(db.unfiled[0]);
    assert.equal(u.edits, 1);
    assert.deepEqual(u.segments.map((x) => x.startSec), [0]);
  });

  test('revision stems ignore versions, finals and dates', () => {
    assert.equal(usage.stemOf('Reel v1.xml'), usage.stemOf('Reel_V2 FINAL (1).xml'));
    assert.equal(usage.stemOf('Promo 2026-12-01 rev3.xml'), 'promo');
    assert.notEqual(usage.stemOf('Promo A.xml'), usage.stemOf('Promo B.xml'));
  });
});

describe('usage goes up when the finished video is set to final', () => {
  const video = (id, name, min, extra = {}) => file(id, name, 'del', {
    durationSec: 30, drive: { fileId: `d_${id}`, name, sizeBytes: 1, createdAt: at(min) }, ...extra,
  });
  const setup = () => {
    db.folders = [folder('f1', 'Shoot'), folder('del', 'Delivery')];
    db.unfiled = [
      file('a', 'Interview.mp4', 'f1'),
      video('out1', 'Reel v1.mp4', 600), video('out2', 'Reel v2.mp4', 900),
      timeline('v1', 'Reel v1.xml', 'del', [ref('Interview.mp4', [[0, 10]])], { arrived: at(600), timeline: { outputAssetId: 'out1', shareIds: ['s1'] } }),
      timeline('v2', 'Reel v2.xml', 'del', [ref('Interview.mp4', [[100, 110]])], { arrived: at(900), timeline: { outputAssetId: 'out2', shareIds: ['s1'] } }),
    ];
    db.shares = [share('s1', 'FOLDER', 'f1')];
    usage.chainDeliverables(by('v2'));
  };
  const by = (id) => db.unfiled.find((x) => x.assetId === id);
  const now = () => { const u = usage.assetUsage(by('a')); return [u.usage, u.edits]; };

  test('none final: 0 and 2. One final: 1 and 2. Both final: 2 and 2. Taken back: down again', () => {
    setup();
    assert.deepEqual(now(), [0, 2]);
    by('out2').contentStage = 'Final approved assets';
    assert.deepEqual(now(), [1, 2]);
    by('out1').contentStage = 'Final approved assets';
    assert.deepEqual(now(), [2, 2], 'two versions both final are two');
    by('out1').contentStage = 'Edited';
    assert.deepEqual(now(), [1, 2]);
  });

  test('a published video is still final; any other stage is not', () => {
    setup();
    by('out2').contentStage = 'Published / used assets';
    assert.deepEqual(now(), [1, 2]);
    for (const stage of ['In Editing', 'Edited', 'Raw uploaded material', null]) {
      by('out2').contentStage = stage;
      assert.deepEqual(now(), [0, 2], String(stage));
    }
  });

  test('the versions say which video they are and whether it is final, finals first', () => {
    setup();
    by('out1').contentStage = 'Final approved assets';
    const u = usage.assetUsage(by('a'));
    assert.deepEqual(u.versions.map((v) => [v.output.name, v.final, v.versionNo]), [['Reel v1.mp4', true, 1], ['Reel v2.mp4', false, 2]]);
    assert.deepEqual(u.segments.map((x) => [x.startSec, x.count, x.finals]), [[0, 1, 1], [100, 1, 0]]);
    assert.equal(u.finalSec, 10);
    assert.equal(u.usedSec, 20);
  });

  test('a final video deleted to save space still counts — binned, or purged for good', () => {
    setup();
    by('out2').contentStage = 'Final approved assets';
    by('out2').deletedAt = at(2000);
    assert.deepEqual(now(), [1, 2]);
    assert.equal(usage.assetUsage(by('a')).versions[0].output.deleted, true);
    assert.equal(usage.rememberOutput(by('out2')), 1);
    db.unfiled = db.unfiled.filter((x) => x.assetId !== 'out2');
    assert.deepEqual(now(), [1, 2]);
    assert.equal(usage.assetUsage(by('a')).versions[0].output.name, 'Reel v2.mp4');
  });

  test('the XML and the EDL of one video are one version, and so is one export uploaded twice', () => {
    setup();
    db.unfiled.push(timeline('edl', 'Reel v2.edl', 'del', [ref('Interview.mp4', [[100, 110]])], { arrived: at(905), timeline: { outputAssetId: 'out2', shareIds: ['s1'] } }));
    assert.deepEqual(now(), [0, 2]);
    const twin = (id) => {
      const t = timeline(id, 'Other.xml', 'del', [ref('Interview.mp4', [[5, 6]])], { arrived: at(950), timeline: { shareIds: ['s1'] } });
      t.drive.md5 = 'same-bytes';
      return t;
    };
    db.unfiled.push(twin('x1'), twin('x2'));
    assert.deepEqual(now(), [0, 3]);
  });

  test('one video guessed for two versions belongs to the newer one', () => {
    setup();
    by('v1').timeline.outputAssetId = 'out2';
    by('out2').contentStage = 'Final approved assets';
    const u = usage.assetUsage(by('a'));
    assert.deepEqual([u.usage, u.edits], [1, 2]);
    assert.deepEqual(u.versions.find((v) => v.final).ranges, [[100, 110]]);
  });
});

describe('the content stage of the timeline file itself makes an edit final', () => {
  const FINAL = ['Final approved assets', 'Published / used assets'];
  const NOT = ['Raw uploaded material', 'In Editing', 'Edited', null, undefined, '', 'final approved assets'];
  const by = (id) => db.unfiled.find((x) => x.assetId === id);
  const now = (id) => { const u = usage.assetUsage(by(id)); return [u.usage, u.edits]; };
  const setup = (output = null) => {
    db.folders = [folder('f1', 'Shoot'), folder('del', 'Delivery')];
    db.unfiled = [
      file('vid', 'Interview.mp4', 'f1'),
      file('aud', 'Music.wav', 'f1', { family: 'Audio', mimeType: 'audio/wav' }),
      file('img', 'Logo.png', 'f1', { family: 'Image', mimeType: 'image/png', durationSec: null }),
      file('idle', 'Unused.mp4', 'f1'),
      file('out', 'Promo v1.mp4', 'del', { durationSec: 30 }),
      timeline('t1', 'Promo v1.xml', 'del', [
        ref('Interview.mp4', [[0, 10]]), ref('Music.wav', [[5, 25]], { tracks: ['audio'] }), ref('Logo.png', [[0, 3]]),
      ], { timeline: { folderIds: ['f1'], outputAssetId: output } }),
    ];
  };

  for (const stage of FINAL) {
    test(`${stage}: one Usage on the video, the audio and the picture, with no finished video at all`, () => {
      setup();
      for (const id of ['vid', 'aud', 'img']) assert.deepEqual(now(id), [0, 1], id);
      by('t1').contentStage = stage;
      for (const id of ['vid', 'aud', 'img']) assert.deepEqual(now(id), [1, 1], id);
      assert.deepEqual(now('idle'), [0, 0], 'a file the edit never used gains nothing');
      const sum = usage.timelineSummary(by('t1'));
      assert.deepEqual([sum.final, sum.stage, sum.output], [true, stage, null]);
    });
  }

  test('any other stage does not count, and takes it off again', () => {
    for (const stage of NOT) {
      setup();
      by('t1').contentStage = FINAL[0];
      assert.deepEqual(now('aud'), [1, 1]);
      by('t1').contentStage = stage;
      for (const id of ['vid', 'aud', 'img']) assert.deepEqual(now(id), [0, 1], `${stage} ${id}`);
    }
  });

  test('the timeline and its video: either one final is one Usage, both are still one', () => {
    for (const t of [...FINAL, 'Edited']) {
      for (const v of [...FINAL, 'Edited']) {
        setup('out');
        by('t1').contentStage = t;
        by('out').contentStage = v;
        assert.deepEqual(now('vid'), [FINAL.includes(t) || FINAL.includes(v) ? 1 : 0, 1], `timeline ${t}, video ${v}`);
      }
    }
  });

  test('a source file’s own stage says nothing about use', () => {
    setup();
    by('vid').contentStage = FINAL[0];
    by('aud').contentStage = FINAL[1];
    assert.deepEqual([now('vid'), now('aud')], [[0, 1], [0, 1]]);
  });

  test('v1 and v2 both final by their timelines are two, though one video came back', () => {
    setup('out');
    db.unfiled.push(timeline('t2', 'Promo v2.xml', 'del', [ref('Interview.mp4', [[20, 30]])], { arrived: at(900), timeline: { folderIds: ['f1'], outputAssetId: 'out' } }));
    by('out').contentStage = FINAL[0];
    assert.deepEqual(now('vid'), [1, 2], 'the video is the newer version’s');
    const badge = (id) => { const s = usage.timelineSummary(by(id)); return [s.final, s.ownsOutput]; };
    assert.deepEqual([badge('t1'), badge('t2')], [[false, false], [true, true]], 'the badges say what the count says');
    by('t1').contentStage = FINAL[1];
    assert.deepEqual(now('vid'), [2, 2]);
    assert.deepEqual(badge('t1'), [true, false]);
  });

  test('the XML and the EDL of one video, one of them final: one version, final', () => {
    setup('out');
    db.unfiled.push(timeline('edl', 'Promo v1.edl', 'del', [ref('Interview.mp4', [[0, 10]])], { arrived: at(605), timeline: { folderIds: ['f1'], outputAssetId: 'out' } }));
    by('edl').contentStage = FINAL[0];
    assert.deepEqual(now('vid'), [1, 1]);
  });

  test('final with no source chosen counts nowhere, until it is chosen', () => {
    setup();
    by('t1').timeline.folderIds = [];
    by('t1').contentStage = FINAL[0];
    assert.deepEqual(now('vid'), [0, 0]);
    assert.equal(usage.timelineSummary(by('t1')).final, true);
    by('t1').timeline.folderIds = ['f1'];
    assert.deepEqual(now('vid'), [1, 1]);
  });

  test('a timeline that is deleted, binned or unreadable stops counting, final or not', () => {
    for (const spoil of [
      (t) => { t.deletedAt = at(3000); }, (t) => { t.availability = { status: 'TRASHED' }; }, (t) => { t.timeline.status = 'UNREADABLE'; },
    ]) {
      setup();
      by('t1').contentStage = FINAL[0];
      spoil(by('t1'));
      assert.deepEqual(now('vid'), [0, 0]);
    }
  });

  test('the stretches and the library ranking say final too', () => {
    setup();
    by('t1').contentStage = FINAL[0];
    const u = usage.assetUsage(by('vid'));
    assert.deepEqual(u.segments.map((s) => [s.startSec, s.endSec, s.finals]), [[0, 10, 1]]);
    for (const [family, id] of [['Video', 'vid'], ['Audio', 'aud'], ['Image', 'img']]) {
      assert.deepEqual(usage.topUsage({ limit: 5, family }).files.map((f) => [f.assetId, f.usage]), [[id, 1]], family);
    }
  });
});

describe('which video came back with a timeline', () => {
  const put = (id, name, min, extra = {}) => file(id, name, 'f1', { drive: { fileId: `d_${id}`, name, sizeBytes: 1, createdAt: at(min) }, ...extra });
  test('footage, edit and timeline put in one folder together: the edit is found, and the footage still counts', () => {
    db.folders = [folder('f1', 'Job')];
    const tl = timeline('t', 'Reel v1.xml', 'f1', [ref('Interview.mp4', [[0, 5]], { mediaDurationSec: 600 })], { arrived: at(602) });
    db.unfiled = [put('a', 'Interview.mp4', 600), put('out', 'Reel v1.mp4', 601, { durationSec: 30 }), tl];
    tl.timeline.outputAssetId = usage.guessOutput(tl);
    assert.equal(tl.timeline.outputAssetId, 'out');
    usage.attachFolders(tl, ['f1']);
    const u = usage.assetUsage(db.unfiled[0]);
    assert.equal(u.edits, 1);
  });
  test('a file the timeline uses is never taken for its video; nor another version’s, nor one of several strangers', () => {
    db.folders = [folder('f1', 'Job')];
    const tl = timeline('t', 'Reel v1.xml', 'f1', [ref('Interview.mp4', [[0, 5]])], { arrived: at(602) });
    db.unfiled = [put('a', 'Interview.mp4', 600), tl];
    assert.equal(usage.guessOutput(tl), null);
    db.unfiled.push(put('v2', 'Reel v2.mp4', 603));
    assert.equal(usage.guessOutput(tl), null);
    db.unfiled.push(put('s1', 'Crowd.mp4', 600), put('s2', 'Street.mp4', 600));
    assert.equal(usage.guessOutput(tl), null);
  });
  test('a video that reaches Drive after its timeline is found by a later look', () => {
    db.folders = [folder('f1', 'Job')];
    const tl = timeline('t', 'Reel v1.xml', 'f1', [ref('Interview.mp4', [[0, 5]])], { arrived: at(600) });
    db.unfiled = [tl];
    assert.equal(findOutputs({ now: T0 + 601 * 60_000 }), 0);
    db.unfiled.push(put('out', 'Reel v1.mp4', 610));
    assert.equal(findOutputs({ now: T0 + 615 * 60_000 }), 1);
    assert.equal(tl.timeline.outputAssetId, 'out');
    tl.timeline.outputAssetId = null;
    tl.timeline.outputManual = true;
    assert.equal(findOutputs({ now: T0 + 615 * 60_000 }), 0, 'somebody said there is none');
  });
});

describe('folders instead of a link', () => {
  // Six videos kept in two folders, beside other folders with files of the same length.
  const setup = () => {
    db.folders = [folder('shoot', 'Shoot'), folder('d1', 'Day 1', 'shoot'), folder('d2', 'Day 2', 'shoot'), folder('x', 'Elsewhere'), folder('del', 'Delivery')];
    const names = ['A', 'B', 'C', 'D', 'E', 'F'];
    db.unfiled = [
      ...names.map((n, i) => file(n, `Clip ${n}.mp4`, i < 4 ? 'd1' : 'd2', { durationSec: 100 + i * 10 })),
      file('same-length', 'Unrelated.mp4', 'x', { durationSec: 100 }),
      timeline('t', 'Cut.xml', 'del', names.map((n, i) => ref(`Clip ${n}.mp4`, [[0, 5]], { mediaDurationSec: 100 + i * 10 }))),
    ];
    return db.unfiled.at(-1);
  };

  test('the folders its files are in are suggested, and no other', () => {
    const s = usage.suggestFolders(setup());
    assert.deepEqual(s.recommended, ['d1', 'd2']);
    assert.equal(s.coveredRefs, 6);
    assert.deepEqual(s.folders.map((f) => [f.name, f.covers, f.path, f.fileCount]), [['Day 1', 4, 'Shoot / Day 1', 4], ['Day 2', 2, 'Shoot / Day 2', 2]]);
  });

  test('a file of the right length beats one that only has the name', () => {
    const tl = setup();
    db.unfiled.push(file('a-copy', 'Clip A.mp4', 'x', { durationSec: 33 }));
    assert.deepEqual(usage.suggestFolders(tl).recommended, ['d1', 'd2']);
  });

  test('attached to two folders with no link at all, all six count; the folder above them does as well', () => {
    const tl = setup();
    assert.equal(usage.timelineState(tl), 'NEEDS_LINK');
    usage.attachFolders(tl, ['d1', 'd2']);
    assert.equal(usage.matchTimeline(tl).stats.matched, 6);
    assert.equal(usage.timelineState(tl), 'LINKED');
    assert.equal(usage.assetUsage(db.unfiled[0]).edits, 1);
    usage.attachFolders(tl, ['shoot']);
    assert.equal(usage.matchTimeline(tl).stats.matched, 6);
  });

  test('a folder and a link together', () => {
    const tl = setup();
    db.shares = [share('s1', 'FOLDER', 'd2')];
    tl.timeline.shareIds = ['s1'];
    usage.attachFolders(tl, ['d1']);
    assert.equal(usage.matchTimeline(tl).stats.matched, 6);
  });

  test('renamed, or moved out of the folder, afterwards: still the file the edit used', () => {
    const tl = setup();
    usage.attachFolders(tl, ['d1', 'd2']);
    const a = db.unfiled[0];
    Object.assign(a, { displayName: 'Hero shot.mp4', originalName: 'Hero shot.mp4', folderId: 'x' });
    a.drive.name = 'Hero shot.mp4';
    const r = byKey(usage.matchTimeline(tl), 'Clip A.mp4');
    assert.equal(r.sourceAssetId, 'A');
    assert.equal(usage.assetUsage(a).edits, 1);
  });

  test('only files the timeline could be naming are kept on it', () => {
    const tl = setup();
    for (let i = 0; i < 50; i += 1) db.unfiled.push(file(`n${i}`, `Noise ${i}.mp4`, 'd1', { durationSec: 9000 + i * 10 }));
    usage.attachFolders(tl, ['d1']);
    assert.equal(tl.timeline.folderFiles.d1.length, 4);
  });

  test('versions attached to the same folder, or one to a folder and one to a link, are one edit', () => {
    const tl = setup();
    const v2 = timeline('t2', 'Cut v2.xml', 'del', [...tl.timeline.refs], { arrived: at(700) });
    db.unfiled.push(v2);
    usage.attachFolders(tl, ['d1', 'd2']);
    db.shares = [share('s1', 'FOLDER', 'shoot')];
    v2.timeline.shareIds = ['s1'];
    usage.chainDeliverables(v2);
    assert.equal(tl.timeline.supersededBy, 't2');
  });
});

describe('pictures', () => {
  const picture = (id, name, folderId) => file(id, name, folderId, { family: 'Image', type: 'Photo', mimeType: 'image/jpeg', durationSec: null });
  const setup = () => {
    db.folders = [folder('f1', 'Stills'), folder('del', 'Delivery')];
    db.unfiled = [
      picture('p', 'Cover.jpg', 'f1'),
      file('v', 'Cover.mp4', 'f1', { durationSec: 12 }),
      // Premiere gives a still a length of its own, which means nothing.
      timeline('t', 'Cut.xml', 'del', [ref('Cover.jpg', [[3599, 3604]], { mediaDurationSec: 43200 }), ref('Cover.mp4', [[0, 4]], { mediaDurationSec: 12 })]),
    ];
    usage.attachFolders(db.unfiled[2], ['f1']);
    return db.unfiled[2];
  };
  test('a picture counts as used, with no stretch of it; a video of the same name is told apart', () => {
    const tl = setup();
    const m = usage.matchTimeline(tl);
    assert.equal(byKey(m, 'Cover.jpg').sourceAssetId, 'p');
    assert.equal(byKey(m, 'Cover.jpg').still, true);
    assert.equal(byKey(m, 'Cover.mp4').sourceAssetId, 'v');
    const u = usage.assetUsage(db.unfiled[0]);
    assert.deepEqual([u.usage, u.edits, u.still], [0, 1, true]);
    assert.deepEqual(u.segments, []);
    assert.equal(u.editsWithoutRanges, 0);
  });
  test('set to final, it is used in one final video', () => {
    const tl = setup();
    db.unfiled.push(file('out', 'Cut.mp4', 'del', { contentStage: 'Final approved assets' }));
    tl.timeline.outputAssetId = 'out';
    assert.equal(usage.assetUsage(db.unfiled[0]).usage, 1);
    assert.deepEqual(usage.topUsage({ family: 'Image' }).files.map((f) => [f.assetId, f.usage, f.edits]), [['p', 1, 1]]);
  });
});

describe('gap 4 — two files with one name', () => {
  const setup = (durA, durB) => {
    db.folders = [folder('f1', 'Day 1'), folder('f2', 'Day 2'), folder('del', 'Delivery')];
    db.unfiled = [
      file('a', 'Interview.mp4', 'f1', { durationSec: durA }),
      file('b', 'Interview.mp4', 'f2', { durationSec: durB }),
      timeline('t', 'Cut.xml', 'del', [ref('Interview.mp4', [[0, 5]], { mediaDurationSec: 900.04 })]),
    ];
    db.shares = [share('s1', 'FOLDER', 'f1'), share('s2', 'FOLDER', 'f2')];
    link(db.unfiled[2], 's1', 's2');
    return db.unfiled[2];
  };

  test('the length tells them apart', () => {
    const tl = setup(600, 900);
    const r = byKey(usage.matchTimeline(tl), 'Interview.mp4');
    assert.equal(r.status, 'matched');
    assert.equal(r.method, 'name_duration');
    assert.equal(r.sourceAssetId, 'b');
  });

  test('same length: asked, from the links’ files only — and the answer is kept', () => {
    const tl = setup(900, 900);
    const r = byKey(usage.matchTimeline(tl), 'Interview.mp4');
    assert.equal(r.status, 'ambiguous');
    assert.deepEqual(r.candidates.map((c) => c.assetId).sort(), ['a', 'b']);
    const { stats } = usage.matchTimeline(tl);
    assert.equal(stats.matchRate, 0);
    assert.equal(stats.foundRate, 1, 'found in the links, just not settled: no evidence of a wrong link');
    tl.timeline.resolutions = { [r.key]: { action: 'asset', assetId: 'a' } };
    const after = byKey(usage.matchTimeline(tl), 'Interview.mp4');
    assert.equal(after.status, 'matched');
    assert.equal(after.method, 'manual');
    assert.equal(after.sourceAssetId, 'a');
  });
});

describe('gap 5 — renamed on the editor’s machine', () => {
  test('inside the link, a length no other file has is enough', () => {
    db.folders = [folder('f1', 'Shoot'), folder('del', 'Delivery')];
    db.unfiled = [
      file('a', 'Interview long.mp4', 'f1', { durationSec: 1234 }),
      file('b', 'Crowd.mp4', 'f1', { durationSec: 600 }),
      timeline('t', 'Cut.xml', 'del', [ref('clip_0001.mp4', [[3, 9]], { mediaDurationSec: 1233.6 })]),
    ];
    db.shares = [share('s1', 'FOLDER', 'f1')];
    link(db.unfiled[2], 's1');
    const r = usage.matchTimeline(db.unfiled[2]).refs[0];
    assert.equal(r.method, 'duration');
    assert.equal(r.sourceAssetId, 'a');
    assert.match(r.note, /renamed/);
  });

  test('a download’s copy number is not a rename', () => {
    db.folders = [folder('f1', 'Shoot'), folder('del', 'Delivery')];
    db.unfiled = [file('a', 'Interview.mp4', 'f1'), timeline('t', 'Cut.xml', 'del', [ref('Interview (1).mp4', [[0, 2]])])];
    db.shares = [share('s1', 'FOLDER', 'f1')];
    link(db.unfiled[1], 's1');
    assert.equal(usage.matchTimeline(db.unfiled[1]).refs[0].sourceAssetId, 'a');
  });
});

describe('gap 6 — footage that never came from these links', () => {
  test('unmatched files get library suggestions, or are marked external', () => {
    db.folders = [folder('f1', 'Shoot'), folder('lib', 'Music'), folder('del', 'Delivery')];
    db.unfiled = [
      file('a', 'Interview.mp4', 'f1'),
      file('m', 'Theme.mp3', 'lib', { family: 'Audio', mimeType: 'audio/mpeg', durationSec: 180 }),
      timeline('t', 'Cut.xml', 'del', [ref('Interview.mp4', [[0, 5]]), ref('Theme.mp3', [[0, 30]]), ref('Stock city.mov', [[0, 4]])]),
    ];
    db.shares = [share('s1', 'FOLDER', 'f1')];
    const tl = db.unfiled[2];
    link(tl, 's1');
    let m = usage.matchTimeline(tl, { suggest: true });
    assert.equal(byKey(m, 'Theme.mp3').status, 'unmatched');
    assert.deepEqual(byKey(m, 'Theme.mp3').suggestions.map((s) => s.assetId), ['m']);
    assert.equal(m.stats.matchRate, 0.333);

    tl.timeline.resolutions = {
      [byKey(m, 'Theme.mp3').key]: { action: 'asset', assetId: 'm' },
      [byKey(m, 'Stock city.mov').key]: { action: 'external' },
    };
    m = usage.matchTimeline(tl);
    assert.equal(byKey(m, 'Theme.mp3').inLinks, false, 'placed by a person, outside the links');
    assert.equal(m.stats.external, 1);
    assert.equal(m.stats.matchRate, 1, 'external files are not held against the links');
    assert.equal(usage.timelineState(tl), 'LINKED');
  });
});

describe('chapter downloads map back onto the source', () => {
  test('“Song - Chorus (1m05s-1m32s).mp4” is Song from 65 s, held inside the chapter', () => {
    db.folders = [folder('f1', 'Shoot'), folder('del', 'Delivery')];
    db.unfiled = [
      file('a', 'Podcast Ep12.mp4', 'f1', { durationSec: 3600 }),
      timeline('t', 'Short.xml', 'del', [ref('Podcast Ep12 - Best bit - Chorus (1m05s-1m32s).mp4', [[0, 10], [20, 40]], { mediaDurationSec: 27 })]),
    ];
    db.shares = [share('s1', 'FOLDER', 'f1')];
    link(db.unfiled[1], 's1');
    const r = usage.matchTimeline(db.unfiled[1]).refs[0];
    assert.equal(r.method, 'chapter_clip');
    assert.equal(r.sourceAssetId, 'a');
    assert.deepEqual(r.ranges, [[65, 75], [85, 92]]);
  });
});

describe('an EDL from a file with timecode of its own', () => {
  test('the file counts as used; the ranges are not guessed', () => {
    db.folders = [folder('f1', 'Shoot'), folder('del', 'Delivery')];
    db.unfiled = [
      file('a', 'A001.mov', 'f1', { durationSec: 600 }),
      timeline('t', 'Cut.edl', 'del', [ref('A001.mov', [[36000, 36005]], { absoluteTc: true })]),
    ];
    db.shares = [share('s1', 'FOLDER', 'f1')];
    link(db.unfiled[1], 's1');
    const r = usage.matchTimeline(db.unfiled[1]).refs[0];
    assert.equal(r.status, 'matched');
    assert.equal(r.rangeKnown, false);
    assert.match(r.rangeProblem, /timecode/);
    const u = usage.assetUsage(db.unfiled[0]);
    assert.equal(u.edits, 1);
    assert.equal(u.editsWithoutRanges, 1);
  });
});

describe('what the usage panel shows', () => {
  test('coverage, chapters and unnamed hot stretches', () => {
    db.folders = [folder('f1', 'Shoot'), folder('del', 'Delivery')];
    const src = file('a', 'Interview.mp4', 'f1', {
      chapters: [{ id: 'ch1', title: 'Intro', startSec: 0, endSec: 20, downloads: 4 }, { id: 'ch2', title: 'Outro', startSec: 500, endSec: 600 }],
    });
    db.unfiled = [
      src,
      timeline('t1', 'Promo.xml', 'del', [ref('Interview.mp4', [[5, 15], [100, 110]])], { arrived: at(600) }),
      timeline('t2', 'Teaser.xml', 'del', [ref('Interview.mp4', [[10, 12], [100, 104]])], { arrived: at(700) }),
    ];
    const s = share('s1', 'FOLDER', 'f1');
    db.shares = [s];
    for (const id of ['t1', 't2']) link(db.unfiled.find((x) => x.assetId === id), 's1');
    recordDownloads(s, ['a']);

    const u = usage.assetUsage(src);
    assert.equal(u.edits, 2);
    assert.deepEqual(u.segments, [
      { startSec: 5, endSec: 10, count: 1, finals: 0 },
      { startSec: 10, endSec: 12, count: 2, finals: 0 },
      { startSec: 12, endSec: 15, count: 1, finals: 0 },
      { startSec: 100, endSec: 104, count: 2, finals: 0 },
      { startSec: 104, endSec: 110, count: 1, finals: 0 },
    ]);
    assert.equal(u.peak, 2);
    assert.deepEqual(u.chapters.map((c) => [c.title, c.usage, c.edits]), [['Intro', 0, 2], ['Outro', 0, 0]]);
    assert.deepEqual(u.hotZones, [{ startSec: 100, endSec: 110, count: 2, finals: 0 }], 'used in two edits, and no chapter names it');
    assert.equal(u.linkDownloads, 1);
    assert.equal(u.usedSec, 20);

    const top = usage.topUsage();
    assert.equal(top.files[0].assetId, 'a');
    assert.equal(top.chapters[0].title, 'Intro');
  });
});

describe('choosing links', () => {
  test('the smallest set of links that accounts for the edit', () => {
    db.folders = [folder('f1', 'Day 1'), folder('f2', 'Day 2'), folder('f3', 'Day 3'), folder('del', 'Delivery')];
    db.unfiled = [
      file('a', 'Interview.mp4', 'f1'), file('b', 'Crowd.mp4', 'f2'), file('c', 'Unrelated.mp4', 'f3'),
      timeline('t', 'Cut.xml', 'del', [ref('Interview.mp4', [[0, 5]]), ref('Crowd.mp4', [[0, 5]])]),
    ];
    db.shares = [share('s1', 'FOLDER', 'f1'), share('s2', 'FOLDER', 'f2'), share('s3', 'FOLDER', 'f3'), share('both', 'BUNDLE', null, { items: [{ assetId: 'a' }, { assetId: 'b' }], createdAt: at(-10) })];
    const s = usage.suggestLinks(db.unfiled[3]);
    assert.deepEqual(s.recommended, ['both'], 'one link that carried both beats two that carried one each');
    assert.equal(s.coveredRefs, 2);
    assert.ok(!s.links.some((l) => l.shareId === 's3'));
  });

  test('several files of the same length are no evidence for a link', () => {
    db.folders = [folder('f1', 'Day 1'), folder('del', 'Delivery')];
    db.unfiled = [file('a', 'One.mp4', 'f1'), file('b', 'Two.mp4', 'f1'), timeline('t', 'Cut.xml', 'del', [ref('x.mp4', [[0, 5]], { mediaDurationSec: 600 })])];
    db.shares = [share('s1', 'FOLDER', 'f1')];
    assert.deepEqual(usage.suggestLinks(db.unfiled[2]).recommended, []);
  });
});

describe('reading timelines that arrive in Drive', () => {
  const XML = (name) => Buffer.from(`<?xml version="1.0"?><xmeml version="4"><sequence><name>S</name><rate><timebase>25</timebase></rate><media><video><track>
<clipitem><in>0</in><out>250</out><file id="f1"><name>${name}</name><rate><timebase>25</timebase></rate><duration>15000</duration></file></clipitem>
</track></video></media></sequence></xmeml>`);

  test('dropped into the shared folder: attached to that link by itself; read again when replaced, decisions kept', async () => {
    db.folders = [folder('f1', 'Shoot'), folder('sub', 'Returns', 'f1')];
    const src = file('a', 'Interview.mp4', 'f1');
    const tl = file('t', 'Reel.xml', 'sub', { family: 'Document', mimeType: 'application/xml', durationSec: null, drive: { fileId: 'd_t', revisionId: 'r1', sizeBytes: 400, createdAt: at(600) } });
    db.unfiled = [src, tl];
    db.shares = [share('s1', 'FOLDER', 'f1')];
    assert.equal(needsScan(tl), true);

    await scanAsset(tl, { read: async () => XML('Interview.mp4') });
    assert.equal(tl.timeline.status, 'PARSED');
    assert.deepEqual(tl.timeline.shareIds, ['s1']);
    assert.equal(tl.timeline.attachedBy, 'same_folder');
    assert.equal(needsScan(tl), false, 'read once per content');
    tl.timeline.resolutions = { x: { action: 'ignore' } };

    tl.drive.revisionId = 'r2';
    assert.equal(needsScan(tl), true, 'replaced in Drive');
    await scanAsset(tl, { read: async () => XML('Interview.mp4') });
    assert.deepEqual(tl.timeline.resolutions, { x: { action: 'ignore' } });
    assert.ok(tl.timeline.revisedAt);
    assert.equal(tl.timeline.signature, signatureOf(tl));
  });

  test('a timeline that matches nothing in the folder’s link waits for a person', async () => {
    db.folders = [folder('f1', 'Shoot')];
    const tl = file('t', 'Reel.xml', 'f1', { family: 'Document', durationSec: null, drive: { fileId: 'd_t', revisionId: 'r1', sizeBytes: 400, createdAt: at(600) } });
    db.unfiled = [file('a', 'Interview.mp4', 'f1'), tl];
    db.shares = [share('s1', 'FOLDER', 'f1')];
    await scanAsset(tl, { read: async () => XML('Somebody else.mp4') });
    assert.deepEqual(tl.timeline.shareIds ?? [], []);
    assert.equal(usage.timelineState(tl), 'NEEDS_LINK');
  });

  test('an XML that is not a timeline is remembered as such; a Drive failure is retried later', async () => {
    const x = file('x', 'settings.xml', null, { drive: { fileId: 'd_x', revisionId: 'r1', sizeBytes: 50 } });
    db.unfiled = [x];
    await scanAsset(x, { read: async () => Buffer.from('<?xml version="1.0"?><config/>') });
    assert.equal(x.timeline.status, 'NOT_TIMELINE');
    assert.equal(needsScan(x), false);
    assert.equal(usage.isTimelineAsset(x), false);

    const y = file('y', 'cut.edl', null, { drive: { fileId: 'd_y', revisionId: 'r1', sizeBytes: 50 } });
    await scanAsset(y, { read: async () => { throw new Error('Drive said 503'); } });
    assert.ok(y.timeline.scanFailedAt);
    assert.equal(needsScan(y), false, 'not hammered');
    assert.equal(needsScan(y, Date.now() + 11 * 60_000), true, 'tried again later');
  });

  test('a Premiere project is named with the export to make instead', async () => {
    const { gzipSync } = await import('node:zlib');
    const p = file('p', 'Edit.prproj', null, { drive: { fileId: 'd_p', revisionId: 'r1', sizeBytes: 50 } });
    db.unfiled = [p];
    await scanAsset(p, { read: async () => gzipSync(Buffer.from('<?xml version="1.0"?><PremiereData Version="3">')) });
    assert.equal(p.timeline.status, 'UNSUPPORTED');
    assert.match(p.timeline.problem, /Export/);
  });
});

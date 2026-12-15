// SK-V6.4.0: the timeline and usage endpoints over HTTP, on a real server with
// a scratch database. Timelines are seeded already read: the harness has no
// Drive to read them from (test/v640-usage-unit.test.mjs covers the reading).

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { client, start, stop } from './harness.mjs';

let admin;
const T0 = Date.now() - 3 * 86_400_000;
const at = (minutes) => new Date(T0 + minutes * 60_000).toISOString();

const folder = (id, name, parentId = null) => ({
  _id: id, name, description: '', tags: [], parentId, driveFolderId: `drv_${id}`,
  driveWebViewLink: null, songId: null, artistId: null,
  createdBy: 'harness', createdAt: at(0), updatedAt: at(0), deletedAt: null,
});

const asset = (id, name, folderId, extra = {}) => ({
  assetId: id, displayName: name, originalName: name, description: '',
  type: 'Reel', family: 'Video', format: '', folderId,
  drive: {
    fileId: `drive_${id}`, name, parentId: null, driveId: null, path: null, revisionId: `rev_${id}`,
    sizeBytes: 1000, md5: null, sha256: null, sha1: null, mimeType: 'video/mp4', webViewLink: null,
    thumbnailLink: null, trashed: false, googleNative: false, createdAt: at(0), modifiedAt: at(0),
    uploadedAt: at(0), durationSec: 600, dimensions: null,
  },
  availability: { status: 'AVAILABLE', lastCheckedAt: at(0), lastVerifiedAt: at(0), checkMethod: 'DRIVE_SYNC', detail: null },
  lastHead: null, versionGroupId: `vg_${id}`, version: 'V1', isCurrent: true, supersedes: null,
  mimeType: 'video/mp4', durationSec: 600, dimensions: null, tags: [], chapters: [],
  uploadedBy: 'system', createdAt: at(0), updatedAt: at(0), renamedAt: null, deletedAt: null, ...extra,
});

const ref = (name, ranges, extra = {}) => ({
  key: `${name.toLowerCase()}|${extra.mediaDurationSec ?? ''}`, name, names: [name], path: null,
  mediaDurationSec: null, ranges, rangeKnown: true, absoluteTc: false, tracks: ['video'], ...extra,
});

const timeline = (id, name, folderId, refs, arrivedMin) => asset(id, name, folderId, {
  type: 'Credits / Metadata Sheet', family: 'Document', mimeType: 'application/xml', durationSec: null,
  drive: {
    fileId: `drive_${id}`, name, revisionId: `rev_${id}`, sizeBytes: 400, mimeType: 'application/xml',
    trashed: false, googleNative: false, createdAt: at(arrivedMin), modifiedAt: at(arrivedMin),
  },
  createdAt: at(arrivedMin),
  timeline: {
    status: 'PARSED', kind: 'fcp7_xml', name: 'Seq', fps: 25, clipCount: refs.length, refs,
    // Already read: the signature the scanner would compute, so nothing re-reads it.
    signature: `drive_${id}|rev_${id}|400`, scannedAt: at(arrivedMin),
  },
});

before(async () => {
  await start({
    seed: {
      folders: [folder('f_pod', 'Podcast Ep12'), folder('f_broll', 'B-roll'), folder('f_other', 'Other shoot'), folder('f_del', 'Deliveries'), folder('f_stills', 'Stills')],
      unfiled: [
        asset('pod', 'Podcast Ep12.mp4', 'f_pod', {
          durationSec: 3600,
          chapters: [{ id: 'ch_hook', title: 'The hook', startSec: 60, endSec: 90, createdAt: at(0), updatedAt: at(0) }],
        }),
        asset('crowd', 'Crowd.mp4', 'f_broll'),
        asset('crowd2', 'Crowd.mp4', 'f_other'),
        asset('noise', 'Something else.mp4', 'f_other', { durationSec: 42 }),
        asset('cover', 'Cover.jpg', 'f_stills', { family: 'Image', type: 'Cover Art', mimeType: 'image/jpeg', durationSec: null }),
        asset('promo_v', 'Promo.mp4', 'f_del', { durationSec: 20 }),
        timeline('promo', 'Promo.xml', 'f_del', [ref('Podcast Ep12.mp4', [[10, 20]], { mediaDurationSec: 3600 }), ref('Cover.jpg', [[0, 5]])], 2000),
        timeline('reel1', 'Reel v1.xml', 'f_del', [ref('Podcast Ep12.mp4', [[65, 80]]), ref('Crowd.mp4', [[0, 4]])], 600),
        timeline('reel2', 'Reel v2.xml', 'f_del', [ref('Podcast Ep12.mp4', [[70, 85], [300, 310]]), ref('Crowd.mp4', [[0, 4]])], 900),
      ],
    },
  });
  admin = client();
  assert.equal((await admin.signIn()).status, 200);
});

after(async () => { await stop(); });

const send = (path, method = 'GET', body) => admin.send(path, { method, ...(body ? { body } : {}) });
const shareOf = async (body) => {
  const res = await send('/api/shares', 'POST', { expiresIn: '7d', ...body });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
};

let podLink;
let brollLink;
let otherLink;
let noiseLink;

describe('timelines and their links', () => {
  test('needs a sign-in', async () => {
    assert.equal((await client().send('/api/timelines')).status, 401);
    assert.equal((await client().send('/api/usage/top')).status, 401);
  });

  test('a link records what it carried when it went out', async () => {
    podLink = await shareOf({ target: 'FOLDER', targetId: 'f_pod' });
    brollLink = await shareOf({ target: 'FOLDER', targetId: 'f_broll' });
    otherLink = await shareOf({ target: 'FOLDER', targetId: 'f_other' });
    noiseLink = await shareOf({ target: 'BUNDLE', assetIds: ['noise'], name: 'Unrelated' });
    assert.equal(podLink.manifestFiles, 1);
    assert.equal(podLink.manifest, undefined, 'the manifest itself stays off the list');
  });

  test('the list says what each timeline is waiting for', async () => {
    const res = await send('/api/timelines');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.counts.NEEDS_LINK, 3);
    assert.deepEqual(res.body.data.map((t) => t.state), ['NEEDS_LINK', 'NEEDS_LINK', 'NEEDS_LINK']);
    const counts = await send('/api/timelines/counts');
    assert.deepEqual(counts.body, { needsLink: 3, needsAttention: 0, waiting: 3 });
  });

  test('a timeline’s page suggests the links it was cut from, and shows what they would give', async () => {
    const res = await send('/api/timelines/reel2');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const { suggestions, preview } = res.body;
    assert.ok(suggestions.recommended.includes(podLink._id));
    assert.equal(suggestions.coveredRefs, 2);
    assert.ok(preview, 'what attaching the suggestion would give');
    assert.equal(preview.stats.total, 2);
  });

  test('gap 7: the wrong link is refused until confirmed', async () => {
    const wrong = await send('/api/timelines/reel2/links', 'PUT', { shareIds: [noiseLink._id] });
    assert.equal(wrong.status, 409);
    assert.equal(wrong.body.code, 'LOW_MATCH');
    assert.equal(wrong.body.stats.matched, 0);
    const forced = await send('/api/timelines/reel2/links', 'PUT', { shareIds: [noiseLink._id], confirmLowMatch: true });
    assert.equal(forced.status, 200, JSON.stringify(forced.body));
    assert.ok(forced.body.timeline.links.length === 1);
  });

  test('the right links: matched, with the one ambiguous file asked about', async () => {
    const res = await send('/api/timelines/reel2/links', 'PUT', { shareIds: [podLink._id, brollLink._id, otherLink._id] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.timeline.state, 'NEEDS_ATTENTION');
    const crowd = res.body.refs.find((r) => r.name === 'Crowd.mp4');
    assert.equal(crowd.status, 'ambiguous', 'two links each carried a Crowd.mp4');
    assert.deepEqual(crowd.candidates.map((c) => c.assetId).sort(), ['crowd', 'crowd2']);

    const fixed = await send('/api/timelines/reel2/resolutions', 'PUT', { key: crowd.key, action: 'asset', assetId: 'crowd' });
    assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
    assert.equal(fixed.body.timeline.state, 'LINKED');
    assert.equal(fixed.body.refs.find((r) => r.name === 'Crowd.mp4').method, 'manual');
  });

  test('gap 3: v1 attached to the same link becomes the older version of the same edit', async () => {
    const res = await send('/api/timelines/reel1/links', 'PUT', { shareIds: [podLink._id, brollLink._id] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.timeline.state, 'SUPERSEDED');
    assert.equal(res.body.timeline.supersededBy, 'reel2');
    assert.equal(res.body.versions.length, 2);
  });

  test('a resolution names a real file, and never a timeline', async () => {
    const t = await send('/api/timelines/reel2');
    const key = t.body.refs[0].key;
    assert.equal((await send('/api/timelines/reel2/resolutions', 'PUT', { key, action: 'asset', assetId: 'reel1' })).status, 422);
    assert.equal((await send('/api/timelines/reel2/resolutions', 'PUT', { key, action: 'bogus' })).status, 422);
    assert.equal((await send('/api/timelines/reel2/resolutions', 'PUT', { key: 'nope', action: 'ignore' })).status, 404);
    assert.equal((await send('/api/timelines/pod')).status, 404, 'a video is not a timeline');
  });
});

describe('usage', () => {
  test('every version counts as an edit; the chapter and the unnamed stretch are reported', async () => {
    const res = await send('/api/usage/assets/pod');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual([res.body.usage, res.body.edits], [0, 2]);
    assert.deepEqual(res.body.segments.map((s) => [s.startSec, s.endSec, s.count]), [[65, 70, 1], [70, 80, 2], [80, 85, 1], [300, 310, 1]]);
    assert.deepEqual([res.body.chapters[0].usage, res.body.chapters[0].edits], [0, 2]);
    assert.deepEqual(res.body.hotZones.map((h) => h.startSec), [300]);
    assert.deepEqual(res.body.versions.map((v) => [v.timelineAssetId, v.versionNo, v.versionCount]), [['reel2', 2, 2], ['reel1', 1, 2]]);
  });

  test('saying v2 is its own edit changes whose version it is, not the count', async () => {
    const res = await send('/api/timelines/reel2/deliverable', 'PUT', { replaces: null });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const u = await send('/api/usage/assets/pod');
    assert.equal(u.body.edits, 2);
    assert.deepEqual(u.body.versions.map((v) => v.versionCount), [1, 1]);
    // And back: v2 replaces v1.
    assert.equal((await send('/api/timelines/reel2/deliverable', 'PUT', { replaces: 'reel1' })).status, 200);
  });

  test('the library-wide ranking', async () => {
    const res = await send('/api/usage/top');
    assert.equal(res.status, 200);
    assert.equal(res.body.files[0].assetId, 'pod');
    assert.equal(res.body.chapters[0].title, 'The hook');
  });

  test('a file’s card carries a timeline badge, not the parsed clips', async () => {
    const res = await send('/api/assets/reel2');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const card = res.body.data ?? res.body.asset ?? res.body;
    assert.equal(card.timeline.status, 'PARSED');
    assert.equal(card.timeline.linked, true);
    assert.equal(card.timeline.refs, undefined);
    // V6.4.0: where it stands, so a file list can colour it and offer Choose link.
    assert.ok(['LINKED', 'NEEDS_ATTENTION', 'SUPERSEDED'].includes(card.timeline.state), card.timeline.state);
    assert.equal(typeof card.timeline.stateLabel, 'string');
  });

  test('downloads through a link are counted per file', async () => {
    const token = podLink.url.split('/').pop();
    const res = await client().send(`/api/s/${token}/download`, { method: 'POST', body: { assetId: 'pod' } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const u = await send('/api/usage/assets/pod');
    assert.equal(u.body.linkDownloads, 1);
  });
});

describe('folders, pictures and final videos', () => {
  test('with no link that fits as well, the folders are suggested; nothing is saved by looking', async () => {
    const res = await send('/api/timelines/promo');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.suggestions.recommendedFolders.slice().sort(), ['f_pod', 'f_stills']);
    assert.deepEqual(res.body.suggestions.pick, { shareIds: [], folderIds: res.body.suggestions.recommendedFolders });
    assert.equal(res.body.preview.stats.matched, 2);
    assert.equal(res.body.timeline.state, 'NEEDS_LINK');
    const look = await send('/api/timelines/promo/preview', 'POST', { folderIds: ['f_pod'] });
    assert.deepEqual([look.body.stats.matched, look.body.stats.unmatched], [1, 1]);
  });

  test('attached to two folders, with no link made', async () => {
    const wrong = await send('/api/timelines/promo/sources', 'PUT', { folderIds: ['f_other'] });
    assert.equal(wrong.status, 409);
    assert.equal(wrong.body.code, 'LOW_MATCH');
    assert.equal((await send('/api/timelines/promo/sources', 'PUT', { folderIds: ['nope'] })).status, 404);
    assert.equal((await send('/api/timelines/promo/sources', 'PUT', { folderIds: 'f_pod' })).status, 422);

    const res = await send('/api/timelines/promo/sources', 'PUT', { folderIds: ['f_pod', 'f_stills'] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.timeline.state, 'LINKED');
    assert.deepEqual(res.body.timeline.folders.map((f) => f.name), ['Podcast Ep12', 'Stills']);
    assert.deepEqual(res.body.timeline.shareIds, []);
    const cover = await send('/api/usage/assets/cover');
    assert.deepEqual([cover.body.usage, cover.body.edits, cover.body.still], [0, 1, true]);
  });

  test('changing the links leaves the folders, and the other way round', async () => {
    const both = await send('/api/timelines/promo/links', 'PUT', { shareIds: [podLink._id] });
    assert.deepEqual([both.body.timeline.shareIds.length, both.body.timeline.folderIds.length], [1, 2]);
    const folders = await send('/api/timelines/promo/sources', 'PUT', { folderIds: ['f_pod', 'f_stills'] });
    assert.deepEqual(folders.body.timeline.shareIds, [podLink._id]);
    const only = await send('/api/timelines/promo/sources', 'PUT', { folderIds: ['f_pod', 'f_stills'], shareIds: [] });
    assert.deepEqual(only.body.timeline.shareIds, []);
  });

  const usageOf = async (id) => (await send(`/api/usage/assets/${id}`)).body.usage;
  const stageOf = async (id) => (await send(`/api/assets/${id}`)).body.contentStage;

  test('Content stage on the timeline file, in Edit details: Final approved and Published count, others do not', async () => {
    for (const [stage, want] of [
      ['Final approved assets', 1], ['In Editing', 0], ['Published / used assets', 1], ['Edited', 0], ['Final approved assets', 1], ['', 0],
    ]) {
      const res = await send('/api/assets/promo', 'PATCH', { contentStage: stage });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      for (const id of ['pod', 'cover']) assert.equal(await usageOf(id), want, `${stage || 'none'} ${id}`);
      const page = (await send('/api/timelines/promo')).body;
      assert.equal(page.timeline.final, want === 1, stage);
      assert.equal(page.versions.find((v) => v.assetId === 'promo').final, want === 1);
      assert.equal((await send('/api/timelines')).body.data.find((t) => t.assetId === 'promo').final, want === 1);
    }
    assert.equal((await send('/api/assets/promo', 'PATCH', { contentStage: 'Almost final' })).status, 422);
    assert.equal(await usageOf('pod'), 0);
  });

  test('Set as final with no finished video here sets the timeline’s own stage, and Not final takes it back', async () => {
    assert.equal((await send('/api/timelines/promo/output', 'PUT', { assetId: null })).status, 200);
    const done = await send('/api/timelines/promo/final', 'PUT', { final: true });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.deepEqual([done.body.output, done.body.timeline.final], [null, true]);
    assert.equal(await stageOf('promo'), 'Final approved assets');
    assert.equal(await usageOf('cover'), 1);
    assert.equal((await send('/api/timelines/promo/final', 'PUT', { final: true })).status, 200, 'twice is once');
    assert.equal(await usageOf('cover'), 1);
    assert.equal((await send('/api/timelines/promo/final', 'PUT', { final: false })).body.timeline.final, false);
    assert.equal(await stageOf('promo'), 'Edited');
    assert.equal(await usageOf('cover'), 0);
    for (const body of [{}, { final: 'true' }, { final: 1 }, { final: null }]) {
      assert.equal((await send('/api/timelines/promo/final', 'PUT', body)).status, 422, JSON.stringify(body));
    }
  });

  test('timeline and video both final are one Usage; Not final takes both off', async () => {
    await send('/api/timelines/promo/output', 'PUT', { assetId: 'promo_v' });
    await send('/api/assets/promo', 'PATCH', { contentStage: 'Published / used assets' });
    await send('/api/assets/promo_v', 'PATCH', { contentStage: 'Final approved assets' });
    assert.equal(await usageOf('pod'), 1);
    const res = await send('/api/timelines/promo/final', 'PUT', { final: false });
    assert.equal(res.body.timeline.final, false);
    assert.deepEqual([await stageOf('promo'), await stageOf('promo_v'), await usageOf('pod')], ['Edited', 'Edited', 0]);
  });

  test('chosen and set to final, it counts on every file it used; taken back, it does not', async () => {
    assert.equal((await send('/api/timelines/promo/output', 'PUT', { assetId: 'promo_v' })).status, 200);
    const done = await send('/api/timelines/promo/final', 'PUT', { final: true });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.output.final, true);
    assert.equal((await send('/api/assets/promo_v')).body.contentStage, 'Final approved assets');
    for (const id of ['pod', 'cover']) assert.equal((await send(`/api/usage/assets/${id}`)).body.usage, 1, id);
    const top = await send('/api/usage/top?family=Image');
    assert.deepEqual(top.body.files.map((f) => [f.assetId, f.usage]), [['cover', 1]]);
    await send('/api/timelines/promo/final', 'PUT', { final: false });
    assert.equal((await send('/api/usage/assets/pod')).body.usage, 0);
  });

  test('the stage set in Edit details counts the same', async () => {
    const res = await send('/api/assets/promo_v', 'PATCH', { contentStage: 'Published / used assets' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await send('/api/usage/assets/cover')).body.usage, 1);
    assert.equal((await send('/api/timelines')).body.data.find((t) => t.assetId === 'promo').output.final, true);
  });

  test('detached from everything, it stops counting', async () => {
    const res = await send('/api/timelines/promo/sources', 'PUT', { folderIds: [], shareIds: [] });
    assert.equal(res.body.timeline.state, 'NEEDS_LINK');
    assert.equal((await send('/api/usage/assets/cover')).body.edits, 0);
  });
});

// What a search shows before its files: the folders that match, how many
// files of each kind, and which kinds of file are missing — and that searching
// an event's folder name reaches the files in the folders inside it.
//
// Seeded straight into a scratch database; the harness has no Drive.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { client, start, stop } from './harness.mjs';

let admin;
const now = new Date().toISOString();

const folder = (id, name, parentId = null, extra = {}) => ({
  _id: id, name, description: '', tags: [], parentId, driveFolderId: `drv_${id}`,
  driveWebViewLink: `https://drive.google.com/drive/folders/drv_${id}`, songId: null, artistId: null,
  createdBy: 'harness', createdAt: now, updatedAt: now, deletedAt: null, ...extra,
});

const asset = (id, name, folderId, extra = {}) => ({
  assetId: id, displayName: name, originalName: name, description: '',
  type: 'Master Audio', family: 'Audio', format: '', folderId,
  drive: {
    fileId: `drive_${id}`, name, parentId: null, driveId: null, path: null, revisionId: null,
    sizeBytes: 1000, md5: null, sha256: null, sha1: null, mimeType: 'audio/mpeg', webViewLink: null,
    thumbnailLink: null, trashed: false, googleNative: false, createdAt: now, modifiedAt: now,
    uploadedAt: now, durationSec: null, dimensions: null,
  },
  availability: { status: 'AVAILABLE', lastCheckedAt: now, lastVerifiedAt: now, checkMethod: 'DRIVE_SYNC', detail: null },
  lastHead: null, versionGroupId: `vg_${id}`, version: 'V1', isCurrent: true, supersedes: null,
  mimeType: 'audio/mpeg', durationSec: null, dimensions: null, tags: [],
  uploadedBy: 'system', createdAt: now, updatedAt: now, renamedAt: null, deletedAt: null, ...extra,
});

before(async () => {
  await start({
    seed: {
      folders: [
        folder('ev_top', 'Zephyr Launch Event'),
        folder('ev_reels', 'Reels', 'ev_top'),
        folder('ev_cuts', 'Final cuts', 'ev_reels'),
        folder('ev_unrelated', 'Unrelated'),
        folder('ev_binned', 'Zephyr Old', null, { driveState: 'TRASHED' }),
      ],
      unfiled: [
        asset('ev_master', 'zephyr_master.wav', 'ev_top', { type: 'Master Audio' }),
        asset('ev_reel', 'clip01.mp4', 'ev_cuts', { type: 'Reel - BTS/MV', family: 'Video', mimeType: 'video/mp4' }),
        asset('ev_cover', 'cover.jpg', 'ev_reels', { type: 'Song Cover', family: 'Image', tags: ['Zephyr'] }),
        asset('ev_other', 'other.wav', 'ev_unrelated'),
        asset('ev_gone', 'zephyr_demo.mp3', 'ev_top', { availability: { status: 'TRASHED' } }),
      ],
    },
  });
  admin = client();
  assert.equal((await admin.signIn()).status, 200);
});

after(async () => { await stop(); });

const inventory = (query) => admin.send(`/api/search/inventory?${new URLSearchParams(query)}`);

describe('searching a folder name', () => {
  test('finds the files in its subfolders, not only the ones directly inside', async () => {
    const res = await admin.send('/api/search?q=zephyr launch&limit=50');
    assert.equal(res.status, 200);
    const names = res.body.data.map((a) => a.displayName).sort();
    assert.ok(names.includes('clip01.mp4'), 'two folders down');
    assert.ok(names.includes('zephyr_master.wav'), 'directly inside');
    assert.ok(!names.includes('other.wav'), 'nothing from elsewhere');
    assert.ok(!names.includes('zephyr_demo.mp3'), 'nothing from the Drive bin');
  });
});

describe('GET /api/search/inventory', () => {
  test('needs a sign-in', async () => {
    const anon = client();
    assert.equal((await anon.send('/api/search/inventory?q=zephyr')).status, 401);
  });

  test('lists the matching folders first, then the folders holding matches', async () => {
    const res = await inventory({ q: 'zephyr' });
    assert.equal(res.status, 200);
    const folders = res.body.folders.data;
    assert.equal(folders[0]._id, 'ev_top', 'the folder named for it comes first');
    assert.equal(folders[0].matchedBy, 'name');
    assert.equal(folders[0].path, '', 'at the top level');
    assert.equal(folders[0].fileCount, 3, 'every file below it, in Drive');
    assert.equal(folders[0].subfolderCount, 1);
    const cuts = folders.find((f) => f._id === 'ev_cuts');
    assert.ok(cuts, 'a folder holding a match is listed');
    assert.equal(cuts.matchedBy, 'files');
    assert.equal(cuts.path, 'Zephyr Launch Event > Reels');
    assert.ok(!folders.some((f) => f._id === 'ev_binned'), 'a folder in the Drive bin is not');
    assert.ok(!folders.some((f) => f._id === 'ev_unrelated'));
  });

  test('counts every kind of file, and lists the empty ones as missing', async () => {
    const res = await inventory({ q: 'zephyr' });
    const fam = Object.fromEntries(res.body.families.map((f) => [f.key, f]));
    assert.deepEqual(Object.keys(fam), ['Audio', 'Video', 'Image', 'Document'], 'all four, always');
    assert.equal(fam.Audio.count, 1);
    assert.equal(fam.Video.count, 1);
    assert.equal(fam.Image.count, 1);
    assert.equal(fam.Document.count, 0);
    assert.equal(fam.Audio.bytes, 1000);
    assert.equal(res.body.total, 3);
  });

  test('marks each kind of file available or missing, and says how many are there', async () => {
    const { body } = await inventory({ q: 'zephyr' });
    const byType = Object.fromEntries(body.types.rows.map((t) => [t.type, t]));
    assert.equal(byType['Master Audio'].status, 'available');
    assert.equal(byType['Master Audio'].count, 1);
    assert.equal(byType['Song Cover'].status, 'available');
    assert.equal(byType.Lyrics.status, 'missing');
    assert.equal(byType.Lyrics.count, 0);
    assert.equal(body.types.available, 3);
    assert.equal(body.types.expected, body.types.rows.length);
    const families = body.types.rows.map((t) => t.family);
    assert.deepEqual(families, [...families].sort((a, b) =>
      ['Audio', 'Video', 'Image', 'Document'].indexOf(a) - ['Audio', 'Video', 'Image', 'Document'].indexOf(b)),
    'grouped by kind, audio first');
  });

  test('says how many matches are in the Drive bin or gone', async () => {
    const { body } = await inventory({ q: 'zephyr' });
    assert.equal(body.gone, 1);
    const asked = await inventory({ q: 'zephyr', availability: 'TRASHED' });
    assert.equal(asked.body.gone, 0, 'not when the bin is what was asked for');
  });

  test('narrows with the same filters as the results', async () => {
    const { body } = await inventory({ q: 'zephyr', family: 'Video' });
    assert.equal(body.total, 1);
    assert.equal(body.families.find((f) => f.key === 'Audio').count, 0);
  });

  test('refuses a search term that is too long', async () => {
    assert.equal((await inventory({ q: 'x'.repeat(201) })).status, 422);
  });
});

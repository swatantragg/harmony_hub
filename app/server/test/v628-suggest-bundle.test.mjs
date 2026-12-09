// SK-V6.2.8: suggestions while a search is typed, and one link to a selection
// of folders and files picked from a search.
//
// Seeded straight into a scratch database; the harness has no Drive.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { client, start, stop } from './harness.mjs';

process.env.GCLOUD_SKIP_DOTENV = '1';
process.env.JWT_SECRET ??= 'v628-unit-test-key-material-long-enough-for-config';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/v628-unit-never-connected';
const { lastClause, matchScore } = await import('../src/services/suggest.js');

let admin;
const now = new Date().toISOString();

const folder = (id, name, parentId = null, extra = {}) => ({
  _id: id, name, description: '', tags: [], parentId, driveFolderId: `drv_${id}`,
  driveWebViewLink: null, songId: null, artistId: null,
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

const tag = (name, group) => ({
  _id: `tag_${name.replace(/\W+/g, '_')}`, name, group, createdAt: now, usageCount: 0,
});

before(async () => {
  await start({
    seed: {
      tags: [
        tag('Zarvan Kole', 'Artist'),
        tag('Mirel Osk', 'Artist'),
        tag('Tamsin Vey', 'Artist'),
        tag('Nobody Tagged', 'Artist'),
        tag('Lantern Night', 'Event'),
        tag('Wistful', 'Mood / theme'),
      ],
      folders: [
        folder('f_show', 'Lantern Night show', null, { tags: ['Lantern Night'] }),
        folder('f_cuts', 'Cuts', 'f_show'),
        folder('f_other', 'Other things'),
      ],
      unfiled: [
        asset('a_duet', 'duet_master.wav', 'f_show', { tags: ['Zarvan Kole', 'Mirel Osk'] }),
        asset('a_duet_reel', 'duet_reel.mp4', 'f_cuts', {
          tags: ['Zarvan Kole', 'Mirel Osk'], family: 'Video', type: 'Reel - BTS/MV', mimeType: 'video/mp4',
        }),
        asset('a_solo', 'solo_take.wav', 'f_other', { tags: ['Zarvan Kole', 'Wistful'] }),
        asset('a_tamsin', 'tamsin_cover.jpg', 'f_other', {
          tags: ['Tamsin Vey'], family: 'Image', type: 'Song Cover', mimeType: 'image/jpeg',
        }),
        asset('a_binned', 'binned.wav', 'f_other', {
          tags: ['Zarvan Kole'], availability: { status: 'TRASHED', lastCheckedAt: now },
        }),
      ],
    },
  });
  admin = client();
  assert.equal((await admin.signIn()).status, 200);
});

after(async () => { await stop(); });

describe('reading the clause being typed', () => {
  test('splits at the last operator, outside quotes', () => {
    assert.deepEqual(lastClause('raju sing'), { before: '', op: null, prefix: '', partial: 'raju sing' });
    const and = lastClause('Raju Singh and sonu');
    assert.equal(and.before, 'Raju Singh');
    assert.equal(and.op, 'and');
    assert.equal(and.partial, 'sonu');
    assert.equal(and.prefix, 'Raju Singh and ');
    assert.equal(lastClause('a + b | c').op, 'or');
    assert.equal(lastClause('a + b | c').before, 'a + b');
    assert.equal(lastClause('raju singh and').op, 'and', 'a trailing "and" is about to name someone');
    assert.equal(lastClause('raju singh and').partial, '');
    assert.equal(lastClause('"rock and roll"').op, null, 'an operator in quotes is a word');
    assert.equal(lastClause('android').op, null);
  });

  test('a start beats a word start beats a near miss', () => {
    assert.ok(matchScore('raju singh', 'raju sing') > matchScore('sonu nigam', 'nigam'));
    assert.ok(matchScore('sonu nigam', 'nigam') > matchScore('sonu nigam', 'sonu nigm'));
    assert.ok(matchScore('sonu nigam', 'sonu nigm') > 0, 'a slip of a letter still matches');
    assert.equal(matchScore('sonu nigam', 'xyz'), 0);
  });
});

describe('GET /api/search/suggest', () => {
  const suggest = (q) => admin.send(`/api/search/suggest?${new URLSearchParams({ q })}`);

  test('needs a sign-in', async () => {
    assert.equal((await client().send('/api/search/suggest?q=zar')).status, 401);
  });

  test('finishes a name being typed, with its kind and how many files', async () => {
    const res = await suggest('zarvan ko');
    assert.equal(res.status, 200);
    const top = res.body.suggestions[0];
    assert.equal(top.name, 'Zarvan Kole');
    assert.equal(top.kind, 'artist');
    assert.equal(top.fileCount, 3, 'files in the Drive bin are not counted');
  });

  test('does not offer a name nothing is tagged with', async () => {
    const res = await suggest('nobody');
    assert.ok(!res.body.suggestions.some((s) => s.name === 'Nobody Tagged'));
  });

  test('after "and", offers what is on the same files, with how many have both', async () => {
    const res = await suggest('Zarvan Kole and ');
    assert.equal(res.body.op, 'and');
    assert.deepEqual(res.body.with, ['Zarvan Kole']);
    const names = res.body.suggestions.map((s) => s.name);
    assert.ok(names.includes('Mirel Osk'));
    assert.ok(!names.includes('Tamsin Vey'), 'never on a file with Zarvan Kole');
    assert.ok(!names.includes('Zarvan Kole'), 'already in the search');
    assert.equal(res.body.suggestions.find((s) => s.name === 'Mirel Osk').together, 2);
    const event = res.body.suggestions.find((s) => s.name === 'Lantern Night');
    assert.ok(event, 'a folder tag counts, at any depth');
    assert.equal(event.kind, 'event');
  });

  test('after "and", what is typed narrows it', async () => {
    const res = await suggest('zarvan kole + mir');
    assert.deepEqual(res.body.suggestions.map((s) => s.name), ['Mirel Osk']);
  });

  test('after "or", offers more of the same kind first', async () => {
    const res = await suggest('Mirel Osk or ');
    assert.equal(res.body.op, 'or');
    const kinds = res.body.suggestions.map((s) => s.kind);
    assert.equal(kinds[0], 'artist');
    assert.ok(res.body.suggestions.some((s) => s.name === 'Tamsin Vey'));
    assert.ok(!res.body.suggestions.some((s) => s.name === 'Mirel Osk'));
  });

  test('one letter is not enough to suggest from', async () => {
    const res = await suggest('z');
    assert.equal(res.body.suggestions.length, 0);
  });
});

describe('one link to a selection', () => {
  let share;

  test('a folder\'s files, below it at any depth and in Drive, are listed for picking', async () => {
    const res = await admin.send('/api/shares/folders/f_other/files');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.files.map((f) => f.assetId).sort(), ['a_solo', 'a_tamsin']);
    const show = await admin.send('/api/shares/folders/f_show/files');
    assert.deepEqual(show.body.files.map((f) => f.assetId).sort(), ['a_duet', 'a_duet_reel']);
    assert.equal(show.body.files.find((f) => f.assetId === 'a_duet_reel').subfolder, 'Cuts');
  });

  test('is created from folders, files picked in them, and loose files', async () => {
    const res = await admin.send('/api/shares', {
      method: 'POST',
      body: {
        target: 'BUNDLE',
        name: 'Zarvan picks',
        folders: [{ folderId: 'f_show' }, { folderId: 'f_other', assetIds: ['a_solo'] }],
        assetIds: ['a_tamsin', 'a_duet'],
        expiresIn: '7d',
      },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    share = res.body;
    assert.equal(share.target, 'BUNDLE');
    assert.equal(share.kind, 'BUNDLE');
    assert.equal(share.targetName, 'Zarvan picks');
    assert.equal(share.fileCount, 4, 'a file picked twice is shared once');
    assert.equal(share.folderCount, 2);
    assert.equal(share.items, undefined, 'the list of files is not in every listing');
    assert.deepEqual(share.summary, { Audio: 2, Video: 1, Image: 1, folders: 2 });
  });

  test('refuses an empty selection, a file not in its folder, and a file in the bin', async () => {
    const empty = await admin.send('/api/shares', { method: 'POST', body: { target: 'BUNDLE', folders: [], assetIds: [] } });
    assert.equal(empty.status, 422);
    const stray = await admin.send('/api/shares', {
      method: 'POST', body: { target: 'BUNDLE', folders: [{ folderId: 'f_show', assetIds: ['a_tamsin'] }] },
    });
    assert.equal(stray.status, 422);
    const binned = await admin.send('/api/shares', { method: 'POST', body: { target: 'BUNDLE', assetIds: ['a_binned'] } });
    assert.equal(binned.status, 409);
  });

  test('its contents list the folders and every file, with the folder each came under', async () => {
    const res = await admin.send(`/api/shares/${share._id}/contents`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.folders.map((f) => [f.name, f.fileCount, f.folderFileCount]), [
      ['Lantern Night show', 2, 2], ['Other things', 1, 2],
    ]);
    const byId = Object.fromEntries(res.body.files.map((f) => [f.assetId, f]));
    assert.equal(byId.a_duet.folderId, 'f_show');
    assert.equal(byId.a_duet_reel.folderId, 'f_show');
    assert.equal(byId.a_solo.folderId, 'f_other');
    assert.equal(byId.a_tamsin.folderId, null, 'picked on its own');
    assert.equal(byId.a_duet_reel.family, 'Video');
  });

  test('a folder or single-file link has contents too', async () => {
    const made = await admin.send('/api/shares', { method: 'POST', body: { target: 'FOLDER', targetId: 'f_other' } });
    assert.equal(made.status, 201);
    const res = await admin.send(`/api/shares/${made.body._id}/contents`);
    assert.equal(res.body.folders.length, 1);
    assert.ok(res.body.files.length >= 2);
  });

  test('opens for anyone with it, grouped by the folder each file came under', async () => {
    const token = share.url.split('/').pop();
    const res = await client().send(`/api/s/${token}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.kind, 'BUNDLE');
    assert.equal(res.body.bundle.name, 'Zarvan picks');
    assert.equal(res.body.bundle.fileCount, 4);
    assert.deepEqual(res.body.bundle.folders.map((f) => [f.name, f.fileCount]), [['Lantern Night show', 2], ['Other things', 1]]);
    const reel = res.body.files.find((f) => f.assetId === 'a_duet_reel');
    assert.equal(reel.group, 'Lantern Night show');
    assert.equal(reel.subfolder, 'Cuts');
    assert.equal(res.body.files.find((f) => f.assetId === 'a_tamsin').group, null);
  });

  test('downloads only the files on it', async () => {
    const token = share.url.split('/').pop();
    const outsider = client();
    const ok = await outsider.send(`/api/s/${token}/download`, { method: 'POST', body: { assetId: 'a_solo' } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const notOnIt = await outsider.send(`/api/s/${token}/download`, { method: 'POST', body: { assetId: 'a_binned' } });
    assert.equal(notOnIt.status, 403);
    const all = await outsider.send(`/api/s/${token}/download-all`, { method: 'POST' });
    assert.equal(all.status, 200);
    assert.equal(all.body.files.length, 4);
  });

  test('is listed with the other links', async () => {
    const res = await admin.send('/api/shares');
    const row = res.body.data.find((s) => s._id === share._id);
    assert.ok(row);
    assert.equal(row.items, undefined);
    assert.equal(row.fileCount, 4);
  });
});

describe('GET /api/search/pick', () => {
  test('lists every file a search finds, lean, and none from the bin', async () => {
    const res = await admin.send('/api/search/pick?q=zarvan%20kole');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.map((f) => f.assetId).sort(), ['a_duet', 'a_duet_reel', 'a_solo']);
    const reel = res.body.data.find((f) => f.assetId === 'a_duet_reel');
    assert.equal(reel.folderName, 'Cuts');
    assert.equal(reel.family, 'Video');
    assert.equal(res.body.truncated, false);
    assert.equal(reel.tags, undefined, 'only what picking needs');
  });
});

describe('the Songs directory, for the Song field', () => {
  test('says which names have a release, and which are only tags', async () => {
    const res = await admin.send('/api/directory/songs');
    assert.equal(res.status, 200);
    for (const row of res.body.data) {
      assert.ok('releaseId' in row, `${row.name} says whether it has a release`);
      if (!row.release) assert.equal(row.releaseId, null);
    }
  });
});

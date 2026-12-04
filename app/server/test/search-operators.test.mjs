// Searching for several things at once, and the Artist field in Filters, over
// HTTP against a seeded scratch library. Two artists on some files, one on
// others, some inside an event's folder and some not.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { client, start, stop } from './harness.mjs';

let admin;
const now = new Date().toISOString();

const folder = (id, name, parentId = null) => ({
  _id: id, name, description: '', tags: [], parentId, driveFolderId: `drv_${id}`, driveWebViewLink: null,
  songId: null, artistId: null, createdBy: 'harness', createdAt: now, updatedAt: now, deletedAt: null,
});
const asset = (id, folderId, tags) => ({
  assetId: id, displayName: `${id}.mp4`, originalName: `${id}.mp4`, description: '', type: 'Reel - BTS/MV',
  family: 'Video', format: '', folderId,
  drive: { fileId: `drive_${id}`, name: `${id}.mp4`, sizeBytes: 10, mimeType: 'video/mp4', webViewLink: null },
  availability: { status: 'AVAILABLE' }, versionGroupId: `vg_${id}`, version: 'V1', isCurrent: true,
  mimeType: 'video/mp4', tags, uploadedBy: 'system', createdAt: now, updatedAt: now, deletedAt: null,
});

before(async () => {
  await start({
    seed: {
      folders: [folder('op_event', 'NMACC Launch Event'), folder('op_reels', 'Reels', 'op_event'), folder('op_misc', 'Misc')],
      unfiled: [
        asset('both_at_event', 'op_reels', ['Raju Singh', 'Sonu Nigam']),
        asset('both_elsewhere', 'op_misc', ['Raju Singh', 'sonu nigam']),
        asset('raju_only', 'op_event', ['Raju Singh']),
        asset('sonu_only', 'op_misc', ['Sonu Nigam']),
        asset('neither', 'op_misc', ['Romantic']),
      ],
    },
  });
  admin = client();
  assert.equal((await admin.signIn()).status, 200);
});

after(async () => { await stop(); });

const names = async (query) => {
  const res = await admin.send(`/api/search?${new URLSearchParams({ limit: '50', ...query })}`);
  assert.equal(res.status, 200);
  return { names: res.body.data.map((a) => a.assetId).sort(), body: res.body };
};

describe('searching for several things at once', () => {
  test('"and" finds the files with both artists', async () => {
    const { names: found, body } = await names({ q: 'Raju Singh and Sonu Nigam' });
    assert.deepEqual(found, ['both_at_event', 'both_elsewhere']);
    assert.deepEqual(body.parsed, { groups: [['raju singh', 'sonu nigam']] }, 'the read-back');
  });

  test('+ with an event: both artists, in that event, its subfolders included', async () => {
    assert.deepEqual((await names({ q: 'Raju Singh + Sonu Nigam + event' })).names, ['both_at_event']);
  });

  test('a comma means the same as and', async () => {
    assert.deepEqual((await names({ q: 'raju singh, sonu nigam' })).names, ['both_at_event', 'both_elsewhere']);
  });

  test('"or" and | find either', async () => {
    const all = ['both_at_event', 'both_elsewhere', 'raju_only', 'sonu_only'];
    assert.deepEqual((await names({ q: 'raju singh or sonu nigam' })).names, all);
    assert.deepEqual((await names({ q: 'raju singh | sonu nigam' })).names, all);
  });

  test('plain words work as before, and say nothing back', async () => {
    const { body } = await names({ q: 'raju' });
    assert.ok(body.data.length >= 3);
    assert.equal(body.parsed, null);
  });

  test('the grouped view and the inventory read it the same way', async () => {
    const grouped = await admin.send('/api/search/grouped?q=raju%20singh%20%2B%20sonu%20nigam');
    assert.equal(grouped.body.total, 2);
    assert.deepEqual(grouped.body.parsed, { groups: [['raju singh', 'sonu nigam']] });
    const inv = await admin.send('/api/search/inventory?q=raju%20singh%20%2B%20sonu%20nigam%20%2B%20event');
    assert.equal(inv.body.total, 1);
  });
});

describe('the Artist field in Filters', () => {
  test('is made of the artist tags on the files, one spelling per artist', async () => {
    const { body } = await names({});
    const artists = Object.fromEntries(body.facets.artistTag.map((f) => [f.value, f.count]));
    assert.deepEqual(artists, { 'Raju Singh': 3, 'Sonu Nigam': 3 });
  });

  test('two picked, any of them', async () => {
    const { names: found } = await names({ artistTag: 'Raju Singh,Sonu Nigam' });
    assert.deepEqual(found, ['both_at_event', 'both_elsewhere', 'raju_only', 'sonu_only']);
  });

  test('two picked, all of them: the double filter', async () => {
    const { names: found } = await names({ artistTag: 'Raju Singh,Sonu Nigam', match: 'all' });
    assert.deepEqual(found, ['both_at_event', 'both_elsewhere']);
  });

  test('combines with a search, and with the tags', async () => {
    assert.deepEqual((await names({ artistTag: 'Raju Singh,Sonu Nigam', match: 'all', q: 'event' })).names, ['both_at_event']);
    assert.deepEqual((await names({ tags: 'Raju Singh,Sonu Nigam', match: 'all' })).names, ['both_at_event']);
  });
});

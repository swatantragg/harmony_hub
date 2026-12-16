// The catalogue itself: what an odd request could store, lose or break for
// everybody else. Each case was a bug found in the V6.4.0 pass.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN, client, restart, start, stop } from './harness.mjs';

const now = new Date().toISOString();
const at = (min) => new Date(Date.now() - 86_400_000 + min * 60_000).toISOString();
const folder = (id, name, extra = {}) => ({
  _id: id, name, description: '', tags: [], parentId: null, driveFolderId: `drv_${id}`, driveWebViewLink: null,
  songId: null, artistId: null, createdBy: 'harness', createdAt: now, updatedAt: now, deletedAt: null, ...extra,
});
const asset = (id, name, folderId, extra = {}) => ({
  assetId: id, displayName: name, originalName: name, description: '', type: 'Master Audio', family: 'Audio', format: '', folderId,
  drive: { fileId: `drive_${id}`, name, sizeBytes: 1000, mimeType: 'audio/mpeg', trashed: false, googleNative: false, createdAt: now, modifiedAt: now },
  availability: { status: 'AVAILABLE', lastCheckedAt: now }, versionGroupId: `vg_${id}`, version: 'V1', isCurrent: true, supersedes: null,
  mimeType: 'audio/mpeg', durationSec: null, dimensions: null, tags: ['Demo'], uploadedBy: 'system', createdAt: now, updatedAt: now, deletedAt: null, ...extra,
});
const ref = (name) => ({ key: `${name}|`, name, names: [name], path: null, mediaDurationSec: null, ranges: [[0, 5]], rangeKnown: true, absoluteTc: false, tracks: ['video'] });
const timeline = (id, name, min, extra = {}) => asset(id, name, 'f_del', {
  type: 'Credits / Metadata Sheet', family: 'Document', mimeType: 'application/xml', createdAt: at(min),
  drive: { fileId: `drive_${id}`, name, revisionId: 'r', sizeBytes: 400, mimeType: 'application/xml', createdAt: at(min), modifiedAt: at(min) },
  timeline: {
    status: 'PARSED', kind: 'fcp7_xml', fps: 25, clipCount: 1, refs: [ref('one.wav')], signature: `drive_${id}|r|400`, scannedAt: at(min),
    ...extra,
  },
});

let admin;
const send = (path, method = 'GET', body, who = admin) => who.send(path, { method, ...(body === undefined ? {} : { body }) });

before(async () => {
  await start({
    seed: {
      folders: [
        folder('f_a', 'Session A'), folder('f_del', 'Deliveries'), folder('f_full', 'Full'),
        folder('f_gone', 'Ghost', { driveState: 'TRASHED' }), folder('f_nodesc', 'Plain', { description: null, tags: null }),
      ],
      artists: [{ _id: 'artist_1', name: 'Asha', genre: 'Pop', label: '', city: '', bio: '', contact: '', socials: [], createdAt: now, deletedAt: null }],
      songs: [{
        _id: 'song_1', title: 'Monsoon', artistId: 'artist_1', featuring: [], language: 'Hindi', mood: 'Happy', isrc: '', releaseDate: '2024-01-02',
        tags: [], description: '', assets: [], createdAt: now, updatedAt: now, deletedAt: null,
      }],
      unfiled: [
        asset('a1', 'one.wav', 'f_a'), asset('a2', 'two.wav', 'f_a'), asset('a3', 'three.wav', 'f_full'),
        asset('nul', 'nulls.wav', 'f_a', { tags: null, description: null }),
        asset('del', 'deleted.wav', 'f_a', { deletedAt: now }),
        asset('bin', 'binned.wav', 'f_a', { availability: { status: 'TRASHED', lastCheckedAt: now } }),
        timeline('cut1', 'Cut v1.xml', 1), timeline('cut2', 'Cut v2.xml', 2), timeline('cut3', 'Cut v3.xml', 3),
      ],
    },
  });
  admin = client();
  assert.equal((await admin.signIn()).status, 200);
});
after(async () => { await stop(); });

/** Every screen that reads the whole library still answers. */
const libraryWorks = async (why) => {
  for (const path of ['/api/search?q=demo', '/api/search?q=one', '/api/search/grouped?q=one', '/api/folders?q=session', '/api/folders?tags=Demo',
    '/api/folders/root', '/api/folders/f_a', '/api/folders/f_a/search?q=one', '/api/tags', '/api/tags/manage', '/api/tags/export.xlsx',
    '/api/dashboard', '/api/review', '/api/directory/artists', '/api/songs', '/api/songs/song_1', '/api/dedupe/scan', '/api/search/suggest?q=on']) {
    const res = await send(path);
    assert.ok(res.status < 500, `${why}: ${res.status} ${path}`);
  }
};

describe('a blank sent where a list or text belongs', () => {
  test('rows that already hold one do not break the library', async () => {
    await libraryWorks('seeded with null tags and descriptions');
  });

  test('on a file: no tags and no text, never null', async () => {
    const res = await send('/api/assets/a1', 'PATCH', { tags: null, description: null, version: null, type: null });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.tags, []);
    assert.equal(res.body.description, '');
    assert.equal(res.body.version, 'V1');
    assert.equal(res.body.type, 'Master Audio');
    assert.equal(res.body.family, 'Audio');
    await libraryWorks('after a file edit with nulls');
  });

  test('on a folder: the same, and it can be edited again', async () => {
    const res = await send('/api/folders/f_a', 'PATCH', { tags: null, description: null });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.tags, []);
    assert.equal(res.body.description, '');
    await libraryWorks('after a folder edit with nulls');
    assert.equal((await send('/api/folders/f_a', 'PATCH', { tags: ['Demo'] })).status, 200);
    assert.equal((await send('/api/folders/f_nodesc', 'PATCH', { tags: ['Demo'] })).status, 200, 'one stored that way before can be put right');
  });

  test('on a song: the tags stay a list and it keeps its artist', async () => {
    const res = await send('/api/songs/song_1', 'PATCH', { tags: null });
    assert.deepEqual(res.body.tags, []);
    for (const artistId of [null, '']) assert.equal((await send('/api/songs/song_1', 'PATCH', { artistId })).status, 422);
    assert.equal((await send('/api/songs/song_1')).body.artistName, 'Asha');
    await libraryWorks('after a song edit with nulls');
  });

  test('a song with no release date has no release year, and is not filed under “NaN”', async () => {
    assert.equal((await send('/api/assets/a2', 'PATCH', { songId: 'song_1' })).status, 200);
    assert.equal((await send('/api/songs/song_1', 'PATCH', { releaseDate: '' })).status, 200);
    const res = await send('/api/search?q=two');
    assert.equal(res.body.data[0].releaseYear ?? null, null);
    assert.ok(!JSON.stringify(res.body.facets).includes('NaN'), JSON.stringify(res.body.facets));
    assert.equal((await send('/api/assets/a2', 'PATCH', { songId: null })).status, 200);
  });

  test('a new artist keeps the contact that was typed', async () => {
    const res = await send('/api/artists', 'POST', { name: 'Veer', contact: 'veer@example.test' });
    assert.equal(res.status, 201);
    assert.equal(res.body.contact, 'veer@example.test');
  });
});

describe('search', () => {
  test('an order that is not one is the usual order, whatever it is called', async () => {
    const usual = await send('/api/search?q=wav&limit=1');
    for (const sort of ['constructor', '__defineGetter__', 'toString', 'nonsense']) {
      const res = await send(`/api/search?q=wav&limit=1&sort=${sort}`);
      assert.equal(res.status, 200, `${sort}: ${JSON.stringify(res.body).slice(0, 200)}`);
      assert.ok((res.body.nextCursor ?? '').length < 400, `${sort}: the cursor holds a place, not a function`);
      assert.equal(res.body.sort, 'newest', sort);
      const cursor = Buffer.from(JSON.stringify({ s: sort, k: 1, id: 'gone' })).toString('base64url');
      assert.ok((await send(`/api/search?q=wav&cursor=${cursor}`)).status < 500, `a cursor made up with ${sort}`);
    }
    assert.equal(usual.body.sort, 'relevance');
  });
});

describe('links', () => {
  const make = (body) => send('/api/shares', 'POST', { expiresIn: '7d', ...body });

  test('a download limit is a whole number when a link is made, as when it is changed', async () => {
    for (const maxDownloads of ['lots', 0, -3, 2.5, 1e9, {}, []]) {
      const res = await make({ assetId: 'a1', maxDownloads });
      assert.equal(res.status, 422, `${JSON.stringify(maxDownloads)} → ${res.status} ${res.body.maxDownloads}`);
    }
    assert.equal((await make({ assetId: 'a1', maxDownloads: 5 })).body.maxDownloads, 5);
    assert.equal((await make({ assetId: 'a1', maxDownloads: null })).body.maxDownloads, null);
  });

  test('a deleted file cannot be shared, and a link to one that was deleted says so', async () => {
    assert.equal((await make({ assetId: 'del' })).status, 404);
    const share = (await make({ assetId: 'a3' })).body;
    const token = share.url.split('/').pop();
    assert.equal((await send(`/api/s/${token}`, 'GET', undefined, client())).status, 200);
    await send('/api/assets/a3', 'DELETE');
    assert.equal((await send(`/api/s/${token}`, 'GET', undefined, client())).status, 404);
  });

  test('a limit holds however many ask at once', async () => {
    const share = (await make({ folderId: 'f_a', maxDownloads: 2 })).body;
    const token = share.url.split('/').pop();
    const all = await Promise.all(Array.from({ length: 8 }, () => client().send(`/api/s/${token}/download-all`, { method: 'POST', body: {} })));
    const given = all.reduce((n, r) => n + (r.body.files?.length ?? 0), 0);
    assert.ok(given <= 2, `${given} files handed out on a limit of 2`);
    assert.equal((await send('/api/shares')).body.data.find((s) => s._id === share._id).downloadCount, given);
  });

  test('ending a link twice keeps the time it really ended', async () => {
    const share = (await make({ assetId: 'a1' })).body;
    const first = (await send(`/api/shares/${share._id}`, 'DELETE')).body.revokedAt;
    await new Promise((r) => { setTimeout(r, 15); });
    assert.equal((await send(`/api/shares/${share._id}`, 'DELETE')).body.revokedAt, first);
  });
});

describe('which edit a timeline is a version of', () => {
  const edits = async () => {
    const versions = await Promise.all(['cut1', 'cut2', 'cut3'].map((id) => send(`/api/timelines/${id}`)));
    return versions.map((r) => r.body.versions.map((v) => v.assetId).sort().join('+'));
  };
  const say = async (id, replaces) => assert.equal((await send(`/api/timelines/${id}/deliverable`, 'PUT', { replaces })).status, 200);

  test('taking the newest out leaves the others together', async () => {
    for (const id of ['cut1', 'cut2', 'cut3']) assert.equal((await send(`/api/timelines/${id}/sources`, 'PUT', { folderIds: ['f_a'], confirm: true })).status, 200);
    assert.deepEqual(await edits(), ['cut1+cut2+cut3', 'cut1+cut2+cut3', 'cut1+cut2+cut3']);
    await say('cut3', null);
    assert.deepEqual(await edits(), ['cut1+cut2', 'cut1+cut2', 'cut3']);
    const list = (await send('/api/timelines')).body.data;
    assert.equal(list.find((t) => t.assetId === 'cut2').state === 'SUPERSEDED', false, 'the newest of the two left is current');
    assert.equal(list.find((t) => t.assetId === 'cut1').state, 'SUPERSEDED');
  });

  test('“decide from the names” puts it back', async () => {
    await say('cut3', 'auto');
    assert.deepEqual(await edits(), ['cut1+cut2+cut3', 'cut1+cut2+cut3', 'cut1+cut2+cut3']);
  });

  test('a timeline that moves to another edit brings the ones it replaced', async () => {
    await say('cut3', null);
    await say('cut2', 'cut3');
    assert.deepEqual(await edits(), ['cut1+cut2+cut3', 'cut1+cut2+cut3', 'cut1+cut2+cut3']);
    const list = (await send('/api/timelines')).body.data;
    assert.deepEqual(['cut1', 'cut2', 'cut3'].filter((id) => list.find((t) => t.assetId === id).state !== 'SUPERSEDED'), ['cut2'], 'one of them is current');
    for (const id of ['cut1', 'cut2', 'cut3']) await say(id, 'auto');
    assert.deepEqual(await edits(), ['cut1+cut2+cut3', 'cut1+cut2+cut3', 'cut1+cut2+cut3']);
  });

  test('taking the first out really separates it', async () => {
    await say('cut1', null);
    assert.deepEqual(await edits(), ['cut1', 'cut2+cut3', 'cut2+cut3']);
    await say('cut1', 'auto');
  });
});

describe('folders and accounts', () => {
  test('two requests for one account make one account', async () => {
    const body = { name: 'Twice Person', email: 'twice@example.test', role: 'User', password: 'Quiet-Lantern-Verse-7742!' };
    const all = await Promise.all([1, 2, 3].map(() => send('/api/admin/users', 'POST', body)));
    assert.deepEqual(all.map((r) => r.status).sort(), [201, 409, 409]);
    assert.equal((await send('/api/admin/users')).body.data.filter((u) => u.email === body.email).length, 1);
  });

  test('deleting two accounts at once deletes those two', async () => {
    const ids = [];
    for (const n of [1, 2, 3, 4]) {
      const made = await send('/api/admin/users', 'POST', { name: `Leaver ${n}x`, email: `leaver${n}@example.test`, role: 'User', password: 'Amber-Quill-Meadow-3391!' });
      ids.push(made.body._id);
    }
    const ticket = (await send('/api/auth/step-up', 'POST', { password: ADMIN.password })).body.ticket;
    const del = (id) => admin.send(`/api/admin/users/${id}`, { method: 'DELETE', headers: { 'x-step-up': ticket } });
    const all = await Promise.all([del(ids[0]), del(ids[1]), del(ids[0])]);
    assert.equal(all.filter((r) => r.status === 200).length, 2, all.map((r) => r.status).join());
    const left = (await send('/api/admin/users')).body.data.map((u) => u._id);
    assert.ok(!left.includes(ids[0]) && !left.includes(ids[1]));
    assert.ok(left.includes(ids[2]) && left.includes(ids[3]) && left.includes('user_admin'), 'nobody else went with them');
  });

  test('a folder Drive will not bin keeps its files where they are', async () => {
    const before = (await send('/api/folders/f_a')).body.assets.map((a) => a.assetId).sort();
    const res = await send('/api/folders/f_a', 'DELETE');
    assert.equal(res.status, 502, JSON.stringify(res.body));
    assert.deepEqual((await send('/api/folders/f_a')).body.assets.map((a) => a.assetId).sort(), before);
    assert.ok(!/moved to the library root/.test(res.body.detail), res.body.detail);
  });
});

describe('after a restart', () => {
  test('what somebody has read stays read', async () => {
    await send('/api/shares', 'POST', { assetId: 'a1' }).then(async (r) => {
      await client().send(`/api/s/${r.body.url.split('/').pop()}`);
    });
    assert.ok((await send('/api/notifications')).body.unread > 0);
    await new Promise((r) => { setTimeout(r, 600); });
    await send('/api/notifications/read', 'POST', {});
    assert.equal((await send('/api/notifications')).body.unread, 0);
    await new Promise((r) => { setTimeout(r, 600); });
    await restart();
    admin = client();
    assert.equal((await admin.signIn()).status, 200);
    const rows = (await send('/api/notifications?category=shares')).body.data;
    assert.ok(rows.length > 0);
    assert.deepEqual(rows.filter((n) => !n.read), []);
  });
});

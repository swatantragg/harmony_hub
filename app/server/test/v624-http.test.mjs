// SK-V6.2.4 over HTTP: the real server against a scratch database, no Drive.
//
//   - Artists, Songs and Events: every name in that tag section (and, for
//     artists and songs, every release), with how many files and folders are
//     about it. A tag filed into the Artist section is an artist at once.
//   - What is about a name: tagged with it; inside a folder tagged with it, at
//     any depth; on its release; with it in the file's or a folder's name as
//     whole words. Search scoped with `about` finds exactly those, and the
//     inventory lists the folders tagged with it or named for it.
//   - Time stamps pasted as a list: all added at once, repeats skipped, and a
//     list with a bad line refused whole, saying which line. A file with no
//     length on record is checked against the length the player reported.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { client, start, stop } from './harness.mjs';

let admin;
let base;
const now = new Date().toISOString();

const folder = (id, name, parentId = null, extra = {}) => ({
  _id: id, name, description: '', tags: [], parentId, driveFolderId: `drv_${id}`,
  driveWebViewLink: null, songId: null, artistId: null, createdBy: 'harness',
  createdAt: now, updatedAt: now, deletedAt: null, ...extra,
});

const asset = (id, name, extra = {}) => ({
  assetId: id, displayName: name, originalName: name, description: '',
  type: 'Master Audio', family: 'Audio', format: '', folderId: 'f_misc',
  drive: {
    fileId: `drive_${id}`, name, parentId: 'drv_f_misc', driveId: null, path: null, revisionId: null,
    sizeBytes: 1000, md5: null, sha256: null, sha1: null, mimeType: 'audio/mpeg', webViewLink: null,
    thumbnailLink: null, trashed: false, googleNative: false, createdAt: now, modifiedAt: now,
    uploadedAt: now, durationSec: null, dimensions: null,
  },
  availability: { status: 'AVAILABLE', lastCheckedAt: now, lastVerifiedAt: now, checkMethod: 'DRIVE_SYNC', detail: null },
  lastHead: null, versionGroupId: `vg_${id}`, version: 'V1', isCurrent: true, supersedes: null,
  mimeType: 'audio/mpeg', durationSec: null, dimensions: null, tags: [],
  uploadedBy: 'system', createdAt: now, updatedAt: now, renamedAt: null, deletedAt: null, reviewedAt: now, ...extra,
});

const ARTIST = 'Zephyr Quill';
const EVENT = 'Lantern Fest 2026';

before(async () => {
  ({ base } = await start({
    seed: {
      folders: [
        folder('f_shows', 'Shows'),
        // An event folder tagged with the artist, with a folder inside it.
        folder('f_night', 'Opening Night', 'f_shows', { tags: [ARTIST, EVENT] }),
        folder('f_day2', 'Day 2', 'f_night'),
        // Named for the artist, not tagged.
        folder('f_live', 'Zephyr Quill — Live Session'),
        folder('f_misc', 'Misc'),
      ],
      artists: [{
        _id: 'ar_mira', name: 'Mira Solace', genre: 'Indie', label: 'Harbour', city: '', bio: '', socials: [],
        createdAt: now, updatedAt: now, deletedAt: null,
      }],
      songs: [{
        _id: 's_tide', title: 'Golden Hour Tide', artistId: 'ar_mira', language: 'Hindi', mood: 'Calm',
        releaseDate: now, isrc: 'INX000000001', createdAt: now, updatedAt: now, deletedAt: null,
        assets: [asset('a_release', 'master-final.wav', { folderId: null })],
      }],
      unfiled: [
        asset('a_tagged', 'take-01.mp3', { tags: [ARTIST] }),
        asset('a_deep', 'crowd.mp4', { folderId: 'f_day2', family: 'Video', type: 'Reel - BTS/MV', mimeType: 'video/mp4' }),
        asset('a_named', 'zephyr-quill_rehearsal.mp3'),
        asset('a_in_named', 'set-list.pdf', { folderId: 'f_live', family: 'Document', type: 'Document', mimeType: 'application/pdf' }),
        // The letters, not the words: not about the artist.
        asset('a_glued', 'zephyrquills.mp3'),
        asset('a_other', 'unrelated.mp3', { tags: ['Calm'] }),
        asset('a_binned', 'old-zephyr-quill.mp3', { tags: [ARTIST], deletedAt: now }),
        asset('a_video', 'chaptered.mp4', {
          family: 'Video', type: 'Reel - BTS/MV', mimeType: 'video/mp4', durationSec: 60,
        }),
        asset('a_untimed', 'no-length.mp3'),
      ],
    },
  }));
  admin = client();
  assert.equal((await admin.signIn()).status, 200);
});

after(async () => { await stop(); });

const get = (path) => admin.send(path);
const byName = (res, name) => res.body.data.find((e) => e.name === name);
const ids = (res) => res.body.data.map((a) => a.assetId).sort();

describe('Artists, Songs and Events directories', () => {
  test('a name filed into the Artist section is an artist straight away', async () => {
    const before = await get('/api/directory/artists');
    assert.equal(before.status, 200);
    assert.equal(byName(before, ARTIST), undefined, 'not an artist before it is filed');

    const filed = await admin.send('/api/tags', { method: 'POST', body: { name: ARTIST, group: 'Artist', force: true } });
    assert.ok([200, 201].includes(filed.status), JSON.stringify(filed.body));

    const after = await get('/api/directory/artists');
    const entry = byName(after, ARTIST);
    assert.ok(entry, 'listed once filed');
    assert.equal(entry.tagged, true);
    assert.equal(entry.release, false);
    // Tagged; in a folder below a tagged one; named for it; in a folder named for it.
    assert.equal(entry.fileCount, 4);
    assert.deepEqual(entry.byFamily, { Audio: 2, Video: 1, Document: 1 });
    // The tagged folder and the one named for it; not the folder inside the tagged one.
    assert.equal(entry.folderCount, 2);
  });

  test('the list is A to Z and carries the catalogue’s artists too', async () => {
    const res = await get('/api/directory/artists');
    assert.equal(res.body.kind, 'artists');
    assert.equal(res.body.section, 'Artist');
    assert.equal(res.body.total, res.body.data.length);
    const names = res.body.data.map((e) => e.name);
    const sorted = [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }));
    assert.deepEqual(names, sorted);

    const mira = byName(res, 'Mira Solace');
    assert.ok(mira, 'a release artist is listed');
    assert.equal(mira.release, true);
    assert.equal(mira.fileCount, 1);
  });

  test('one name: counts, and its release when it has one', async () => {
    const one = await get(`/api/directory/artists/${encodeURIComponent('zephyr quill')}`);
    assert.equal(one.status, 200, 'looked up whatever the case');
    assert.equal(one.body.name, ARTIST);
    assert.equal(one.body.releaseId, null);

    const mira = await get(`/api/directory/artists/${encodeURIComponent('Mira Solace')}`);
    assert.equal(mira.status, 200);
    assert.equal(mira.body.releaseId, 'ar_mira');

    const song = await get(`/api/directory/songs/${encodeURIComponent('Golden Hour Tide')}`);
    assert.equal(song.status, 200);
    assert.equal(song.body.releaseId, 's_tide');
    assert.equal(song.body.fileCount, 1);
  });

  test('an unknown name, or an unknown directory, is a 404', async () => {
    assert.equal((await get(`/api/directory/artists/${encodeURIComponent('Nobody At All')}`)).status, 404);
    assert.equal((await get('/api/directory/venues')).status, 404);
    assert.equal((await get('/api/directory/venues/x')).status, 404);
  });

  test('events are the Event section, and a folder tag reaches the files inside it', async () => {
    const filed = await admin.send('/api/tags', { method: 'POST', body: { name: EVENT, group: 'Event', force: true } });
    assert.ok([200, 201].includes(filed.status), JSON.stringify(filed.body));
    const res = await get('/api/directory/events');
    assert.equal(res.status, 200);
    const entry = byName(res, EVENT);
    assert.ok(entry);
    assert.equal(entry.fileCount, 1, 'the file two folders down');
    assert.equal(entry.folderCount, 1);
    assert.equal(entry.release, false);
  });

  test('signed out, nothing', async () => {
    const res = await fetch(`${base}/api/directory/artists`);
    assert.equal(res.status, 401);
  });
});

describe('search scoped to a name (`about`)', () => {
  test('finds exactly the files about it, and no file merely spelt like it', async () => {
    const res = await get(`/api/search?${new URLSearchParams({ about: ARTIST, limit: '50' })}`);
    assert.equal(res.status, 200);
    assert.deepEqual(ids(res), ['a_deep', 'a_in_named', 'a_named', 'a_tagged']);
  });

  test('a term searches inside the scope', async () => {
    const res = await get(`/api/search?${new URLSearchParams({ about: ARTIST, q: 'rehearsal', limit: '50' })}`);
    assert.deepEqual(ids(res), ['a_named']);
  });

  test('a release name scopes to the release’s files', async () => {
    const res = await get(`/api/search?${new URLSearchParams({ about: 'Golden Hour Tide', limit: '50' })}`);
    assert.deepEqual(ids(res), ['a_release']);
  });

  test('grouped, the same files', async () => {
    const res = await get(`/api/search/grouped?${new URLSearchParams({ about: ARTIST, perSection: '10' })}`);
    assert.equal(res.status, 200);
    const all = res.body.groups.flatMap((g) => g.data.map((a) => a.assetId)).sort();
    assert.deepEqual(all, ['a_deep', 'a_in_named', 'a_named', 'a_tagged']);
  });

  test('the inventory puts the folders tagged with it or named for it first', async () => {
    const res = await get(`/api/search/inventory?${new URLSearchParams({ about: ARTIST })}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 4);
    const folders = res.body.folders.data;
    const named = folders.filter((f) => f.matchedBy === 'name').map((f) => f._id).sort();
    assert.deepEqual(named, ['f_live', 'f_night']);
    // Then the folders that only hold its files.
    const holding = folders.filter((f) => f.matchedBy === 'files').map((f) => f._id).sort();
    assert.deepEqual(holding, ['f_day2', 'f_misc']);
  });
});

describe('time stamps pasted as a list', () => {
  const bulk = (id, body) => admin.send(`/api/assets/${id}/chapters/bulk`, { method: 'POST', body });

  test('adds them all at once, in play order', async () => {
    const res = await bulk('a_video', {
      chapters: [
        { title: 'Hook', startSec: 20, endSec: 30.5 },
        { title: 'Intro', startSec: 0, endSec: 18.5 },
      ],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.added, 2);
    assert.equal(res.body.skipped, 0);
    assert.deepEqual(res.body.chapters.map((c) => c.title), ['Intro', 'Hook']);
  });

  test('repeats — of what is there, or within the list — are skipped', async () => {
    const res = await bulk('a_video', {
      chapters: [
        { title: 'Intro', startSec: 0, endSec: 18.5 },
        { title: 'Outro', startSec: 50, endSec: 60 },
        { title: 'outro', startSec: 50, endSec: 60 },
      ],
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.added, 1);
    assert.equal(res.body.skipped, 2);
    assert.equal(res.body.chapters.length, 3);

    const again = await bulk('a_video', { chapters: [{ title: 'Intro', startSec: 0, endSec: 18.5 }] });
    assert.equal(again.status, 200, 'nothing new is not an error');
    assert.equal(again.body.added, 0);
  });

  test('one line past the end refuses the whole list and names the line', async () => {
    const res = await bulk('a_video', {
      chapters: [
        { title: 'Fine', startSec: 31, endSec: 40 },
        { title: 'Too long', startSec: 55, endSec: 75 },
      ],
    });
    assert.equal(res.status, 422);
    assert.match(res.body.detail, /^Line 2: /);
    assert.equal(res.body.problems.length, 1);
    assert.equal(res.body.problems[0].index, 1);
    const listed = await get('/api/assets/a_video/chapters');
    assert.equal(listed.body.chapters.some((c) => c.title === 'Fine'), false, 'nothing from a refused list is kept');
  });

  test('an empty list, or none, is refused', async () => {
    assert.equal((await bulk('a_video', { chapters: [] })).status, 422);
    assert.equal((await bulk('a_video', {})).status, 422);
  });

  test('with no length on record, the length the player saw is the limit', async () => {
    const past = await bulk('a_untimed', {
      mediaDurationSec: 23,
      chapters: [{ title: 'Late', startSec: 10, endSec: 75 }],
    });
    assert.equal(past.status, 422);
    assert.match(past.body.detail, /Line 1/);

    const fits = await bulk('a_untimed', {
      mediaDurationSec: 23,
      chapters: [{ title: 'Whole', startSec: 0, endSec: 23 }],
    });
    assert.equal(fits.status, 201);

    // One that cannot be a real length is ignored, not trusted.
    const silly = await admin.send('/api/assets/a_untimed/chapters', {
      method: 'POST', body: { title: 'Odd', startSec: 0, endSec: 500, mediaDurationSec: -4 },
    });
    assert.equal(silly.status, 201, 'with no believable length there is no limit to check against');
  });

  test('a single time stamp past the player’s length is refused too', async () => {
    const res = await admin.send('/api/assets/a_untimed/chapters', {
      method: 'POST', body: { title: 'Over', startSec: 1, endSec: 75, mediaDurationSec: 23 },
    });
    assert.equal(res.status, 422);
  });

  test('not on a file without a timeline', async () => {
    const res = await bulk('a_in_named', { chapters: [{ title: 'X', startSec: 0, endSec: 1 }] });
    assert.ok([409, 422].includes(res.status), String(res.status));
  });
});

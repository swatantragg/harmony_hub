// SK-V6.2.3 over HTTP: the real server against a scratch database, no Drive.
//
//   - Tag sections from the label's sheet: in the picker, on Manage tags, in
//     Filters' categories and the tags spreadsheet, and found by search — by
//     a tag's name and by its section's.
//   - Links on a file: saved through Edit details, cleaned, refused when they
//     are not web addresses, searchable by site.
//   - Time stamps: added, listed in play order, edited, removed; refused when
//     they do not fit the file; only on audio and video.
//   - Downloading a time stamp: refused plainly when ffmpeg is not installed,
//     when the file is gone or in the bin, and for a chapter that is not there.
//   - The preview link carries a preview-sized picture for big images and videos.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { client, start, stop } from './harness.mjs';
import { readWorkbook } from './xlsx-reader.mjs';

let admin;
let anon;
let base;
const now = new Date().toISOString();

const folder = (id, name, parentId = null, extra = {}) => ({
  _id: id, name, description: '', tags: [], parentId, driveFolderId: `drv_${id}`,
  driveWebViewLink: null, songId: null, artistId: null, createdBy: 'harness',
  createdAt: now, updatedAt: now, deletedAt: null, ...extra,
});

const asset = (id, name, extra = {}) => ({
  assetId: id, displayName: name, originalName: name, description: '',
  type: 'Master Audio', family: 'Audio', format: '', folderId: 'f_media',
  drive: {
    fileId: `drive_${id}`, name, parentId: 'drv_f_media', driveId: null, path: null, revisionId: null,
    sizeBytes: 1000, md5: null, sha256: null, sha1: null, mimeType: 'audio/mpeg', webViewLink: null,
    thumbnailLink: null, trashed: false, googleNative: false, createdAt: now, modifiedAt: now,
    uploadedAt: now, durationSec: null, dimensions: null,
  },
  availability: { status: 'AVAILABLE', lastCheckedAt: now, lastVerifiedAt: now, checkMethod: 'DRIVE_SYNC', detail: null },
  lastHead: null, versionGroupId: `vg_${id}`, version: 'V1', isCurrent: true, supersedes: null,
  mimeType: 'audio/mpeg', durationSec: null, dimensions: null, tags: [],
  uploadedBy: 'system', createdAt: now, updatedAt: now, renamedAt: null, deletedAt: null, reviewedAt: now, ...extra,
});

const big = (a, sizeBytes) => ({ ...a, drive: { ...a.drive, sizeBytes, mimeType: a.mimeType } });

before(async () => {
  ({ base } = await start({
    env: { FFMPEG_PATH: '/nonexistent/ffmpeg-for-this-test' },
    seed: {
      folders: [folder('f_media', 'Media')],
      // A section somebody added by hand before the sheet listed it.
      tagSections: [{ _id: 'section_old', name: 'Genre', createdBy: 'harness', createdAt: now }],
      unfiled: [
        asset('a_song', 'diwali-anthem.mp3', { durationSec: 200, tags: ['Diwali', 'YouTube'] }),
        asset('a_reel', 'launch-reel.mp4', {
          family: 'Video', type: 'Reel - BTS/MV', mimeType: 'video/mp4', durationSec: 60, tags: ['Ghazal'],
        }),
        asset('a_open', 'untimed-take.wav', { mimeType: 'audio/wav' }),
        big(asset('a_photo', 'poster.png', { family: 'Image', type: 'Banner Image', mimeType: 'image/png' }), 1_200_000),
        asset('a_icon', 'icon.png', { family: 'Image', type: 'Banner Image', mimeType: 'image/png' }),
        asset('a_gone', 'lost.mp3', {
          durationSec: 30,
          availability: { status: 'MISSING', lastCheckedAt: now, lastVerifiedAt: now, checkMethod: 'DRIVE_SYNC', detail: null },
          chapters: [{ id: 'ch_gone', title: 'Bit', startSec: 1, endSec: 2 }],
        }),
      ],
    },
  }));
  admin = client();
  anon = client();
  assert.equal((await admin.signIn()).status, 200);
});

after(async () => { await stop(); });

const patch = (id, body) => admin.send(`/api/assets/${id}`, { method: 'PATCH', body });
const search = (q) => admin.send(`/api/search?${new URLSearchParams({ q })}`);
const found = (res) => res.body.data.map((a) => a.assetId).sort();
// Production Stage left the tag sections in V6.3.1 (it is Content stage now).
const SHEET_SECTIONS = [
  'Media Format', 'Genre', 'Folder Tags', 'Goongoonalo Category', 'Orientation',
  'Platform', 'Theme & Context', 'Festival',
];

// ── Tag sections ────────────────────────────────────────────────────────────

describe('tag sections from the sheet', () => {
  test('every tag picker has the new sections, each tag in one of them', async () => {
    const res = await admin.send('/api/tags');
    assert.equal(res.status, 200);
    const byGroup = Object.fromEntries(res.body.sections.map((s) => [s.group, s]));
    for (const section of SHEET_SECTIONS) assert.ok(byGroup[section]?.names.length, `${section} in the picker`);
    assert.ok(!byGroup['Production Stage'] && !byGroup['Format / use'], 'the retired sections are not offered');
    assert.ok(byGroup.Festival.names.includes('Diwali'));
    assert.ok(!byGroup['Theme & Context'].names.includes('Diwali'), 'not twice');
    assert.ok(byGroup.Platform.names.includes('Instagram'));
    assert.equal(byGroup.Genre.added, false, 'built in now, though somebody added it by hand once');
    assert.equal(byGroup.Festival.searchable, true, 'a long section gets a search box');
    for (const section of SHEET_SECTIONS) assert.ok(res.body.categories.includes(section), `${section} is a category`);
    assert.equal(res.body.sections.filter((s) => s.group.toLowerCase() === 'genre').length, 1);
  });

  test('a built-in section cannot be deleted, nor added a second time', async () => {
    assert.equal((await admin.send(`/api/tags/sections/${encodeURIComponent('Genre')}`, { method: 'DELETE' })).status, 404);
    assert.equal((await admin.send('/api/tags/sections/Festival', { method: 'DELETE' })).status, 404);
    const again = await admin.send('/api/tags/sections', { method: 'POST', body: { name: 'platform' } });
    assert.equal(again.status, 409);
    assert.equal(again.body.section, 'Platform');
  });

  test('Manage tags lists them with their counts', async () => {
    const res = await admin.send('/api/tags/manage');
    assert.equal(res.status, 200);
    const festival = res.body.sections.find((s) => s.group === 'Festival');
    assert.equal(festival.added, false);
    assert.equal(festival.tags.find((t) => t.name === 'Diwali').fileCount, 1);
  });

  test('search finds a file by a tag from a new section, and by the section’s name', async () => {
    assert.deepEqual(found(await search('Ghazal')), ['a_reel']);
    assert.deepEqual(found(await search('Festival')), ['a_song'], 'tagged Diwali, which is a festival');
    assert.deepEqual(found(await search('platform')), ['a_song'], 'tagged YouTube');
    assert.deepEqual(found(await search('genre')), ['a_reel']);
  });

  test('Filters can pick files by a tag in a new section', async () => {
    const res = await admin.send(`/api/search?${new URLSearchParams({ tags: 'YouTube' })}`);
    assert.deepEqual(found(res), ['a_song']);
  });

  test('the tags spreadsheet has a column for each section a file’s tags are in', async () => {
    const res = await fetch(`${base}/api/tags/export.xlsx?include=files&order=name`, {
      headers: { authorization: `Bearer ${admin.token}`, cookie: [...admin.jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ') },
    });
    assert.equal(res.status, 200);
    // Two header rows: "Tags" over the tag columns, each section under it.
    const [top, sub, ...rows] = readWorkbook(Buffer.from(await res.arrayBuffer())).sheets.Tags;
    const header = top.map((h, i) => sub[i] || h);
    for (const section of ['Festival', 'Platform', 'Genre']) assert.ok(header.includes(section), `${section} column`);
    const song = rows.find((r) => r[0] === 'diwali-anthem.mp3');
    assert.ok(song, 'the tagged file is a row');
    assert.equal(song[header.indexOf('Festival')], 'Diwali');
    assert.equal(song[header.indexOf('Platform')], 'YouTube');
    assert.equal(song[header.indexOf('Custom')] ?? '', '', 'nothing left over in Custom');
  });
});

// ── Links ───────────────────────────────────────────────────────────────────

describe('links on a file', () => {
  test('saved through Edit details, cleaned and kept in order', async () => {
    const res = await patch('a_song', {
      links: [
        { url: 'instagram.com/p/diwali', label: ' Launch reel ' },
        'https://www.youtube.com/watch?v=abc',
        { url: '', label: '' },
        'https://instagram.com/p/diwali',
      ],
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.links.map((l) => [l.url, l.label]), [
      ['https://instagram.com/p/diwali', 'Launch reel'],
      ['https://www.youtube.com/watch?v=abc', ''],
    ]);
    assert.equal(res.body.links[0].addedByName, 'Harness Admin');
    const again = await admin.send('/api/assets/a_song');
    assert.equal(again.body.links.length, 2);
  });

  test('the activity log says which addresses, not the whole record', async () => {
    const res = await admin.send('/api/assets/a_song');
    const entry = res.body.activity.find((e) => e.action === 'ASSET_UPDATE' && e.after?.links);
    assert.deepEqual(entry.after.links, ['https://instagram.com/p/diwali', 'https://www.youtube.com/watch?v=abc']);
  });

  test('refused, and nothing half saved, when one is not a web address', async () => {
    for (const links of [['javascript:alert(1)'], ['data:text/html,x'], [{ url: 'ftp://a.com/x' }], 'https://a.com', [{ url: 'https://a.com', label: 'x'.repeat(81) }]]) {
      const res = await patch('a_song', { links, remarks: 'should not stick' });
      assert.equal(res.status, 422, JSON.stringify(links));
    }
    const res = await admin.send('/api/assets/a_song');
    assert.equal(res.body.links.length, 2);
    assert.notEqual(res.body.remarks, 'should not stick');
  });

  test('search finds a file by the site it was posted on', async () => {
    assert.deepEqual(found(await search('instagram')), ['a_song']);
    assert.deepEqual(found(await search('launch reel')).includes('a_song'), true);
  });

  test('taken off by sending the list without them; a file with none says []', async () => {
    const res = await patch('a_song', { links: ['https://www.youtube.com/watch?v=abc'] });
    assert.deepEqual(res.body.links.map((l) => l.url), ['https://www.youtube.com/watch?v=abc']);
    assert.deepEqual((await admin.send('/api/assets/a_reel')).body.links, []);
  });
});

// ── Time stamps ─────────────────────────────────────────────────────────────

describe('time stamps', () => {
  const add = (id, body) => admin.send(`/api/assets/${id}/chapters`, { method: 'POST', body });
  let chorus;

  test('added, and listed in the order they play', async () => {
    const first = await add('a_song', { title: 'Chorus', startSec: '1:05.5', endSec: '1:32' });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    chorus = first.body.chapter;
    assert.deepEqual([chorus.title, chorus.startSec, chorus.endSec], ['Chorus', 65.5, 92]);
    assert.equal(chorus.createdByName, 'Harness Admin');

    const intro = await add('a_song', { title: 'Intro', start: 0, end: 12.345 });
    assert.equal(intro.status, 201);
    assert.deepEqual(intro.body.chapters.map((c) => c.title), ['Intro', 'Chorus']);

    const file = await admin.send('/api/assets/a_song');
    assert.deepEqual(file.body.chapters.map((c) => [c.title, c.startSec, c.endSec]), [['Intro', 0, 12.345], ['Chorus', 65.5, 92]]);
    const list = await admin.send('/api/assets/a_song/chapters');
    assert.equal(list.body.chapters.length, 2);
  });

  test('refused when it does not fit the file, with a reason a person can act on', async () => {
    const cases = [
      [{ title: '', startSec: 1, endSec: 2 }, /name/],
      [{ title: 'x', startSec: 10, endSec: 5 }, /after the start/],
      [{ title: 'x', startSec: 199, endSec: 230 }, /past the end of the file/],
      [{ title: 'x', startSec: 250, endSec: 260 }, /past the end/],
      [{ title: 'x', startSec: 'later', endSec: 2 }, /not a time/],
      [{ title: 'x', startSec: 1, endSec: 1.05 }, /at least/],
    ];
    for (const [body, re] of cases) {
      const res = await add('a_song', body);
      assert.equal(res.status, 422, JSON.stringify(body));
      assert.match(res.body.detail, re);
    }
    const same = await add('a_song', { title: 'chorus', startSec: 65.5, endSec: 92 });
    assert.equal(same.status, 409, 'the same stretch with the same name twice');
  });

  test('only on audio and video; a file of unknown length takes any sensible time', async () => {
    assert.equal((await add('a_photo', { title: 'x', startSec: 0, endSec: 1 })).status, 422);
    assert.equal((await add('a_open', { title: 'Take 2', startSec: '10:00', endSec: '10:30' })).status, 201);
    assert.equal((await add('nope', { title: 'x', startSec: 0, endSec: 1 })).status, 404);
  });

  test('edited — one end checked against the other — and removed', async () => {
    const moved = await admin.send(`/api/assets/a_song/chapters/${chorus.id}`, { method: 'PATCH', body: { endSec: '1:40.25', title: 'Chorus 1' } });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.deepEqual([moved.body.chapter.title, moved.body.chapter.startSec, moved.body.chapter.endSec], ['Chorus 1', 65.5, 100.25]);
    const bad = await admin.send(`/api/assets/a_song/chapters/${chorus.id}`, { method: 'PATCH', body: { startSec: 120 } });
    assert.equal(bad.status, 422);
    assert.equal((await admin.send('/api/assets/a_song/chapters/ch_nope', { method: 'PATCH', body: { title: 'x' } })).status, 404);

    const gone = await admin.send(`/api/assets/a_song/chapters/${chorus.id}`, { method: 'DELETE' });
    assert.equal(gone.status, 200);
    assert.deepEqual(gone.body.chapters.map((c) => c.title), ['Intro']);
    assert.equal((await admin.send(`/api/assets/a_song/chapters/${chorus.id}`, { method: 'DELETE' })).status, 404);

    const log = (await admin.send('/api/assets/a_song')).body.activity.map((e) => e.action);
    for (const action of ['CHAPTER_CREATE', 'CHAPTER_UPDATE', 'CHAPTER_DELETE']) assert.ok(log.includes(action), action);
  });

  test('nobody signed in can do nothing with them', async () => {
    assert.equal((await anon.send('/api/assets/a_song/chapters')).status, 401);
    assert.equal((await anon.send('/api/assets/a_song/chapters', { method: 'POST', body: { title: 'x', startSec: 0, endSec: 1 } })).status, 401);
  });
});

// ── Downloading a time stamp ────────────────────────────────────────────────

describe('downloading a time stamp', () => {
  test('without ffmpeg on the server: refused, saying so, and the chapters still play', async () => {
    const intro = (await admin.send('/api/assets/a_song/chapters')).body.chapters[0];
    const res = await admin.send(`/api/assets/a_song/chapters/${intro.id}/clip`, { method: 'POST' });
    assert.equal(res.status, 503);
    assert.match(res.body.detail, /ffmpeg/);
  });

  test('a file that is gone, a chapter that is not there, an image: refused before any cutting', async () => {
    assert.equal((await admin.send('/api/assets/a_gone/chapters/ch_gone/clip', { method: 'POST' })).status, 410);
    assert.equal((await admin.send('/api/assets/a_song/chapters/ch_nope/clip', { method: 'POST' })).status, 404);
    assert.equal((await admin.send('/api/assets/a_photo/chapters/x/clip', { method: 'POST' })).status, 422);
    assert.equal((await admin.send('/api/assets/a_song/clips/clip_nope')).status, 404);
  });
});

// ── Preview ─────────────────────────────────────────────────────────────────

describe('preview links', () => {
  test('a big picture and a video get a preview-sized picture; a small one is quicker whole', async () => {
    const photo = await admin.send('/api/assets/a_photo/preview', { method: 'POST' });
    assert.equal(photo.status, 200);
    assert.match(photo.body.thumbUrl, /\/api\/files\//);
    assert.notEqual(photo.body.thumbUrl, photo.body.url);
    assert.match((await admin.send('/api/assets/a_reel/preview', { method: 'POST' })).body.thumbUrl, /\/api\/files\//);
    assert.equal((await admin.send('/api/assets/a_icon/preview', { method: 'POST' })).body.thumbUrl, null);
    assert.equal((await admin.send('/api/assets/a_song/preview', { method: 'POST' })).body.thumbUrl, null);
  });

  test('with no Drive to ask for a thumbnail, the picture link still answers — with the original’s outcome', async () => {
    const photo = await admin.send('/api/assets/a_photo/preview', { method: 'POST' });
    const thumb = await fetch(photo.body.thumbUrl.replace(/^https?:\/\/[^/]+/, base));
    // No Drive here: neither a thumbnail nor the original can be read, and
    // it says so rather than hanging or serving something else.
    assert.ok([502, 503].includes(thumb.status), String(thumb.status));
  });
});


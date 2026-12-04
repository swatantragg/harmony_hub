// The tags spreadsheet over HTTP: the real server, the real middleware order,
// a scratch database seeded with a small folder tree. Pure logic is pinned in
// tag-export-unit.test.mjs; this is the wiring — who may download it, what an
// unknown folder or a bad option gets back, the headers a browser needs to save
// it, the audit entry, and that what arrives opens as the sheet it should be.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { client, start, stop } from './harness.mjs';
import { readWorkbook, sheetLinks } from './xlsx-reader.mjs';

let admin;
let base;
const now = new Date().toISOString();

const folder = (id, name, parentId = null, extra = {}) => ({
  _id: id, name, description: '', tags: [], parentId, driveFolderId: `drv_${id}`,
  driveWebViewLink: null, songId: null, artistId: null, createdBy: 'harness',
  createdAt: now, updatedAt: now, deletedAt: null, ...extra,
});

const asset = (id, name, folderId, tags = [], extra = {}) => ({
  assetId: id, displayName: name, originalName: name, description: '',
  type: 'Master Audio', family: 'Audio', format: '', folderId,
  drive: {
    fileId: `drive_${id}`, name, parentId: null, driveId: null, path: null, revisionId: null,
    sizeBytes: 100, md5: null, sha256: null, sha1: null, mimeType: 'audio/mpeg', webViewLink: null,
    thumbnailLink: null, trashed: false, googleNative: false, createdAt: now, modifiedAt: now,
    uploadedAt: now, durationSec: null, dimensions: null,
  },
  availability: { status: 'AVAILABLE', lastCheckedAt: now, lastVerifiedAt: now, checkMethod: 'DRIVE_SYNC', detail: null },
  lastHead: null, versionGroupId: `vg_${id}`, version: 'V1', isCurrent: true, supersedes: null,
  mimeType: 'audio/mpeg', durationSec: null, dimensions: null, tags,
  uploadedBy: 'system', createdAt: now, updatedAt: now, renamedAt: null, deletedAt: null, ...extra,
});

/** GET a binary file as the signed-in admin. The harness client reads bodies as text. */
async function download(path, { token = admin.token } = {}) {
  const res = await fetch(`${base}${path}`, {
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(admin.jar.size ? { cookie: [...admin.jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
    },
  });
  const body = Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, body };
}

before(async () => {
  ({ base } = await start({
    seed: {
      folders: [
        folder('fx_top', 'GG Launch Event'),
        folder('fx_reels', 'Reels', 'fx_top', { tags: ['Promo'] }),
        folder('fx_other', 'Other'),
      ],
      unfiled: [
        asset('fx_a', 'songa.mp3', 'fx_reels', ['Romantic', 'Studio Session']),
        asset('fx_b', 'teaser.mp4', 'fx_top', [], { family: 'Video', type: 'Reel - BTS/MV', mimeType: 'video/mp4' }),
        asset('fx_c', 'elsewhere.wav', 'fx_other', ['Party']),
        asset('fx_t', 'binned.mp3', 'fx_reels', ['Romantic'], { availability: { status: 'TRASHED' } }),
      ],
      tags: [
        { _id: 'tag_studio', name: 'Studio Session', group: 'Recording', usageCount: 1, createdAt: now },
      ],
    },
  }));
  admin = client();
  assert.equal((await admin.signIn()).status, 200);
});

after(async () => { await stop(); });

describe('GET /api/tags/export.xlsx', () => {
  test('refuses anybody not signed in', async () => {
    const res = await download('/api/tags/export.xlsx', { token: null });
    assert.equal(res.status, 401);
  });

  test('sends a workbook the browser saves, with a sensible name', async () => {
    const res = await download('/api/tags/export.xlsx');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    assert.match(res.headers.get('content-disposition'), /^attachment; filename="gcloud-tags-library-[\d-]+\.xlsx"/);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(Number(res.headers.get('content-length')), res.body.length);
    assert.equal(res.body.subarray(0, 2).toString('latin1'), 'PK', 'a zip, which is what .xlsx is');
  });

  test('the whole library: every column, every listed row, nothing from the bin', async () => {
    const { body } = await download('/api/tags/export.xlsx');
    const book = readWorkbook(body);
    assert.deepEqual(Object.keys(book.sheets), ['Tags', 'Export details']);

    const [header, ...rows] = book.sheets.Tags;
    assert.deepEqual(header.slice(0, 4), ['Asset name', 'File type', 'Drive link', 'Location']);
    assert.ok(header.includes('Artist tags') && header.includes('Mood / theme tags') && header.includes('Event tags'));
    assert.ok(header.includes('Recording tags'), 'a category added since is a column of its own');
    assert.equal(header.at(-1), 'Custom tags');

    const at = (name) => rows.find((r) => r[0] === name);
    const song = at('songa.mp3');
    assert.equal(song[1], 'mp3');
    assert.equal(song[2], 'https://drive.google.com/file/d/drive_fx_a/view');
    assert.equal(song[3], 'GG Launch Event > Reels');
    assert.equal(song[header.indexOf('Mood / theme tags')], 'Romantic');
    assert.equal(song[header.indexOf('Recording tags')], 'Studio Session');
    assert.equal(song[header.indexOf('Event tags')] ?? '', '', 'an empty category is an empty cell');

    assert.equal(at('Reels')[1], 'Folder');
    assert.equal(at('Reels')[3], 'GG Launch Event');
    assert.equal(at('GG Launch Event')[3], 'Top level');
    assert.equal(at('binned.mp3'), undefined, 'a file in the Drive bin is not in the sheet');

    const links = sheetLinks(book.files);
    const songRow = book.sheets.Tags.findIndex((r) => r[0] === 'songa.mp3') + 1;
    assert.equal(links[`C${songRow}`], 'https://drive.google.com/file/d/drive_fx_a/view', 'the Drive link is clickable');

    const details = Object.fromEntries(book.sheets['Export details'].slice(1));
    assert.equal(details.Folder, 'The whole library');
    assert.equal(details.Files, 3);
    assert.equal(details.Folders, 3);
  });

  test('one folder: it, its subfolders and all their files, and nothing outside it', async () => {
    const res = await download('/api/tags/export.xlsx?folderId=fx_top');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition'), /gcloud-tags-GG-Launch-Event-/);
    const names = readWorkbook(res.body).sheets.Tags.slice(1).map((r) => r[0]);
    assert.deepEqual(names, ['GG Launch Event', 'teaser.mp4', 'Reels', 'songa.mp3']);
  });

  test('order, rows and tagged-only are honoured', async () => {
    const za = readWorkbook((await download('/api/tags/export.xlsx?order=locationDesc&include=folders')).body);
    assert.deepEqual(za.sheets.Tags.slice(1).map((r) => r[0]), ['Other', 'GG Launch Event', 'Reels']);

    const files = readWorkbook((await download('/api/tags/export.xlsx?include=files&order=name')).body);
    assert.deepEqual(files.sheets.Tags.slice(1).map((r) => r[0]), ['elsewhere.wav', 'songa.mp3', 'teaser.mp4']);

    const tagged = readWorkbook((await download('/api/tags/export.xlsx?tagged=1')).body);
    assert.deepEqual(tagged.sheets.Tags.slice(1).map((r) => r[0]).sort(), ['Reels', 'elsewhere.wav', 'songa.mp3']);
  });

  test('only the file types asked for: mp3 and mp4, or mp4 and the folders', async () => {
    const both = await download('/api/tags/export.xlsx?types=mp3,mp4');
    assert.equal(both.status, 200);
    assert.match(both.headers.get('content-disposition'), /gcloud-tags-library-mp3-mp4-/);
    const book = readWorkbook(both.body);
    assert.deepEqual(book.sheets.Tags.slice(1).map((r) => r[0]).sort(), ['songa.mp3', 'teaser.mp4']);
    const details = Object.fromEntries(book.sheets['Export details'].slice(1));
    assert.equal(details['File types'], 'mp3, mp4 files');

    const withFolders = readWorkbook((await download('/api/tags/export.xlsx?types=mp4,folder&folderId=fx_top')).body);
    assert.deepEqual(withFolders.sheets.Tags.slice(1).map((r) => r[0]), ['GG Launch Event', 'teaser.mp4', 'Reels']);

    assert.equal((await download(`/api/tags/export.xlsx?types=${'x'.repeat(31)}`)).status, 422);
  });

  test('GET /api/tags/export/types offers the types there are, with counts', async () => {
    const all = await admin.send('/api/tags/export/types');
    assert.equal(all.status, 200);
    assert.equal(all.body.folders, 3);
    assert.equal(all.body.files, 3);
    assert.deepEqual(all.body.types.map((t) => t.type).sort(), ['mp3', 'mp4', 'wav']);
    const one = await admin.send('/api/tags/export/types?folderId=fx_reels');
    assert.deepEqual(one.body, { folders: 1, files: 1, types: [{ type: 'mp3', count: 1 }] });
    assert.equal((await admin.send('/api/tags/export/types?folderId=nope')).status, 404);
  });

  test('a folder that is not in the library is a 404, a bad option a 422', async () => {
    assert.equal((await download('/api/tags/export.xlsx?folderId=nope')).status, 404);
    assert.equal((await download('/api/tags/export.xlsx?order=sideways')).status, 422);
    assert.equal((await download('/api/tags/export.xlsx?include=everything')).status, 422);
  });

  test('is written to the activity log', async () => {
    await download('/api/tags/export.xlsx?folderId=fx_reels');
    const res = await admin.send('/api/admin/activity?action=TAGS_EXPORT');
    assert.equal(res.status, 200);
    const rows = res.body.data ?? res.body.entries ?? [];
    assert.ok(rows.some((e) => e.action === 'TAGS_EXPORT' && /Reels/.test(e.label)), 'the folder export is in the log');
  });

  test('GET /api/tags lists the categories the sheet has columns for', async () => {
    const res = await admin.send('/api/tags');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.categories));
    assert.equal(res.body.categories.at(-1), 'Custom');
    assert.ok(res.body.categories.includes('Recording'));
  });
});

// The tags spreadsheet over HTTP: the real server, the real middleware order,
// a scratch database seeded with a small folder tree. Pure logic is pinned in
// tag-export-unit.test.mjs; this is the wiring — who may download it, what an
// unknown folder or a bad option gets back, the headers a browser needs to save
// it, the audit entry, and that what arrives opens as the sheet it should be.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { client, start, stop } from './harness.mjs';
import { readWorkbook, sheetLinks } from './xlsx-reader.mjs';
import { CONTROLLED_TAGS } from '../src/catalogue.js';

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
        folder('fx_reels', 'Reels', 'fx_top', { tags: ['Instagram'] }),
        folder('fx_other', 'Other'),
      ],
      unfiled: [
        asset('fx_a', 'songa.mp3', 'fx_reels', ['Romantic', 'Studio Session'], {
          durationSec: 245, contentStage: 'Final approved assets', shootDate: '2026-03-14', remarks: 'Used in the teaser',
          drive: { ...asset('x', 'songa.mp3').drive, fileId: 'drive_fx_a', sizeBytes: 3_500_000, parentId: 'drv_fx_reels' },
        }),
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

/**
 * The Tags sheet read back: two header rows — "Tags" over the category
 * columns, each category's name under it — then the rows. `header` is the
 * name each column goes by: its category under "Tags", its own name elsewhere.
 */
function tagSheet(book) {
  const [top, sub, ...rows] = book.sheets.Tags;
  const header = top.map((h, i) => sub[i] || h);
  return { top, sub, header, rows };
}
const names = (book) => tagSheet(book).rows.map((r) => r[0]);

/** The columns every file and folder row starts with, before the tag categories. */
const LEAD = ['Asset name', 'File type', 'Content type', 'Content stage', 'Duration', 'Size', 'Shoot date', 'Drive link', 'Location'];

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

    const { top, sub, header, rows } = tagSheet(book);
    assert.deepEqual(header.slice(0, LEAD.length), LEAD);
    assert.ok(header.includes('Artist') && header.includes('Mood / theme') && header.includes('Event'));
    assert.ok(header.includes('Recording'), 'a category added since is a column of its own');
    assert.equal(header.at(-1), 'Remarks', 'remarks come last');
    assert.equal(header.at(-2), 'Custom', 'Custom is the last tag column');

    // "Tags" heads the category columns, and only those.
    const firstTag = LEAD.length;
    assert.equal(top[firstTag], 'Tags');
    assert.equal(sub[firstTag - 1], '', 'a column outside the group has one header, merged down');
    assert.equal(sub.at(-1), '');
    assert.match(book.xml.Tags, new RegExp(`<mergeCell ref="J1:${String.fromCharCode(64 + header.length - 1)}1"/>`), 'Tags spans its columns');
    assert.match(book.xml.Tags, /<mergeCell ref="A1:A2"\/>/, 'Asset name spans both header rows');
    assert.match(book.xml.Tags, /<pane xSplit="1" ySplit="2" topLeftCell="B3"[^>]*state="frozen"/, 'the asset column and both header rows stay put');

    const at = (name) => rows.find((r) => r[0] === name);
    const cell = (row, column) => row[header.indexOf(column)] ?? '';
    const song = at('songa.mp3');
    assert.equal(cell(song, 'File type'), 'mp3');
    assert.equal(cell(song, 'Content type'), 'Master Audio');
    assert.equal(cell(song, 'Content stage'), 'Final approved assets');
    assert.equal(cell(song, 'Duration'), '4:05');
    assert.equal(cell(song, 'Size'), '3.3 MB');
    assert.equal(cell(song, 'Shoot date'), '2026-03-14');
    assert.equal(cell(song, 'Remarks'), 'Used in the teaser');
    assert.equal(cell(song, 'Drive link'), 'https://drive.google.com/file/d/drive_fx_a/view');
    assert.equal(cell(song, 'Location'), 'GG Launch Event > Reels');
    assert.equal(cell(song, 'Mood / theme'), 'Romantic');
    assert.equal(cell(song, 'Recording'), 'Studio Session');
    assert.equal(cell(song, 'Event'), '', 'an empty category is an empty cell');

    const teaser = at('teaser.mp4');
    assert.equal(cell(teaser, 'Duration'), '', 'a file nobody has timed has no duration yet');
    assert.equal(cell(teaser, 'Content stage'), '');

    const reels = at('Reels');
    assert.equal(cell(reels, 'File type'), 'Folder');
    assert.equal(cell(reels, 'Content type'), '', 'a folder has no content type');
    assert.equal(cell(reels, 'Size'), '3.3 MB', 'a folder is as big as everything in it');
    assert.equal(cell(reels, 'Location'), 'GG Launch Event');
    assert.equal(cell(at('GG Launch Event'), 'Location'), 'Top level');
    assert.equal(at('binned.mp3'), undefined, 'a file in the Drive bin is not in the sheet');

    const links = sheetLinks(book.files);
    const songRow = book.sheets.Tags.findIndex((r) => r[0] === 'songa.mp3') + 1;
    const linkColumn = String.fromCharCode(65 + header.indexOf('Drive link'));
    assert.equal(links[`${linkColumn}${songRow}`], 'https://drive.google.com/file/d/drive_fx_a/view', 'the Drive link is clickable');

    const details = Object.fromEntries(book.sheets['Export details'].slice(1));
    assert.equal(details.Folder, 'The whole library');
    assert.equal(details.Files, 3);
    assert.equal(details.Folders, 3);
  });

  test('one folder: it, its subfolders and all their files, and nothing outside it', async () => {
    const res = await download('/api/tags/export.xlsx?folderId=fx_top');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition'), /gcloud-tags-GG-Launch-Event-/);
    assert.deepEqual(names(readWorkbook(res.body)), ['GG Launch Event', 'teaser.mp4', 'Reels', 'songa.mp3']);
  });

  test('order, rows and tagged-only are honoured', async () => {
    const za = readWorkbook((await download('/api/tags/export.xlsx?order=locationDesc&include=folders')).body);
    assert.deepEqual(names(za), ['Other', 'GG Launch Event', 'Reels']);

    const files = readWorkbook((await download('/api/tags/export.xlsx?include=files&order=name')).body);
    assert.deepEqual(names(files), ['elsewhere.wav', 'songa.mp3', 'teaser.mp4']);

    const tagged = readWorkbook((await download('/api/tags/export.xlsx?tagged=1')).body);
    assert.deepEqual(names(tagged).sort(), ['Reels', 'elsewhere.wav', 'songa.mp3']);
  });

  test('only the file types asked for: mp3 and mp4, or mp4 and the folders', async () => {
    const both = await download('/api/tags/export.xlsx?types=mp3,mp4');
    assert.equal(both.status, 200);
    assert.match(both.headers.get('content-disposition'), /gcloud-tags-library-mp3-mp4-/);
    const book = readWorkbook(both.body);
    assert.deepEqual(names(book).sort(), ['songa.mp3', 'teaser.mp4']);
    const details = Object.fromEntries(book.sheets['Export details'].slice(1));
    assert.equal(details['File types'], 'mp3, mp4 files');

    const withFolders = readWorkbook((await download('/api/tags/export.xlsx?types=mp4,folder&folderId=fx_top')).body);
    assert.deepEqual(names(withFolders), ['GG Launch Event', 'teaser.mp4', 'Reels']);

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

// ── The tag list: one row per tag, not per file ─────────────────────────────
// In use here: Romantic (two files — one in the Drive bin, which still carries
// it), Party and Studio Session (one file each), Instagram (one folder; it was
// Promo until V6.3.1 retired Format / use). Every
// other built-in tag is on nothing.

describe('GET /api/tags/list.xlsx', () => {
  const names = (book) => book.sheets.Tags.slice(1).map((r) => r[0]);

  test('refuses anybody not signed in', async () => {
    assert.equal((await download('/api/tags/list.xlsx', { token: null })).status, 401);
  });

  test('Manage tags counts what is in use, and the counts add up', async () => {
    const res = await admin.send('/api/tags/manage');
    const flat = res.body.sections.flatMap((s) => s.tags);
    assert.equal(res.body.totals.tags, flat.length);
    assert.equal(res.body.totals.inUse, 4);
    assert.equal(res.body.totals.inUse + res.body.totals.unused, res.body.totals.tags);
    assert.ok(res.body.sections.some((s) => s.group === 'Recording' && s.tags.some((t) => t.name === 'Studio Session')),
      'a group outside the built-in sections still has a section');
  });

  test('every tag, with its category, status and carriers, and a sheet per category', async () => {
    const res = await download('/api/tags/list.xlsx');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition'), /^attachment; filename="gcloud-tag-list-[\d-]+\.xlsx"/);
    const book = readWorkbook(res.body);
    assert.deepEqual(Object.keys(book.sheets), ['Tags', 'By category', 'Export details']);

    const [header, ...rows] = book.sheets.Tags;
    assert.deepEqual(header, ['Tag', 'Category', 'Status', 'Files', 'Folders', 'Built-in', 'Other spellings']);
    const manage = (await admin.send('/api/tags/manage')).body;
    assert.equal(rows.length, manage.totals.tags, 'one row per tag Manage tags lists');

    const at = (name) => rows.find((r) => r[0] === name);
    assert.deepEqual(at('Romantic').slice(0, 6), ['Romantic', 'Mood / theme', 'In use', 2, 0, 'Yes']);
    assert.deepEqual(at('Instagram').slice(0, 6), ['Instagram', 'Platform', 'In use', 0, 1, 'Yes']);
    assert.deepEqual(at('Studio Session').slice(0, 6), ['Studio Session', 'Recording', 'In use', 1, 0, 'No']);
    assert.deepEqual(at('Sad').slice(0, 5), ['Sad', 'Mood / theme', 'Not in use', 0, 0]);
    assert.equal(rows[0][0], 'Romantic', 'most used first');

    const total = book.sheets['By category'].find((r) => r[0] === 'Total');
    assert.deepEqual(total, ['Total', manage.totals.tags, 4, manage.totals.tags - 4]);
  });

  test('only the tags in use, most used first', async () => {
    const book = readWorkbook((await download('/api/tags/list.xlsx?status=used')).body);
    assert.deepEqual(names(book), ['Romantic', 'Party', 'Studio Session', 'Instagram']);
    assert.match(Object.fromEntries(book.sheets['Export details'].slice(1)).Tags, /in use/);
  });

  test('only the unused, in chosen categories — names with slashes in them', async () => {
    const res = await download(`/api/tags/list.xlsx?status=unused&groups=${encodeURIComponent('Mood / theme|Recording')}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition'), /gcloud-tag-list-not-in-use-/);
    const book = readWorkbook(res.body);
    // Mood / theme is the seven it started with plus the moods from the Vivek
    // sheet (SK-V6.2.3); Romantic and Party are the two in use here.
    const mood = CONTROLLED_TAGS['Mood / theme'];
    const unused = mood.filter((n) => !['Romantic', 'Party'].includes(n));
    assert.ok(mood.length > 7);
    assert.deepEqual([...names(book)].sort(), [...unused].sort());
    for (const n of ['Acoustic', 'Devotional', 'Festive', 'Sad', 'Viral']) assert.ok(names(book).includes(n), n);
    assert.deepEqual(book.sheets['By category'].slice(1), [
      ['Mood / theme', mood.length, 2, unused.length],
      ['Recording', 1, 1, 0],
      ['Total', mood.length + 1, 3, unused.length],
    ], 'the category sheet counts every status of the chosen categories');
  });

  test('ordered by name, or by category', async () => {
    assert.deepEqual(names(readWorkbook((await download('/api/tags/list.xlsx?status=used&order=name')).body)),
      ['Instagram', 'Party', 'Romantic', 'Studio Session']);
    const byGroup = readWorkbook((await download('/api/tags/list.xlsx?status=used&order=group')).body);
    assert.deepEqual(byGroup.sheets.Tags.slice(1).map((r) => r[1]), ['Mood / theme', 'Mood / theme', 'Platform', 'Recording']);
  });

  test('a bad option is a 422, and the download is in the activity log', async () => {
    assert.equal((await download('/api/tags/list.xlsx?status=sometimes')).status, 422);
    assert.equal((await download('/api/tags/list.xlsx?order=sideways')).status, 422);
    const res = await admin.send('/api/admin/activity?action=TAGS_EXPORT');
    const rows = res.body.data ?? res.body.entries ?? [];
    assert.ok(rows.some((e) => /list of \d+ tags/.test(e.label)), 'the tag list is in the log');
  });
});

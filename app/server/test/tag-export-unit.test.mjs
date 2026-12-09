// The tags spreadsheet and the Excel writer, as pure logic: no server, no
// Mongo, no Drive. The catalogue is the in-memory `db` the server works on,
// filled by hand. What it pins down is the shape of the sheet somebody opens —
// the columns, what goes in each cell, where each row is said to be, and the
// order — and that an address is only ever made clickable when it is safe.

import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readWorkbook, sheetLinks, cellStyles } from './xlsx-reader.mjs';

// Nothing here reads app/.env or connects anywhere; these only satisfy the
// schema should anything import config.js.
process.env.GCLOUD_SKIP_DOTENV = '1';
process.env.JWT_SECRET ??= 'tag-export-unit-test-key-material-long-enough';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/tag-export-unit-never-connected';

const { db } = await import('../src/db.js');
const {
  buildTagExport, tagCategories, fileTypeOf, fileLinkOf, folderLinkOf, categoryKey, TOP_LEVEL,
  exportTypeCounts, typeFilter, readableSize, readableDuration,
} = await import('../src/services/tag-export.js');
const { workbook, linkable, MAX_SHEET_LINKS } = await import('../src/util/xlsx.js');
const { TAG_SECTIONS, CONTROLLED_TAGS } = await import('../src/catalogue.js');

const now = new Date().toISOString();

const folder = (id, name, parentId = null, extra = {}) => ({
  _id: id, name, description: '', tags: [], parentId, driveFolderId: `drv_${id}`,
  driveWebViewLink: null, songId: null, artistId: null, createdBy: 'unit',
  createdAt: now, updatedAt: now, deletedAt: null, ...extra,
});

const asset = (id, name, folderId, tags = [], extra = {}) => ({
  assetId: id, displayName: name, originalName: name, description: '', type: 'Master Audio',
  family: 'Audio', format: '', folderId, tags,
  drive: { fileId: `file_${id}`, name, mimeType: 'audio/mpeg', webViewLink: null, sizeBytes: 10 },
  availability: { status: 'AVAILABLE' }, mimeType: 'audio/mpeg',
  createdAt: now, updatedAt: now, deletedAt: null, ...extra,
});

const MOOD = CONTROLLED_TAGS['Mood / theme'][0];
// A built-in tag of a section other than Mood / theme (Format / use until V6.3.1).
const FORMAT = CONTROLLED_TAGS.Platform[0];
const ARTIST = CONTROLLED_TAGS.Artist[0];
const EVENT = CONTROLLED_TAGS.Event[0];

const col = (out, category) => categoryKey(out.categories.indexOf(category));

beforeEach(() => {
  for (const key of ['songs', 'unfiled', 'folders', 'tags', 'artists', 'customTypes']) db[key].length = 0;
  db.folders.push(
    folder('f1', 'Folder 1'),
    folder('f2', 'Folder 2', 'f1', { tags: [EVENT] }),
    folder('f3', 'Folder 3', 'f2'),
    folder('fb', 'Beta'),
    folder('gone', 'Binned', 'f1', { driveState: 'TRASHED' }),
    folder('del', 'Deleted', null, { deletedAt: now }),
  );
  db.unfiled.push(
    asset('a', 'songa.mp3', 'f3', [ARTIST, MOOD]),
    asset('b', 'Cover.JPG', 'f2', [FORMAT, 'My own label'], { family: 'Image', mimeType: 'image/jpeg', drive: { fileId: 'file_b', name: 'Cover.JPG', mimeType: 'image/jpeg', webViewLink: 'https://drive.google.com/file/d/file_b/view?usp=drivesdk' } }),
    asset('c', 'loose', null, [], { drive: { fileId: 'file_c', name: 'loose', mimeType: 'application/vnd.google-apps.document' } }),
    asset('d', 'beta-track.wav', 'fb', [EVENT]),
    asset('t', 'trashed.mp3', 'f3', [ARTIST], { availability: { status: 'TRASHED' } }),
    asset('m', 'missing.mp3', 'f3', [], { availability: { status: 'MISSING' } }),
    asset('x', 'deleted.mp3', 'f3', [], { deletedAt: now }),
    asset('in-bin', 'in-binned-folder.mp3', 'gone', []),
  );
  db.tags.push(
    { _id: 't1', name: 'Hindi', group: 'Language', usageCount: 1 },
    { _id: 't2', name: 'My own label', group: 'Custom', usageCount: 1 },
  );
  db.unfiled[0].tags.push('Hindi');
});

describe('tag categories', () => {
  test('are the built-in sections, then any new group, then Custom last', () => {
    assert.deepEqual(tagCategories(), [...TAG_SECTIONS, 'Language', 'Custom']);
  });

  test('a category added later becomes a column without any other change', () => {
    db.tags.push({ _id: 't3', name: 'Studio A', group: 'Studio', usageCount: 0 });
    const out = buildTagExport();
    assert.ok(out.columns.some((c) => c.header === 'Studio'), 'the new category is a column');
    const group = out.headerGroups[0];
    assert.equal(out.columns[group.to].header, 'Custom', 'Custom stays the last tag column');
    assert.equal(out.columns.at(-1).header, 'Remarks', 'remarks come after the tags');
  });
});

describe('the rows', () => {
  test('carry name, file type, Drive link, location, and a column per category', () => {
    const out = buildTagExport();
    assert.deepEqual(
      out.columns.slice(0, 9).map((c) => c.header),
      ['Asset name', 'File type', 'Content type', 'Content stage', 'Duration', 'Size', 'Shoot date', 'Drive link', 'Location'],
    );
    assert.deepEqual(out.columns.slice(9, -1).map((c) => c.header), tagCategories());
    assert.equal(out.columns.at(-1).header, 'Remarks');
    assert.deepEqual(out.headerGroups, [{ header: 'Tags', from: 9, to: 9 + tagCategories().length - 1 }]);
    // Each category its own light colour, so the eye can follow a column down.
    const tones = out.columns.slice(9, -1).map((c) => c.tone);
    assert.deepEqual(tones, tones.map((_, i) => i));

    const song = out.rows.find((r) => r.name === 'songa.mp3');
    assert.equal(song.fileType, 'mp3');
    assert.equal(song.link, 'https://drive.google.com/file/d/file_a/view');
    assert.equal(song.location, 'Folder 1 > Folder 2 > Folder 3');
    assert.equal(song[col(out, 'Artist')], ARTIST);
    assert.equal(song[col(out, 'Mood / theme')], MOOD);
    assert.equal(song[col(out, 'Language')], 'Hindi');
    assert.equal(song[col(out, 'Event')], '', 'a category with nothing in it is an empty cell');
    assert.equal(song[col(out, 'Custom')], '');
    assert.equal(song.contentType, 'Master Audio');
    assert.equal(song.size, '10 B');
    assert.equal(song.duration, '', 'not timed yet is an empty cell');
    assert.equal(song.contentStage, '');
    assert.equal(song.shootDate, '');
    assert.equal(song.remarks, '');
  });

  test('carry content stage, duration, size, shoot date and remarks', () => {
    Object.assign(db.unfiled[0], {
      contentStage: 'Published / used assets', durationSec: 3725, shootDate: '2026-01-31', remarks: 'Cut for reels',
    });
    const MB = 1024 * 1024;
    db.unfiled.find((a) => a.assetId === 'a').drive.sizeBytes = 5 * MB;
    db.unfiled.find((a) => a.assetId === 'b').drive.sizeBytes = 2 * MB;
    db.unfiled.find((a) => a.assetId === 't').drive.sizeBytes = 50 * MB;
    const out = buildTagExport();
    const song = out.rows.find((r) => r.name === 'songa.mp3');
    assert.equal(song.contentStage, 'Published / used assets');
    assert.equal(song.duration, '1:02:05');
    assert.equal(song.size, '5.0 MB');
    assert.equal(song.shootDate, '2026-01-31');
    assert.equal(song.remarks, 'Cut for reels');
    const cover = out.rows.find((r) => r.name === 'Cover.JPG');
    assert.equal(cover.duration, '', 'an image has no duration, whatever it says');
    const f3 = out.rows.find((r) => r.name === 'Folder 3');
    assert.equal(f3.contentType, '', 'a folder has no content type');
    assert.equal(f3.size, '5.0 MB', 'a folder is as big as the files in it; the Drive bin does not count');
    assert.equal(out.rows.find((r) => r.name === 'Folder 2').size, '7.0 MB', 'its subfolders count too');
    assert.equal(out.rows.find((r) => r.name === 'Folder 1').size, '7.0 MB', 'all the way down');
  });

  test('a folder’s remarks go in its Remarks cell', () => {
    db.folders.find((f) => f._id === 'f2').remarks = 'Waiting on the stills';
    const out = buildTagExport();
    assert.equal(out.rows.find((r) => r.name === 'Folder 2').remarks, 'Waiting on the stills');
    assert.equal(out.rows.find((r) => r.name === 'Folder 1').remarks, '', 'none is an empty cell');
  });

  test('sizes and durations read the way the app shows them', () => {
    assert.equal(readableSize(0), '0 B');
    assert.equal(readableSize(1023), '1023 B');
    assert.equal(readableSize(1536), '1.5 KB');
    assert.equal(readableSize(250 * 1024 * 1024), '250 MB');
    assert.equal(readableSize(3 * 1024 ** 4), '3.0 TB');
    assert.equal(readableSize(null), '');
    assert.equal(readableDuration(0), '0:00');
    assert.equal(readableDuration(7), '0:07');
    assert.equal(readableDuration(187.4), '3:07');
    assert.equal(readableDuration(3765), '1:02:45');
    assert.equal(readableDuration(null), '');
    assert.equal(readableDuration(-1), '');
  });

  test('folders are rows too, located where they sit', () => {
    const out = buildTagExport();
    const f2 = out.rows.find((r) => r.name === 'Folder 2');
    assert.equal(f2.fileType, 'Folder');
    assert.equal(f2.location, 'Folder 1');
    assert.equal(f2.link, 'https://drive.google.com/drive/folders/drv_f2');
    assert.equal(f2[col(out, 'Event')], EVENT);
    assert.equal(out.rows.find((r) => r.name === 'Folder 1').location, TOP_LEVEL);
  });

  test('a file at the top level says so, and a Google Doc says what it is', () => {
    const loose = buildTagExport().rows.find((r) => r.name === 'loose');
    assert.equal(loose.location, TOP_LEVEL);
    assert.equal(loose.fileType, 'Google Doc');
  });

  test('leaves out what is not in Drive: binned, missing, deleted, and binned folders', () => {
    const names = buildTagExport().rows.map((r) => r.name);
    for (const gone of ['trashed.mp3', 'missing.mp3', 'deleted.mp3', 'Binned', 'Deleted']) {
      assert.ok(!names.includes(gone), `${gone} is left out`);
    }
    // A file in a folder the library no longer lists is at the top, as the folder pages show it.
    assert.equal(buildTagExport().rows.find((r) => r.name === 'in-binned-folder.mp3').location, TOP_LEVEL);
  });

  test('a tag in two spellings is written once', () => {
    db.unfiled[0].tags.push(ARTIST.toUpperCase());
    const song = buildTagExport().rows.find((r) => r.name === 'songa.mp3');
    const out = buildTagExport();
    assert.equal(song[col(out, 'Artist')], ARTIST);
  });

  test('counts what it wrote', () => {
    const out = buildTagExport();
    assert.equal(out.counts.files, 5, 'songa, Cover, loose, beta-track and the one in the binned folder');
    assert.equal(out.counts.folders, 4);
    assert.equal(out.counts.rows, 9);
    assert.equal(out.counts.tagged, 4, 'songa, Cover, beta-track and Folder 2');
  });
});

describe('one folder', () => {
  test('brings in itself, its subfolders and all their files, and nothing else', () => {
    const out = buildTagExport({ folderId: 'f2' });
    assert.deepEqual(out.rows.map((r) => r.name), ['Folder 2', 'Cover.JPG', 'Folder 3', 'songa.mp3']);
    assert.equal(out.scope.name, 'Folder 2');
    assert.equal(out.scope.path, 'Folder 1 > Folder 2');
  });

  test('is null for a folder the library does not list', () => {
    assert.equal(buildTagExport({ folderId: 'gone' }), null);
    assert.equal(buildTagExport({ folderId: 'del' }), null);
    assert.equal(buildTagExport({ folderId: 'nope' }), null);
  });
});

describe('order and filters', () => {
  test('by folder A to Z walks the tree: each folder, then its files, then its subfolders', () => {
    const names = buildTagExport().rows.map((r) => r.name);
    assert.deepEqual(names, [
      'in-binned-folder.mp3', 'loose', // top level files first
      'Beta', 'beta-track.wav',
      'Folder 1',
      'Folder 2', 'Cover.JPG',
      'Folder 3', 'songa.mp3',
    ]);
  });

  test('by folder Z to A reverses the folders but keeps a folder before what is in it', () => {
    const names = buildTagExport({ order: 'locationDesc' }).rows.map((r) => r.name);
    assert.ok(names.indexOf('Folder 1') < names.indexOf('Beta'), 'Folder 1 before Beta');
    assert.ok(names.indexOf('Folder 2') < names.indexOf('Cover.JPG'), 'a folder before its files');
    assert.ok(names.indexOf('Folder 2') < names.indexOf('Folder 3'), 'a folder before its subfolders');
  });

  test('by name, either way, and by file type', () => {
    const az = buildTagExport({ order: 'name' }).rows.map((r) => r.name);
    assert.deepEqual(az, [...az].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true })));
    const za = buildTagExport({ order: 'nameDesc' }).rows.map((r) => r.name);
    assert.deepEqual(za, [...az].reverse());
    const types = buildTagExport({ order: 'type' }).rows.map((r) => r.fileType);
    assert.deepEqual(types, [...types].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
  });

  test('files only, folders only, and only rows with tags', () => {
    assert.ok(buildTagExport({ include: 'files' }).rows.every((r) => r.fileType !== 'Folder'));
    assert.ok(buildTagExport({ include: 'folders' }).rows.every((r) => r.fileType === 'Folder'));
    const tagged = buildTagExport({ taggedOnly: true });
    assert.deepEqual(tagged.rows.map((r) => r.name).sort(), ['Cover.JPG', 'Folder 2', 'beta-track.wav', 'songa.mp3']);
  });

  test('a path with a folder named like a separator still sorts as a tree', () => {
    db.folders.push(folder('ab', 'Folder 1Folder 2'));
    const names = buildTagExport({ include: 'folders' }).rows.map((r) => r.name);
    assert.ok(names.indexOf('Folder 2') < names.indexOf('Folder 3'));
    assert.ok(names.indexOf('Folder 1') < names.indexOf('Folder 2'));
  });

  test('a cycle in the parent links does not hang it', () => {
    db.folders.push(folder('c1', 'Loop one', 'c2'), folder('c2', 'Loop two', 'c1'));
    const out = buildTagExport();
    assert.ok(out.rows.some((r) => r.name === 'Loop one'));
  });
});

describe('choosing file types', () => {
  test('mp3 and mp4 only: just those files, no folders', () => {
    db.unfiled.push(asset('v', 'clip.mp4', 'f3', [], { family: 'Video', mimeType: 'video/mp4' }));
    const out = buildTagExport({ types: ['mp3', 'MP4'] });
    assert.deepEqual(out.rows.map((r) => r.name).sort(), ['clip.mp4', 'in-binned-folder.mp3', 'songa.mp3']);
    assert.deepEqual(out.types, ['mp3', 'mp4']);
  });

  test('a type and folders: those files and every folder', () => {
    const out = buildTagExport({ types: 'wav,folder' });
    assert.deepEqual(out.rows.filter((r) => r.fileType !== 'Folder').map((r) => r.name), ['beta-track.wav']);
    assert.equal(out.rows.filter((r) => r.fileType === 'Folder').length, 4);
  });

  test('every file, whatever its type, and nothing chosen is everything', () => {
    assert.equal(buildTagExport({ types: ['*'] }).rows.length, 5, 'the five files, no folders');
    assert.equal(buildTagExport({ types: [] }).rows.length, 9);
    assert.equal(buildTagExport({ types: '' }).rows.length, 9);
  });

  test('a Google Doc is chosen by what the sheet calls it, a file with no type by "unknown"', () => {
    assert.deepEqual(buildTagExport({ types: ['google doc'] }).rows.map((r) => r.name), ['loose']);
    db.unfiled.push(asset('n', 'no-type', null, [], { drive: { fileId: 'file_n', name: 'no-type', mimeType: '' }, mimeType: '' }));
    assert.deepEqual(buildTagExport({ types: ['unknown'] }).rows.map((r) => r.name), ['no-type']);
  });

  test('a choice works inside one folder too', () => {
    assert.deepEqual(buildTagExport({ folderId: 'f2', types: ['jpg'] }).rows.map((r) => r.name), ['Cover.JPG']);
  });

  test('typeFilter reads the choice', () => {
    assert.equal(typeFilter('').any, true);
    const f = typeFilter(' MP3 , folder ');
    assert.equal(f.folders, true);
    assert.equal(f.file('mp3'), true);
    assert.equal(f.file('wav'), false);
    assert.equal(typeFilter('*').file('anything'), true);
    assert.equal(typeFilter('*').folders, false);
  });

  test('the types on offer, with counts, for the library and for one folder', () => {
    const all = exportTypeCounts();
    assert.equal(all.folders, 4);
    assert.equal(all.files, 5);
    assert.deepEqual(all.types, [
      { type: 'mp3', count: 2 },
      { type: 'google doc', count: 1 },
      { type: 'jpg', count: 1 },
      { type: 'wav', count: 1 },
    ]);
    const one = exportTypeCounts({ folderId: 'f2' });
    assert.deepEqual(one, { folders: 2, files: 2, types: [{ type: 'jpg', count: 1 }, { type: 'mp3', count: 1 }] });
    assert.equal(exportTypeCounts({ folderId: 'gone' }), null);
  });
});

describe('file types and links', () => {
  test('the extension first, lower case; then the MIME type', () => {
    assert.equal(fileTypeOf({ displayName: 'A.MP3' }), 'mp3');
    assert.equal(fileTypeOf({ displayName: 'no extension', drive: { mimeType: 'audio/wav' } }), 'wav');
    assert.equal(fileTypeOf({ displayName: 'x', drive: { mimeType: 'application/vnd.google-apps.spreadsheet' } }), 'Google Sheet');
    assert.equal(fileTypeOf({ displayName: 'x', mimeType: 'application/x-something' }), 'something');
    assert.equal(fileTypeOf({ displayName: 'x' }), '');
  });

  test('a link is always https, and built from the Drive id when there is none', () => {
    assert.equal(fileLinkOf({ drive: { webViewLink: 'javascript:alert(1)', fileId: 'abc123' } }), 'https://drive.google.com/file/d/abc123/view');
    assert.equal(fileLinkOf({ drive: { fileId: 'bad id/../' } }), '');
    assert.equal(folderLinkOf({ driveFolderId: 'xyz789' }), 'https://drive.google.com/drive/folders/xyz789');
    assert.equal(folderLinkOf({}), '');
  });
});

describe('the Excel writer', () => {
  const columns = [
    { key: 'name', header: 'Asset name' },
    { key: 'link', header: 'Drive link', link: true },
    { key: 'note', header: 'Note' },
  ];

  test('makes a link column clickable, and only for http and https', () => {
    const file = workbook([{
      name: 'Tags',
      columns,
      rows: [
        { name: 'one', link: 'https://drive.google.com/file/d/1/view?a=1&b=2', note: '' },
        { name: 'two', link: 'javascript:alert(1)', note: '' },
        { name: 'three', link: '', note: '' },
        { name: 'four', link: 'http://example.test/x', note: '' },
      ],
    }]);
    const book = readWorkbook(file);
    const links = sheetLinks(book.files);
    assert.deepEqual(links, {
      B2: 'https://drive.google.com/file/d/1/view?a=1&b=2',
      B5: 'http://example.test/x',
    });
    const styles = cellStyles(book.xml.Tags);
    assert.equal(styles.B2, 2, 'a link is styled as one');
    assert.equal(styles.B3, 0, 'an address that is not linked is plain text');
    assert.equal(book.sheets.Tags[2][1], 'javascript:alert(1)', 'the text is still there');
  });

  test('a sheet with no links has no relationships part', () => {
    const book = readWorkbook(workbook([{ name: 'Plain', columns, rows: [{ name: 'a', link: '', note: '' }] }]));
    assert.equal(book.files['xl/worksheets/_rels/sheet1.xml.rels'], undefined);
    assert.ok(!book.xml.Plain.includes('<hyperlinks>'));
  });

  test('neutralises anything a spreadsheet would run as a formula', () => {
    const book = readWorkbook(workbook([{
      name: 'Tags', columns, rows: [{ name: '=HYPERLINK("http://evil","x")', link: '', note: '+1' }],
    }]));
    assert.equal(book.sheets.Tags[1][0], `'=HYPERLINK("http://evil","x")`);
    assert.equal(book.sheets.Tags[1][2], "'+1");
  });

  test('linkable refuses what Excel or a person should not follow', () => {
    assert.equal(linkable('https://a.test/x'), true);
    assert.equal(linkable('file:///etc/passwd'), false);
    assert.equal(linkable('https://a.test/has space'), false);
    assert.equal(linkable(`https://a.test/${'x'.repeat(3000)}`), false);
    assert.ok(MAX_SHEET_LINKS <= 65_530, 'under the limit Excel enforces');
  });
});

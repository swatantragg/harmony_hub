// The SK-V6.2.2 pieces as pure logic, no server and no Mongo: tag sections and
// moving tags between them, filling in durations, the shoot date check, the
// Drive links a file opens, and the Excel writer's grouped, frozen, pastel
// header. The catalogue is the in-memory `db`, filled by hand.

import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readWorkbook, cellStyles, unzip } from './xlsx-reader.mjs';

process.env.GCLOUD_SKIP_DOTENV = '1';
process.env.JWT_SECRET ??= 'file-details-unit-test-key-material-long-enough';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/file-details-unit-never-connected';

const { db } = await import('../src/db.js');
const { TAG_SECTIONS, CONTROLLED_TAGS, CONTENT_STAGES, validShootDate } = await import('../src/catalogue.js');
const sections = await import('../src/services/tag-sections.js');
const tags = await import('../src/services/tags.js');
const { fillDurations, needsProbe, setDuration, PROBE_BATCH } = await import('../src/services/durations.js');
const { fileLinkOf, folderLinkOf, fileFolderLinkOf } = await import('../src/services/drive-links.js');
const { workbook, PASTELS } = await import('../src/util/xlsx.js');

const now = new Date().toISOString();
const MOOD = CONTROLLED_TAGS['Mood / theme'][0];
const EVENT = CONTROLLED_TAGS.Event[0];

beforeEach(() => {
  for (const key of ['songs', 'unfiled', 'folders', 'tags', 'tagSections']) db[key].length = 0;
});

// ── Tag sections ────────────────────────────────────────────────────────────

describe('tag sections', () => {
  test('built in first, then added ones, then any other group, Custom last', () => {
    assert.deepEqual(sections.allSections(), [...TAG_SECTIONS, 'Custom']);
    db.tagSections.push({ _id: 's1', name: 'Location', createdAt: now });
    db.tags.push({ _id: 't1', name: 'Hindi', group: 'Language', createdAt: now });
    assert.deepEqual(sections.allSections(), [...TAG_SECTIONS, 'Location', 'Language', 'Custom']);
    assert.deepEqual(sections.addedSections(), ['Location']);
  });

  test('a section is found whatever the case and spacing', () => {
    db.tagSections.push({ _id: 's1', name: 'Shoot Location', createdAt: now });
    assert.equal(sections.findSection('  shoot   location '), 'Shoot Location');
    assert.equal(sections.findSection('custom'), 'Custom');
    assert.equal(sections.findSection('mood / THEME'), 'Mood / theme');
    assert.equal(sections.findSection('Nowhere'), null);
    assert.equal(sections.findSection(''), null);
  });

  test('a tag is in: the section it was moved to, its built-in list, the one it was filed in, or Custom', () => {
    db.tags.push(
      { _id: 't1', name: 'Mumbai', group: 'Location', createdAt: now },
      { _id: 't2', name: EVENT, group: 'Location', createdAt: now }, // filed, not moved: the built-in list wins
    );
    const resolve = sections.sectionResolver();
    assert.equal(resolve(MOOD), 'Mood / theme');
    assert.equal(resolve('mumbai'), 'Location');
    assert.equal(resolve(EVENT), 'Event');
    assert.equal(resolve('Something nobody filed'), 'Custom');
    db.tags[1].sectionMovedAt = now;
    assert.equal(sections.sectionResolver()(EVENT), 'Location', 'a move beats the built-in list');
  });
});

describe('moving a tag between sections', () => {
  test('a built-in name is pinned to its new section, for every screen', () => {
    db.tagSections.push({ _id: 's1', name: 'Location', createdAt: now });
    const out = tags.move(MOOD, 'Location');
    assert.deepEqual(out, { name: MOOD, from: 'Mood / theme', to: 'Location' });
    assert.equal(sections.sectionOf(MOOD), 'Location');
    assert.ok(sections.sectionNames('Location').includes(MOOD), 'the picker lists it under Location');
    assert.ok(!sections.sectionNames('Mood / theme').includes(MOOD), 'and not under its old section');
    const listed = tags.sections().find((s) => s.group === 'Location');
    assert.deepEqual(listed.tags.map((t) => t.name), [MOOD]);
    assert.equal(listed.added, true);
  });

  test('a tag only files carry gets a vocabulary row; a registered one keeps its row', () => {
    db.unfiled.push({ assetId: 'a', displayName: 'x', tags: ['Rooftop'], createdAt: now, deletedAt: null, availability: { status: 'AVAILABLE' } });
    db.tags.push({ _id: 't9', name: 'Rehearsal', group: 'Custom', type: 'custom', usageCount: 3, createdAt: now });
    tags.move('Rooftop', 'Event');
    tags.move('rehearsal', 'Event');
    assert.equal(db.tags.filter((t) => t.name === 'Rehearsal').length, 1);
    assert.equal(db.tags.find((t) => t.name === 'Rehearsal').usageCount, 3, 'its history is kept');
    assert.equal(sections.sectionOf('Rooftop'), 'Event');
    assert.equal(sections.sectionOf('Rehearsal'), 'Event');
    assert.deepEqual(db.unfiled[0].tags, ['Rooftop'], 'no file is touched');
  });

  test('moving into Custom files it as custom', () => {
    tags.move(MOOD, 'Custom');
    assert.equal(sections.sectionOf(MOOD), 'Custom');
    assert.equal(db.tags.find((t) => t.name === MOOD).type, 'custom');
  });

  test('an added section shows while empty, so tags can be moved in', () => {
    db.tagSections.push({ _id: 's1', name: 'Crew', createdAt: now });
    const crew = tags.sections().find((s) => s.group === 'Crew');
    assert.deepEqual({ added: crew.added, tags: crew.tags }, { added: true, tags: [] });
    assert.equal(tags.sections().find((s) => s.group === 'Event').added, false);
  });

  test('deleting an added section sends its tags home: built-in names to their list, the rest to Custom', () => {
    db.tagSections.push({ _id: 's1', name: 'Location', createdAt: now });
    tags.move(MOOD, 'Location');
    tags.move('Mumbai', 'Location');
    const out = tags.deleteSection('Location');
    assert.deepEqual(out, { section: 'Location', moved: 2 });
    assert.equal(sections.sectionOf(MOOD), 'Mood / theme');
    assert.equal(sections.sectionOf('Mumbai'), 'Custom');
    assert.deepEqual(sections.addedSections(), []);
    assert.ok(!sections.allSections().includes('Location'));
  });

  test('a built-in section cannot be deleted', () => {
    assert.equal(tags.deleteSection('Event'), null);
    assert.equal(tags.deleteSection('Custom'), null);
  });
});

// ── Content stage and shoot date ────────────────────────────────────────────

describe('content stages and the shoot date', () => {
  test('the four stages, then In Editing and Edited (V6.3.1)', () => {
    assert.deepEqual(CONTENT_STAGES, [
      'Raw uploaded material', 'Cleaned / sorted material', 'Final approved assets', 'Published / used assets',
      'In Editing', 'Edited',
    ]);
  });

  test('a shoot date is a real day written YYYY-MM-DD', () => {
    for (const ok of ['2026-12-05', '2024-02-29', '1900-01-01', '2200-12-31']) assert.equal(validShootDate(ok), true, ok);
    for (const bad of ['2026-02-30', '2025-02-29', '2026-13-01', '26-12-05', '2026-1-5', '1899-12-31', '2201-01-01', '', null, '2026-12-05T00:00:00Z']) {
      assert.equal(validShootDate(bad), false, String(bad));
    }
  });
});

// ── Durations ───────────────────────────────────────────────────────────────

const audio = (id, extra = {}) => ({
  assetId: id, family: 'Audio', mimeType: 'audio/mpeg', durationSec: null,
  drive: { fileId: `file_${id}`, sizeBytes: 1000, googleNative: false }, ...extra,
});

describe('filling in durations', () => {
  test('known ones are returned as they are, files that do not play are null', async () => {
    const probe = async () => { throw new Error('should not be read'); };
    const out = await fillDurations([
      audio('a', { durationSec: 61 }),
      { assetId: 'img', family: 'Image', mimeType: 'image/png', drive: { fileId: 'file_img' } },
      audio('doc', { drive: { fileId: 'file_doc', googleNative: true } }),
      audio('nofile', { drive: {} }),
    ], { probe });
    assert.deepEqual(out, { durations: { a: 61, img: null, doc: null, nofile: null }, probed: 0 });
  });

  test('the rest are read, rounded to whole seconds, and kept on the file', async () => {
    const a = audio('a');
    const b = audio('b');
    const out = await fillDurations([a, b], { probe: async (x) => (x.assetId === 'a' ? 61.6 : null) });
    assert.deepEqual(out, { durations: { a: 62, b: null }, probed: 2 });
    assert.equal(a.durationSec, 62);
    assert.equal(a.durationProbe.ok, true);
    assert.equal(a.durationProbe.method, 'HEADER');
    assert.equal(b.durationSec, null);
    assert.equal(b.durationProbe.ok, false);
  });

  test('a file that could not be read is not tried again for a while; a failed read is not a crash', async () => {
    const a = audio('a');
    await fillDurations([a], { probe: async () => { throw new Error('Drive said no'); } });
    assert.equal(a.durationProbe.ok, false);
    assert.equal(needsProbe(a), false);
    assert.equal(needsProbe(a, Date.now() + 7 * 3600 * 1000), true, 'after six hours it is tried again');
  });

  test('at most one batch is read per request', async () => {
    const many = Array.from({ length: PROBE_BATCH + 6 }, (_, i) => audio(`a${i}`));
    let reads = 0;
    const out = await fillDurations(many, { probe: async () => { reads += 1; return 30; } });
    assert.equal(reads, PROBE_BATCH);
    assert.equal(out.probed, PROBE_BATCH);
    assert.equal(Object.values(out.durations).filter((v) => v === 30).length, PROBE_BATCH);
    assert.equal(Object.values(out.durations).filter((v) => v === null).length, 6, 'the rest come with the next request');
  });

  test('setDuration keeps how it was found out', () => {
    const a = audio('a');
    assert.equal(setDuration(a, 12.4, 'PLAYER'), 12);
    assert.deepEqual({ ok: a.durationProbe.ok, method: a.durationProbe.method }, { ok: true, method: 'PLAYER' });
    assert.equal(setDuration(audio('b'), Number.NaN, 'HEADER'), null);
  });
});

// ── Drive links ─────────────────────────────────────────────────────────────

describe('Drive links', () => {
  test('a file opens at its own address, or one built from its id; never anything but https', () => {
    assert.equal(fileLinkOf({ drive: { webViewLink: 'https://drive.google.com/file/d/abc123/view?usp=drivesdk', fileId: 'abc123' } }),
      'https://drive.google.com/file/d/abc123/view?usp=drivesdk');
    assert.equal(fileLinkOf({ drive: { webViewLink: 'javascript:alert(1)', fileId: 'abc123' } }), 'https://drive.google.com/file/d/abc123/view');
    assert.equal(fileLinkOf({ drive: { fileId: '../../etc' } }), '');
  });

  test('"Show in Drive folder" goes where the file actually is', () => {
    const folder = { driveFolderId: 'folder_reels', driveWebViewLink: 'https://drive.google.com/drive/folders/folder_reels' };
    assert.equal(fileFolderLinkOf({ drive: { parentId: 'folder_reels' } }, folder), 'https://drive.google.com/drive/folders/folder_reels');
    assert.equal(fileFolderLinkOf({ drive: { parentId: 'parent_elsewhere' } }, folder),
      'https://drive.google.com/drive/folders/parent_elsewhere', 'Drive’s own parent wins over the library’s idea');
    assert.equal(fileFolderLinkOf({ drive: {} }, folder), 'https://drive.google.com/drive/folders/folder_reels');
    assert.equal(fileFolderLinkOf({ drive: {} }, null, 'https://drive.google.com/drive/folders/library_root'),
      'https://drive.google.com/drive/folders/library_root', 'a file at the top opens the library');
    assert.equal(fileFolderLinkOf({ drive: {} }, null, 'http://insecure.test'), '');
    assert.equal(folderLinkOf({ driveFolderId: 'xyz789' }), 'https://drive.google.com/drive/folders/xyz789');
  });
});

// ── The Excel writer ────────────────────────────────────────────────────────

describe('the Excel writer: a grouped, frozen, pastel header', () => {
  const columns = [
    { key: 'name', header: 'Asset name' },
    { key: 'type', header: 'File type' },
    { key: 'mood', header: 'Mood / theme', tone: 0 },
    { key: 'artist', header: 'Artist', tone: 1 },
    { key: 'song', header: 'Song', tone: 2 },
    { key: 'remarks', header: 'Remarks' },
  ];
  const rows = [{ name: 'a.mp3', type: 'mp3', mood: 'Calm', artist: 'X', song: 'Y', remarks: 'ok' }];
  const book = () => readWorkbook(workbook([{
    name: 'Tags', columns, rows, headerGroups: [{ header: 'Tags', from: 2, to: 4 }], freezeColumns: 1,
  }]));

  test('"Tags" across its columns on top, each category under it, the rest merged down', () => {
    const { sheets, xml } = book();
    assert.deepEqual(sheets.Tags[0], ['Asset name', 'File type', 'Tags', '', '', 'Remarks']);
    assert.deepEqual(sheets.Tags[1], ['', '', 'Mood / theme', 'Artist', 'Song', '']);
    assert.deepEqual(sheets.Tags[2], ['a.mp3', 'mp3', 'Calm', 'X', 'Y', 'ok']);
    const merges = [...xml.Tags.matchAll(/<mergeCell ref="([^"]+)"\/>/g)].map((m) => m[1]).sort();
    assert.deepEqual(merges, ['A1:A2', 'B1:B2', 'C1:E1', 'F1:F2']);
  });

  test('the asset column and both header rows stay put; the filter sits on the second row', () => {
    const { xml } = book();
    assert.match(xml.Tags, /<pane xSplit="1" ySplit="2" topLeftCell="B3" activePane="bottomRight" state="frozen"\/>/);
    assert.match(xml.Tags, /<autoFilter ref="A2:F3"\/>/);
  });

  test('each category its own light colour, the group a soft yellow', () => {
    const { xml, files } = book();
    const styles = cellStyles(xml.Tags);
    assert.equal(styles.C1, 3, 'the Tags group cell');
    assert.deepEqual([styles.C2, styles.D2, styles.E2], [4, 5, 6], 'one tone each');
    assert.equal(styles.A1, 1, 'a plain header');
    const css = files['xl/styles.xml'].toString('utf8');
    for (const rgb of PASTELS) assert.ok(css.includes(`rgb="${rgb}"`), `${rgb} is a fill`);
    // Pastel: every channel well up towards white, none of them loud.
    for (const rgb of PASTELS) {
      const [r, g, b] = [2, 4, 6].map((i) => parseInt(rgb.slice(i, i + 2), 16));
      assert.ok(Math.min(r, g, b) >= 0xc0, `${rgb} is light`);
    }
  });

  test('without groups the header is one row, as before', () => {
    const { sheets, xml } = readWorkbook(workbook([{ name: 'Plain', columns: columns.slice(0, 2), rows }]));
    assert.deepEqual(sheets.Plain[0], ['Asset name', 'File type']);
    assert.deepEqual(sheets.Plain[1], ['a.mp3', 'mp3']);
    assert.ok(!xml.Plain.includes('<mergeCells'));
    assert.match(xml.Plain, /<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"\/>/);
  });

  test('the zip still opens: every part is there', () => {
    const files = unzip(workbook([{ name: 'Tags', columns, rows, headerGroups: [{ header: 'Tags', from: 2, to: 4 }], freezeColumns: 1 }]));
    for (const part of ['[Content_Types].xml', 'xl/workbook.xml', 'xl/styles.xml', 'xl/worksheets/sheet1.xml']) {
      assert.ok(files[part], part);
    }
  });
});

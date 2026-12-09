// The SK-V6.2.3 pieces as pure logic, no server and no Mongo:
//
//   - Tag sections from the label's sheet (doc/Gcloud Export format.xlsx,
//     sheet "Vivek"): every column a section, every cell a tag in it, each tag
//     in one section only, and the generated list in step with the sheet.
//   - Links on a file: cleaned, checked, only ever web addresses.
//   - Time stamps (chapters): times read and written to the millisecond, and
//     a chapter refused when it does not fit the file.
//   - Cutting a chapter: what ffmpeg is told, per kind of file.
//   - Sync keeps what people added when it folds two rows of one Drive file.

import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.GCLOUD_SKIP_DOTENV = '1';
process.env.JWT_SECRET ??= 'v623-unit-test-key-material-long-enough';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/v623-unit-never-connected';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '../..');

const { db } = await import('../src/db.js');
const {
  TAG_SECTIONS, CONTROLLED_TAGS, CATCH_ALL_SECTIONS, claimOnce,
} = await import('../src/catalogue.js');
const vocab = await import('../src/tag-vocabulary.js');
const sections = await import('../src/services/tag-sections.js');
const tags = await import('../src/services/tags.js');
const { normalise } = await import('../src/services/vocabulary.js');
const links = await import('../src/services/links.js');
const chapters = await import('../src/services/chapters.js');
const clips = await import('../src/services/clips.js');
const { mintFileToken, verifyFileToken } = await import('../src/services/signing.js');

const now = new Date().toISOString();

beforeEach(() => {
  for (const key of ['songs', 'unfiled', 'folders', 'tags', 'tagSections']) db[key].length = 0;
});

// ── Tag sections from the sheet ─────────────────────────────────────────────

const SHEET_COLUMNS = [
  'Media Format', 'Genre', 'Folder Tags', 'Goongoonalo Category', 'Orientation',
  'Production Stage', 'Platform', 'Theme & Context', 'Festival',
];
// Production Stage is in the sheet still, but since V6.3.1 it is the Content
// stage field, not a tag section.
const TAG_COLUMNS = SHEET_COLUMNS.filter((c) => c !== 'Production Stage');

describe('tag sections from the label’s sheet', () => {
  test('every column the app did not have is a built-in section, in the sheet’s order, after the old five', () => {
    assert.deepEqual(Object.keys(vocab.SHEET_SECTIONS), SHEET_COLUMNS);
    // Format / use was the second of the old five until V6.3.1.
    assert.deepEqual(TAG_SECTIONS, ['Mood / theme', 'Song', 'Artist', 'Event', ...TAG_COLUMNS]);
    for (const section of TAG_COLUMNS) assert.ok(CONTROLLED_TAGS[section].length > 0, `${section} has tags`);
    assert.equal(CONTROLLED_TAGS['Production Stage'], undefined);
    assert.equal(CONTROLLED_TAGS['Format / use'], undefined);
  });

  test('the Song, Artist, Event and Mood columns add to the sections the app had, keeping what was there', () => {
    // The original sheets' names stay first, in their order.
    assert.equal(vocab.SONG_TAGS[0], 'Aaj Hai Faisla (Unreleased Classic)');
    assert.ok(vocab.SONG_TAGS.includes('Aaona (Hariharan Version)'), 'a song only the old sheet lists is kept');
    for (const name of ['Big FM', 'NMACC', 'Shankar Mahadevan Academy']) assert.ok(CONTROLLED_TAGS.Event.includes(name), name);
    for (const name of ['Aastha Puri', 'Alka Yagnik', 'Javed Akhtar']) assert.ok(CONTROLLED_TAGS.Artist.includes(name), name);
    for (const name of ['Calm/Relaxing', 'Nostalgic', 'Soulful']) assert.ok(CONTROLLED_TAGS['Mood / theme'].includes(name), name);
    // The built-in moods are still there, and not twice.
    for (const name of ['Romantic', 'Sad', 'Party', 'Viral']) {
      assert.equal(CONTROLLED_TAGS['Mood / theme'].filter((n) => n === name).length, 1, name);
    }
  });

  test('the new sections hold exactly the sheet’s tags', () => {
    assert.deepEqual(CONTROLLED_TAGS['Media Format'], ['Audio', 'Document', 'Image', 'Video']);
    assert.deepEqual(CONTROLLED_TAGS.Orientation, ['Horizontal', 'Square', 'Vertical']);
    assert.deepEqual(CONTROLLED_TAGS['Goongoonalo Category'], ['G-Album', 'G-Aplifier', 'G-Event', 'G-Originals', 'G-Podcast', 'G-Poetry']);
    assert.ok(CONTROLLED_TAGS.Platform.includes('Instagram') && CONTROLLED_TAGS.Platform.includes('YouTube'));
    assert.ok(vocab.SHEET_SECTIONS['Production Stage'].includes('Cleaned / Sorted'), 'still in the sheet');
  });

  test('a tag is in one section only: the catch-all gives way, and a list never repeats itself', () => {
    const owner = new Map();
    for (const section of TAG_SECTIONS) {
      for (const name of CONTROLLED_TAGS[section]) {
        const key = normalise(name);
        assert.ok(!owner.has(key), `“${name}” is in ${owner.get(key)} and ${section}`);
        owner.set(key, section);
      }
    }
    // The sheet lists these under Theme & Context and under a more specific column too.
    assert.equal(owner.get(normalise('Diwali')), 'Festival');
    assert.equal(owner.get(normalise('Chhath Puja')), 'Festival');
    assert.equal(owner.get(normalise('Birthday')), 'Event');
    assert.equal(owner.get(normalise('Dance')), 'Mood / theme');
    assert.equal(owner.get(normalise('Devotional')), 'Mood / theme', 'a tag files already carry stays where it was');
    assert.equal(owner.get(normalise('Acceptance')), 'Theme & Context');
    // "Basant Panchami" is in the Festival column twice.
    assert.equal(CONTROLLED_TAGS.Festival.filter((n) => n === 'Basant Panchami').length, 1);
    assert.deepEqual(CATCH_ALL_SECTIONS, ['Theme & Context']);
  });

  test('claimOnce: first claimant wins, catch-alls last, display order kept', () => {
    const out = claimOnce({ A: ['x', 'Y'], Wide: ['x', 'z', 'q'], B: ['y', 'z', 'z'] }, ['Wide']);
    assert.deepEqual(Object.keys(out), ['A', 'Wide', 'B']);
    assert.deepEqual(out, { A: ['x', 'Y'], Wide: ['q'], B: ['z'] });
  });

  test('the resolver, the pickers and Manage tags file the new tags under their sections', () => {
    const resolve = sections.sectionResolver();
    assert.equal(resolve('instagram'), 'Platform');
    assert.equal(resolve('G-Originals'), 'Goongoonalo Category');
    assert.equal(resolve('Holi'), 'Festival');
    assert.equal(resolve('Lyrics Video'), 'Folder Tags');
    const names = sections.sectionNames('Genre', resolve);
    assert.ok(names.includes('Ghazal') && !names.includes('Devotional'));
    const listed = tags.sections().map((s) => s.group);
    for (const section of TAG_COLUMNS) assert.ok(listed.includes(section), `${section} on Manage tags`);
    assert.ok(tags.sections().every((s) => !TAG_COLUMNS.includes(s.group) || s.added === false), 'built in, so not deletable');
  });

  test('a section somebody added before the sheet listed it is built in now, and cannot be deleted', () => {
    db.tagSections.push({ _id: 's_genre', name: 'genre', createdAt: now }, { _id: 's_loc', name: 'Location', createdAt: now });
    db.tags.push({ _id: 't1', name: 'Sufi', group: 'genre', createdAt: now });
    assert.deepEqual(sections.addedSections(), ['Location']);
    assert.equal(sections.allSections().filter((s) => normalise(s) === 'genre').length, 1, 'one Genre, not two');
    assert.equal(sections.isBuiltInSection('GENRE'), true);
    assert.equal(sections.isBuiltInSection('Location'), false);
    assert.equal(sections.sectionResolver()('Sufi'), 'genre', 'its tags stay filed where they were');
  });

  test('a custom tag nobody filed, whose name a section now lists, lands in that section', () => {
    db.tags.push({ _id: 't1', name: 'Instagram', group: 'Custom', type: 'custom', createdAt: now });
    assert.equal(sections.sectionOf('Instagram'), 'Platform');
  });

  test('tag-vocabulary.js is what the sheets say: npm run tags:check passes', async () => {
    const run = promisify(execFile);
    const { stdout } = await run(process.execPath, [path.join(APP, 'scripts/build-tag-vocabulary.mjs'), '--check'], { cwd: APP });
    assert.match(stdout, /up to date/);
  });
});

// ── Links ───────────────────────────────────────────────────────────────────

describe('links on a file', () => {
  test('an address without https:// gets it; a full one is kept', () => {
    assert.equal(links.cleanUrl('instagram.com/p/abc').value, 'https://instagram.com/p/abc');
    assert.equal(links.cleanUrl('www.youtube.com/watch?v=x1').value, 'https://www.youtube.com/watch?v=x1');
    assert.equal(links.cleanUrl('http://example.com').value, 'http://example.com/');
    assert.equal(links.cleanUrl('  https://example.com/a b  ').problem, 'A link cannot contain spaces or line breaks.');
    assert.equal(links.cleanUrl('example.com:8080/x').value, 'https://example.com:8080/x');
  });

  test('only web addresses: no javascript:, data:, file:, mailto:, credentials or bare words', () => {
    for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'file:///etc/passwd', 'mailto:a@b.com', 'ftp://x.com/a']) {
      assert.ok(links.cleanUrl(bad).problem, bad);
    }
    assert.ok(links.cleanUrl('https://user:pw@example.com').problem);
    assert.ok(links.cleanUrl('instagram').problem);
    assert.ok(links.cleanUrl('localhost:3000').problem);
    assert.ok(links.cleanUrl('').problem);
    assert.ok(links.cleanUrl(`https://example.com/${'a'.repeat(2100)}`).problem);
  });

  test('a list: blanks dropped, repeats folded, labels trimmed, when and who kept for links already there', () => {
    const user = { sub: 'u1', name: 'Asha' };
    const first = links.cleanLinks(
      [{ url: 'instagram.com/p/1', label: '  Reel  ' }, '', { url: '', label: '' }, 'https://instagram.com/p/1', 'youtu.be/x'],
      { user, now: '2026-01-01T00:00:00.000Z' },
    ).value;
    assert.deepEqual(first.map((l) => [l.url, l.label]), [['https://instagram.com/p/1', 'Reel'], ['https://youtu.be/x', '']]);
    assert.equal(first[0].addedByName, 'Asha');

    const second = links.cleanLinks(['https://youtu.be/x', 'https://x.com/post/2'], { previous: first, user: { sub: 'u2', name: 'Ravi' } }).value;
    assert.equal(second[0].addedAt, '2026-01-01T00:00:00.000Z', 'kept');
    assert.equal(second[0].addedByName, 'Asha', 'kept');
    assert.equal(second[1].addedByName, 'Ravi');
  });

  test('refused: not a list, too many, a label too long, an object where text should be', () => {
    assert.ok(links.cleanLinks('https://a.com').problem);
    assert.ok(links.cleanLinks(Array.from({ length: 21 }, (_, i) => `https://a.com/${i}`)).problem);
    assert.ok(links.cleanLinks([{ url: 'https://a.com', label: 'x'.repeat(81) }]).problem);
    assert.ok(links.cleanLinks([{ url: { href: 'https://a.com' } }]).problem);
    assert.deepEqual(links.cleanLinks(null).value, []);
  });

  test('search reads the sites and labels', () => {
    assert.equal(links.linksText([{ url: 'https://www.instagram.com/p/1', label: 'Launch reel' }]), 'instagram.com Launch reel');
    assert.equal(links.linksText(undefined), '');
  });
});

// ── Chapters ────────────────────────────────────────────────────────────────

describe('time stamps', () => {
  test('times are read the ways people write them, to the millisecond', () => {
    const cases = [
      ['83', 83], ['83.5', 83.5], ['1:23', 83], ['1:23.5', 83.5], ['01:01:23.250', 3683.25],
      ['1m23s', 83], ['1h', 3600], ['2m', 120], ['0:00.0004', 0], ['0:00.0006', 0.001], ['90:00', 5400],
      ['1,5', 1.5], [12.3456, 12.346],
    ];
    for (const [text, seconds] of cases) assert.equal(chapters.parseTime(text), seconds, String(text));
    for (const bad of ['', 'abc', '1:60', '1::2', '-3', '1:2:3:4', '1.5:20', 'NaN', '1:2.3.4', null]) {
      assert.equal(chapters.parseTime(bad), null, String(bad));
    }
  });

  test('times are written exactly and no longer than needed, and read back the same', () => {
    assert.equal(chapters.formatTime(0), '0:00');
    assert.equal(chapters.formatTime(65), '1:05');
    assert.equal(chapters.formatTime(65.25), '1:05.25');
    assert.equal(chapters.formatTime(3723.004), '1:02:03.004');
    assert.equal(chapters.formatTime(59.9996), '1:00');
    for (const s of [0, 0.001, 1.999, 59.999, 61.5, 3599.999, 3600, 7322.123]) {
      assert.equal(chapters.parseTime(chapters.formatTime(s)), s, String(s));
    }
  });

  test('a chapter has a name, a start and an end that fit the file', () => {
    const ok = chapters.cleanChapter({ title: '  Chorus  ', start: '1:05.5', end: 92 }, { durationSec: 200 });
    assert.deepEqual(ok.value, { title: 'Chorus', startSec: 65.5, endSec: 92 });

    const problems = [
      [{ start: 1, end: 2 }, /name/],
      [{ title: 'x', end: 2 }, /start/],
      [{ title: 'x', start: 1 }, /end/],
      [{ title: 'x', start: 5, end: 5 }, /after the start/],
      [{ title: 'x', start: 5, end: 4 }, /after the start/],
      [{ title: 'x', start: 5, end: 5.05 }, /at least 0.1/],
      [{ title: 'x', start: 201, end: 202 }, /past the end of the file/],
      [{ title: 'x', start: 10, end: 201 }, /past the end of the file/],
      [{ title: 'x', start: 'soon', end: 2 }, /not a time/],
      [{ title: 'x'.repeat(121), start: 1, end: 2 }, /120 characters/],
      [{ title: { a: 1 }, start: 1, end: 2 }, /must be text/],
      [{ title: 'x', start: { a: 1 }, end: 2 }, /must be a time/],
      [['x'], /must be/],
    ];
    for (const [input, re] of problems) {
      const out = chapters.cleanChapter(input, { durationSec: 200 });
      assert.match(out.problem ?? '', re, JSON.stringify(input));
    }
  });

  test('an end a hair past a length Drive rounded down is pulled back to the end', () => {
    assert.deepEqual(chapters.cleanChapter({ title: 'Outro', start: 190, end: 200.3 }, { durationSec: 200 }).value,
      { title: 'Outro', startSec: 190, endSec: 200 });
  });

  test('with no known length, anything up to 48 hours', () => {
    assert.ok(chapters.cleanChapter({ title: 'Late', start: 7000, end: 7200 }).value);
  });

  test('an edit of one end is checked against the other', () => {
    const current = { title: 'Verse', startSec: 10, endSec: 20 };
    assert.deepEqual(chapters.cleanChapter({ end: '0:30' }, { partial: true, current, durationSec: 100 }).value,
      { startSec: 10, endSec: 30 });
    assert.match(chapters.cleanChapter({ start: 25 }, { partial: true, current, durationSec: 100 }).problem, /after the start/);
    assert.deepEqual(chapters.cleanChapter({ title: 'Verse 1' }, { partial: true, current }).value,
      { title: 'Verse 1', startSec: 10, endSec: 20 });
  });

  test('stored chapters come back in the order they play, junk left out', () => {
    const list = chapters.chaptersOf({
      chapters: [
        { id: 'b', title: 'B', startSec: 30, endSec: 40 },
        { id: 'a', title: 'A', startSec: 10, endSec: 50 },
        { id: 'c', title: 'C', startSec: 10, endSec: 20 },
        { title: 'no id', startSec: 1, endSec: 2 },
        null,
      ],
    });
    assert.deepEqual(list.map((c) => c.id), ['c', 'a', 'b']);
    assert.deepEqual(chapters.chaptersOf({}), []);
  });
});

// ── Cutting a chapter ───────────────────────────────────────────────────────

describe('cutting a chapter', () => {
  const plan = (displayName, family, mimeType = '') => clips.clipPlan({ displayName, family, mimeType });

  test('each kind of file is cut into the format that keeps it best', () => {
    assert.deepEqual(
      Object.fromEntries([
        ['song.mp3', 'Audio'], ['take.wav', 'Audio'], ['take.WAV', 'Audio'], ['master.flac', 'Audio'],
        ['voice.m4a', 'Audio'], ['loop.ogg', 'Audio'], ['note.opus', 'Audio'], ['old.wma', 'Audio'],
        ['reel.mp4', 'Video'], ['clip.MOV', 'Video'], ['web.webm', 'Video'], ['raw.avi', 'Video'],
      ].map(([n, f]) => [n, `${plan(n, f).ext}:${plan(n, f).inputSeek}`])),
      {
        'song.mp3': 'mp3:false',
        'take.wav': 'wav:true',
        'take.WAV': 'wav:true',
        'master.flac': 'flac:true',
        'voice.m4a': 'm4a:true',
        'loop.ogg': 'ogg:false',
        'note.opus': 'opus:false',
        'old.wma': 'm4a:false',
        'reel.mp4': 'mp4:true',
        'clip.MOV': 'mp4:true',
        'web.webm': 'mp4:true',
        'raw.avi': 'mp4:false',
      },
    );
    assert.equal(plan('untitled', 'Audio', 'audio/mpeg').ext, 'mp3', 'by type when the name has no extension');
  });

  test('re-encoded, never stream-copied, so the cut lands on the exact frame and sample', () => {
    for (const p of [plan('a.mp4', 'Video'), plan('a.mp3', 'Audio'), plan('a.wav', 'Audio')]) {
      assert.ok(!p.codec.includes('copy'), p.ext);
    }
    assert.ok(plan('a.wav', 'Audio').codec.includes('pcm_s24le'), 'a 24-bit original stays 24-bit');
  });

  test('ffmpeg is told where to start and how long, to the millisecond, before or after the input', () => {
    const video = clips.ffmpegArgs({ input: 'http://127.0.0.1:1/x', output: '/tmp/o.mp4', startSec: 4.2, endSec: 7, plan: plan('a.mp4', 'Video'), threads: 2 });
    const i = video.indexOf('-i');
    assert.deepEqual(video.slice(i - 2, i), ['-ss', '4.200'], 'video: -ss before -i (seek by the index)');
    assert.deepEqual(video.slice(i + 2, i + 4), ['-t', '2.800']);
    assert.ok(video.includes('-reconnect'), 'reconnects over HTTP');
    assert.equal(video.at(-1), '/tmp/o.mp4');

    const mp3 = clips.ffmpegArgs({ input: '/x.mp3', output: '/o.mp3', startSec: 61.005, endSec: 62.5, plan: plan('a.mp3', 'Audio') });
    const j = mp3.indexOf('-i');
    assert.deepEqual(mp3.slice(j + 2, j + 6), ['-ss', '61.005', '-t', '1.495'], 'mp3: -ss after -i (decode and count)');
    assert.ok(!mp3.includes('-reconnect'), 'a local file is not reconnected');
  });

  test('the file it saves as says which file, which chapter and which stretch, and is safe on every system', () => {
    const name = clips.clipFilename('Diwali Promo.mp4', { title: 'Intro: Sonu/Raju?', startSec: 65, endSec: 92.5 }, plan('a.mp4', 'Video'));
    assert.equal(name, 'Diwali Promo - Intro Sonu Raju (1m05s-1m32.5s).mp4');
    const long = clips.clipFilename(`${'x'.repeat(300)}.wav`, { title: 'y', startSec: 0, endSec: 1 }, plan('a.wav', 'Audio'));
    assert.ok(long.length <= 180 && long.endsWith('.wav'));
  });

  test('a cut chapter is fetched with its own short-lived link, which carries the job', () => {
    const token = mintFileToken({ fileId: 'f1', purpose: 'clip', assetId: 'a1', clipId: 'clip_abc', expiresIn: 60 });
    const grant = verifyFileToken(token);
    assert.equal(grant.clipId, 'clip_abc');
    assert.equal(grant.purpose, 'clip');
    assert.equal(verifyFileToken(mintFileToken({ fileId: 'f1', thumb: 1600 })).thumb, 1600);
    assert.equal(verifyFileToken(mintFileToken({ fileId: 'f1' })).clipId, null, 'an ordinary link carries none');
  });
});

// ── Sync keeps what people added ────────────────────────────────────────────

describe('two rows of one Drive file folded into one', () => {
  test('links, chapters, remarks, stage and shoot date carry over to the row that stays', async () => {
    const sync = await import('../src/services/sync.js');
    const row = (id, extra) => ({
      assetId: id, displayName: 'a.mp3', tags: [], createdAt: now, reviewedAt: null,
      drive: { fileId: 'same' }, availability: { status: 'AVAILABLE' }, ...extra,
    });
    db.unfiled.push(
      row('keep', { reviewedAt: now, links: [{ url: 'https://a.com/1', label: '' }], chapters: [{ id: 'c1', title: 'A', startSec: 1, endSec: 2 }] }),
      row('lose', {
        createdAt: '2030-01-01T00:00:00.000Z',
        remarks: 'Approved', contentStage: 'Final approved assets', shootDate: '2026-02-02',
        links: [{ url: 'https://a.com/1', label: '' }, { url: 'https://b.com/2', label: 'B' }],
        chapters: [{ id: 'c9', title: 'a', startSec: 1, endSec: 2 }, { id: 'c2', title: 'B', startSec: 3, endSec: 4 }],
      }),
    );
    assert.equal(typeof sync.__test?.mergeDuplicates, 'function', 'sync exposes mergeDuplicates for tests');
    sync.__test.mergeDuplicates({ now, counts: { foldersMerged: 0, filesMerged: 0 } });
    const keep = db.unfiled.find((a) => a.assetId === 'keep');
    assert.equal(db.unfiled.find((a) => a.assetId === 'lose').mergedInto, 'keep');
    assert.deepEqual(keep.links.map((l) => l.url), ['https://a.com/1', 'https://b.com/2']);
    assert.deepEqual(keep.chapters.map((c) => c.id), ['c1', 'c2'], 'the same stretch with the same name is not added twice');
    assert.equal(keep.remarks, 'Approved');
    assert.equal(keep.contentStage, 'Final approved assets');
    assert.equal(keep.shootDate, '2026-02-02');
  });
});

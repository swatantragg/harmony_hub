// The SK-V6.2.4 directories as pure logic, no server and no Mongo: which
// names an Artists, Songs or Events page lists, and which files and folders
// are about a name.

import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';

process.env.GCLOUD_SKIP_DOTENV = '1';
process.env.JWT_SECRET ??= 'v624-unit-test-key-material-long-enough';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/v624-unit-never-connected';

const { db } = await import('../src/db.js');
const {
  words, directory, directoryNames, directoryEntry, aboutMatcher, folderAboutMatcher,
} = await import('../src/services/directory.js');

const now = new Date().toISOString();
const folder = (id, name, parentId = null, tags = []) => ({
  _id: id, name, parentId, tags, driveFolderId: `drv_${id}`, deletedAt: null, createdAt: now,
});
const file = (id, name, extra = {}) => ({
  assetId: id, displayName: name, family: 'Audio', type: 'Master Audio', folderId: null, tags: [],
  drive: { fileId: `d_${id}`, sizeBytes: 10, trashed: false },
  availability: { status: 'AVAILABLE' }, isCurrent: true, deletedAt: null, reviewedAt: now, ...extra,
});

const reset = () => {
  for (const k of Object.keys(db)) db[k] = [];
};

describe('words', () => {
  test('lower case, accents and punctuation gone', () => {
    assert.equal(words('Aaron <> Akash'), 'aaron akash');
    assert.equal(words('Zephyr-Quill_Rehearsal.mp3'), 'zephyr quill rehearsal mp3');
    assert.equal(words('Béla  Fleck!'), 'bela fleck');
    assert.equal(words(null), '');
  });
});

describe('what is about a name', () => {
  beforeEach(reset);

  const noFolders = { of: () => null };

  test('tagged with it, whatever the case', () => {
    const about = aboutMatcher('Zephyr Quill', noFolders);
    assert.equal(about({ asset: file('a', 'x.mp3', { tags: ['zephyr quill'] }) }), true);
    assert.equal(about({ asset: file('b', 'x.mp3', { tags: ['Zephyr'] }) }), false);
  });

  test('on its release: artist or song', () => {
    assert.equal(aboutMatcher('Mira', noFolders)({ asset: file('a', 'x'), artist: { name: 'Mira' } }), true);
    assert.equal(aboutMatcher('Tide', noFolders)({ asset: file('a', 'x'), song: { title: 'tide' } }), true);
  });

  test('its name in the file name as whole words only', () => {
    const about = aboutMatcher('Zephyr Quill', noFolders);
    assert.equal(about({ asset: file('a', 'zephyr-quill_rehearsal.mp3') }), true);
    assert.equal(about({ asset: file('b', 'zephyrquill.mp3') }), false);
    assert.equal(about({ asset: file('c', 'quill zephyr.mp3') }), false, 'the words in order');
  });

  test('a name of two letters is matched by tag only', () => {
    const about = aboutMatcher('Om', noFolders);
    assert.equal(about({ asset: file('a', 'om chanting.mp3') }), false);
    assert.equal(about({ asset: file('b', 'x.mp3', { tags: ['OM'] }) }), true);
  });

  test('a folder: tagged with it, or named for it', () => {
    const about = folderAboutMatcher('Lantern Fest');
    assert.equal(about(folder('f1', 'Day 1', null, ['lantern fest'])), true);
    assert.equal(about(folder('f2', 'Lantern Fest 2026 — Stage'), true), true);
    assert.equal(about(folder('f3', 'Lanterns')), false);
  });

  test('a name in another script is still a name', () => {
    const about = aboutMatcher('राग यमन', noFolders);
    assert.equal(about({ asset: file('a', 'x', { tags: ['राग यमन'] }) }), true);
    assert.equal(about({ asset: file('b', 'x', { tags: ['Calm'] }) }), false);
  });

  test('a blank name is about nothing', () => {
    assert.equal(aboutMatcher('  ', noFolders)({ asset: file('a', 'x', { tags: [''] }) }), false);
    assert.equal(folderAboutMatcher('')(folder('f', 'x')), false);
  });
});

describe('directories over a library', () => {
  beforeEach(() => {
    reset();
    db.folders = [
      folder('top', 'Shows', null, ['Zephyr Quill']),
      folder('mid', 'Night 1', 'top'),
      folder('low', 'Camera A', 'mid'),
      folder('named', 'Zephyr Quill Live'),
    ];
    db.tags = [
      { _id: 't1', name: 'Zephyr Quill', group: 'Artist', type: 'controlled', createdAt: now },
      { _id: 't2', name: 'Lantern Fest', group: 'Event', type: 'controlled', createdAt: now },
    ];
    db.artists = [{ _id: 'ar1', name: 'Mira Solace', deletedAt: null }];
    db.songs = [{
      _id: 's1', title: 'Golden Hour Tide', artistId: 'ar1', deletedAt: null,
      assets: [file('rel', 'master.wav')],
    }];
    db.unfiled = [
      file('deep', 'clip.mp4', { folderId: 'low', family: 'Video' }),
      file('in-named', 'notes.pdf', { folderId: 'named', family: 'Document' }),
      file('fest', 'crowd.mp3', { tags: ['Lantern Fest'] }),
      file('gone', 'zephyr quill old.mp3', { deletedAt: now }),
    ];
  });

  test('names: the section’s tags, plus the catalogue for artists and songs', () => {
    const artists = directoryNames('artists');
    assert.ok(artists.has('zephyrquill'));
    assert.deepEqual([...artists.get('mirasolace').from], ['release']);
    assert.ok(directoryNames('songs').has('goldenhourtide'));
    assert.ok(directoryNames('events').has('lanternfest'));
    assert.equal(directoryNames('events').has('mirasolace'), false);
  });

  test('a folder tag reaches every file below it, at any depth', () => {
    const zq = directory('artists').find((e) => e.key === 'zephyrquill');
    assert.equal(zq.fileCount, 2, 'the file three folders down, and the one in the folder named for it');
    assert.equal(zq.folderCount, 2, 'the tagged folder and the named one');
    assert.deepEqual(zq.byFamily, { Video: 1, Document: 1 });
    assert.equal(zq.totalBytes, 20);
  });

  test('a file in the bin is not counted', () => {
    const zq = directory('artists').find((e) => e.key === 'zephyrquill');
    assert.equal(zq.fileCount, 2);
  });

  test('one entry: its release id when it has one; null when it is not a name', () => {
    assert.equal(directoryEntry('artists', 'mira solace').releaseId, 'ar1');
    assert.equal(directoryEntry('songs', 'Golden Hour Tide').fileCount, 1);
    assert.equal(directoryEntry('events', 'Lantern Fest').releaseId, null);
    assert.equal(directoryEntry('artists', 'Nobody'), null);
    assert.equal(directoryEntry('artists', ''), null);
  });

  test('a renamed tag is the new name only', () => {
    db.tags[0].name = 'Zephyr Q';
    const names = directoryNames('artists');
    assert.ok(names.has('zephyrq'));
    assert.equal(names.has('zephyrquill'), false);
  });
});

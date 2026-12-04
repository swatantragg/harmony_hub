// The chips the tag picker offers (GET /api/tags). A tag somebody adds has to
// be there to pick the next time — not behind "Show all" at the end of a list
// of hundreds, and not only findable by typing it.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { client, start, stop } from './harness.mjs';

let admin;
const now = Date.now();
const iso = (msAgo) => new Date(now - msAgo).toISOString();

const folder = (id, name, tags) => ({
  _id: id, name, description: '', tags, parentId: null, driveFolderId: `drv_${id}`,
  driveWebViewLink: null, songId: null, artistId: null, createdBy: 'harness',
  createdAt: iso(0), updatedAt: iso(0), deletedAt: null,
});

const asset = (id, tags) => ({
  assetId: id, displayName: `${id}.mp3`, originalName: `${id}.mp3`, description: '',
  type: 'Master Audio', family: 'Audio', format: '', folderId: null,
  drive: { fileId: `drive_${id}`, name: `${id}.mp3`, sizeBytes: 1, mimeType: 'audio/mpeg', webViewLink: null },
  availability: { status: 'AVAILABLE' }, versionGroupId: `vg_${id}`, version: 'V1', isCurrent: true,
  mimeType: 'audio/mpeg', tags, uploadedBy: 'system', createdAt: iso(0), updatedAt: iso(0), deletedAt: null,
});

before(async () => {
  await start({
    seed: {
      tags: [
        { _id: 't_old', name: 'Older Event Addition', group: 'Event', usageCount: 0, createdAt: iso(86_400_000) },
        { _id: 't_new', name: 'Zed Launch Week', group: 'Event', usageCount: 0, createdAt: iso(1000) },
        { _id: 't_custom', name: 'My Custom Label', group: 'Custom', usageCount: 0, createdAt: iso(500) },
      ],
      unfiled: [asset('pk_a', ['Never Registered', 'Romantic']), asset('pk_b', ['Never Registered'])],
      folders: [folder('pk_f', 'Picker folder', ['Folder Only Tag'])],
    },
  });
  admin = client();
  assert.equal((await admin.signIn()).status, 200);
});

after(async () => { await stop(); });

const sections = async () => {
  const res = await admin.send('/api/tags');
  assert.equal(res.status, 200);
  return Object.fromEntries(res.body.sections.map((s) => [s.group, s]));
};

describe('the tag picker sections', () => {
  test('a tag added to a section comes first, newest first, not after the built-in names', async () => {
    const { Event } = await sections();
    assert.deepEqual(Event.names.slice(0, 2), ['Zed Launch Week', 'Older Event Addition']);
  });

  test('a tag added with no section, and tags on files nobody registered, are offered under Custom', async () => {
    const { Custom } = await sections();
    assert.ok(Custom, 'there is a Custom section');
    assert.equal(Custom.names[0], 'My Custom Label');
    assert.ok(Custom.names.includes('Never Registered'), 'a tag typed on a file');
    assert.ok(Custom.names.includes('Folder Only Tag'), 'a tag on a folder');
    assert.ok(!Custom.names.includes('Romantic'), 'a built-in tag stays in its own section');
    assert.equal(Custom.fileable, false, 'not a section to file a new tag into');
  });

  test('no name is offered twice', async () => {
    for (const s of Object.values(await sections())) {
      const keys = s.names.map((n) => n.toLowerCase().replace(/[^a-z0-9]+/g, ''));
      assert.equal(new Set(keys).size, keys.length, `${s.group} has no duplicates`);
    }
  });

  test('a tag just filed into a section is at the front of it on the next look', async () => {
    const made = await admin.send('/api/tags', { method: 'POST', body: { name: 'Brand New Song Name', group: 'Song', force: true } });
    assert.equal(made.status, 201);
    const { Song } = await sections();
    assert.equal(Song.names[0], 'Brand New Song Name');
  });
});

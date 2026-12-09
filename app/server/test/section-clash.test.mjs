// A new section that is, or looks like, one there already is ("Format" beside
// "Format / use") is asked about instead of quietly becoming a second heading.
// And the placeholder tags the sync used to stamp are never offered as chips.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { client, start, stop } from './harness.mjs';

let admin;
const iso = () => new Date().toISOString();

const asset = (id, tags) => ({
  assetId: id, displayName: `${id}.mp3`, originalName: `${id}.mp3`, description: '',
  type: 'Master Audio', family: 'Audio', format: '', folderId: null,
  drive: { fileId: `drive_${id}`, name: `${id}.mp3`, sizeBytes: 1, mimeType: 'audio/mpeg', webViewLink: null },
  availability: { status: 'AVAILABLE' }, versionGroupId: `vg_${id}`, version: 'V1', isCurrent: true,
  mimeType: 'audio/mpeg', tags, uploadedBy: 'system', createdAt: iso(), updatedAt: iso(), deletedAt: null,
});

const folder = (id, tags) => ({
  _id: id, name: id, description: '', tags, parentId: null, driveFolderId: `drv_${id}`,
  driveWebViewLink: null, songId: null, artistId: null, createdBy: 'harness',
  createdAt: iso(), updatedAt: iso(), deletedAt: null,
});

before(async () => {
  await start({
    seed: {
      unfiled: [asset('sc_a', ['Imported', 'Website Image']), asset('sc_b', ['adopted', 'Aarti'])],
      folders: [folder('sc_f', ['Imported'])],
    },
  });
  admin = client();
  assert.equal((await admin.signIn()).status, 200);
});

after(async () => { await stop(); });

const create = (name, extra = {}) => admin.send('/api/tags/sections', { method: 'POST', body: { name, ...extra } });

describe('a new section close to one there is', () => {
  test('a shared word asks which was meant', async () => {
    const res = await create('Format');
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.type, 'https://gcloud.internal/problems/similar-section-exists');
    // Format / use went in V6.3.1; Media Format shares the word.
    assert.ok(res.body.suggestions.includes('Media Format'), res.body.suggestions.join());
    assert.equal(res.body.section, undefined, 'not the same section, so none is picked for them');
  });

  test('a plural and a typo ask too', async () => {
    assert.deepEqual((await create('Festivals')).body.suggestions, ['Festival']);
    assert.deepEqual((await create('Platfrom')).body.suggestions, ['Platform']);
    assert.ok((await create('Moods')).body.suggestions.includes('Mood / theme'));
  });

  test('nothing was made while asking', async () => {
    const picker = await admin.send('/api/tags');
    assert.ok(!picker.body.sections.some((s) => ['Format', 'Festivals', 'Platfrom', 'Moods'].includes(s.group)));
  });

  test('the same name, however spelt, names the one there is', async () => {
    const res = await create('media  FORMAT');
    assert.equal(res.status, 409);
    assert.equal(res.body.section, 'Media Format');
  });

  test('confirmed, a near one is made after all', async () => {
    const res = await create('Format', { force: true });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.group, 'Format');
    assert.equal((await create('format', { force: true })).status, 409, 'force never makes an exact duplicate');
  });

  test('a name like nothing there is made at once', async () => {
    const res = await create('Location');
    assert.equal(res.status, 201, JSON.stringify(res.body));
  });
});

describe('placeholder tags', () => {
  test('are not offered under Custom, whatever their case; real tags beside them are', async () => {
    const picker = await admin.send('/api/tags');
    const custom = picker.body.sections.find((s) => s.group === 'Custom');
    assert.ok(custom, 'there is a Custom section');
    const keys = custom.names.map((n) => n.toLowerCase());
    assert.ok(!keys.includes('imported') && !keys.includes('adopted'), custom.names.join());
    assert.ok(custom.names.includes('Website Image') && custom.names.includes('Aarti'), custom.names.join());
  });
});

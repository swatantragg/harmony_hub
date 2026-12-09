// SK-V6.2.2 over HTTP: the real server against a scratch database, no Drive.
//
//   - Edit file details: content stage, shoot date and remarks — saved, shown,
//     and refused when they are not what they should be.
//   - Search finds files by their remarks, filters by content stage, and by a
//     range of shoot dates.
//   - Search inside a folder: what is in it, and what matches elsewhere,
//     grouped by the folder it is in.
//   - Tag sections: added for everybody, tags moved between them, deleted.
//   - Durations: asked for in a batch, and reported by the player.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { client, start, stop } from './harness.mjs';
import { readWorkbook } from './xlsx-reader.mjs';

let admin;
let base;
const now = new Date().toISOString();

const folder = (id, name, parentId = null, extra = {}) => ({
  _id: id, name, description: '', tags: [], parentId, driveFolderId: `drv_${id}`,
  driveWebViewLink: null, songId: null, artistId: null, createdBy: 'harness',
  createdAt: now, updatedAt: now, deletedAt: null, ...extra,
});

const asset = (id, name, folderId, extra = {}) => ({
  assetId: id, displayName: name, originalName: name, description: '',
  type: 'Master Audio', family: 'Audio', format: '', folderId,
  drive: {
    fileId: `drive_${id}`, name, parentId: folderId ? `drv_${folderId}` : null, driveId: null, path: null, revisionId: null,
    sizeBytes: 1000, md5: null, sha256: null, sha1: null, mimeType: 'audio/mpeg', webViewLink: null,
    thumbnailLink: null, trashed: false, googleNative: false, createdAt: now, modifiedAt: now,
    uploadedAt: now, durationSec: null, dimensions: null,
  },
  availability: { status: 'AVAILABLE', lastCheckedAt: now, lastVerifiedAt: now, checkMethod: 'DRIVE_SYNC', detail: null },
  lastHead: null, versionGroupId: `vg_${id}`, version: 'V1', isCurrent: true, supersedes: null,
  mimeType: 'audio/mpeg', durationSec: null, dimensions: null, tags: [],
  uploadedBy: 'system', createdAt: now, updatedAt: now, renamedAt: null, deletedAt: null, reviewedAt: now, ...extra,
});

before(async () => {
  ({ base } = await start({
    seed: {
      folders: [
        folder('f_launch', 'Launch Event'),
        folder('f_reels', 'Reels', 'f_launch'),
        folder('f_bts', 'Behind the scenes', 'f_launch'),
        folder('f_masters', 'Masters'),
        folder('f_sunset', 'Sunset shoot', 'f_masters', { tags: ['Golden hour'] }),
      ],
      unfiled: [
        asset('a_reel1', 'sunset-reel.mp4', 'f_reels', { family: 'Video', type: 'Reel - BTS/MV', mimeType: 'video/mp4', durationSec: 42 }),
        asset('a_bts', 'crew-sunset-interview.wav', 'f_bts'),
        asset('a_master', 'sunset-master.wav', 'f_masters', { contentStage: 'Final approved assets', shootDate: '2026-03-14' }),
        asset('a_master2', 'sunset-alt-take.wav', 'f_sunset', { shootDate: '2026-04-02' }),
        asset('a_top', 'sunset-at-the-top.mp3', null),
        asset('a_cover', 'cover.jpg', 'f_launch', { family: 'Image', type: 'Artwork', mimeType: 'image/jpeg' }),
      ],
    },
  }));
  admin = client();
  assert.equal((await admin.signIn()).status, 200);
});

after(async () => { await stop(); });

const patch = (id, body) => admin.send(`/api/assets/${id}`, { method: 'PATCH', body });
const search = (params) => admin.send(`/api/search?${new URLSearchParams(params)}`);
const ids = (res) => res.body.data.map((a) => a.assetId).sort();

describe('Edit file details: content stage, shoot date, remarks', () => {
  test('the catalogue offers the content stages, In Editing and Edited among them', async () => {
    const res = await admin.send('/api/assets/catalogue');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.contentStages, [
      'Raw uploaded material', 'Cleaned / sorted material', 'Final approved assets', 'Published / used assets',
      'In Editing', 'Edited',
    ]);
  });

  test('are saved, and come back on the file with its Drive links', async () => {
    const res = await patch('a_bts', {
      contentStage: 'Cleaned / sorted material', shootDate: '2026-03-20', remarks: 'Approved by Priya for the Diwali promo',
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.contentStage, 'Cleaned / sorted material');
    assert.equal(res.body.shootDate, '2026-03-20');
    assert.equal(res.body.remarks, 'Approved by Priya for the Diwali promo');
    assert.equal(res.body.driveWebViewLink, 'https://drive.google.com/file/d/drive_a_bts/view');
    assert.equal(res.body.driveFolderLink, 'https://drive.google.com/drive/folders/drv_f_bts', 'the folder it is in in Drive');

    const again = await admin.send('/api/assets/a_bts');
    assert.equal(again.body.contentStage, 'Cleaned / sorted material');
    assert.equal(again.body.remarks, 'Approved by Priya for the Diwali promo');
  });

  test('clearing them: empty is "not set"', async () => {
    await patch('a_top', { contentStage: 'Raw uploaded material', shootDate: '2026-01-01', remarks: 'x' });
    const res = await patch('a_top', { contentStage: null, shootDate: '', remarks: '' });
    assert.equal(res.status, 200);
    assert.equal(res.body.contentStage, null);
    assert.equal(res.body.shootDate, null);
    assert.equal(res.body.remarks, '');
  });

  test('refuses a stage that is not one of the four, a day that is not real, remarks too long', async () => {
    assert.equal((await patch('a_top', { contentStage: 'Half done' })).status, 422);
    assert.equal((await patch('a_top', { shootDate: '2026-02-30' })).status, 422);
    assert.equal((await patch('a_top', { shootDate: '14/03/2026' })).status, 422);
    assert.equal((await patch('a_top', { remarks: 'x'.repeat(2001) })).status, 422);
    const unchanged = await admin.send('/api/assets/a_top');
    assert.equal(unchanged.body.contentStage, null, 'nothing was half saved');
  });

  test('a file with no stage, date or remarks says so plainly', async () => {
    const res = await admin.send('/api/assets/a_cover');
    assert.equal(res.body.contentStage, null);
    assert.equal(res.body.shootDate, null);
    assert.equal(res.body.remarks, '');
  });

  test('is written to the activity log', async () => {
    const res = await admin.send('/api/admin/activity?action=ASSET_UPDATE');
    const rows = res.body.data ?? res.body.entries ?? [];
    assert.ok(rows.some((e) => e.entityId === 'a_bts' && e.after?.contentStage === 'Cleaned / sorted material'));
  });
});

describe('Search: remarks, content stage, shoot date', () => {
  test('finds a file by words in its remarks', async () => {
    const res = await search({ q: 'diwali promo' });
    assert.equal(res.status, 200);
    assert.deepEqual(ids(res), ['a_bts']);
  });

  test('filters by content stage, with "Not set" for files nobody has staged', async () => {
    const all = await search({ q: '' });
    const stages = Object.fromEntries(all.body.facets.contentStage.map((f) => [f.value, f.count]));
    assert.equal(stages['Final approved assets'], 1);
    assert.equal(stages['Cleaned / sorted material'], 1);
    assert.ok(stages['Not set'] >= 3);
    assert.deepEqual(ids(await search({ contentStage: 'Final approved assets' })), ['a_master']);
    assert.ok(!ids(await search({ contentStage: 'Not set' })).includes('a_master'));
  });

  test('filters by a range of shoot dates, ends included; files with no date are left out', async () => {
    assert.deepEqual(ids(await search({ shotFrom: '2026-03-14', shotTo: '2026-03-31' })), ['a_bts', 'a_master']);
    assert.deepEqual(ids(await search({ shotFrom: '2026-04-01' })), ['a_master2']);
    assert.deepEqual(ids(await search({ shotTo: '2026-03-14' })), ['a_master']);
    assert.deepEqual(ids(await search({ shotFrom: '2026-03-31', shotTo: '2026-03-01' })), ['a_bts', 'a_master'], 'a reversed range is read the right way round');
    assert.deepEqual(ids(await search({ q: 'sunset', shotFrom: '2026-03-01', shotTo: '2026-04-30' })), ['a_bts', 'a_master', 'a_master2'], 'with words too');
    assert.deepEqual(ids(await search({ q: 'sunset', shotFrom: '2026-04-01' })), ['a_master2']);
    assert.equal((await search({ shotFrom: 'yesterday' })).body.total, (await search({})).body.total, 'a range that is not a date is ignored');
  });
});

describe('Search inside a folder', () => {
  const inFolder = (id, q) => admin.send(`/api/folders/${id}/search?${new URLSearchParams({ q })}`);

  test('what matches in it and below it, each with where below it is', async () => {
    const res = await inFolder('f_launch', 'sunset');
    assert.equal(res.status, 200);
    const inside = Object.fromEntries(res.body.inside.data.map((a) => [a.assetId, a.location]));
    assert.deepEqual(inside, { a_reel1: ['Reels'], a_bts: ['Behind the scenes'] });
    assert.equal(res.body.inside.total, 2);
  });

  test('what matches elsewhere, grouped by the folder it is in, to go to', async () => {
    const res = await inFolder('f_launch', 'sunset');
    const groups = Object.fromEntries(res.body.elsewhere.folders.map((g) => [g.folderId ?? 'root', g]));
    assert.equal(res.body.elsewhere.total, 3);
    assert.deepEqual(groups.f_masters.path, ['Masters']);
    assert.deepEqual(groups.f_masters.matches.map((m) => m.assetId), ['a_master']);
    assert.deepEqual(groups.f_sunset.path, ['Masters', 'Sunset shoot']);
    assert.equal(groups.f_sunset.nameMatch, true, 'the folder’s own name matches too');
    assert.equal(groups.root.name, 'Top of the library');
    assert.deepEqual(groups.root.matches.map((m) => m.assetId), ['a_top']);
  });

  test('a folder whose name or tags match is listed, inside or out', async () => {
    const inside = await inFolder('f_masters', 'golden hour');
    assert.deepEqual(inside.body.inside.folders.map((f) => f.name), ['Sunset shoot']);
    const outside = await inFolder('f_launch', 'golden hour');
    assert.ok(outside.body.elsewhere.folders.some((g) => g.folderId === 'f_sunset' && g.nameMatch));
  });

  test('remarks count here too; nothing typed is nothing found; unknown folder is a 404', async () => {
    const res = await inFolder('f_launch', 'priya');
    assert.deepEqual(res.body.inside.data.map((a) => a.assetId), ['a_bts']);
    const empty = await inFolder('f_launch', '   ');
    assert.deepEqual({ inside: empty.body.inside.total, elsewhere: empty.body.elsewhere.total }, { inside: 0, elsewhere: 0 });
    assert.equal((await inFolder('nope', 'x')).status, 404);
    assert.equal((await inFolder('f_launch', 'x'.repeat(300))).status, 422);
  });
});

describe('Tag sections, for everybody', () => {
  test('a section is added, and every tag picker lists it', async () => {
    const res = await admin.send('/api/tags/sections', { method: 'POST', body: { name: '  Shoot   location ' } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.group, 'Shoot location');
    const picker = await admin.send('/api/tags');
    const section = picker.body.sections.find((s) => s.group === 'Shoot location');
    assert.ok(section, 'listed in the picker, empty as it is');
    assert.equal(section.added, true);
    assert.ok(picker.body.categories.includes('Shoot location'), 'and a column of the export');
  });

  test('the same name again is the section there is, not a second one', async () => {
    const res = await admin.send('/api/tags/sections', { method: 'POST', body: { name: 'shoot location' } });
    assert.equal(res.status, 409);
    assert.equal(res.body.section, 'Shoot location');
    assert.equal((await admin.send('/api/tags/sections', { method: 'POST', body: { name: 'custom' } })).status, 409);
    assert.equal((await admin.send('/api/tags/sections', { method: 'POST', body: { name: '!!!' } })).status, 422);
    assert.equal((await admin.send('/api/tags/sections', { method: 'POST', body: { name: 'x'.repeat(41) } })).status, 422);
  });

  test('a new tag is filed into it', async () => {
    const res = await admin.send('/api/tags', { method: 'POST', body: { name: 'Juhu Beach', group: 'Shoot location', force: true } });
    assert.ok([200, 201].includes(res.status), JSON.stringify(res.body));
    const picker = await admin.send('/api/tags');
    assert.ok(picker.body.sections.find((s) => s.group === 'Shoot location').names.includes('Juhu Beach'));
  });

  test('a tag is moved from one section to another, and every screen agrees', async () => {
    await patch('a_cover', { tags: ['Romantic'] });
    const res = await admin.send(`/api/tags/manage/${encodeURIComponent('romantic')}/section`, {
      method: 'PATCH', body: { group: 'shoot location' },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body, { name: 'Romantic', from: 'Mood / theme', to: 'Shoot location', moved: true });

    const manage = await admin.send('/api/tags/manage');
    const where = manage.body.sections.find((s) => s.tags.some((t) => t.name === 'Romantic'));
    assert.equal(where.group, 'Shoot location');
    const picker = await admin.send('/api/tags');
    assert.ok(picker.body.sections.find((s) => s.group === 'Shoot location').names.includes('Romantic'));
    assert.ok(!picker.body.sections.find((s) => s.group === 'Mood / theme').names.includes('Romantic'));
    const file = await admin.send('/api/assets/a_cover');
    assert.deepEqual(file.body.tags, ['Romantic'], 'the file keeps its tags');

    const again = await admin.send(`/api/tags/manage/romantic/section`, { method: 'PATCH', body: { group: 'Shoot location' } });
    assert.equal(again.body.moved, false, 'moving it where it is changes nothing');
  });

  test('a move to a section that does not exist, or of a tag that does not, is refused', async () => {
    assert.equal((await admin.send('/api/tags/manage/romantic/section', { method: 'PATCH', body: { group: 'Nowhere' } })).status, 422);
    assert.equal((await admin.send('/api/tags/manage/no-such-tag-at-all/section', { method: 'PATCH', body: { group: 'Event' } })).status, 404);
  });

  test('a built-in section cannot be deleted; an added one can, and its tags go home', async () => {
    assert.equal((await admin.send('/api/tags/sections/Event', { method: 'DELETE' })).status, 404);
    const res = await admin.send(`/api/tags/sections/${encodeURIComponent('Shoot location')}`, { method: 'DELETE' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.moved, 2);
    const picker = await admin.send('/api/tags');
    assert.ok(!picker.body.sections.some((s) => s.group === 'Shoot location'));
    assert.ok(picker.body.sections.find((s) => s.group === 'Mood / theme').names.includes('Romantic'), 'a built-in tag goes back to its list');
    const custom = await admin.send('/api/tags/manage');
    assert.equal(custom.body.sections.find((s) => s.tags.some((t) => t.name === 'Juhu Beach')).group, 'Custom');
  });

  test('each step is in the activity log', async () => {
    for (const action of ['TAG_SECTION_CREATE', 'TAG_MOVE', 'TAG_SECTION_DELETE']) {
      const res = await admin.send(`/api/admin/activity?action=${action}`);
      const rows = res.body.data ?? res.body.entries ?? [];
      assert.ok(rows.some((e) => e.action === action), `${action} is logged`);
    }
  });
});

describe('Durations', () => {
  test('a batch: the ones known, null for the rest — no Drive here to read them from', async () => {
    const res = await admin.send('/api/assets/durations', { method: 'POST', body: { assetIds: ['a_reel1', 'a_master', 'a_cover', 'nope'] } });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.durations, { a_reel1: 42, a_master: null, a_cover: null });
    assert.equal((await admin.send('/api/assets/durations', { method: 'POST', body: { assetIds: 'a_master' } })).status, 422);
  });

  test('the player says how long it is, and that is kept — once', async () => {
    const res = await admin.send('/api/assets/a_master/duration', { method: 'POST', body: { durationSec: 187.4 } });
    assert.equal(res.status, 200);
    assert.equal(res.body.durationSec, 187);
    const again = await admin.send('/api/assets/a_master/duration', { method: 'POST', body: { durationSec: 999 } });
    assert.equal(again.body.durationSec, 187, 'a duration already known is not overwritten');
    assert.equal((await admin.send('/api/assets/a_master')).body.durationSec, 187);
    const batch = await admin.send('/api/assets/durations', { method: 'POST', body: { assetIds: ['a_master'] } });
    assert.deepEqual(batch.body.durations, { a_master: 187 });
  });

  test('refused for a picture, a negative number, or nonsense', async () => {
    assert.equal((await admin.send('/api/assets/a_cover/duration', { method: 'POST', body: { durationSec: 10 } })).status, 422);
    assert.equal((await admin.send('/api/assets/a_master2/duration', { method: 'POST', body: { durationSec: -1 } })).status, 422);
    assert.equal((await admin.send('/api/assets/a_master2/duration', { method: 'POST', body: { durationSec: 'long' } })).status, 422);
    assert.equal((await admin.send('/api/assets/nope/duration', { method: 'POST', body: { durationSec: 10 } })).status, 404);
  });
});

describe('Folder remarks', () => {
  const patchFolder = (id, body) => admin.send(`/api/folders/${id}`, { method: 'PATCH', body });

  test('are saved on the folder and come back with it', async () => {
    const res = await patchFolder('f_launch', { remarks: 'Final cuts sent to Zee Music on 3 Dec' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.remarks, 'Final cuts sent to Zee Music on 3 Dec');
    const again = await admin.send('/api/folders/f_launch');
    assert.equal(again.body.remarks, 'Final cuts sent to Zee Music on 3 Dec');
    assert.equal(again.body.name, 'Launch Event', 'nothing else changed');
  });

  test('a folder with none says so with empty text, and too long is refused', async () => {
    assert.equal((await admin.send('/api/folders/f_reels')).body.remarks, '');
    assert.equal((await patchFolder('f_reels', { remarks: 'x'.repeat(2001) })).status, 422);
    assert.equal((await patchFolder('f_reels', { remarks: { text: 'x' } })).status, 422);
    assert.equal((await admin.send('/api/folders/f_reels')).body.remarks, '', 'nothing was saved');
  });

  test('the folder list filter finds a folder by its remarks', async () => {
    const res = await admin.send('/api/folders?q=zee%20music');
    assert.deepEqual(res.body.data.map((f) => f._id), ['f_launch']);
  });

  test('search lists the folder, and says its remarks matched', async () => {
    const res = await admin.send('/api/search/inventory?q=zee');
    assert.equal(res.status, 200);
    const hit = res.body.folders.data.find((f) => f._id === 'f_launch');
    assert.ok(hit, JSON.stringify(res.body.folders.data.map((f) => f.name)));
    assert.equal(hit.matchedBy, 'name');
    assert.equal(hit.remarksMatch, true);
    assert.equal(hit.remarks, 'Final cuts sent to Zee Music on 3 Dec');
    const other = await admin.send('/api/search/inventory?q=sunset');
    assert.ok(other.body.folders.data.every((f) => !f.remarksMatch), 'no remarks matched that one');
  });

  test('search inside a folder finds a subfolder by its remarks, and one elsewhere', async () => {
    await patchFolder('f_sunset', { remarks: 'Stills by Ravi still to come' });
    const inside = await admin.send('/api/folders/f_masters/search?q=ravi');
    assert.deepEqual(inside.body.inside.folders.map((f) => f.name), ['Sunset shoot']);
    const outside = await admin.send('/api/folders/f_launch/search?q=ravi');
    assert.ok(outside.body.elsewhere.folders.some((g) => g.folderId === 'f_sunset' && g.nameMatch));
  });

  test('cleared with empty text, and the change is in the activity log', async () => {
    const res = await patchFolder('f_sunset', { remarks: '   ' });
    assert.equal(res.body.remarks, '');
    const log = await admin.send('/api/admin/activity?action=FOLDER_UPDATE');
    const rows = log.body.data ?? log.body.entries ?? [];
    assert.ok(rows.some((e) => e.entityId === 'f_launch' && e.after?.remarks === 'Final cuts sent to Zee Music on 3 Dec'));
  });

  test('the tags spreadsheet has them in the Remarks column', async () => {
    const res = await fetch(`${base}/api/tags/export.xlsx?include=folders`, { headers: { authorization: `Bearer ${admin.token}` } });
    assert.equal(res.status, 200);
    const [top, sub, ...rows] = readWorkbook(Buffer.from(await res.arrayBuffer())).sheets.Tags;
    const header = top.map((h, i) => sub[i] || h);
    const remarksAt = header.indexOf('Remarks');
    const launch = rows.find((r) => r[0] === 'Launch Event');
    assert.equal(launch[remarksAt], 'Final cuts sent to Zee Music on 3 Dec');
    assert.equal(rows.find((r) => r[0] === 'Reels')[remarksAt] ?? '', '');
  });
});

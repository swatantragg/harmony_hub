// V6.3.1: Production Stage becomes part of Content stage, Format / use goes,
// and the "Imported" / "Adopted" tags the Drive sync used to stamp come off
// everything they are still on.
//
// First as pure logic on the in-memory library, then end to end: a server
// booted on a scratch database tidies it on start, and every screen that
// lists tags stops showing them.

import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { client, start, stop } from './harness.mjs';

process.env.GCLOUD_SKIP_DOTENV = '1';
process.env.JWT_SECRET ??= 'v631-unit-test-key-material-long-enough-for-config';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/v631-unit-never-connected';

const { db } = await import('../src/db.js');
const {
  CONTENT_STAGES, CONTROLLED_TAGS, TAG_SECTIONS, RETIRED_TAG_SECTIONS, PRODUCTION_STAGES, STAGE_FOR_PRODUCTION_TAG,
} = await import('../src/catalogue.js');
const { tidyTags, describeTidy } = await import('../src/services/tag-tidy.js');

const now = new Date().toISOString();

const asset = (id, tags, extra = {}) => ({
  assetId: id, displayName: `${id}.wav`, originalName: `${id}.wav`, description: '',
  type: 'Master Audio', family: 'Audio', format: '', folderId: null,
  drive: {
    fileId: `drive_${id}`, name: `${id}.wav`, parentId: null, driveId: null, path: null, revisionId: null,
    sizeBytes: 1000, md5: null, sha256: null, sha1: null, mimeType: 'audio/wav', webViewLink: null,
    thumbnailLink: null, trashed: false, googleNative: false, createdAt: now, modifiedAt: now,
    uploadedAt: now, durationSec: null, dimensions: null,
  },
  availability: { status: 'AVAILABLE', lastCheckedAt: now, lastVerifiedAt: now, checkMethod: 'DRIVE_SYNC', detail: null },
  lastHead: null, versionGroupId: `vg_${id}`, version: 'V1', isCurrent: true, supersedes: null,
  mimeType: 'audio/wav', durationSec: null, dimensions: null, tags,
  uploadedBy: 'system', createdAt: now, updatedAt: now, renamedAt: null, deletedAt: null, ...extra,
});
const folder = (id, tags) => ({
  _id: id, name: id, description: '', tags, parentId: null, driveFolderId: `drv_${id}`, driveWebViewLink: null,
  songId: null, artistId: null, createdBy: 'harness', createdAt: now, updatedAt: now, deletedAt: null,
});
const tag = (name, group, extra = {}) => ({ _id: `tag_${name.replace(/\W+/g, '_')}`, name, group, createdAt: now, usageCount: 0, ...extra });

/** The same library, for the unit tests and the server alike. */
const LIBRARY = () => ({
  unfiled: [
    asset('stage_two', ['Final', 'edited', 'Romantic']),
    asset('own_stage', ['Raw', 'Promo'], { contentStage: 'Published / used assets' }),
    asset('stamped', ['imported', 'Viral']),
    asset('formats', ['Master', 'Reel', 'Sad']),
    asset('binned', ['Cleaned / Sorted'], { deletedAt: now }),
    asset('filed_in', ['Rough cut']),
    asset('moved_out', ['Teaser', 'Adopted']),
    asset('own_tag', ['Studio Session']),
    asset('brief_stage', [], { contentStage: 'Final' }),
  ],
  folders: [folder('fold', ['Imported', 'Promo', 'Festive', 'Approved'])],
  tags: [
    tag('Imported', 'Custom'),
    tag('Promo', 'Format / use'),
    tag('Rough cut', 'Production Stage'),
    tag('Teaser', 'Platform', { sectionMovedAt: now }),
    tag('Studio Session', 'Recording'),
  ],
  tagSections: [
    { _id: 'sec_ps', name: 'Production Stage', createdAt: now },
    { _id: 'sec_rec', name: 'Recording', createdAt: now },
  ],
});

describe('the lists', () => {
  test('Content stage keeps its four and adds In Editing and Edited — nothing else', () => {
    assert.deepEqual(CONTENT_STAGES, [
      'Raw uploaded material', 'Cleaned / sorted material', 'Final approved assets', 'Published / used assets', 'In Editing', 'Edited',
    ]);
    for (const gone of ['Raw', 'Cleaned / Sorted', 'Approved', 'Final', 'Published / Used']) assert.ok(!CONTENT_STAGES.includes(gone), gone);
  });

  test('each Production Stage tag stands for a stage the dropdown has', () => {
    assert.deepEqual(STAGE_FOR_PRODUCTION_TAG, {
      Raw: 'Raw uploaded material',
      'Cleaned / Sorted': 'Cleaned / sorted material',
      'In Editing': 'In Editing',
      Edited: 'Edited',
      Approved: 'Final approved assets',
      Final: 'Final approved assets',
      'Published / Used': 'Published / used assets',
    });
    for (const name of PRODUCTION_STAGES) assert.ok(CONTENT_STAGES.includes(STAGE_FOR_PRODUCTION_TAG[name]), name);
  });

  test('Format / use and Production Stage are no tag sections', () => {
    for (const s of ['Format / use', 'Production Stage']) {
      assert.ok(!TAG_SECTIONS.includes(s), s);
      assert.equal(CONTROLLED_TAGS[s], undefined, s);
      assert.ok(RETIRED_TAG_SECTIONS[s].length > 0, `${s} is listed as retired`);
    }
    assert.deepEqual(RETIRED_TAG_SECTIONS['Format / use'], ['Promo', 'Reel', 'Teaser', 'BTS', 'Master', 'Demo', 'Lyric Video']);
  });
});

describe('tidying the library', () => {
  const byId = (id) => db.unfiled.find((a) => a.assetId === id);
  beforeEach(() => {
    for (const key of ['songs', 'unfiled', 'folders', 'tags', 'tagSections']) db[key].length = 0;
    const lib = LIBRARY();
    db.unfiled.push(...lib.unfiled);
    db.folders.push(...lib.folders);
    db.tags.push(...lib.tags);
    db.tagSections.push(...lib.tagSections);
  });

  test('a Production Stage tag becomes the stage it stands for — the furthest along — then comes off', () => {
    tidyTags();
    assert.equal(byId('stage_two').contentStage, 'Final approved assets', 'Final is further along than Edited');
    assert.deepEqual(byId('stage_two').tags, ['Romantic']);
  });

  test('a file with a Content stage keeps its own', () => {
    tidyTags();
    assert.equal(byId('own_stage').contentStage, 'Published / used assets');
    assert.deepEqual(byId('own_stage').tags, []);
  });

  test('files in the bin are tidied too', () => {
    tidyTags();
    assert.equal(byId('binned').contentStage, 'Cleaned / sorted material');
    assert.deepEqual(byId('binned').tags, []);
  });

  test('Format / use tags come off; tags of sections in use stay', () => {
    tidyTags();
    assert.deepEqual(byId('formats').tags, ['Sad']);
    assert.deepEqual(byId('own_tag').tags, ['Studio Session']);
  });

  test('a tag somebody filed into a retired section comes off; one moved to a section in use stays', () => {
    tidyTags();
    assert.deepEqual(byId('filed_in').tags, []);
    assert.equal(byId('filed_in').contentStage, undefined, 'not a stage, so no stage from it');
    assert.deepEqual(byId('moved_out').tags, ['Teaser'], 'Teaser was moved to Platform; Adopted goes');
  });

  test('“Imported” and “Adopted” come off files and folders, however written', () => {
    tidyTags();
    assert.deepEqual(byId('stamped').tags, ['Viral']);
    assert.deepEqual(db.folders[0].tags, ['Festive'], 'Imported, Promo and the stage tag Approved all go');
  });

  test('the registry and a hand-made section of the same name go', () => {
    tidyTags();
    assert.deepEqual(db.tags.map((t) => t.name).sort(), ['Studio Session', 'Teaser']);
    assert.ok(db.tagSections.find((s) => s.name === 'Production Stage').deletedAt);
    assert.equal(db.tagSections.find((s) => s.name === 'Recording').deletedAt, undefined);
  });

  test('a file set to a stage the dropdown dropped gets the stage it stands for', () => {
    const r = tidyTags({ retired: false });
    assert.equal(byId('brief_stage').contentStage, 'Final approved assets');
    assert.equal(r.stagesRenamed, 1);
  });

  test('it says what it did, and a second run finds nothing', () => {
    const first = tidyTags();
    assert.equal(first.changed, true);
    assert.equal(first.stagesSet, 2);
    assert.equal(first.stagesRenamed, 1);
    assert.equal(first.placeholders, 3, 'imported, Adopted, and Imported on the folder — the registry row is not counted as a tag');
    assert.match(describeTidy(first), /set the Content stage of 2 files/);
    const again = tidyTags();
    assert.equal(again.changed, false);
    assert.equal(describeTidy(again), 'nothing to tidy');
  });

  test('once the retired sections are done, a name typed in later as a tag of its own stays', () => {
    tidyTags();
    byId('own_tag').tags.push('Master', 'Imported');
    const later = tidyTags({ retired: false });
    assert.deepEqual(byId('own_tag').tags, ['Studio Session', 'Master'], 'Master stays; Imported never does');
    assert.equal(later.placeholders, 1);
  });
});

describe('a server starting on that library', () => {
  let admin;
  before(async () => {
    const lib = LIBRARY();
    await start({ seed: { unfiled: lib.unfiled, folders: lib.folders, tags: lib.tags, tagSections: lib.tagSections } });
    admin = client();
    assert.equal((await admin.signIn()).status, 200);
  });
  after(async () => { await stop(); });

  const tagsOf = async (id) => (await admin.send(`/api/assets/${id}`)).body;

  test('has tidied it before it answers', async () => {
    assert.deepEqual(await tagsOf('stage_two').then((a) => [a.contentStage, a.tags]), ['Final approved assets', ['Romantic']]);
    assert.equal((await tagsOf('brief_stage')).contentStage, 'Final approved assets');
    assert.deepEqual((await tagsOf('stamped')).tags, ['Viral']);
    assert.deepEqual((await tagsOf('formats')).tags, ['Sad']);
    const folders = (await admin.send('/api/folders?parentId=root')).body;
    const fold = (folders.subfolders ?? folders.data ?? []).find((f) => f._id === 'fold');
    assert.deepEqual(fold?.tags, ['Festive'], JSON.stringify(fold));
  });

  test('no tag picker offers the retired sections, or Imported', async () => {
    const res = await admin.send('/api/tags');
    const groups = res.body.sections.map((s) => s.group);
    assert.ok(!groups.includes('Format / use') && !groups.includes('Production Stage'), groups.join());
    const names = res.body.sections.flatMap((s) => s.names).map((n) => n.toLowerCase());
    for (const gone of ['imported', 'adopted', 'promo', 'rough cut']) assert.ok(!names.includes(gone), gone);
    assert.ok(!res.body.categories.includes('Format / use') && !res.body.categories.includes('Production Stage'));
  });

  test('Manage tags counts none of them', async () => {
    const res = await admin.send('/api/tags/manage');
    const all = res.body.sections.flatMap((s) => s.tags.map((t) => [t.name.toLowerCase(), s.group]));
    for (const gone of ['imported', 'adopted', 'promo', 'master', 'final']) {
      assert.ok(!all.some(([n]) => n === gone), `${gone}: ${JSON.stringify(all.filter(([n]) => n === gone))}`);
    }
  });

  test('searching for Imported finds nothing it was stamped on', async () => {
    const res = await admin.send('/api/search?q=Imported');
    assert.equal(res.status, 200);
    assert.ok(!res.body.data.some((a) => ['stamped', 'fold'].includes(a.assetId)), res.body.data.map((a) => a.assetId).join());
  });

  test('In Editing and Edited can be chosen as the Content stage; the names cut from the dropdown cannot', async () => {
    const res = await admin.send('/api/assets/own_tag', { method: 'PATCH', body: { contentStage: 'In Editing' } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.contentStage, 'In Editing');
    assert.equal((await admin.send('/api/assets/own_tag', { method: 'PATCH', body: { contentStage: 'Edited' } })).status, 200);
    for (const gone of ['Raw', 'Final', 'Approved', 'Published / Used', 'Cleaned / Sorted']) {
      assert.equal((await admin.send('/api/assets/own_tag', { method: 'PATCH', body: { contentStage: gone } })).status, 422, gone);
    }
    const old = await admin.send('/api/assets/own_tag', { method: 'PATCH', body: { contentStage: 'Final approved assets' } });
    assert.equal(old.status, 200, 'the four it had still work');
    const bad = await admin.send('/api/assets/own_tag', { method: 'PATCH', body: { contentStage: 'Rough cut' } });
    assert.equal(bad.status, 422);
  });

  test('the tidy is in the activity log', async () => {
    const res = await admin.send('/api/admin/activity?pageSize=200');
    const rows = res.body.data ?? res.body.rows ?? [];
    const row = rows.find((r) => r.action === 'TAG_TIDY');
    assert.ok(row, rows.map((r) => r.action).slice(0, 10).join());
    assert.match(row.label, /Content stage of 2 files/);
  });
});

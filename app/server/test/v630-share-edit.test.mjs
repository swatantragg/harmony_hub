// SK-V6.3.0: a link can be changed after it has gone out — its files, who it
// is for, how long it works — at the same address.
//
// Seeded straight into a scratch database; the harness has no Drive.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { client, start, stop } from './harness.mjs';

let admin;
const now = new Date().toISOString();

const folder = (id, name, parentId = null) => ({
  _id: id, name, description: '', tags: [], parentId, driveFolderId: `drv_${id}`,
  driveWebViewLink: null, songId: null, artistId: null,
  createdBy: 'harness', createdAt: now, updatedAt: now, deletedAt: null,
});

const asset = (id, name, folderId, extra = {}) => ({
  assetId: id, displayName: name, originalName: name, description: '',
  type: 'Master Audio', family: 'Audio', format: '', folderId,
  drive: {
    fileId: `drive_${id}`, name, parentId: null, driveId: null, path: null, revisionId: null,
    sizeBytes: 1000, md5: null, sha256: null, sha1: null, mimeType: 'audio/mpeg', webViewLink: null,
    thumbnailLink: null, trashed: false, googleNative: false, createdAt: now, modifiedAt: now,
    uploadedAt: now, durationSec: null, dimensions: null,
  },
  availability: { status: 'AVAILABLE', lastCheckedAt: now, lastVerifiedAt: now, checkMethod: 'DRIVE_SYNC', detail: null },
  lastHead: null, versionGroupId: `vg_${id}`, version: 'V1', isCurrent: true, supersedes: null,
  mimeType: 'audio/mpeg', durationSec: null, dimensions: null, tags: [],
  uploadedBy: 'system', createdAt: now, updatedAt: now, renamedAt: null, deletedAt: null, ...extra,
});

before(async () => {
  await start({
    seed: {
      folders: [folder('f_a', 'Session A'), folder('f_b', 'Session B')],
      unfiled: [
        asset('a1', 'one.wav', 'f_a'),
        asset('a2', 'two.wav', 'f_a'),
        asset('b1', 'three.mp4', 'f_b', { family: 'Video', type: 'Reel', mimeType: 'video/mp4' }),
        asset('b2', 'four.jpg', 'f_b', { family: 'Image', type: 'Still', mimeType: 'image/jpeg' }),
        asset('gone', 'binned.wav', 'f_b', { availability: { status: 'TRASHED', lastCheckedAt: now } }),
      ],
    },
  });
  admin = client();
  assert.equal((await admin.signIn()).status, 200);
});

after(async () => { await stop(); });

const tokenOf = (share) => share.url.split('/').pop();
const make = async (body) => {
  const res = await admin.send('/api/shares', { method: 'POST', body: { expiresIn: '7d', ...body } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
};
const edit = (share, body) => admin.send(`/api/shares/${share._id}`, { method: 'PATCH', body });

describe('changing the files on a link', () => {
  test('needs a sign-in', async () => {
    const share = await make({ target: 'BUNDLE', assetIds: ['a1'] });
    const res = await client().send(`/api/shares/${share._id}`, { method: 'PATCH', body: { note: 'x' } });
    assert.equal(res.status, 401);
  });

  test('a selection takes files off and puts new ones on, at the same address', async () => {
    const share = await make({ target: 'BUNDLE', name: 'Picks', folders: [{ folderId: 'f_a' }], assetIds: ['b1'] });
    assert.equal(share.fileCount, 3);
    const res = await edit(share, {
      files: { folders: [{ folderId: 'f_a', assetIds: ['a1'] }], assetIds: ['b2'] },
      name: 'Picks, trimmed',
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.url, share.url, 'the address does not change');
    assert.equal(res.body.fileCount, 2);
    assert.equal(res.body.targetName, 'Picks, trimmed');
    assert.deepEqual(res.body.summary, { Audio: 1, Image: 1, folders: 1 });

    const contents = await admin.send(`/api/shares/${share._id}/contents`);
    assert.deepEqual(contents.body.files.map((f) => f.assetId).sort(), ['a1', 'b2']);

    const outsider = client();
    const page = await outsider.send(`/api/s/${tokenOf(share)}`);
    assert.equal(page.status, 200);
    assert.deepEqual(page.body.files.map((f) => f.assetId).sort(), ['a1', 'b2']);
    const takenOff = await outsider.send(`/api/s/${tokenOf(share)}/download`, { method: 'POST', body: { assetId: 'b1' } });
    assert.equal(takenOff.status, 403, 'a file taken off can no longer be downloaded');
    const putOn = await outsider.send(`/api/s/${tokenOf(share)}/download`, { method: 'POST', body: { assetId: 'b2' } });
    assert.equal(putOn.status, 200);
  });

  test('a folder link given files of its own becomes a selection of them', async () => {
    const share = await make({ target: 'FOLDER', targetId: 'f_a' });
    const res = await edit(share, { files: { folders: [{ folderId: 'f_a', assetIds: ['a2'] }], assetIds: [] } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.target, 'BUNDLE');
    assert.equal(res.body.kind, 'BUNDLE');
    assert.equal(res.body.fileCount, 1);
    assert.equal(res.body.targetName, 'Session A', 'keeps the name it had');
    const page = await client().send(`/api/s/${tokenOf(share)}`);
    assert.equal(page.body.kind, 'BUNDLE');
    assert.deepEqual(page.body.files.map((f) => f.assetId), ['a2']);
  });

  test('refuses a file in the bin, and changes nothing else when it does', async () => {
    const share = await make({ target: 'BUNDLE', assetIds: ['a1'], note: 'before' });
    const res = await edit(share, { files: { assetIds: ['gone'] }, note: 'after' });
    assert.equal(res.status, 409);
    const list = await admin.send('/api/shares');
    const row = list.body.data.find((s) => s._id === share._id);
    assert.equal(row.note, 'before');
    assert.equal(row.fileCount, 1);
  });
});

describe('changing who a link is for', () => {
  test('narrowed to named people, each gets a link of their own and the shared one stops', async () => {
    const share = await make({ target: 'BUNDLE', assetIds: ['a1'] });
    const res = await edit(share, { audience: 'RESTRICTED', allowedEmails: ['ana@label.test', 'bo@label.test'] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.audience, 'RESTRICTED');
    assert.deepEqual(res.body.recipients.map((r) => r.email).sort(), ['ana@label.test', 'bo@label.test']);
    const shared = await client().send(`/api/s/${tokenOf(share)}`);
    assert.equal(shared.status, 404, 'the shared address was issued per recipient now');

    // Taking one person off withdraws theirs and keeps the other's.
    const bo = res.body.recipients.find((r) => r.email === 'bo@label.test');
    const ana = res.body.recipients.find((r) => r.email === 'ana@label.test');
    const less = await edit(share, { audience: 'RESTRICTED', allowedEmails: ['ana@label.test'] });
    assert.equal(less.status, 200);
    const after = Object.fromEntries(less.body.recipients.map((r) => [r.email, r]));
    assert.ok(after['bo@label.test'].revokedAt);
    assert.equal(after['ana@label.test'].revokedAt, null);
    assert.equal(after['ana@label.test'].url, ana.url, 'a person kept keeps the same link');
    const boOpens = await client().send(`/api/s/${bo.url.split('/').pop()}`);
    assert.equal(boOpens.status, 410);

    // Opened up again, the shared address works for anybody.
    const open = await edit(share, { audience: 'PUBLIC' });
    assert.equal(open.status, 200);
    assert.equal(open.body.audience, 'PUBLIC');
    assert.deepEqual(open.body.allowedEmails, []);
  });

  test('named people need at least one address', async () => {
    const share = await make({ target: 'BUNDLE', assetIds: ['a1'] });
    const res = await edit(share, { audience: 'RESTRICTED', allowedEmails: [] });
    assert.equal(res.status, 422);
  });

  test('editor links ask for edit rights', async () => {
    const share = await make({ target: 'ASSET', targetId: 'a2' });
    const res = await edit(share, { audience: 'EDITOR' });
    assert.equal(res.status, 200);
    assert.equal(res.body.audience, 'EDITOR');
    assert.equal(res.body.canEdit, true);
    const anon = await client().send(`/api/s/${tokenOf(share)}`);
    assert.equal(anon.status, 401);
  });
});

describe('changing the rest', () => {
  test('how long it works starts again from now', async () => {
    const share = await make({ target: 'BUNDLE', assetIds: ['a1'], expiresIn: '1h' });
    const never = await edit(share, { expiresIn: 'never' });
    assert.equal(never.body.expiresAt, null);
    assert.equal(never.body.neverExpires, true);
    const week = await edit(share, { expiresIn: '7d' });
    const left = Date.parse(week.body.expiresAt) - Date.now();
    assert.ok(left > 6.9 * 86_400_000 && left <= 7 * 86_400_000);
    const bad = await edit(share, { expiresIn: '3y' });
    assert.equal(bad.status, 422);
  });

  test('downloading, the download limit and the note', async () => {
    const share = await make({ target: 'BUNDLE', assetIds: ['a1'], maxDownloads: 5 });
    const res = await edit(share, { canDownload: false, maxDownloads: null, note: 'sent to the label' });
    assert.equal(res.status, 200);
    assert.equal(res.body.canDownload, false);
    assert.equal(res.body.maxDownloads, null);
    assert.equal(res.body.note, 'sent to the label');
    assert.equal((await edit(share, { maxDownloads: 0 })).status, 422);
    assert.equal((await edit(share, { maxDownloads: 2.5 })).status, 422);
  });

  test('a revoked link cannot be changed', async () => {
    const share = await make({ target: 'BUNDLE', assetIds: ['a1'] });
    await admin.send(`/api/shares/${share._id}`, { method: 'DELETE' });
    assert.equal((await edit(share, { note: 'x' })).status, 410);
  });

  test('each change is in the activity log, and asking for nothing new logs nothing', async () => {
    const share = await make({ target: 'BUNDLE', assetIds: ['a1'], note: 'same' });
    await edit(share, { note: 'same' });
    await edit(share, { expiresIn: '30d', canDownload: false });
    const log = await admin.send('/api/admin/activity?pageSize=200');
    assert.equal(log.status, 200, JSON.stringify(log.body).slice(0, 200));
    const rows = (log.body.data ?? log.body.rows ?? []).filter((r) => r.entityId === share._id && r.action === 'SHARE_UPDATE');
    assert.equal(rows.length, 1);
    assert.match(rows[0].label, /how long it works/);
    assert.match(rows[0].label, /preview only/);
  });
});

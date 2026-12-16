// The routes that act on Google Drive, with a Drive that is slow, or refuses.
// The real routers and catalogue, in process; only Drive and the sign-in are
// stood in for, because the server the other tests start has no Drive at all.

import test, { after, before, beforeEach, describe, mock } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';

process.env.GCLOUD_SKIP_DOTENV = '1';
process.env.JWT_SECRET ??= 'fixes-drive-test-only-key-material-long-enough';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27018/fixes-drive-never-connected';

const realStorage = await import('../src/services/storage.js');
const realAuth = await import('../src/middleware/auth.js');
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const refused = () => Object.assign(new Error('no'), { status: 403 });
const missing = () => Object.assign(new Error('not there'), { status: 404 });

/** What this Drive says no to, and what it was asked to do. */
let stuck;
let absent;
let calls;
let files;

mock.module('../src/services/storage.js', {
  namedExports: {
    ...realStorage,
    driveReady: () => true,
    move: async (id) => {
      if (stuck.has(id)) throw refused();
      if (absent.has(id)) throw missing();
      calls.push(['move', id]);
      return { fileId: id, parentId: 'root' };
    },
    trashFolder: async (id) => { calls.push(['bin', id]); return {}; },
    makeFolder: async ({ name }) => ({ fileId: `drv_${name}`, webViewLink: null }),
    stat: async (id) => files[id],
    syncMetadata: async () => true,
    verifyAsset: async (asset) => { await pause(15); return { availability: asset.availability }; },
    verifyAssets: async () => { await pause(15); },
  },
});
const user = { sub: 'u1', name: 'Tester', role: 'Admin', email: 'tester@example.test' };
const pass = (req, _res, next) => { req.user = user; next(); };
mock.module('../src/middleware/auth.js', {
  namedExports: { ...realAuth, authenticate: pass, optionalAuthenticate: (_q, _s, next) => next(), requireStepUp: () => pass },
});

const { db } = await import('../src/db.js');
const { foldersRouter } = await import('../src/routes/folders.js');
const { sharesRouter, publicShareRouter } = await import('../src/routes/shares.js');
const { adminRouter } = await import('../src/routes/admin.js');

let server;
let base;
const now = new Date().toISOString();
const asset = (id, folderId, extra = {}) => ({
  assetId: id, displayName: `${id}.wav`, originalName: `${id}.wav`, description: '', type: 'Master Audio', family: 'Audio', folderId,
  drive: { fileId: `d_${id}`, name: `${id}.wav`, sizeBytes: 10, mimeType: 'audio/wav' }, availability: { status: 'AVAILABLE' },
  mimeType: 'audio/wav', tags: [], versionGroupId: id, version: 'V1', createdAt: now, updatedAt: now, deletedAt: null, ...extra,
});
const folder = (id, extra = {}) => ({
  _id: id, name: id, description: '', tags: [], parentId: null, driveFolderId: `drv_${id}`, createdBy: 'u1', createdAt: now, updatedAt: now, deletedAt: null, ...extra,
});
const send = async (path, method = 'GET', body) => {
  const res = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, body: await res.json() };
};

before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/folders', foldersRouter);
  app.use('/shares', sharesRouter);
  app.use('/s', publicShareRouter);
  app.use('/admin', adminRouter);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); server.closeAllConnections(); });
beforeEach(() => {
  stuck = new Set(); absent = new Set(); calls = []; files = {};
  db.unfiled = [asset('a', 'f1'), asset('b', 'f1'), asset('c', 'f1')];
  db.folders = [folder('f1')];
  db.shares = [];
  db.songs = [];
  db.customTypes = [];
});

describe('deleting a folder', () => {
  test('never bins one with a file still in it', async () => {
    stuck.add('d_b');
    const res = await send('/folders/f1', 'DELETE');
    assert.equal(res.status, 502, JSON.stringify(res.body));
    assert.ok(!calls.some(([what]) => what === 'bin'), 'the file would have gone into the bin with it');
    assert.equal(db.folders[0].deletedAt, null);
    assert.deepEqual(db.unfiled.map((a) => a.folderId), [null, 'f1', null], 'each file is listed where it is in Drive');
    stuck.clear();
    assert.equal((await send('/folders/f1', 'DELETE')).status, 200);
    assert.deepEqual(db.unfiled.map((a) => a.folderId), [null, null, null]);
  });

  test('is not held up by a file that is no longer in Drive', async () => {
    absent.add('d_b');
    assert.equal((await send('/folders/f1', 'DELETE')).status, 200);
    assert.ok(db.folders[0].deletedAt);
  });

  test('is refused while there are folders inside it, whatever is asked', async () => {
    db.folders.push(folder('f2', { parentId: 'f1' }));
    assert.equal((await send('/folders/f1', 'DELETE', { cascade: true })).status, 409);
    assert.deepEqual(calls, []);
  });
});

test('the name of a folder binned in Drive can be used again', async () => {
  db.folders = [folder('Old', { driveState: 'TRASHED' })];
  assert.equal((await send('/folders', 'POST', { name: 'Old' })).status, 201);
  assert.equal((await send('/folders', 'POST', { name: 'old' })).status, 409, 'one that is there still counts');
});

describe('a link with a download limit', () => {
  test('gives out that many files, however many people ask at once', async () => {
    const share = (await send('/shares', 'POST', { folderId: 'f1', maxDownloads: 4 })).body;
    const all = await Promise.all(Array.from({ length: 5 }, () => send(`/s/${share.token}/download-all`, 'POST', {})));
    assert.equal(all.reduce((n, r) => n + (r.body.files?.length ?? 0), 0), 4, all.map((r) => r.status).join());
    assert.equal(db.shares[0].downloadCount, 4);
  });

  test('one at a time as well', async () => {
    const share = (await send('/shares', 'POST', { assetId: 'a', maxDownloads: 2 })).body;
    const all = await Promise.all(Array.from({ length: 5 }, () => send(`/s/${share.token}/download`, 'POST', {})));
    assert.deepEqual(all.map((r) => r.status).sort(), [200, 200, 429, 429, 429]);
  });
});

test('a file in the Drive bin is neither shared nor shown', async () => {
  db.unfiled[0].availability = { status: 'TRASHED' };
  assert.equal((await send('/shares', 'POST', { assetId: 'a' })).status, 409);
  const share = (await send('/shares', 'POST', { assetId: 'b' })).body;
  db.unfiled[1].availability = { status: 'TRASHED' };
  const res = await send(`/s/${share.token}`);
  assert.equal(res.status, 409);
  assert.equal(res.body.previewUrl, undefined);
});

describe('adopting a file found in Drive', () => {
  const find = (fileId, extra = {}) => {
    files[fileId] = { fileId, name: `${fileId}.mp4`, mimeType: 'video/mp4', parentId: null, ...extra };
    db.reconciliationRuns = [{ _id: 'run', startedAt: now, status: 'COMPLETE', findings: [{ _id: `x_${fileId}`, fileId, displayName: fileId, kind: 'ORPHAN' }] }];
    return (body = {}) => send(`/admin/storage/findings/x_${fileId}/resolve`, 'POST', { action: 'adopt', ...body });
  };
  const rowsFor = (fileId) => db.unfiled.filter((a) => a.drive.fileId === fileId);

  test('twice is once', async () => {
    const adopt = find('new1');
    for (const r of await Promise.all([adopt(), adopt()])) assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(rowsFor('new1').length, 1);
  });

  test('a copy made in Drive gets an id of its own', async () => {
    assert.equal((await find('copy1', { appProperties: { assetId: 'a' } })()).status, 200);
    assert.notEqual(rowsFor('copy1')[0].assetId, 'a');
  });

  test('under a kind somebody added is filed with that kind’s family', async () => {
    db.customTypes = [{ _id: 't1', type: 'Drone Rushes', family: 'Video', deletedAt: null }];
    assert.equal((await find('new2')({ assetType: 'Drone Rushes' })).status, 200);
    assert.equal(rowsFor('new2')[0].family, 'Video');
  });
});

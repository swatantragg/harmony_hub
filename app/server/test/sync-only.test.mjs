// The app as it stands from 6.1: files are added in Google Drive and synced in;
// nothing is uploaded through the app. Over HTTP against the real server, like
// the rest of test/: the upload endpoints are gone, the review list collects
// everything Drive added or changed, folders removed in Drive leave the lists,
// and the features that never depended on uploading — sharing, editing,
// search — still work on what the sync brought in.
//
// Everything is seeded into the scratch database, the way the sync would have
// written it. The harness server cannot reach Drive.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { client, start, stop } from './harness.mjs';

let admin;
let member;

const now = new Date().toISOString();
const earlier = new Date(Date.now() - 3_600_000).toISOString();

const folder = (id, name, extra = {}) => ({
  _id: id, name, description: '', tags: [], parentId: null, driveFolderId: `drive-${id}`,
  driveWebViewLink: null, driveState: null, songId: null, artistId: null, createdBy: 'system',
  createdAt: earlier, updatedAt: earlier, deletedAt: null, ...extra,
});

const asset = (id, name, extra = {}) => ({
  assetId: id, displayName: name, originalName: name, description: '',
  type: 'Master Audio', family: 'Audio', format: '', folderId: null,
  drive: {
    fileId: `drive-${id}`, name, parentId: null, driveId: null, path: name, revisionId: null,
    sizeBytes: 2048, md5: `md5-${id}`, sha256: null, sha1: null, mimeType: 'audio/mpeg',
    webViewLink: null, thumbnailLink: null, trashed: false, googleNative: false,
    createdAt: earlier, modifiedAt: earlier, uploadedAt: earlier, durationSec: null, dimensions: null,
  },
  availability: { status: 'AVAILABLE', lastCheckedAt: now, lastVerifiedAt: now, checkMethod: 'DRIVE_SYNC', detail: null },
  lastHead: null, versionGroupId: `vg_${id}`, version: 'V1', isCurrent: true, supersedes: null,
  mimeType: 'audio/mpeg', durationSec: null, dimensions: null, tags: ['Promo'],
  uploadedBy: 'system', createdAt: earlier, updatedAt: earlier, renamedAt: null, deletedAt: null,
  ...extra,
});

const NEW = { origin: 'DRIVE', reviewedAt: null, reviewedBy: null };
const moved = (from, to) => ({ driveChanges: [{ kind: 'MOVED', from, to, at: now }] });

before(async () => {
  await start({
    seed: {
      folders: [
        folder('folder_albums', 'Albums', { tags: ['Album'] }),
        folder('folder_renamed', 'Reels 2026', {
          tags: ['Reel'], driveChanges: [{ kind: 'RENAMED', from: 'Reels', to: 'Reels 2026', at: now }],
        }),
        folder('folder_binned', 'Old Promos', { ...NEW, driveState: 'TRASHED' }),
        folder('folder_moved_out', 'Partner Drop', { driveState: 'OUTSIDE' }),
        folder('folder_child_of_gone', 'Inside the binned one', { parentId: 'folder_binned', driveState: 'TRASHED' }),
      ],
      unfiled: [
        asset('a_new', 'fresh-from-drive.wav', { ...NEW, tags: ['Imported'], folderId: 'folder_albums' }),
        asset('a_moved', 'raag-master.wav', { folderId: 'folder_albums', ...moved('Reels', 'Albums') }),
        asset('a_settled', 'settled.wav', { folderId: 'folder_albums' }),
        asset('a_binned', 'binned.wav', {
          ...NEW, availability: { status: 'TRASHED', lastCheckedAt: now, lastVerifiedAt: now, checkMethod: 'DRIVE_SYNC', detail: null },
        }),
      ],
    },
  });
  admin = client();
  assert.equal((await admin.signIn()).status, 200);

  // An ordinary member: the review list is for everybody who tags things.
  const made = await admin.send('/api/admin/users', {
    method: 'POST',
    body: { name: 'Review Person', email: 'reviewer@example.test', role: 'User', password: 'Amber-Quiet-Orchard-Tide-4471!' },
  });
  assert.ok([200, 201].includes(made.status), `member created (${made.status} ${JSON.stringify(made.body)})`);

  // Signed in once the account exists. New accounts must choose their own
  // password first, as in authz.test.mjs.
  member = client();
  const first = await member.signIn({ email: 'reviewer@example.test', password: 'Amber-Quiet-Orchard-Tide-4471!' });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  if (first.body.user?.mustChangePassword) {
    const set = await member.send('/api/auth/password', {
      method: 'POST',
      body: { currentPassword: 'Amber-Quiet-Orchard-Tide-4471!', newPassword: 'Second-Quiet-Lantern-Verse-8815!' },
    });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    member.token = set.body.accessToken;
  }
});

after(async () => { await stop(); });

describe('nothing is uploaded through the app any more', () => {
  test('the upload endpoints are gone', async () => {
    for (const path of ['/api/uploads/initiate', '/api/uploads/complete', '/api/uploads/resume', '/api/uploads/abort']) {
      const res = await admin.send(path, { method: 'POST', body: { filename: 'x.wav', sizeBytes: 10 } });
      assert.equal(res.status, 404, `${path} should no longer exist`);
    }
  });

  test('replacing a file’s contents from the app is gone too', async () => {
    const res = await admin.send('/api/assets/a_settled/replace', { method: 'POST', body: { sizeBytes: 10 } });
    assert.equal(res.status, 404);
    const done = await admin.send('/api/assets/a_settled/replace/complete', { method: 'POST' });
    assert.equal(done.status, 404);
  });

  test('the home screen offers Google Drive and the review list, not an upload button', async () => {
    const res = await admin.send('/api/dashboard');
    assert.equal(res.status, 200);
    assert.equal('canUpload' in res.body, false);
    assert.equal(res.body.canReview, true);
    assert.equal(res.body.driveUrl, null, 'no Drive in the harness, so no link to it');
    const { fromDrive } = res.body.counts;
    assert.equal(fromDrive.files, 2);
    assert.equal(fromDrive.newFiles, 1);
    assert.equal(fromDrive.changedFiles, 1);
    assert.equal(fromDrive.folders, 1, 'a folder in the Drive bin is not counted');
  });
});

describe('the review list', () => {
  test('collects what is new and what changed in Drive, newest first', async () => {
    const res = await admin.send('/api/review');
    assert.equal(res.status, 200);
    assert.deepEqual(
      { ...res.body.counts },
      { newFiles: 1, changedFiles: 1, newFolders: 0, changedFolders: 1, files: 2, folders: 1, total: 3 },
    );
    const files = Object.fromEntries(res.body.files.data.map((a) => [a.assetId, a]));
    assert.equal(files.a_new.reviewReason, 'NEW');
    assert.equal(files.a_moved.reviewReason, 'CHANGED');
    assert.deepEqual(files.a_moved.driveChanges.map((c) => [c.kind, c.from, c.to]), [['MOVED', 'Reels', 'Albums']]);
    assert.ok(!files.a_settled, 'a file nobody needs to look at is not listed');
    assert.ok(!files.a_binned, 'nor one sitting in the Drive bin — it waits until it is back');
    assert.deepEqual(res.body.folders.data.map((f) => [f._id, f.reviewReason]), [['folder_renamed', 'CHANGED']]);
    assert.equal(res.body.files.data[0].assetId, 'a_moved', 'the change made a moment ago comes first');
  });

  test('narrows to new or changed, and searches', async () => {
    const changed = await admin.send('/api/review?reason=changed');
    assert.deepEqual(changed.body.files.data.map((a) => a.assetId), ['a_moved']);
    const fresh = await admin.send('/api/review?reason=new');
    assert.deepEqual(fresh.body.files.data.map((a) => a.assetId), ['a_new']);
    assert.deepEqual(fresh.body.folders.data, []);
    const found = await admin.send('/api/review?q=raag');
    assert.deepEqual(found.body.files.data.map((a) => a.assetId), ['a_moved']);
  });

  test('pages through files', async () => {
    const first = await admin.send('/api/review?limit=1&page=1');
    const second = await admin.send('/api/review?limit=1&page=2');
    assert.equal(first.body.files.total, 2);
    assert.equal(first.body.files.data.length, 1);
    assert.notEqual(first.body.files.data[0].assetId, second.body.files.data[0].assetId);
  });

  test('the sidebar count is the same number', async () => {
    const res = await member.send('/api/review/count');
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 3);
  });

  test('a file’s own page says what changed', async () => {
    const res = await admin.send('/api/assets/a_moved');
    assert.equal(res.body.awaitingReview, true);
    assert.equal(res.body.reviewReason, 'CHANGED');
    assert.equal(res.body.driveChanges[0].kind, 'MOVED');
  });

  test('search’s “needs review” includes changed files as well as new ones', async () => {
    const res = await admin.send('/api/search?review=pending&limit=50');
    assert.deepEqual(res.body.data.map((a) => a.assetId).sort(), ['a_moved', 'a_new']);
  });

  test('saving a changed file’s tags clears the change', async () => {
    const res = await member.send('/api/assets/a_moved', { method: 'PATCH', body: { tags: ['Master', 'Album'] } });
    assert.equal(res.status, 200);
    assert.equal(res.body.awaitingReview, false);
    assert.deepEqual(res.body.driveChanges, []);
    assert.equal(res.body.reviewReason, null);
  });

  test('marking things right as they are clears files and folders in one go', async () => {
    const res = await member.send('/api/review/done', {
      method: 'POST', body: { assetIds: ['a_new', 'a_settled'], folderIds: ['folder_renamed'] },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.reviewed, { files: 1, folders: 1 }, 'only what was waiting counts');
    assert.equal(res.body.counts.total, 0);
    assert.equal((await admin.send('/api/review/count')).body.total, 0);
  });

  test('an empty request is refused', async () => {
    const res = await member.send('/api/review/done', { method: 'POST', body: {} });
    assert.equal(res.status, 422);
  });

  test('needs signing in', async () => {
    const res = await client().send('/api/review');
    assert.equal(res.status, 401);
  });
});

describe('folders removed in Google Drive', () => {
  test('are off the folder lists and the pickers', async () => {
    const listing = (await admin.send('/api/folders')).body.data.map((f) => f._id);
    assert.ok(listing.includes('folder_albums'));
    for (const gone of ['folder_binned', 'folder_moved_out', 'folder_child_of_gone']) {
      assert.ok(!listing.includes(gone), `${gone} is not listed`);
    }
    const options = (await admin.send('/api/folders/lookup/options')).body.map((f) => f._id);
    assert.ok(!options.includes('folder_binned'));
    const tree = (await admin.send('/api/folders/lookup/tree')).body.root.children.map((f) => f._id);
    assert.ok(!tree.includes('folder_moved_out'));
  });

  test('can still be opened by link, and say why they are gone', async () => {
    const res = await admin.send('/api/folders/folder_binned');
    assert.equal(res.status, 200);
    assert.equal(res.body.goneFromDrive, true);
    assert.equal(res.body.driveState, 'TRASHED');
  });

  test('are not counted on the home screen', async () => {
    const res = await admin.send('/api/dashboard');
    assert.equal(res.body.counts.folders, 2);
  });
});

describe('pressing sync', () => {
  test('starts a run and answers at once with its id', async () => {
    const res = await member.send('/api/admin/storage/sync', { method: 'POST', body: { wait: false } });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    assert.ok(res.body.runId, 'the run has an id to follow');

    // No Drive in the harness: the run ends straight away, and says why.
    let state;
    for (let i = 0; i < 20; i += 1) {
      state = (await member.send('/api/admin/storage/sync')).body;
      if (state.lastFinishedRunId === res.body.runId) break;
      await new Promise((r) => { setTimeout(r, 100); });
    }
    assert.equal(state.lastFinishedRunId, res.body.runId);
    assert.match(state.lastError, /not reachable/);
    assert.equal(state.progress, null);
  });

  test('the history keeps a run somebody asked for, even one that failed', async () => {
    const res = await member.send('/api/admin/storage/sync/history');
    assert.equal(res.status, 200);
    const run = res.body.data[0];
    assert.ok(run, 'the run is listed');
    assert.equal(run.trigger, 'manual');
    assert.match(run.error, /not reachable/);
    assert.equal(run.userName, 'Review Person', 'and says who asked');

    const one = await member.send(`/api/admin/storage/sync/history/${run._id}`);
    assert.equal(one.status, 200);
    assert.equal(one.body.runId, run.runId);
    assert.equal((await member.send('/api/admin/storage/sync/history/nope')).status, 404);
  });

  test('waiting for the result still works, and never hangs', async () => {
    const res = await admin.send('/api/admin/storage/sync', { method: 'POST', body: {} });
    assert.equal(res.status, 200);
    assert.equal(res.body.mode, 'skipped');
  });
});

describe('sharing still works on what the sync brought in', () => {
  test('a file can be shared and the link opened without signing in', async () => {
    const made = await member.send('/api/shares', {
      method: 'POST', body: { assetId: 'a_settled', expiresIn: '7d', canDownload: true },
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const token = made.body.token ?? String(made.body.url ?? '').split('/').pop();
    assert.ok(token);

    const opened = await client().send(`/api/s/${token}`);
    assert.equal(opened.status, 200, JSON.stringify(opened.body));
    assert.equal(opened.body.share.target, 'ASSET');
  });

  test('a folder can be shared', async () => {
    const made = await admin.send('/api/shares', {
      method: 'POST', body: { target: 'FOLDER', folderId: 'folder_albums', expiresIn: '7d' },
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const listed = await admin.send('/api/shares');
    assert.ok(listed.body.data.length >= 2);
  });
});

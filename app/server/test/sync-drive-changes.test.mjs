// The Drive mirror against a fake Drive that keeps a real changes feed.
//
// sync.test.mjs drives the mirror with full walks. What was reported broken in
// 6.0 was the *incremental* path — the one that runs every two minutes —
// after people reorganised the library in Drive: folders moved into new
// folders, folders brought in from elsewhere with their files, things trashed,
// restored and deleted. The feed reports a change per item touched, in the order
// each was last touched, and nothing about an item's contents when only its
// parent moved. This fake keeps exactly those rules, so the mirror is tested
// against what Drive actually tells it.
import { test, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET ??= 'sync-test-only-key-material-long-enough';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/sync-test-never-connected';

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const ROOT = 'root-mydrive';
const ELSEWHERE = 'shared-drive-elsewhere';

// ── The fake Drive ──────────────────────────────────────────────────────────

const drive = new Map();
const feed = [];
const clone = (v) => JSON.parse(JSON.stringify(v));

const touch = (id, removed = false) => feed.push({ id, removed });
const put = (item) => { drive.set(item.id, item); touch(item.id); };
const folder = (id, name, parent) => put({ id, name, mimeType: FOLDER_MIME, parents: [parent], trashed: false, webViewLink: `https://drive/${id}` });
const file = (id, name, parent, extra = {}) => put({
  id, name, mimeType: 'audio/mpeg', parents: [parent], size: '100', md5Checksum: `md5-${id}`, trashed: false, ...extra,
});
const below = (id) => {
  const out = [];
  const queue = [id];
  while (queue.length) {
    const parent = queue.shift();
    for (const item of drive.values()) {
      if (item.parents?.[0] === parent) { out.push(item.id); queue.push(item.id); }
    }
  }
  return out;
};
const move = (id, parent) => { drive.get(id).parents = [parent]; touch(id); };
const rename = (id, name) => { drive.get(id).name = name; touch(id); };
const setTrashed = (id, trashed) => {
  // Drive reports a change for everything inside a folder that goes in or out
  // of the bin: each of them changes its own `trashed`.
  for (const each of [id, ...below(id)]) { drive.get(each).trashed = trashed; touch(each); }
};
const destroy = (id) => {
  for (const each of [id, ...below(id)]) { drive.delete(each); touch(each, true); }
};

function listChanges({ pageToken }) {
  const latest = new Map();
  for (let i = Number(pageToken); i < feed.length; i += 1) {
    latest.delete(feed[i].id);
    latest.set(feed[i].id, feed[i]);
  }
  const changes = [...latest.values()].map((e) => (e.removed || !drive.has(e.id)
    ? { fileId: e.id, removed: true }
    : { fileId: e.id, removed: false, file: clone(drive.get(e.id)) }));
  calls.changes.push(pageToken);
  return { changes, startPageToken: String(feed.length), pages: 1 };
}

function inventory({ roots = null } = {}) {
  calls.inventory.push(roots);
  const files = [];
  const folders = [];
  for (const start of roots ?? [ROOT]) {
    for (const id of below(start)) {
      const item = clone(drive.get(id));
      (item.mimeType === FOLDER_MIME ? folders : files).push(item);
    }
  }
  return { files, folders, pages: 1 };
}

const calls = { changes: [], inventory: [], notices: [] };

// ── The modules around the mirror ───────────────────────────────────────────

const db = { songs: [], unfiled: [], folders: [], activityLog: [], notifications: [] };
const meta = {};
let flushFails = false;

mock.module('../src/db.js', {
  namedExports: {
    db,
    persist: () => {},
    flushNow: async () => { if (flushFails) throw new Error('mongo is down'); return { written: 1 }; },
    readMeta: async () => ({ ...meta }),
    writeMeta: async (patch) => { Object.assign(meta, patch); },
    allAssets: () => [],
  },
});

mock.module('../src/storage/drive.js', {
  namedExports: {
    FOLDER_MIME,
    LISTING_FIELDS: 'id,name',
    isNotFound: (e) => e?.status === 404,
    listChanges: async (args) => listChanges(args),
    startPageToken: async () => String(feed.length),
    mapLimit: async (items, _n, fn) => Promise.all(items.map(fn)),
  },
});

mock.module('../src/services/storage.js', {
  namedExports: {
    driveReady: () => true,
    inventory: async (args) => inventory(args),
    statRaw: async (id) => {
      if (!drive.has(id)) throw Object.assign(new Error('notFound'), { status: 404 });
      return clone(drive.get(id));
    },
    isBlockedType: () => false,
    isBlockedExtension: () => false,
    verifyAsset: async (asset) => {
      const live = drive.get(asset.drive.fileId);
      asset.availability = { status: !live ? 'MISSING' : live.trashed ? 'TRASHED' : 'AVAILABLE', lastCheckedAt: new Date().toISOString() };
      asset.lastHead = live ? { parentId: live.parents?.[0] ?? null } : null;
    },
    binding: (f, { path = null } = {}) => ({
      fileId: f.id, name: f.name, parentId: f.parents?.[0] ?? null, path,
      sizeBytes: f.size == null ? 0 : Number(f.size),
      md5: f.md5Checksum ?? null, sha256: null, mimeType: f.mimeType,
      webViewLink: null, trashed: Boolean(f.trashed), googleNative: false,
      createdAt: null, modifiedAt: null, durationSec: null, dimensions: null, appProperties: {},
    }),
  },
});

mock.module('../src/services/audit.js', {
  namedExports: { record: () => ({}), notify: (n) => { calls.notices.push(n); db.notifications.unshift({ ...n, createdAt: new Date().toISOString() }); return n; } },
});

mock.module('../src/services/vocabulary.js', {
  namedExports: {
    allTypes: () => [{ type: 'Master Audio', family: 'Audio' }, { type: 'Credits / Metadata Sheet', family: 'Document' }],
    resolveFamily: () => 'Audio',
  },
});

let syncDrive;
let markReviewed;
let reviewReason;
let syncState;
let setHistoryRecorder;
const history = [];

before(async () => {
  const cfg = await import('../src/config.js');
  cfg.ROOTS.assets = ROOT;
  cfg.ROOTS.quarantine = null;
  ({ syncDrive, syncState, setHistoryRecorder } = await import('../src/services/sync.js'));
  setHistoryRecorder((run) => { history.push(run); });
  ({ markReviewed, reviewReason } = await import('../src/services/review.js'));
});

beforeEach(() => {
  db.notifications.length = 0;
  calls.notices.length = 0;
});

const rowFor = (driveId) => db.folders.find((f) => f.driveFolderId === driveId && !f.deletedAt);
const assetFor = (fileId) => db.unfiled.find((a) => a.drive.fileId === fileId);
const incremental = () => syncDrive({ trigger: 'test', mode: 'incremental' });
const full = () => syncDrive({ trigger: 'test', mode: 'full' });
// Everything adopted so far has been looked at and tagged by somebody.
const reviewAll = () => {
  for (const row of [...db.folders, ...db.unfiled]) markReviewed(row, 'tester');
};

// ── The library people already had ──────────────────────────────────────────

test('the first walk adopts the library as it stands', async () => {
  folder('d-albums', 'Albums', ROOT);
  folder('d-raag', 'Raag', 'd-albums');
  folder('d-reels', 'Reels', ROOT);
  file('f-master', 'raag-master.wav', 'd-raag');
  file('f-reel', 'teaser.mp4', 'd-reels', { mimeType: 'video/mp4' });
  file('f-loose', 'credits.pdf', ROOT, { mimeType: 'application/pdf' });
  // Somebody else's Drive: never part of the library.
  folder(ELSEWHERE, 'Partner uploads', 'not-my-drive');

  const out = await full();
  assert.equal(out.mode, 'full');
  assert.equal(out.counts.foldersAdopted, 3);
  assert.equal(out.counts.filesAdopted, 3);
  assert.equal(rowFor('d-raag').parentId, rowFor('d-albums')._id);
  assert.equal(assetFor('f-master').folderId, rowFor('d-raag')._id);
  assert.equal(out.review.files, 3, 'everything new waits for a person');
  assert.equal(meta.driveChangeToken, String(feed.length), 'the feed resumes from after the walk');
  reviewAll();
});

test('an incremental pass with nothing in the feed changes nothing', async () => {
  const out = await incremental();
  assert.equal(out.mode, 'incremental');
  assert.equal(out.changed, 0);
});

// ── Reorganising in Drive ───────────────────────────────────────────────────

test('a folder moved into a brand-new folder lands there, whatever order the feed lists them in', async () => {
  folder('d-2026', '2026', ROOT);
  move('d-raag', 'd-2026');
  // Renamed afterwards, so the feed lists the new folder *after* the move.
  rename('d-2026', 'Releases 2026');

  const out = await incremental();
  const releases = rowFor('d-2026');
  assert.ok(releases, 'the new folder is adopted');
  assert.equal(releases.name, 'Releases 2026');
  assert.equal(rowFor('d-raag').parentId, releases._id, 'the moved folder follows into it on this pass, not the nightly one');
  assert.equal(out.counts.foldersRefiled, 1);
  assert.equal(assetFor('f-master').folderId, rowFor('d-raag')._id, 'its files stay with it');
});

test('a folder somebody had tagged, then moved in Drive, asks for a second look', async () => {
  const raag = rowFor('d-raag');
  assert.equal(raag.driveChanges.length, 1);
  assert.deepEqual(
    { kind: raag.driveChanges[0].kind, from: raag.driveChanges[0].from, to: raag.driveChanges[0].to },
    { kind: 'MOVED', from: 'Albums', to: 'Releases 2026' },
  );
  assert.equal(rowFor('d-2026').origin, 'DRIVE', 'the new folder is New, not Changed');
  assert.equal(rowFor('d-2026').driveChanges, undefined);
});

test('everybody is told there is something to look at — once', async () => {
  file('f-new-1', 'new-1.wav', 'd-reels');
  await incremental();
  assert.equal(calls.notices.length, 1);
  assert.equal(calls.notices[0].audience, 'all');
  assert.equal(calls.notices[0].link, '/review');

  file('f-new-2', 'new-2.wav', 'd-reels');
  await incremental();
  assert.equal(calls.notices.length, 1, 'a second pass minutes later does not send another');
  reviewAll();
});

test('files moved and renamed in Drive are followed and flagged', async () => {
  move('f-reel', 'd-2026');
  rename('f-reel', 'teaser-final.mp4');

  const out = await incremental();
  const reel = assetFor('f-reel');
  assert.equal(reel.folderId, rowFor('d-2026')._id);
  assert.equal(reel.displayName, 'teaser-final.mp4');
  assert.equal(out.counts.refiled, 1);
  assert.equal(out.counts.renamed, 1);
  assert.deepEqual(reel.driveChanges.map((c) => c.kind).sort(), ['MOVED', 'RENAMED']);
  assert.equal(out.review.changedFiles, 2, 'two changes, both on one file, counted per change');
});

test('a change undone in Drive stops asking for a look', async () => {
  rename('f-reel', 'teaser.mp4');
  await incremental();
  assert.deepEqual(assetFor('f-reel').driveChanges.map((c) => c.kind), ['MOVED']);
  markReviewed(assetFor('f-reel'), 'tester');
  assert.deepEqual(assetFor('f-reel').driveChanges, []);
});

test('a folder brought into the library from elsewhere arrives with everything inside it', async () => {
  folder('d-collab', 'Collab Session', ELSEWHERE);
  folder('d-collab-stems', 'Stems', 'd-collab');
  file('f-collab-mix', 'mix.wav', 'd-collab');
  file('f-collab-vox', 'vox.wav', 'd-collab-stems');
  // Outside the library: the feed reports them, and the mirror must ignore them.
  let out = await incremental();
  assert.equal(out.counts.foldersAdopted + out.counts.filesAdopted, 0, 'nothing outside the library is adopted');

  // One change — for the folder. Its contents did not change, so the feed is
  // silent about them; they used to wait for the nightly walk.
  move('d-collab', ROOT);
  out = await incremental();
  assert.equal(out.counts.foldersAdopted, 2);
  assert.equal(out.counts.filesAdopted, 2);
  assert.equal(assetFor('f-collab-vox').folderId, rowFor('d-collab-stems')._id);
  assert.equal(rowFor('d-collab-stems').parentId, rowFor('d-collab')._id);
  assert.ok(calls.inventory.some((roots) => roots?.includes('d-collab')), 'only the arriving folder was listed');
  reviewAll();
});

test('a folder moved out of the library leaves the lists, and comes back with its files', async () => {
  move('d-collab', ELSEWHERE);
  let out = await incremental();
  assert.equal(rowFor('d-collab').driveState, 'OUTSIDE');
  // The feed said nothing about what is inside; the catalogue knows.
  assert.equal(rowFor('d-collab-stems').driveState, 'OUTSIDE', 'its subfolder goes with it');
  assert.equal(assetFor('f-collab-vox').availability.status, 'MISSING', 'and so do its files');
  assert.match(assetFor('f-collab-vox').availability.detail, /out of the library/);
  assert.equal(out.counts.foldersRemoved, 2);

  move('d-collab', ROOT);
  out = await incremental();
  assert.equal(rowFor('d-collab').driveState, null);
  assert.equal(rowFor('d-collab-stems').driveState, null);
  assert.equal(out.counts.foldersRestored, 2);
  assert.equal(assetFor('f-collab-mix').availability.status, 'AVAILABLE');
  assert.equal(assetFor('f-collab-vox').availability.status, 'AVAILABLE');
  assert.equal(assetFor('f-collab-vox').folderId, rowFor('d-collab-stems')._id, 'back where it was, tags and all');
});

test('a file moved out of the library is marked, not lost, and comes back when moved in again', async () => {
  move('f-loose', ELSEWHERE);
  let out = await incremental();
  const credits = assetFor('f-loose');
  assert.equal(out.counts.movedOut, 1);
  assert.equal(credits.availability.status, 'MISSING');
  assert.match(credits.availability.detail, /out of the library/);

  move('f-loose', 'd-reels');
  out = await incremental();
  assert.equal(credits.availability.status, 'AVAILABLE');
  assert.equal(credits.folderId, rowFor('d-reels')._id);
  assert.equal(out.counts.restored, 1);
  reviewAll();
});

// ── The bin, and deleting for good ──────────────────────────────────────────

test('a folder put in the Drive bin leaves the lists, its files are flagged, and both come back', async () => {
  setTrashed('d-collab', true);
  let out = await incremental();
  assert.equal(rowFor('d-collab').driveState, 'TRASHED');
  assert.equal(assetFor('f-collab-vox').availability.status, 'TRASHED');
  assert.ok(out.counts.foldersTrashed >= 1);

  setTrashed('d-collab', false);
  out = await incremental();
  assert.equal(rowFor('d-collab').driveState, null);
  assert.equal(assetFor('f-collab-vox').availability.status, 'AVAILABLE');
});

test('a folder deleted for good in Drive is marked missing, with its files', async () => {
  destroy('d-collab');
  const out = await incremental();
  assert.equal(rowFor('d-collab').driveState, 'MISSING');
  assert.equal(assetFor('f-collab-mix').availability.status, 'MISSING');
  assert.ok(out.counts.foldersRemoved >= 1);
  assert.ok(db.unfiled.includes(assetFor('f-collab-mix')), 'nothing is deleted from the catalogue');
});

test('a full walk notices a folder the feed never mentioned going', async () => {
  // As if the token had expired across the deletion: the change is gone from
  // the feed, and only the walk can see the folder is not there.
  drive.delete('d-reels-sub');
  folder('d-reels-sub', 'Cutdowns', 'd-reels');
  await incremental();
  drive.delete('d-reels-sub');

  const out = await full();
  assert.equal(rowFor('d-reels-sub').driveState, 'MISSING');
  assert.ok(out.counts.foldersRemoved >= 1);
});

test('a file deleted here and restored from the Drive bin comes back', async () => {
  const master = assetFor('f-master');
  // What DELETE /api/assets/:id does: soft delete, and trash in Drive.
  master.deletedAt = new Date().toISOString();
  master.drive.trashed = true;
  setTrashed('f-master', true);
  await incremental();
  assert.ok(master.deletedAt, 'still deleted while it is in the bin');

  setTrashed('f-master', false);
  const out = await incremental();
  assert.equal(master.deletedAt, null);
  assert.equal(out.counts.undeleted, 1);
  assert.equal(master.driveChanges.at(-1).kind, 'RESTORED');
  reviewAll();
});

test('a folder deleted here and restored from the Drive bin comes back', async () => {
  const reels = rowFor('d-reels');
  reels.deletedAt = new Date().toISOString();
  reels.driveTrashedByApp = true;
  setTrashed('d-reels', true);
  await incremental();

  setTrashed('d-reels', false);
  const out = await incremental();
  assert.equal(reels.deletedAt, null);
  assert.equal(out.counts.foldersRestored, 1);
  assert.equal(out.counts.foldersAdopted, 0, 'the old row, with its tags, not a new one');
  reviewAll();
});

test('a folder deleted here whose Drive trash failed is never put back', async () => {
  folder('d-unwanted', 'Unwanted', ROOT);
  await incremental();
  const row = rowFor('d-unwanted');
  row.deletedAt = new Date().toISOString();
  row.driveTrashedByApp = false;
  rename('d-unwanted', 'Unwanted (still in Drive)');
  const out = await incremental();
  assert.equal(out.counts.foldersAdopted, 0);
  assert.equal(out.counts.foldersRestored, 0);
});

// ── Moves this pass cannot place yet ────────────────────────────────────────

test('a move into a folder the library cannot place is followed once it can', async () => {
  // A folder the library knows nothing about yet, holding nothing: moving a
  // file into it is a move the mirror cannot map on this pass.
  const unplaced = db.folders.find((f) => f.driveFolderId === 'd-unwanted');
  move('f-master', 'd-unwanted');
  await incremental();
  const master = assetFor('f-master');
  assert.equal(master.folderId, rowFor('d-raag')._id, 'left where it was');
  assert.equal(master.drive.parentId, 'd-raag', 'and the recorded parent kept, so the move is not forgotten');

  // Somebody puts the folder back in the app's lists.
  unplaced.deletedAt = null;
  const out = await full();
  assert.equal(master.folderId, unplaced._id, 'the next walk files it where Drive has it');
  assert.equal(out.counts.refiled, 1);
});

// ── What is never adopted ───────────────────────────────────────────────────

test('a shortcut is not adopted as a file', async () => {
  file('f-shortcut', 'link to partner master', ROOT, { mimeType: 'application/vnd.google-apps.shortcut' });
  const out = await incremental();
  assert.equal(out.counts.filesAdopted, 0);
  assert.equal(out.skipped.shortcuts, 1);
});

// ── Nothing is lost when the catalogue cannot be written ────────────────────

test('when the catalogue cannot be written, the feed is read again from the same place', async () => {
  const from = meta.driveChangeToken;
  file('f-late', 'late.wav', ROOT);
  flushFails = true;
  await incremental();
  assert.equal(meta.driveChangeToken, from, 'the token did not move past changes that were not saved');

  flushFails = false;
  db.unfiled.splice(db.unfiled.indexOf(assetFor('f-late')), 1); // as if the process had restarted
  const out = await incremental();
  assert.equal(calls.changes.at(-1), from, 'replayed from the same token');
  assert.equal(out.counts.filesAdopted, 1);
  assert.notEqual(meta.driveChangeToken, from);
});

// ── What the top bar's "Last synced" and its history are built from ─────────

test('every run is tracked by id, and its progress is cleared when it ends', async () => {
  file('f-tracked', 'tracked.wav', ROOT);
  const job = syncDrive({ trigger: 'manual', mode: 'incremental' });
  assert.ok(job.runId, 'a run has an id the moment it starts');
  assert.equal(syncState().currentRunId, job.runId);
  assert.equal(syncState().progress?.runId, job.runId, 'progress is reported while it runs');
  const out = await job;
  const state = syncState();
  assert.equal(state.lastFinishedRunId, job.runId);
  assert.equal(state.lastSummary.runId, job.runId);
  assert.equal(out.runId, job.runId);
  assert.equal(state.progress, null);
  assert.equal(state.currentRunId, null);
  assert.ok(state.lastSyncedAt, 'when it last synced is known');
});

test('the history names the files a run touched, and how', async () => {
  history.length = 0;
  rename('f-tracked', 'tracked-final.wav');
  move('f-tracked', 'd-reels');
  folder('d-history', 'Press Kit', ROOT);
  await syncDrive({ trigger: 'scheduled', mode: 'incremental' });
  assert.equal(history.length, 1);
  const [run] = history;
  const byKind = (kind) => run.items.filter((i) => i.kind === kind).map((i) => i.name);
  assert.deepEqual(byKind('RENAMED'), ['tracked-final.wav']);
  assert.deepEqual(byKind('MOVED'), ['tracked-final.wav']);
  assert.deepEqual(byKind('ADDED'), ['Press Kit']);
  const moved = run.items.find((i) => i.kind === 'MOVED');
  assert.deepEqual([moved.entity, moved.from, moved.to], ['file', 'Library', 'Reels']);
  assert.equal(run.itemsTotal, run.items.length);
  assert.equal(run.trigger, 'scheduled');
});

test('a quiet automatic run is not written down; one somebody asked for is', async () => {
  history.length = 0;
  await syncDrive({ trigger: 'scheduled', mode: 'incremental' });
  assert.equal(history.length, 0, 'nothing changed, nobody asked — no entry every two minutes');
  await syncDrive({ trigger: 'manual', mode: 'incremental', userId: 'u-1' });
  assert.equal(history.length, 1, '"I pressed sync and nothing happened" is worth a record');
  assert.equal(history[0].changed, 0);
  assert.equal(history[0].userId, 'u-1');
});

// ── Moves people made, against the catalogue tidying itself ─────────────────

test('a file nobody has reviewed yet, moved in Drive, says where it went', async () => {
  folder('d-from', 'From', ROOT);
  folder('d-to', 'To', ROOT);
  file('f-new', 'fresh.wav', 'd-from');
  await incremental();
  const fresh = assetFor('f-new');
  assert.equal(reviewReason(fresh), 'NEW');

  move('f-new', 'd-to');
  const out = await incremental();
  assert.equal(fresh.folderId, rowFor('d-to')._id);
  assert.equal(out.counts.refiled, 1);
  assert.equal(reviewReason(fresh), 'CHANGED', 'the badge says it moved, not just that it is new');
  assert.deepEqual(fresh.driveChanges.map((c) => [c.kind, c.from, c.to]), [['MOVED', 'From', 'To']]);
  reviewAll();
});

test('a folder and a file adopted from Drive get ids derived from Drive, so two servers write one row', async () => {
  const { createHash } = await import('node:crypto');
  folder('d-same', 'Same', ROOT);
  file('f-same', 'same.wav', 'd-same');
  file('f-carried', 'carried.wav', ROOT, { appProperties: { assetId: 'carried-1' } });
  file('f-carried-copy', 'carried copy.wav', ROOT, { appProperties: { assetId: 'carried-1' } });
  await incremental();
  const row = rowFor('d-same');
  assert.equal(row._id, `folder_${createHash('sha1').update('folder:d-same').digest('hex').slice(0, 12)}`);
  assert.match(assetFor('f-same').assetId, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const ids = [assetFor('f-carried').assetId, assetFor('f-carried-copy').assetId];
  assert.ok(ids.includes('carried-1'), 'an id an older version stamped on the file is kept');
  assert.notEqual(ids[0], ids[1], 'but a copy of that file made in Drive gets its own');
  reviewAll();
});

test('two rows for one Drive folder fold into one; what was filed under either ends up under the one kept', async () => {
  folder('d-twice', 'Twice', ROOT);
  folder('d-twice-in', 'Inside', 'd-twice');
  file('f-twice', 'twice.wav', 'd-twice');
  await incremental();
  reviewAll();
  const keep = rowFor('d-twice');
  keep.tags = ['Launch'];
  // What a second server wrote for the same Drive folder, under its own id.
  const later = new Date(Date.parse(keep.createdAt) + 60_000).toISOString();
  db.folders.push({ ...clone(keep), _id: 'folder_second_copy', tags: ['Imported', 'Promo'], reviewedAt: null, createdAt: later });
  rowFor('d-twice-in').parentId = 'folder_second_copy';
  assetFor('f-twice').folderId = 'folder_second_copy';
  db.shares = [{ _id: 'share-1', target: 'FOLDER', targetId: 'folder_second_copy' }];
  history.length = 0;

  const out = await incremental();
  assert.equal(out.counts.foldersMerged, 1);
  const copy = db.folders.find((f) => f._id === 'folder_second_copy');
  assert.ok(copy.deletedAt, 'the copy is off the lists');
  assert.equal(copy.mergedInto, keep._id);
  assert.deepEqual(keep.tags, ['Launch', 'Promo'], 'tags put on either copy are kept');
  assert.equal(rowFor('d-twice-in').parentId, keep._id);
  assert.equal(assetFor('f-twice').folderId, keep._id);
  assert.equal(db.shares[0].targetId, keep._id, 'a link shared from the copy still opens');
  assert.equal(out.review.changedFolders + out.review.changedFiles, 0, 'tidying is not a change anybody made');
  assert.ok(history.at(-1).items.some((i) => i.kind === 'MERGED' && i.entity === 'folder'));
  delete db.shares;

  const again = await full();
  assert.equal(again.counts.foldersMerged, 0, 'and it stays folded');
  assert.ok(copy.deletedAt, 'a full walk does not bring the copy back');
});

test('two rows for one Drive file fold into the one somebody tagged, and that one keeps following Drive', async () => {
  const keep = assetFor('f-twice');
  keep.tags = ['Hook'];
  db.unfiled.push({ ...clone(keep), assetId: 'asset-second-copy', tags: ['Imported'], reviewedAt: null });
  const out = await incremental();
  assert.equal(out.counts.filesMerged, 1);
  const copy = db.unfiled.find((a) => a.assetId === 'asset-second-copy');
  assert.ok(copy.deletedAt);
  assert.equal(copy.mergedInto, keep.assetId);
  assert.equal(keep.deletedAt, null);

  rename('f-twice', 'twice v2.wav');
  await incremental();
  assert.equal(keep.displayName, 'twice v2.wav');
  assert.equal(copy.displayName, 'twice.wav', 'the folded copy is left alone');
  reviewAll();
});

test('a folder row that never was a Drive folder leaves the lists; its files go back where Drive has them, quietly', async () => {
  file('f-legacy', 'legacy.wav', ROOT);
  await incremental();
  reviewAll();
  const now = new Date().toISOString();
  db.folders.push({
    _id: 'folder_app_only', name: 'Made in an old version', description: '', tags: ['Legacy'], parentId: null,
    driveFolderId: null, driveState: null, createdAt: now, updatedAt: now, deletedAt: null,
  });
  const legacy = assetFor('f-legacy');
  legacy.folderId = 'folder_app_only';

  let out = await incremental();
  assert.equal(db.folders.find((f) => f._id === 'folder_app_only').driveState, null, 'only a full walk can say what is not in Drive');

  out = await full();
  const row = db.folders.find((f) => f._id === 'folder_app_only');
  assert.equal(row.driveState, 'MISSING');
  assert.equal(row.notInDrive, true);
  assert.deepEqual(row.tags, ['Legacy'], 'kept, in case');
  assert.equal(out.counts.foldersNotInDrive, 1);
  assert.equal(legacy.folderId, null, 'back at the top, where Drive has it');
  assert.ok(out.counts.filesRelinked >= 1);
  assert.equal(legacy.driveChanges?.length ?? 0, 0, 'not a move anybody made, so nothing to review');
});

test('a folder row deleted here whose folder is still in Drive comes back on a full walk, tags and all', async () => {
  folder('d-revive', 'Still here', ROOT);
  file('f-revive', 'kept.wav', 'd-revive');
  await incremental();
  reviewAll();
  const row = rowFor('d-revive');
  row.tags = ['Keep me'];
  row.deletedAt = new Date().toISOString();
  row.driveTrashedByApp = false;

  let out = await incremental();
  assert.ok(row.deletedAt, 'an incremental pass cannot tell, and leaves it');
  out = await full();
  assert.equal(row.deletedAt, null);
  assert.deepEqual(row.tags, ['Keep me']);
  assert.ok(out.counts.foldersRevived >= 1);
  assert.equal(out.counts.foldersAdopted, 0, 'the old row, not a new one');
  assert.equal(assetFor('f-revive').folderId, row._id);
});

test('a file parked at the top because its folder could not be placed is filed quietly once it can', async () => {
  folder('d-held', 'Held', ROOT);
  await incremental();
  const held = rowFor('d-held');
  held.deletedAt = new Date().toISOString();
  held.driveTrashedByApp = false;
  rename('d-held', 'Held still');
  file('f-held', 'held.wav', 'd-held');
  await incremental();
  const parked = assetFor('f-held');
  assert.equal(parked.folderId, null);
  assert.equal(parked.parked, true);
  reviewAll();

  await full();
  assert.equal(held.deletedAt, null);
  assert.equal(parked.folderId, held._id);
  assert.equal(parked.parked, undefined);
  assert.equal(parked.driveChanges?.length ?? 0, 0, 'being parked was not a move');
  reviewAll();
});

test('past the probe budget, a folder and a file the walk did not find leave the lists anyway', async () => {
  const cfg = await import('../src/config.js');
  const was = cfg.DRIVE_SYNC.maxProbes;
  cfg.DRIVE_SYNC.maxProbes = 0;
  try {
    folder('d-vanish', 'Vanishing', ROOT);
    file('f-vanish', 'gone.wav', 'd-vanish');
    await incremental();
    // Gone without the feed saying so: only a walk can tell.
    drive.delete('d-vanish');
    drive.delete('f-vanish');
    const out = await full();
    assert.equal(db.folders.find((f) => f.driveFolderId === 'd-vanish').driveState, 'MISSING');
    assert.equal(assetFor('f-vanish').availability.status, 'MISSING');
    assert.ok(out.counts.foldersRemoved >= 1);
  } finally {
    cfg.DRIVE_SYNC.maxProbes = was;
  }
});

// ── V6.4.1: what a folder sets for its files ────────────────────────────────

test('a file added to a folder in Drive starts from that folder’s details and tags', async () => {
  folder('d-kit', 'Press kit', ROOT);
  folder('d-kit-old', 'Older', 'd-kit');
  await incremental();
  Object.assign(rowFor('d-kit'), { contentStage: 'Edited', shootDate: '2026-04-02', language: 'Hindi', tags: ['Viral'] });
  file('f-kit-1', 'kit-1.wav', 'd-kit');
  file('f-kit-2', 'kit-2.wav', 'd-kit-old');
  await incremental();
  const added = assetFor('f-kit-1');
  assert.deepEqual([added.contentStage, added.shootDate, added.language, added.tags], ['Edited', '2026-04-02', 'Hindi', ['Viral']]);
  assert.equal(reviewReason(added), 'NEW', 'it still waits for a person');
  assert.equal(assetFor('f-kit-2').contentStage, undefined, 'not sent down to subfolders');

  rowFor('d-kit').detailsReach = 'tree';
  file('f-kit-3', 'kit-3.wav', 'd-kit-old');
  await incremental();
  assert.equal(assetFor('f-kit-3').contentStage, 'Edited', 'sent down: the subfolder’s files get it too');
});

test('a file moved there in Drive takes them, and one only renamed keeps its own', async () => {
  file('f-kit-4', 'kit-4.wav', ROOT);
  await incremental();
  reviewAll();
  assetFor('f-kit-4').contentStage = 'Raw uploaded material';
  assetFor('f-kit-4').tags = ['Sad'];
  move('f-kit-4', 'd-kit');
  await incremental();
  assert.deepEqual([assetFor('f-kit-4').contentStage, assetFor('f-kit-4').tags], ['Edited', ['Sad', 'Viral']]);
  assert.equal(reviewReason(assetFor('f-kit-4')), 'CHANGED');

  assetFor('f-kit-4').contentStage = 'Final approved assets';
  rename('f-kit-4', 'kit-four.wav');
  await incremental();
  await full();
  assert.equal(assetFor('f-kit-4').contentStage, 'Final approved assets', 'changed by hand since: kept, pass after pass');
});

test('a folder moved in Drive under one that sends its details down brings its files along', async () => {
  folder('d-extra', 'Extra', ROOT);
  file('f-extra', 'extra.wav', 'd-extra');
  await incremental();
  assert.equal(assetFor('f-extra').contentStage, undefined);
  move('d-extra', 'd-kit');
  await incremental();
  assert.deepEqual([assetFor('f-extra').contentStage, assetFor('f-extra').tags], ['Edited', ['Viral']]);
});

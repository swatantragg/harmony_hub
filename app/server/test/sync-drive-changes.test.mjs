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
let syncState;
let setHistoryRecorder;
const history = [];

before(async () => {
  const cfg = await import('../src/config.js');
  cfg.ROOTS.assets = ROOT;
  cfg.ROOTS.quarantine = null;
  ({ syncDrive, syncState, setHistoryRecorder } = await import('../src/services/sync.js'));
  setHistoryRecorder((run) => { history.push(run); });
  ({ markReviewed } = await import('../src/services/review.js'));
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

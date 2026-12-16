import { createHash } from 'node:crypto';
import { db, persist, flushNow, writeMeta, readMeta } from '../db.js';
import * as storage from './storage.js';
import { DRIVE_SYNC, HEAD_CONCURRENCY, ROOTS } from '../config.js';
import { uuid } from '../util/crypto.js';
import { allTypes, resolveFamily } from './vocabulary.js';
import { familyFromMime, typeForFamily } from './file-kind.js';
import { giveDetails, giveToMovedFolder } from './folder-details.js';
import { isPlaceholderTag } from './placeholder-tags.js';
import { FOLDER_MIME, LISTING_FIELDS, isNotFound, listChanges, mapLimit, startPageToken } from '../storage/drive.js';
import { notify, record } from './audit.js';
import { setAvailability } from './availability.js';
import { arrivedFromDrive, noteDriveChange } from './review.js';
import { isTestLeftover } from './leftovers.js';

// ── Why this exists ─────────────────────────────────────────────────────────
// Google Drive is where files are put: nothing in the app uploads any more.
// People add, rename, move and delete files and folders in Drive — the website,
// the desktop client, a phone — and the library follows.
//
// Every screen in the app reads MongoDB, never Drive. That is deliberate — a
// Drive round trip per row would be unusable — but it means the catalogue is a
// mirror, and this module is what keeps it level: a single idempotent Drive →
// catalogue pass that adopts what is new and follows renames, moves, trashing,
// restores and deletions. It runs on a short timer, on demand from the UI, and
// lazily whenever a library screen is about to serve a stale answer.
//
// It never deletes a row. A file that vanished from Drive is marked MISSING and
// left for reconciliation to raise with an administrator — silently dropping
// rows would take tags, versions and share links down with them.
//
// Whatever it changes on a row somebody had already tagged is noted on that row
// (services/review.js), so the people who tag things are asked to look again.

// A shortcut is a pointer to a file somewhere else, often in another person's
// Drive. It has no bytes of its own to download, preview or fingerprint.
const SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';

// Folder `driveState`: null while the folder is where the library expects it.
export const FOLDER_GONE = ['TRASHED', 'MISSING', 'OUTSIDE'];

const EMPTY_COUNTS = () => ({
  foldersAdopted: 0,
  filesAdopted: 0,
  renamed: 0,
  refiled: 0,
  foldersRenamed: 0,
  foldersRefiled: 0,
  trashed: 0,
  missing: 0,
  movedOut: 0,
  restored: 0,
  undeleted: 0,
  contentChanged: 0,
  foldersTrashed: 0,
  foldersRemoved: 0,
  foldersRestored: 0,
  leftoversRemoved: 0,
  // Tidying the catalogue itself, not following anything done in Drive: two
  // rows for one Drive item folded into one, a row that never was a Drive
  // folder taken off the lists, a row filed under the wrong parent put back
  // under the one Drive has it in, a deleted row whose folder is still in Drive.
  foldersMerged: 0,
  filesMerged: 0,
  foldersNotInDrive: 0,
  foldersRelinked: 0,
  filesRelinked: 0,
  foldersRevived: 0,
  skippedBlocked: 0,
  skippedQuarantined: 0,
  skippedShortcuts: 0,
});

// ── Row ids ─────────────────────────────────────────────────────────────────
// Two servers syncing one database — a laptop running the app and the deployed
// one — each adopt what they find in Drive. Each process only sees the rows it
// loaded at boot, so with random ids both wrote their own row for the same
// Drive folder, and the library listed it twice; three times with a third.
// Derived from the Drive id, both write the same row.

const digest = (text) => createHash('sha1').update(String(text)).digest('hex');

function folderRowId(driveId, taken) {
  const id = `folder_${digest(`folder:${driveId}`).slice(0, 12)}`;
  return taken.has(id) ? `folder_${uuid().slice(0, 8)}` : id;
}

function assetIdFor(file, taken) {
  // A file uploaded by an older version carries its id in appProperties — but
  // so does every copy somebody makes of it in Drive, so it is only used once.
  const carried = file.appProperties?.assetId;
  if (carried && !taken.has(carried)) return carried;
  const h = digest(`file:${file.id}`);
  const variant = ((Number.parseInt(h[16], 16) & 3) | 8).toString(16);
  const id = `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
  return taken.has(id) ? uuid() : id;
}

// ── Duplicates ──────────────────────────────────────────────────────────────
// The rows those random ids already produced. Every pass folds any two rows
// that point at one Drive folder, or one Drive file, into one. The keeper is
// chosen the same way by every process, so two servers agree on it.

// Rows adopted before the sync stopped stamping them still carry "Imported" or
// "Adopted"; those count for nothing when choosing which copy to keep.
const realTags = (row) => (row?.tags ?? []).filter((t) => !isPlaceholderTag(t));
const AUTO_DESCRIPTIONS = new Set([
  'Found in Google Drive and added automatically.',
  'Adopted from Google Drive during reconciliation.',
]);
const careOf = (row) => (row.reviewedAt ? 4 : 0)
  + Math.min(realTags(row).length, 3)
  + (row.description && !AUTO_DESCRIPTIONS.has(row.description) ? 1 : 0)
  + (row.songId || row.artistId ? 2 : 0);
const byAge = (a, b) => (Date.parse(a.createdAt ?? '') || 0) - (Date.parse(b.createdAt ?? '') || 0);

/** Carries what people added to the row going away onto the one that stays. */
function absorb(keep, lose) {
  const tags = [...(keep.tags ?? [])];
  for (const t of realTags(lose)) {
    if (!tags.some((x) => String(x).toLowerCase() === String(t).toLowerCase())) tags.push(t);
  }
  keep.tags = realTags({ tags }).length ? tags.filter((t) => !isPlaceholderTag(t)) : tags;
  if ((!keep.description || AUTO_DESCRIPTIONS.has(keep.description)) && lose.description && !AUTO_DESCRIPTIONS.has(lose.description)) {
    keep.description = lose.description;
  }
  if (!keep.reviewedAt && lose.reviewedAt) {
    keep.reviewedAt = lose.reviewedAt;
    keep.reviewedBy = lose.reviewedBy ?? null;
  }
  for (const field of ['songId', 'artistId']) if (field in lose && !keep[field] && lose[field]) keep[field] = lose[field];
  // What people wrote about a file, kept whichever copy they wrote it on.
  for (const field of ['remarks', 'contentStage', 'shootDate', 'type', 'language', 'detailsReach']) {
    if (!keep[field] && lose[field]) keep[field] = lose[field];
  }
  if (Array.isArray(lose.links) && lose.links.length) {
    const links = Array.isArray(keep.links) ? [...keep.links] : [];
    for (const link of lose.links) if (link?.url && !links.some((l) => l?.url === link.url)) links.push(link);
    keep.links = links;
  }
  if (Array.isArray(lose.chapters) && lose.chapters.length) {
    const chapters = Array.isArray(keep.chapters) ? [...keep.chapters] : [];
    const same = (a, b) => a.startSec === b.startSec && a.endSec === b.endSec
      && String(a.title).toLowerCase() === String(b.title).toLowerCase();
    for (const c of lose.chapters) if (c?.id && !chapters.some((k) => k.id === c.id || same(k, c))) chapters.push(c);
    keep.chapters = chapters;
  }
}

function repointShares(target, from, to) {
  for (const share of db.shares ?? []) {
    if (share.targetId === from && (share.target ?? 'ASSET') === target) share.targetId = to;
    if (target === 'FOLDER' && share.folderId === from) share.folderId = to;
    if (target === 'ASSET' && share.assetId === from) share.assetId = to;
    // A selection lists its files and folders one by one.
    if (share.target === 'BUNDLE') {
      for (const item of share.items ?? []) {
        if (target === 'ASSET' && item.assetId === from) item.assetId = to;
        if (target === 'FOLDER' && item.folderId === from) item.folderId = to;
      }
      if (target === 'FOLDER') for (const f of share.folders ?? []) if (f.folderId === from) f.folderId = to;
    }
  }
}

function mergeDuplicates({ now, counts }) {
  // Folders.
  const groups = new Map();
  for (const f of db.folders) {
    if (f.deletedAt || !f.driveFolderId) continue;
    const list = groups.get(f.driveFolderId);
    if (list) list.push(f);
    else groups.set(f.driveFolderId, [f]);
  }
  const folderMoves = new Map();
  for (const rows of groups.values()) {
    if (rows.length < 2) continue;
    rows.sort((a, b) => (a.driveState ? 1 : 0) - (b.driveState ? 1 : 0)
      || careOf(b) - careOf(a) || byAge(a, b) || String(a._id).localeCompare(String(b._id)));
    const [keep, ...rest] = rows;
    for (const lose of rest) {
      absorb(keep, lose);
      lose.deletedAt = now;
      lose.updatedAt = now;
      lose.mergedInto = keep._id;
      folderMoves.set(lose._id, keep._id);
      repointShares('FOLDER', lose._id, keep._id);
      counts.foldersMerged += 1;
      note('folder', 'MERGED', lose, { to: keep.name, detail: 'A second copy of the same Drive folder' });
    }
    keep.updatedAt = now;
  }
  if (folderMoves.size) {
    for (const f of db.folders) if (f.parentId && folderMoves.has(f.parentId)) f.parentId = folderMoves.get(f.parentId);
  }

  // Files.
  const files = new Map();
  const each = [];
  for (const song of db.songs) for (const asset of song.assets ?? []) each.push({ asset, song });
  for (const asset of db.unfiled) each.push({ asset, song: null });
  for (const entry of each) {
    const { asset } = entry;
    if (folderMoves.has(asset.folderId)) asset.folderId = folderMoves.get(asset.folderId);
    if (asset.deletedAt || !asset.drive?.fileId) continue;
    const list = files.get(asset.drive.fileId);
    if (list) list.push(entry);
    else files.set(asset.drive.fileId, [entry]);
  }
  const gone = (a) => ['TRASHED', 'MISSING'].includes(a.availability?.status);
  for (const rows of files.values()) {
    if (rows.length < 2) continue;
    rows.sort((a, b) => (a.song ? 0 : 1) - (b.song ? 0 : 1)
      || (gone(a.asset) ? 1 : 0) - (gone(b.asset) ? 1 : 0)
      || careOf(b.asset) - careOf(a.asset) || byAge(a.asset, b.asset)
      || String(a.asset.assetId).localeCompare(String(b.asset.assetId)));
    const [{ asset: keep }, ...rest] = rows;
    for (const { asset: lose } of rest) {
      absorb(keep, lose);
      lose.deletedAt = now;
      lose.updatedAt = now;
      lose.mergedInto = keep.assetId;
      repointShares('ASSET', lose.assetId, keep.assetId);
      for (const artist of db.artists ?? []) if (artist.imageAssetId === lose.assetId) artist.imageAssetId = keep.assetId;
      counts.filesMerged += 1;
      note('file', 'MERGED', lose, { to: keep.displayName, detail: 'A second copy of the same Drive file' });
    }
    keep.updatedAt = now;
  }
}

// ── Run state ───────────────────────────────────────────────────────────────
// One sync at a time, process-wide. Concurrent callers (the timer, three browser
// tabs and a lazy refresh) all join the run already in flight rather than each
// issuing their own recursive walk of the drive.

const state = {
  lastStartedAt: null,
  lastFinishedAt: null,
  lastDurationMs: null,
  lastTrigger: null,
  lastMode: null,
  lastError: null,
  lastCounts: EMPTY_COUNTS(),
  lastChanged: 0,
  lastReview: { files: 0, folders: 0, changedFiles: 0, changedFolders: 0 },
  runs: 0,
  // When a pass last finished cleanly. Kept in MongoDB, so "Last synced" still
  // means something straight after a restart.
  lastSyncedAt: null,
  // The run in flight, and the last one to finish (cleanly or not). A screen
  // that started or joined a run polls until the second catches up with it.
  currentRunId: null,
  lastFinishedRunId: null,
  lastSummary: null,
  // What the run in flight is doing right now, for the "Syncing…" popup.
  progress: null,
};

// Files and folders a run touched, for the sync history. One run at a time,
// so one list at a time.
const EVENTS_KEPT = 500;
let events = null;
const note = (entity, kind, row, extra = {}) => {
  if (!events) return;
  events.total += 1;
  if (events.items.length >= EVENTS_KEPT) return;
  events.items.push({
    entity,
    kind,
    id: entity === 'file' ? row?.assetId ?? null : row?._id ?? null,
    name: entity === 'file' ? row?.displayName ?? null : row?.name ?? null,
    ...extra,
  });
};

const step = (phase, patch = {}) => {
  if (!state.progress) return;
  Object.assign(state.progress, { phase, ...patch, updatedAt: new Date().toISOString() });
};

// Where history goes. index.js points this at services/sync-history.js; left
// unset, as in the unit tests, nothing is written anywhere.
let recordHistory = null;
export const setHistoryRecorder = (fn) => { recordHistory = typeof fn === 'function' ? fn : null; };

// Work that follows a sync — reading edit timelines that just arrived — kept
// out of the pass itself, so a slow Drive download never holds the mirror up.
let afterSync = null;
export const setAfterSync = (fn) => { afterSync = typeof fn === 'function' ? fn : null; };

/** For the unit tests: the fold of duplicate rows on its own, without a Drive pass. */
export const __test = { mergeDuplicates: (args) => mergeDuplicates(args) };

let runSeq = 0;

let inFlight = null;
let changeToken = null;
let tokenLoaded = false;
// When the whole tree was last walked. Kept in MongoDB beside the change token:
// held only in memory, every restart looked like "never", and every boot walked
// the whole Drive.
let lastFullAt = null;

// Bumped when a full walk starts putting right something earlier ones left
// wrong. The first automatic pass after an upgrade is then a full walk, so the
// library is tidied straight away rather than at the next six-hourly one.
const MIRROR_REVISION = 2;
let revisionDue = false;

export const lastSyncAt = () => state.lastFinishedAt;

export const isSyncing = () => Boolean(inFlight);

export function syncState() {
  return {
    ...state,
    lastSyncedAt: state.lastSyncedAt ?? state.lastFinishedAt,
    running: Boolean(inFlight),
    intervalSec: Math.round(DRIVE_SYNC.intervalMs / 1000),
    staleAfterSec: Math.round(DRIVE_SYNC.staleMs / 1000),
    fullEveryHours: Math.round(DRIVE_SYNC.fullEveryMs / 3_600_000),
    enabled: DRIVE_SYNC.enabled,
    incremental: DRIVE_SYNC.incremental && Boolean(changeToken),
    lastFullAt,
    driveReady: storage.driveReady(),
    ageSec: state.lastFinishedAt
      ? Math.round((Date.now() - Date.parse(state.lastFinishedAt)) / 1000)
      : null,
  };
}

const isStale = () =>
  !state.lastFinishedAt || Date.now() - Date.parse(state.lastFinishedAt) > DRIVE_SYNC.staleMs;

const fullWalkDue = () =>
  revisionDue || !lastFullAt || Date.now() - Date.parse(lastFullAt) > DRIVE_SYNC.fullEveryMs;

/**
 * Runs a Drive → catalogue sync, or joins the one already running.
 * `mode` is 'auto' (incremental when a change token is held and the last full
 * walk is recent, full otherwise), 'full' (always walk the whole tree) or
 * 'incremental'.
 *
 * `inventory` hands over a listing of the tree somebody else has just made —
 * reconciliation lists it every night — so it is not walked twice. It carries
 * the change token taken before that listing began, as `token`.
 */
export function syncDrive({ userId = 'system', trigger = 'manual', mode = 'auto', inventory = null } = {}) {
  if (inFlight) return inFlight;
  runSeq += 1;
  const runId = `${Date.now().toString(36)}-${process.pid}-${runSeq}`;
  state.currentRunId = runId;
  inFlight = run({ runId, userId, trigger, mode, inventory }).finally(() => {
    inFlight = null;
    state.currentRunId = null;
  });
  inFlight.runId = runId;
  return inFlight;
}

/** Reads the persisted "last synced" time once, so it survives a restart. */
let primed = false;
export async function primeSyncState() {
  if (primed) return;
  primed = true;
  const meta = await readMeta().catch(() => null);
  if (!state.lastSyncedAt && meta?.driveLastSyncAt) state.lastSyncedAt = meta.driveLastSyncAt;
}

/**
 * Used by the read path. Returns without touching Drive when the catalogue was
 * refreshed recently; otherwise waits for a sync, but only for `waitMs` — a slow
 * Drive must never hold a page load open, so a run that overruns keeps going in
 * the background and lands in the next response.
 */
export async function ensureFresh({ waitMs = DRIVE_SYNC.waitMs, trigger = 'lazy' } = {}) {
  if (!DRIVE_SYNC.enabled || !storage.driveReady()) return { synced: false, reason: 'unavailable' };
  if (!inFlight && !isStale()) return { synced: false, reason: 'fresh' };

  const job = syncDrive({ trigger, mode: 'auto' }).catch(() => null);
  if (waitMs <= 0) return { synced: false, reason: 'background' };

  let timer;
  const raced = await Promise.race([
    job.then((summary) => ({ done: true, summary })),
    new Promise((resolve) => { timer = setTimeout(() => resolve({ done: false }), waitMs); }),
  ]);
  clearTimeout(timer);
  return raced.done
    ? { synced: true, summary: raced.summary }
    : { synced: false, reason: 'timeout' };
}

/**
 * Express middleware: freshen the catalogue alongside serving a library read.
 *
 * This used to await the sync it kicked off, for up to `DRIVE_SYNC_WAIT_MS`
 * (6s). That put a Drive round trip in front of a read that MongoDB could
 * already answer, on the one request people notice most — and the wait grows
 * with the library, because the sync it is waiting for does. The catalogue is a
 * mirror, so serving it a sync-interval stale is the trade it was built for.
 *
 * `DRIVE_SYNC_PAGE_WAIT_MS` still governs this, and setting it back to 6000
 * restores the old behaviour exactly. The explicit paths — the Sync button and
 * `ensureFresh` called directly — are untouched and still wait.
 */
export function freshen(req, _res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const waitMs = DRIVE_SYNC.pageWaitMs;
  if (waitMs <= 0) {
    ensureFresh({ trigger: 'page-load', waitMs: 0 }).catch(() => null);
    return next();
  }
  ensureFresh({ trigger: 'page-load', waitMs }).catch(() => null).then(() => next());
}

// ── The change token ────────────────────────────────────────────────────────

async function loadToken() {
  if (tokenLoaded) return;
  tokenLoaded = true;
  const meta = await readMeta().catch(() => null);
  changeToken = meta?.driveChangeToken ?? null;
  lastFullAt = meta?.driveFullSyncAt ?? null;
  if ((meta?.driveMirrorRevision ?? 0) < MIRROR_REVISION) {
    revisionDue = true;
    lastFullAt = null;
  }
}

// Called only once the pass that read up to `token` has been applied *and
// written*. Moving the token first — as this used to — meant a pass that failed
// halfway, or a process that died before its debounced write, lost those
// changes until the next full walk: up to a day of moves that never showed up.
// Replaying a pass is harmless; the mirror is idempotent.
async function commitToken(token) {
  if (!token || token === changeToken) return;
  changeToken = token;
  await writeMeta({ driveChangeToken: token, driveChangeTokenAt: new Date().toISOString() }).catch(() => null);
}

/**
 * Collects the Drive-side picture the mirror works from.
 *
 * A full walk returns every folder and file under the assets root. An
 * incremental pass returns only what Drive says changed, which is two orders of
 * magnitude cheaper but tells us nothing about untouched files — so `partial`
 * marks the difference and the caller skips the passes that need a whole tree.
 * `token` is where the next incremental pass should resume, once this one lands.
 */
async function survey(mode, given) {
  await loadToken();

  if (given) {
    return {
      files: given.files, folders: given.folders, removed: new Set(), pages: given.pages,
      partial: false, token: given.token ?? null,
    };
  }

  const wantIncremental = mode === 'incremental'
    || (mode === 'auto' && DRIVE_SYNC.incremental && Boolean(changeToken) && !fullWalkDue());

  if (wantIncremental && changeToken) {
    try {
      step('changes');
      const { changes, startPageToken: next, pages } = await listChanges({ pageToken: changeToken, fields: LISTING_FIELDS });
      const files = [];
      const folders = [];
      const removed = new Set();
      for (const change of changes) {
        if (change.removed || !change.file) { removed.add(change.fileId); continue; }
        if (change.file.mimeType === FOLDER_MIME) folders.push(change.file);
        else files.push(change.file);
      }
      step('changes', { files: files.length, folders: folders.length, removed: removed.size, pages });
      return { files, folders, removed, pages, partial: true, token: next };
    } catch (err) {
      // An expired or rejected token is not an error worth failing the run over.
      if (!isNotFound(err) && err?.status !== 400 && err?.status !== 410) throw err;
      changeToken = null;
    }
  }

  // The token is taken before the walk, not after it: a change made while the
  // tree is being listed is then replayed by the next incremental pass, instead
  // of landing after the listing and before the token, where neither sees it.
  const token = await startPageToken().catch(() => null);
  step('walking', { files: 0, folders: 0, pages: 0 });
  const { files, folders, pages } = await storage.inventory({
    includeTrashed: true,
    fields: LISTING_FIELDS,
    onPage: countPage,
  });
  return { files, folders, removed: new Set(), pages, partial: false, token };
}

// Tallies a listing page into the progress the popup shows: "1,240 folders and
// 3,400 files read so far".
function countPage(page = []) {
  if (!state.progress) return;
  let folders = 0;
  for (const item of page) if (item.mimeType === FOLDER_MIME) folders += 1;
  state.progress.folders = (state.progress.folders ?? 0) + folders;
  state.progress.files = (state.progress.files ?? 0) + page.length - folders;
  state.progress.pages = (state.progress.pages ?? 0) + 1;
  state.progress.updatedAt = new Date().toISOString();
}

// ── Scope ───────────────────────────────────────────────────────────────────
// The Changes feed is account-wide, so an incremental pass sees files from
// unrelated places too — Shared Drives, "Shared with me", or (with a root
// folder configured) the rest of My Drive — and has to tell which are in the
// library. A full walk only ever produces items already in scope.

/**
 * True when a Drive item sits inside the library, judged from what this pass
 * already holds: the folders the pass saw, and the folders the catalogue knows.
 */
function scopedTo(item, { driveFolders, anchors }) {
  const parent = item.parents?.[0] ?? null;
  if (!parent || !ROOTS.assets) return false;
  const guard = new Set();
  let cursor = parent;
  while (cursor && !guard.has(cursor)) {
    if (cursor === ROOTS.assets) return true;
    if (anchors.has(cursor)) return true;
    guard.add(cursor);
    cursor = driveFolders.get(cursor)?.parents?.[0] ?? null;
  }
  return false;
}

/**
 * The same question, answered for certain: walks up through folders this pass
 * did not see by asking Drive for each one. Only used for an item the catalogue
 * already tracks that the cheap check could not place — the one case where the
 * answer changes what the library shows ("moved out of the library"), so a guess
 * is not good enough. Returns true, false, or null when Drive would not say.
 */
function makeScopeProbe({ driveFolders, anchors }) {
  const cache = new Map();
  let budget = Math.max(20, DRIVE_SYNC.maxProbes);

  return async function inLibrary(item) {
    if (scopedTo(item, { driveFolders, anchors })) return true;
    if (!ROOTS.assets) return null;
    const path = [];
    let cursor = item.parents?.[0] ?? null;
    let verdict = false;
    for (let depth = 0; cursor && depth < 64; depth += 1) {
      if (cursor === ROOTS.assets || anchors.has(cursor)) { verdict = true; break; }
      if (cache.has(cursor)) { verdict = cache.get(cursor); break; }
      path.push(cursor);
      let node = driveFolders.get(cursor);
      if (!node) {
        if (budget <= 0) return null;
        budget -= 1;
        try {
          node = await storage.statRaw(cursor);
        } catch (err) {
          if (isNotFound(err)) { verdict = false; break; }
          return null;
        }
      }
      cursor = node?.parents?.[0] ?? null;
    }
    for (const id of path) cache.set(id, verdict);
    return verdict;
  };
}

function quarantineSubtree(folders) {
  const quarantined = new Set();
  if (!ROOTS.quarantine) return quarantined;
  quarantined.add(ROOTS.quarantine);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders) {
      if (!quarantined.has(f.id) && quarantined.has(f.parents?.[0])) {
        quarantined.add(f.id);
        grew = true;
      }
    }
  }
  return quarantined;
}

// ── The pass ────────────────────────────────────────────────────────────────

async function run({ runId, userId, trigger, mode, inventory }) {
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  state.lastStartedAt = startedAt;
  state.lastTrigger = trigger;
  state.progress = { runId, phase: 'starting', startedAt, trigger, mode, files: 0, folders: 0, pages: 0, updatedAt: startedAt };
  events = { items: [], total: 0 };

  const counts = EMPTY_COUNTS();
  const review = { files: 0, folders: 0 };

  const finish = (outcome) => {
    state.lastFinishedRunId = runId;
    state.progress = null;
    const items = events?.items ?? [];
    const total = events?.total ?? 0;
    events = null;
    // A run that touched something is worth remembering, and so is one that
    // somebody asked for — "I pressed sync and nothing happened" deserves a
    // record of "nothing had changed".
    const worth = outcome.error ? trigger === 'manual' : (outcome.summary?.changed > 0 || trigger === 'manual');
    if (recordHistory && worth) {
      Promise.resolve(recordHistory({
        runId,
        startedAt,
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - t0,
        trigger,
        mode: outcome.summary?.mode ?? mode,
        userId,
        error: outcome.error ?? null,
        counts: outcome.summary?.counts ?? counts,
        changed: outcome.summary?.changed ?? countChanges(counts),
        review: outcome.summary?.review ?? null,
        scanned: outcome.summary?.scanned ?? null,
        items,
        itemsTotal: total,
      })).catch(() => null);
    }
  };

  if (!storage.driveReady()) {
    state.lastError = 'Google Drive is not reachable.';
    state.lastFinishedAt = new Date().toISOString();
    finish({ error: state.lastError });
    return summarise({ startedAt, t0, trigger, mode: 'skipped', counts, review, scanned: { files: 0, folders: 0 }, pages: 0 });
  }

  let pass;
  try {
    pass = await survey(mode, inventory);
    await mirror(pass, { userId, counts, review });
  } catch (err) {
    state.lastError = err.message;
    state.lastFinishedAt = new Date().toISOString();
    // Whatever was applied before the failure is real and stays; the token does
    // not move, so the next pass replays this one in full.
    if (countChanges(counts) > 0) persist();
    finish({ error: err.message });
    throw err;
  }

  const changed = countChanges(counts);
  let written = true;
  if (changed > 0) {
    step('saving');
    persist();
    written = await flushNow().then(() => true).catch((err) => {
      console.error('[drive-sync] could not write the catalogue:', err.message);
      return false;
    });
  }
  if (written) await commitToken(pass.token);

  if (!pass.partial && written) {
    lastFullAt = startedAt;
    await writeMeta({ driveFullSyncAt: startedAt, driveMirrorRevision: MIRROR_REVISION }).catch(() => null);
    revisionDue = false;
  }

  state.lastError = written ? null : 'The catalogue could not be written; the same changes will be applied again.';
  state.lastCounts = counts;
  state.lastChanged = changed;
  state.lastFinishedAt = new Date().toISOString();
  state.lastDurationMs = Date.now() - t0;
  state.lastMode = pass.partial ? 'incremental' : 'full';
  state.runs += 1;

  const summary = summarise({
    startedAt, t0, trigger,
    mode: pass.partial ? 'incremental' : 'full',
    counts,
    review,
    scanned: { files: pass.scannedFiles, folders: pass.scannedFolders },
    pages: pass.pages,
  });

  state.lastReview = summary.review;
  state.lastSummary = { ...summary, runId };
  if (written) {
    state.lastSyncedAt = summary.finishedAt;
    await writeMeta({ driveLastSyncAt: summary.finishedAt }).catch(() => null);
  }
  finish({ summary, error: written ? null : state.lastError });
  announce(summary, { userId, trigger });
  if (afterSync && written) {
    Promise.resolve().then(() => afterSync(summary)).catch((err) => console.error('[drive-sync] after-sync work failed:', err.message));
  }
  return state.lastSummary;
}

/**
 * Applies one survey to the catalogue. Mutates rows in place; the caller writes.
 */
async function mirror(pass, { userId, counts, review }) {
  const { removed, partial } = pass;
  const driveFolders = new Map(pass.folders.map((f) => [f.id, f]));
  const driveFiles = new Map(pass.files.map((f) => [f.id, f]));
  const now = new Date().toISOString();
  const types = allTypes();

  mergeDuplicates({ now, counts });

  // Folders the catalogue tracks, by Drive id. A row whose Drive folder has
  // left the library does not vouch for anything put inside it.
  const folderByDriveId = new Map();
  for (const f of db.folders) {
    if (!f.deletedAt && f.driveFolderId) folderByDriveId.set(f.driveFolderId, f);
  }
  const anchors = new Set();
  for (const [id, row] of folderByDriveId) if (row.driveState !== 'OUTSIDE' && row.driveState !== 'MISSING') anchors.add(id);

  const inScope = partial ? (item) => scopedTo(item, { driveFolders, anchors }) : () => true;
  const inLibrary = partial ? makeScopeProbe({ driveFolders, anchors }) : async () => true;

  // Deleting a folder here trashes it in Drive. If that call failed the Drive
  // folder is still standing, and adopting it would put back something somebody
  // deliberately removed — so a drive id any row has ever claimed is off limits.
  // The exception is a folder the app *did* trash, now taken back out of the
  // Drive bin: somebody restored it, and Drive is where the library is kept.
  const claimed = new Set(db.folders.filter((f) => f.driveFolderId).map((f) => f.driveFolderId));
  const restorable = new Map();
  for (const f of db.folders) {
    if (f.deletedAt && f.driveFolderId && f.driveTrashedByApp && !folderByDriveId.has(f.driveFolderId)) {
      restorable.set(f.driveFolderId, f);
    }
  }
  // A full walk settles it either way: a folder standing in Drive is in the
  // library. A row deleted here whose folder is still there — the bin call
  // failed, or an older version dropped it — kept that folder off every list,
  // with everything inside it filed at the top level instead. The row comes
  // back, tags and all. Test-suite leftovers and folded duplicates stay gone.
  const revivable = new Map();
  if (!partial) {
    for (const f of db.folders) {
      if (!f.deletedAt || !f.driveFolderId || f.mergedInto || folderByDriveId.has(f.driveFolderId)) continue;
      if (restorable.has(f.driveFolderId) || isTestLeftover(f)) continue;
      const other = revivable.get(f.driveFolderId);
      if (!other || careOf(f) > careOf(other) || (careOf(f) === careOf(other) && Date.parse(f.deletedAt) > Date.parse(other.deletedAt))) {
        revivable.set(f.driveFolderId, f);
      }
    }
  }
  const takenFolderIds = new Set(db.folders.map((f) => f._id));

  // ── An incremental pass: what arrived with its contents ───────────────────
  // Moving a folder into the library — or taking one back out of the bin —
  // produces one change, for the folder. Its files did not change, so the feed
  // never mentions them, and they used to stay invisible until the nightly
  // walk. Anything that arrives as a folder is listed, down to the bottom.
  if (partial) {
    const quarantinedNow = quarantineSubtree([...driveFolders.values()]);
    const arriving = [];
    for (const drive of driveFolders.values()) {
      if (drive.trashed || quarantinedNow.has(drive.id)) continue;
      const row = folderByDriveId.get(drive.id);
      if (row && !row.driveState) continue;
      if (!row && claimed.has(drive.id) && !restorable.has(drive.id)) continue;
      if (!inScope(drive)) continue;
      arriving.push(drive.id);
    }
    if (arriving.length) {
      step('arrivals', { arriving: arriving.length });
      const below = await storage.inventory({ roots: arriving, includeTrashed: true, fields: LISTING_FIELDS, onPage: countPage });
      pass.pages += below.pages ?? 0;
      for (const f of below.folders) if (!driveFolders.has(f.id)) driveFolders.set(f.id, f);
      for (const f of below.files) if (!driveFiles.has(f.id)) driveFiles.set(f.id, f);
    }
  }

  pass.scannedFiles = driveFiles.size;
  pass.scannedFolders = driveFolders.size;
  step('applying');

  const quarantined = quarantineSubtree([...driveFolders.values()]);

  // ── Folders, step 1: give every new folder a row ──────────────────────────
  // All of them before any parent is resolved: the feed lists changes in the
  // order they last happened, not parents first, so a folder moved into one
  // created a moment earlier — and renamed since — used to be seen before its
  // new parent existed here, and stayed where it was until the nightly walk.
  const adopted = new Set();
  const revived = new Set();

  for (const drive of driveFolders.values()) {
    if (quarantined.has(drive.id) || drive.trashed) continue;
    if (folderByDriveId.has(drive.id)) continue;
    if (!inScope(drive)) continue;

    const again = revivable.get(drive.id);
    if (again) {
      again.deletedAt = null;
      again.driveTrashedByApp = false;
      again.driveState = null;
      again.updatedAt = now;
      folderByDriveId.set(drive.id, again);
      anchors.add(drive.id);
      revived.add(again._id);
      counts.foldersRevived += 1;
      note('folder', 'RESTORED', again, { detail: 'Back on the lists: the folder is still in Google Drive' });
      continue;
    }

    const back = restorable.get(drive.id);
    if (back) {
      back.deletedAt = null;
      back.driveTrashedByApp = false;
      back.driveState = null;
      back.updatedAt = now;
      if (noteDriveChange(back, { kind: 'RESTORED', from: null, to: drive.name }, now)) review.folders += 1;
      folderByDriveId.set(drive.id, back);
      anchors.add(drive.id);
      revived.add(back._id);
      counts.foldersRestored += 1;
      note('folder', 'RESTORED', back, { detail: 'Taken back out of the Drive bin' });
      continue;
    }
    if (claimed.has(drive.id)) continue;

    const folder = {
      _id: folderRowId(drive.id, takenFolderIds),
      name: drive.name,
      description: 'Found in Google Drive and added automatically.',
      // No placeholder tag: the "New" badge already says nobody has looked.
      tags: [],
      parentId: null, // resolved in step 2, once every id exists
      driveFolderId: drive.id,
      driveParentId: null,
      driveWebViewLink: drive.webViewLink ?? null,
      driveState: null,
      songId: null,
      artistId: null,
      createdBy: userId,
      createdAt: drive.createdTime ?? now,
      updatedAt: now,
      deletedAt: null,
      ...arrivedFromDrive(),
    };
    takenFolderIds.add(folder._id);
    folderByDriveId.set(drive.id, folder);
    anchors.add(drive.id);
    adopted.add(folder._id);
    db.folders.unshift(folder);
    counts.foldersAdopted += 1;
    note('folder', 'ADDED', folder);
  }

  const rowsById = new Map();
  for (const f of db.folders) if (!f.deletedAt && !rowsById.has(f._id)) rowsById.set(f._id, f);
  const folderNameOf = (folderId) => (folderId ? rowsById.get(folderId)?.name : null) ?? null;
  // Where the catalogue believes a row sits in Drive. A folder row without a
  // Drive folder put its files at the library root, so that is where they are.
  const driveParentOf = (folderId) => {
    if (!folderId) return ROOTS.assets;
    const row = rowsById.get(folderId);
    if (!row) return undefined;
    return row.driveFolderId || ROOTS.assets;
  };
  // The catalogue folder for a Drive parent: null for the library root,
  // undefined when nothing here maps to it (yet).
  const mapParent = (driveParentId) => {
    if (!driveParentId) return undefined;
    if (driveParentId === ROOTS.assets) return null;
    const row = folderByDriveId.get(driveParentId);
    return row && !row.deletedAt ? row._id : undefined;
  };
  const place = (folderId) => folderNameOf(folderId) ?? 'Library';

  // Rows the pass puts in a folder, to be given that folder's details and tags
  // once everything is in place (services/folder-details.js).
  const arrivals = [];
  const movedIn = [];
  const movedFolders = [];

  // Folders that left the library this pass. Drive reports nothing about what
  // is inside one that moved — only the folder itself — so its subfolders and
  // files are marked here, by the catalogue's own idea of what is inside it.
  const leftLibrary = [];

  // ── Folders, step 2: follow names, places and the bin ─────────────────────
  for (const drive of driveFolders.values()) {
    if (quarantined.has(drive.id)) continue;
    const row = folderByDriveId.get(drive.id);
    if (!row) continue;
    const fresh = adopted.has(row._id);

    if (drive.trashed) {
      // A folder the test suite once left in Drive, now in the bin, comes off
      // the lists here too. Every instance does this on its own pass, so one
      // that loaded the row before the cleanup cannot quietly save it back.
      // Two instances syncing one database can each have adopted it, so every
      // row pointing at this Drive folder goes, not only the first.
      if (isTestLeftover(row)) {
        for (const other of db.folders) {
          if (other.driveFolderId !== drive.id || !isTestLeftover(other) || other.deletedAt) continue;
          other.deletedAt = now;
          other.updatedAt = now;
          counts.leftoversRemoved += 1;
          note('folder', 'REMOVED', other, { detail: 'Test-suite leftover in the Drive bin' });
        }
        continue;
      }
      if (row.driveState !== 'TRASHED') {
        row.driveState = 'TRASHED';
        row.updatedAt = now;
        counts.foldersTrashed += 1;
        note('folder', 'TRASHED', row);
      }
      continue;
    }

    if (partial && !fresh && !revived.has(row._id) && !inScope(drive)) {
      const verdict = await inLibrary(drive);
      if (verdict === false) {
        if (row.driveState !== 'OUTSIDE') {
          row.driveState = 'OUTSIDE';
          row.updatedAt = now;
          counts.foldersRemoved += 1;
          leftLibrary.push(row);
          note('folder', 'MOVED_OUT', row);
        }
        continue;
      }
      if (verdict === null) continue;
    }

    if (row.driveState) {
      note('folder', 'RESTORED', row, { detail: row.driveState === 'TRASHED' ? 'Taken back out of the Drive bin' : 'Back in the library' });
      row.driveState = null;
      row.updatedAt = now;
      counts.foldersRestored += 1;
    }

    // Drive is the source of truth for a folder's name and place: renaming or
    // moving a folder in the app writes through to Drive, so any difference
    // found here was made on the Drive side and should be followed.
    if (!fresh && drive.name && drive.name !== row.name) {
      if (noteDriveChange(row, { kind: 'RENAMED', from: row.name, to: drive.name }, now)) review.folders += 1;
      note('folder', 'RENAMED', row, { name: drive.name, from: row.name, to: drive.name });
      row.name = drive.name;
      row.updatedAt = now;
      counts.foldersRenamed += 1;
    }

    // Drive's parent is where the folder belongs, always. Whether that is news
    // — somebody moved it in Drive, and should be asked to look — or the
    // catalogue putting right a row it had filed wrongly (under a duplicate, a
    // folder that never was in Drive, or the top level) is told by the parent
    // the row recorded last time. Only a real move asks for a review.
    const driveParent = drive.parents?.[0] ?? null;
    const mapped = mapParent(driveParent);
    if (mapped !== undefined && mapped !== row._id && (row.parentId ?? null) !== mapped) {
      if (fresh) {
        row.parentId = mapped;
      } else {
        const movedInDrive = row.driveParentId
          ? row.driveParentId !== driveParent
          : driveParentOf(row.parentId) !== driveParent;
        if (movedInDrive) {
          if (noteDriveChange(row, { kind: 'MOVED', from: place(row.parentId), to: place(mapped) }, now)) review.folders += 1;
          note('folder', 'MOVED', row, { from: place(row.parentId), to: place(mapped) });
          counts.foldersRefiled += 1;
          movedFolders.push(row);
        } else {
          counts.foldersRelinked += 1;
        }
        row.parentId = mapped;
        row.updatedAt = now;
      }
    }
    if (mapped !== undefined && driveParent && row.driveParentId !== driveParent) row.driveParentId = driveParent;

    if (drive.webViewLink && drive.webViewLink !== row.driveWebViewLink) {
      row.driveWebViewLink = drive.webViewLink;
    }
  }

  // ── Folders, step 3: the ones that are gone ───────────────────────────────
  if (partial) {
    for (const id of removed) {
      const row = folderByDriveId.get(id);
      if (row && row.driveState !== 'MISSING') {
        row.driveState = 'MISSING';
        row.updatedAt = now;
        counts.foldersRemoved += 1;
        note('folder', 'DELETED', row);
      }
    }
  }

  // ── Files ─────────────────────────────────────────────────────────────────

  // One row per Drive file. A live row wins over a deleted one — a folded
  // duplicate must not stand in for the row that kept the file.
  const tracked = new Map();
  const track = (asset, song) => {
    if (!asset.drive?.fileId) return;
    const held = tracked.get(asset.drive.fileId);
    if (held && !held.asset.deletedAt && asset.deletedAt) return;
    if (held && asset.mergedInto) return;
    tracked.set(asset.drive.fileId, { asset, song });
  };
  const takenAssetIds = new Set();
  for (const song of db.songs) {
    for (const asset of song.assets || []) { track(asset, song); takenAssetIds.add(asset.assetId); }
  }
  for (const asset of db.unfiled) { track(asset, null); takenAssetIds.add(asset.assetId); }

  const ctx = { now, counts, review, mapParent, driveParentOf, place, folderNameOf, arrivals, movedIn };
  const adoptedAssets = [];

  for (const file of driveFiles.values()) {
    if (file.mimeType === FOLDER_MIME) continue;
    const known = tracked.get(file.id);

    if (known) {
      if (partial && !file.trashed && !inScope(file)) {
        const verdict = await inLibrary(file);
        if (verdict === false) { markOutside(known.asset, now, counts); continue; }
        if (verdict === null) continue;
      }
      mirrorAsset(known.asset, file, ctx, known.song);
      continue;
    }

    if (file.trashed) continue;
    if (quarantined.has(file.parents?.[0])) { counts.skippedQuarantined += 1; continue; }
    if (!inScope(file)) continue;
    if (file.mimeType === SHORTCUT_MIME) { counts.skippedShortcuts += 1; continue; }
    if (storage.isBlockedType(file.mimeType) || storage.isBlockedExtension(file.name)) {
      counts.skippedBlocked += 1;
      continue;
    }

    const mapped = mapParent(file.parents?.[0] ?? null);
    const folderId = mapped ?? null;
    const folderName = folderNameOf(folderId);
    const type = typeForFamily(familyFromMime(file.mimeType), types);
    const assetId = assetIdFor(file, takenAssetIds);
    takenAssetIds.add(assetId);
    const bound = storage.binding(file, { path: `${folderName ? `${folderName}/` : ''}${file.name}` });

    const asset = {
      assetId,
      displayName: file.name,
      originalName: file.name,
      description: 'Found in Google Drive and added automatically.',
      type,
      family: resolveFamily(type),
      format: '',
      folderId,
      drive: bound,
      availability: {
        status: 'AVAILABLE', lastCheckedAt: now, lastVerifiedAt: now,
        checkMethod: 'DRIVE_SYNC', detail: null,
      },
      lastHead: null,
      versionGroupId: `vg_${assetId.slice(0, 8)}`,
      version: 'V1',
      isCurrent: true,
      supersedes: null,
      mimeType: bound.mimeType,
      durationSec: bound.durationSec,
      dimensions: bound.dimensions,
      tags: [],
      checksumSHA256: bound.sha256,
      uploadedBy: userId,
      createdAt: bound.createdAt ?? now,
      updatedAt: now,
      renamedAt: null,
      deletedAt: null,
      relocateStatus: null,
      ...arrivedFromDrive(),
    };
    // Parked where Drive put it only once that folder is known here. A file in
    // a folder this pass could not map waits at the root, and a later pass that
    // can map it moves it — because its recorded parent says it is not there.
    if (mapped === undefined) {
      asset.drive.parentId = ROOTS.assets;
      asset.parked = true;
    }
    adoptedAssets.push(asset);
    tracked.set(file.id, { asset, song: null });
    counts.filesAdopted += 1;
    note('file', 'ADDED', asset, { to: folderName ?? 'Library', sizeBytes: bound.sizeBytes });
  }

  for (const asset of adoptedAssets) {
    db.unfiled.push(asset);
    arrivals.push({ asset, song: null });
  }

  // A file somebody put in a folder starts from what that folder says about its
  // files. One moved there takes the folder's details, as it does when it is
  // moved here; one that is new, or was only waiting for its folder to be
  // known, has its blanks filled in.
  giveDetails(arrivals, { tags: true, now });
  giveDetails(movedIn, { take: true, tags: true, now });
  for (const row of movedFolders) giveToMovedFolder(row, { now });

  // A file the Changes feed reported as removed, or one a full walk no longer
  // finds, is flagged — never deleted. Reconciliation raises it for a human.
  if (partial) {
    for (const fileId of removed) {
      const known = tracked.get(fileId);
      if (known && !known.asset.permanentlyLost && !known.asset.deletedAt) markMissing(known.asset, now, counts);
    }
    cascadeOutside(leftLibrary, { tracked, driveFolders, now, counts });
    return;
  }

  // A full walk covers the library tree only, so "not seen" also describes a
  // file somebody dragged out of the library — still perfectly present in
  // Drive. One files.get settles which it is; the catalogue must not call a
  // file lost on the strength of an absence from a listing.
  const walked = new Set([ROOTS.assets, ...driveFolders.keys()]);
  const vanished = [];
  for (const [fileId, { asset }] of tracked) {
    if (driveFiles.has(fileId) || asset.permanentlyLost || asset.deletedAt) continue;
    if (asset.availability?.status === 'MISSING') continue;
    vanished.push(asset);
  }
  let budget = DRIVE_SYNC.maxProbes;
  const probed = vanished.slice(0, budget);
  budget -= probed.length;
  if (driveFolders.size + driveFiles.size > 0) {
    for (const asset of vanished.slice(probed.length)) markMissing(asset, now, counts);
  }
  if (probed.length) {
    step('checking', { checking: probed.length });
    await mapLimit(probed, HEAD_CONCURRENCY, (asset) => storage.verifyAsset(asset).catch(() => null));
    for (const asset of probed) {
      if (asset.availability?.status === 'MISSING') {
        counts.missing += 1;
        note('file', 'MISSING', asset);
        continue;
      }
      const parent = asset.lastHead?.parentId;
      if (asset.availability?.status === 'AVAILABLE' && parent && !walked.has(parent)) {
        markOutside(asset, now, counts);
      }
    }
  }

  // The same for folders: a folder the walk did not reach was deleted for good,
  // or moved somewhere outside the library. Either way it leaves the lists; it
  // comes back by itself if it is put back.
  const unseen = [];
  for (const [driveId, row] of folderByDriveId) {
    if (driveFolders.has(driveId) || driveId === ROOTS.quarantine) continue;
    if (row.driveState === 'MISSING' || row.driveState === 'OUTSIDE') continue;
    unseen.push(row);
  }
  const folderProbes = unseen.slice(0, Math.max(0, budget));
  // A walk that came back with nothing at all is not evidence of anything.
  const walkSawSomething = driveFolders.size + driveFiles.size > 0;
  // Past the probe budget there is no asking Drive one by one, and no need:
  // the walk listed every folder in the library, bin included, and this one
  // was not among them. It leaves the lists now rather than a few hundred a
  // pass — leaving them listed was how deleted folders stayed on screen.
  if (walkSawSomething) {
    for (const row of unseen.slice(folderProbes.length)) {
      row.driveState = 'MISSING';
      row.updatedAt = now;
      counts.foldersRemoved += 1;
      note('folder', 'DELETED', row, { detail: 'Not found anywhere in the library in Google Drive' });
    }
  }
  await mapLimit(folderProbes, HEAD_CONCURRENCY, async (row) => {
    let next;
    try {
      const live = await storage.statRaw(row.driveFolderId);
      next = live.trashed ? 'TRASHED' : 'OUTSIDE';
    } catch (err) {
      if (!isNotFound(err)) return;
      next = 'MISSING';
    }
    if (row.driveState === next) return;
    row.driveState = next;
    row.updatedAt = now;
    if (next === 'TRASHED') counts.foldersTrashed += 1;
    else counts.foldersRemoved += 1;
    note('folder', next === 'TRASHED' ? 'TRASHED' : next === 'OUTSIDE' ? 'MOVED_OUT' : 'DELETED', row);
    if (next === 'OUTSIDE') leftLibrary.push(row);
  });

  // A folder row with no Drive folder behind it was made by an older version
  // of the app. Nothing in Drive matches it, so nothing in the library should
  // either: it leaves the lists, tags kept. The files filed in it were put
  // back under their real Drive folders above.
  if (walkSawSomething) {
    for (const row of db.folders) {
      if (row.deletedAt || row.driveFolderId || row.driveState) continue;
      row.driveState = 'MISSING';
      row.notInDrive = true;
      row.updatedAt = now;
      counts.foldersNotInDrive += 1;
      note('folder', 'REMOVED', row, { detail: 'Never was a Google Drive folder' });
    }
  }
  cascadeOutside(leftLibrary, { tracked, driveFolders, now, counts });
}

/**
 * Everything the catalogue files under a folder that has left the library goes
 * with it: subfolders off the lists, files marked as moved out. A subfolder the
 * pass saw somewhere else in the library is left alone — it was moved out of
 * the departing folder first. When the folder comes back, the pass that sees it
 * lists its contents, and every one of these is put right again.
 */
function cascadeOutside(rows, { tracked, driveFolders, now, counts }) {
  if (!rows.length) return;
  const ids = new Set(rows.map((r) => r._id));
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of db.folders) {
      if (f.deletedAt || ids.has(f._id) || !f.parentId || !ids.has(f.parentId)) continue;
      if (f.driveFolderId && driveFolders.has(f.driveFolderId)) continue;
      ids.add(f._id);
      grew = true;
      if (f.driveState !== 'OUTSIDE' && f.driveState !== 'MISSING' && f.driveState !== 'TRASHED') {
        f.driveState = 'OUTSIDE';
        f.updatedAt = now;
        counts.foldersRemoved += 1;
        note('folder', 'MOVED_OUT', f, { detail: 'Inside a folder that left the library' });
      }
    }
  }
  for (const { asset } of tracked.values()) {
    if (asset.deletedAt || !asset.folderId || !ids.has(asset.folderId)) continue;
    const status = asset.availability?.status;
    if (status === 'TRASHED' || (status === 'MISSING' && asset.availability?.detail !== OUTSIDE_DETAIL)) continue;
    markOutside(asset, now, counts);
  }
}

function markMissing(asset, now, counts) {
  if (asset.availability?.status === 'MISSING') return;
  asset.availability = {
    status: 'MISSING',
    lastCheckedAt: now,
    lastVerifiedAt: asset.availability?.lastVerifiedAt ?? null,
    checkMethod: 'DRIVE_SYNC',
    detail: 'Google Drive no longer holds this file. Nothing was removed from the catalogue — an administrator can review it under Storage health.',
  };
  counts.missing += 1;
  note('file', 'MISSING', asset);
}

const OUTSIDE_DETAIL = 'Moved out of the library in Google Drive. Move it back into the library in Drive and it comes back here by itself, with its tags.';

function markOutside(asset, now, counts) {
  if (asset.availability?.status === 'MISSING' && asset.availability?.detail === OUTSIDE_DETAIL) return;
  asset.availability = {
    status: 'MISSING',
    lastCheckedAt: now,
    lastVerifiedAt: asset.availability?.lastVerifiedAt ?? null,
    checkMethod: 'DRIVE_SYNC',
    detail: OUTSIDE_DETAIL,
  };
  asset.updatedAt = now;
  counts.movedOut += 1;
  note('file', 'MOVED_OUT', asset);
}

/**
 * Brings one catalogue row back in line with its Drive file. Every field written
 * here is one Drive owns: the app writes its own changes through to Drive first,
 * so a difference at this point was made on the Drive side.
 */
function mirrorAsset(asset, file, { now, counts, review, mapParent, driveParentOf, place, arrivals, movedIn }, song = null) {
  const flag = (change) => { if (noteDriveChange(asset, change, now)) review.files += 1; };
  let undeleted = false;

  if (asset.deletedAt) {
    // Deleted here, which put it in the Drive bin — and now out of the bin
    // again. Somebody restored it in Drive, so it comes back here too.
    if (file.trashed || asset.drive?.trashed !== true || asset.permanentlyLost) return;
    asset.deletedAt = null;
    asset.updatedAt = now;
    counts.undeleted += 1;
    undeleted = true;
    note('file', 'RESTORED', asset, { detail: 'Deleted here, then restored from the Drive bin' });
    flag({ kind: 'RESTORED', from: null, to: file.name });
  }

  if (file.trashed) {
    if (asset.availability?.status !== 'TRASHED') {
      asset.availability = {
        status: 'TRASHED',
        lastCheckedAt: now,
        lastVerifiedAt: now,
        checkMethod: 'DRIVE_SYNC',
        detail: "In Google Drive's trash. Restore it there to make it downloadable again.",
      };
      counts.trashed += 1;
      note('file', 'TRASHED', asset);
    }
    asset.drive = { ...asset.drive, trashed: true };
    return;
  }

  const was = asset.availability?.status;
  if ((was === 'TRASHED' || was === 'MISSING') && !undeleted) {
    counts.restored += 1;
    note('file', 'RESTORED', asset, { detail: was === 'TRASHED' ? 'Taken back out of the Drive bin' : 'Back in the library' });
  }

  if (file.name && file.name !== asset.displayName) {
    flag({ kind: 'RENAMED', from: asset.displayName, to: file.name });
    note('file', 'RENAMED', asset, { name: file.name, from: asset.displayName, to: file.name });
    asset.displayName = file.name;
    asset.renamedAt = now;
    asset.updatedAt = now;
    counts.renamed += 1;
  }

  // Where the file is now against where the catalogue files it. A parent that
  // maps to nothing here yet — a folder an incremental pass has not seen — is
  // left for a later pass, and the recorded parent is kept so that pass still
  // sees a difference. Overwriting it, as this used to, meant the move was
  // never followed at all.
  const liveParent = file.parents?.[0] ?? null;
  const recordedParent = asset.drive?.parentId ?? null;
  const mapped = mapParent(liveParent);
  let holdParent = false;
  if (mapped === undefined) {
    holdParent = Boolean(liveParent) && liveParent !== recordedParent;
  } else if ((asset.folderId ?? null) !== mapped) {
    // Moved in Drive since the last pass — the recorded parent says so — is
    // worth a person's look. Anything else is the catalogue putting right where
    // it had filed the file, and is done quietly.
    const movedInDrive = !asset.parked && Boolean(recordedParent) && recordedParent !== liveParent
      && driveParentOf(asset.folderId) !== liveParent;
    if (movedInDrive) {
      flag({ kind: 'MOVED', from: place(asset.folderId), to: place(mapped) });
      note('file', 'MOVED', asset, { from: place(asset.folderId), to: place(mapped) });
      counts.refiled += 1;
      movedIn.push({ asset, song });
    } else {
      counts.filesRelinked += 1;
      if (asset.parked) arrivals.push({ asset, song });
    }
    asset.folderId = mapped;
    asset.updatedAt = now;
  }
  if (mapped !== undefined && asset.parked) delete asset.parked;

  const recordedSum = asset.drive?.sha256 || asset.drive?.md5;
  const liveSum = file.sha256Checksum || file.md5Checksum;
  const liveSize = file.size == null ? 0 : Number(file.size);
  if ((recordedSum && liveSum && recordedSum !== liveSum)
    || (asset.drive?.sizeBytes != null && !asset.drive?.googleNative && file.size != null && liveSize !== asset.drive.sizeBytes)) {
    flag({ kind: 'CONTENT', from: asset.drive?.sizeBytes ?? null, to: liveSize });
    note('file', 'CONTENT', asset, { from: asset.drive?.sizeBytes ?? null, to: liveSize });
    counts.contentChanged += 1;
    asset.updatedAt = now;
  }

  const folderName = place(asset.folderId);
  const path = `${asset.folderId ? `${folderName}/` : ''}${asset.displayName}`;
  asset.drive = { ...asset.drive, ...storage.binding(file, { path }) };
  if (holdParent) asset.drive.parentId = recordedParent;
  asset.mimeType = asset.drive.mimeType;
  if (asset.drive.durationSec != null) asset.durationSec = asset.drive.durationSec;
  if (asset.drive.dimensions) asset.dimensions = asset.drive.dimensions;
  setAvailability(asset, {
    status: 'AVAILABLE', lastCheckedAt: now, lastVerifiedAt: now,
    checkMethod: 'DRIVE_SYNC', detail: null,
  });
}

// Everything except the "we deliberately left this alone" tallies.
const countChanges = (counts) =>
  Object.entries(counts)
    .filter(([key]) => !key.startsWith('skipped'))
    .reduce((n, [, v]) => n + v, 0);

const TIDY_KEYS = ['foldersMerged', 'filesMerged', 'foldersNotInDrive', 'foldersRelinked', 'filesRelinked', 'foldersRevived'];
/** The part of a pass that was the catalogue tidying itself, not following Drive. */
const countTidy = (counts) => TIDY_KEYS.reduce((n, key) => n + (counts[key] ?? 0), 0);

function summarise({ startedAt, t0, trigger, mode, counts, review, scanned, pages }) {
  const adopted = counts.foldersAdopted + counts.filesAdopted;
  const changed = countChanges(counts);
  return {
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    trigger,
    mode,
    scanned,
    listPages: pages,
    counts,
    adopted,
    changed,
    // Rows this pass left waiting for a person: new from Drive, or changed there.
    review: {
      files: counts.filesAdopted + review.files,
      folders: counts.foldersAdopted + review.folders,
      changedFiles: review.files,
      changedFolders: review.folders,
    },
    // Kept for the callers that predate this module.
    dryRun: false,
    imported: { folders: counts.foldersAdopted, assets: counts.filesAdopted },
    tidied: countTidy(counts),
    skipped: { blocked: counts.skippedBlocked, quarantined: counts.skippedQuarantined, shortcuts: counts.skippedShortcuts },
  };
}

const worker = (userId) => ({
  ip: '127.0.0.1',
  get: () => 'drive-sync',
  user: { sub: userId, name: 'Drive sync', role: 'system' },
});

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const NOTICE_GAP_MS = 10 * 60_000;

function announce(summary, { userId, trigger }) {
  if (summary.changed === 0) return;
  const c = summary.counts;

  const parts = [];
  if (c.filesAdopted) parts.push(plural(c.filesAdopted, 'file'));
  if (c.foldersAdopted) parts.push(plural(c.foldersAdopted, 'folder'));
  const renames = c.renamed + c.foldersRenamed;
  const moves = c.refiled + c.foldersRefiled;
  const leftovers = c.leftoversRemoved;
  const tidy = countTidy(c);
  const followed = summary.changed - tidy;

  record(worker(userId), {
    action: 'DRIVE_SYNC',
    entity: 'storage',
    entityId: ROOTS.assets ?? 'drive',
    label: parts.length
      ? `Picked up ${parts.join(' and ')} added in Google Drive`
      : leftovers && !(renames + moves)
        ? `Took ${leftovers} test-suite folder${leftovers === 1 ? '' : 's'} in the Drive bin off the folder lists`
        : followed > 0
          ? `Followed ${plural(followed, 'change')} made in Google Drive${tidy ? ` and tidied ${plural(tidy, 'library entry', 'library entries')}` : ''}`
          : `Tidied ${plural(tidy, 'library entry', 'library entries')} to match Google Drive`,
    after: c,
    meta: { trigger, mode: summary.mode, durationMs: summary.durationMs, review: summary.review },
  });

  // Everybody who tags things is told, not only administrators: the point of
  // the prompt is that somebody looks at the tags while the change is fresh.
  const changedRows = summary.review.changedFiles + summary.review.changedFolders;
  if (summary.adopted === 0 && changedRows === 0) return;

  // A busy afternoon in Drive is a pass every couple of minutes with something
  // in it. One notice is enough to send people to the review list, which always
  // holds everything outstanding; a fresh one every two minutes is noise.
  const recent = db.notifications.find((n) => n.meta?.kind === 'drive-sync'
    && Date.now() - Date.parse(n.createdAt) < NOTICE_GAP_MS);
  if (recent) return;

  const said = [];
  if (parts.length) said.push(`${parts.join(' and ')} added`);
  if (changedRows) said.push(`${plural(changedRows, 'file or folder', 'files and folders')} renamed, moved or replaced`);

  notify({
    audience: 'all',
    category: 'activity',
    level: 'info',
    title: `Google Drive: ${said.join('; ')}`,
    body: 'The library has followed these changes. Check their type and tags so they keep turning up in search — each one is marked until somebody reviews it.',
    link: '/review',
    meta: { kind: 'drive-sync', trigger, review: summary.review },
  });
}

/** Boot-time timer. Returns a stop function. */
export function startAutoSync() {
  if (!DRIVE_SYNC.enabled) return () => {};
  const tick = () => {
    syncDrive({ trigger: 'scheduled', mode: 'auto' })
      .catch((err) => console.error('[drive-sync]', err.message));
  };
  const timer = setInterval(tick, DRIVE_SYNC.intervalMs);
  if (timer.unref) timer.unref();
  setTimeout(tick, DRIVE_SYNC.firstRunDelayMs).unref?.();
  return () => clearInterval(timer);
}

import express from 'express';
import { db, persist, allAssets, assetContext } from '../db.js';
import { authenticate, requires, problem } from '../middleware/auth.js';
import { shape } from '../services/assets.js';
import { awaitingReview, fileNeedsReview, hasDriveChanges, isNewFromDrive, markReviewed, reviewReason } from '../services/review.js';
import { record } from '../services/audit.js';
import { syncState } from '../services/sync.js';
import * as storage from '../services/storage.js';
import { LIMITS, list } from '../util/validate.js';

// ── The review list ─────────────────────────────────────────────────────────
// Everything the Drive sync has added or changed that nobody has looked at
// since: new files and folders with a guessed type and an "Imported" tag, and
// tagged ones that were renamed, moved or replaced in Drive. One place to go
// through them, instead of hunting for badges across the library.

export const reviewRouter = express.Router();
reviewRouter.use(authenticate);

const GONE = new Set(['TRASHED', 'MISSING', 'OUTSIDE']);
const listedFolder = (f) => !f.deletedAt && !GONE.has(f.driveState);


/** When the thing a person is asked about happened, for sorting newest first. */
const changedAt = (row) => {
  const last = Array.isArray(row.driveChanges) && row.driveChanges.length
    ? row.driveChanges[row.driveChanges.length - 1].at
    : null;
  return Date.parse(last || row.createdAt || row.updatedAt || 0) || 0;
};

/** What is waiting, counted. Shared with the dashboard and the sidebar badge. */
export function reviewCounts() {
  const out = { newFiles: 0, changedFiles: 0, newFolders: 0, changedFolders: 0 };
  for (const { asset } of allAssets()) {
    if (!fileNeedsReview(asset)) continue;
    if (hasDriveChanges(asset)) out.changedFiles += 1;
    else out.newFiles += 1;
  }
  for (const folder of db.folders) {
    if (!listedFolder(folder) || !awaitingReview(folder)) continue;
    if (hasDriveChanges(folder)) out.changedFolders += 1;
    else out.newFolders += 1;
  }
  out.files = out.newFiles + out.changedFiles;
  out.folders = out.newFolders + out.changedFolders;
  out.total = out.files + out.folders;
  return out;
}

function folderRow(folder, byId, fileCounts) {
  const parent = folder.parentId ? byId.get(folder.parentId) : null;
  return {
    _id: folder._id,
    name: folder.name,
    description: folder.description ?? '',
    tags: folder.tags ?? [],
    parentId: folder.parentId ?? null,
    parentName: parent?.name ?? null,
    driveWebViewLink: folder.driveWebViewLink ?? null,
    createdAt: folder.createdAt,
    updatedAt: folder.updatedAt,
    assetCount: fileCounts.get(folder._id) ?? 0,
    awaitingReview: true,
    reviewReason: reviewReason(folder),
    driveChanges: folder.driveChanges ?? [],
  };
}

// Cheap enough to poll: the sidebar shows this number on every screen.
reviewRouter.get('/count', (_req, res) => {
  res.json({ ...reviewCounts(), driveUrl: storage.libraryUrl() });
});

reviewRouter.get('/', (req, res) => {
  const reason = ['new', 'changed'].includes(req.query.reason) ? req.query.reason : 'all';
  const q = String(req.query.q || '').trim().toLowerCase();
  const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);

  const wanted = (row) => {
    if (!awaitingReview(row)) return false;
    // Changed wins over New, as on the badge: a new file that was then moved
    // is listed with the moves.
    if (reason === 'new' && (hasDriveChanges(row) || !isNewFromDrive(row))) return false;
    if (reason === 'changed' && !hasDriveChanges(row)) return false;
    return true;
  };

  const files = allAssets()
    .filter(({ asset }) => wanted(asset) && fileNeedsReview(asset))
    .filter(({ asset, folder }) => !q
      || `${asset.displayName} ${asset.type} ${(asset.tags || []).join(' ')} ${folder?.name ?? ''}`.toLowerCase().includes(q))
    .sort((a, b) => changedAt(b.asset) - changedAt(a.asset));

  const byId = new Map(db.folders.map((f) => [f._id, f]));
  const fileCounts = new Map();
  for (const { asset } of allAssets()) {
    if (asset.folderId) fileCounts.set(asset.folderId, (fileCounts.get(asset.folderId) ?? 0) + 1);
  }
  const folders = db.folders
    .filter(listedFolder)
    .filter(wanted)
    .filter((f) => !q || `${f.name} ${(f.tags || []).join(' ')}`.toLowerCase().includes(q))
    .sort((a, b) => changedAt(b) - changedAt(a));

  const sync = syncState();
  res.json({
    counts: reviewCounts(),
    files: {
      total: files.length,
      page,
      limit,
      data: files.slice((page - 1) * limit, page * limit).map(shape),
    },
    // Folders are few next to files; the first page is all most libraries have.
    folders: {
      total: folders.length,
      data: folders.slice(0, 200).map((f) => folderRow(f, byId, fileCounts)),
    },
    sync: {
      lastFinishedAt: sync.lastFinishedAt,
      running: sync.running,
      driveReady: sync.driveReady,
    },
    driveUrl: storage.libraryUrl(),
  });
});

// Marks files and folders reviewed in one go — "these are right as they are".
reviewRouter.post('/done', requires('asset:edit'), (req, res) => {
  const assetCheck = list(req.body?.assetIds, { max: LIMITS.ids, itemMax: 80, field: 'assetIds' });
  if (assetCheck.problem) return problem(res, 422, 'Unprocessable Entity', assetCheck.problem);
  const folderCheck = list(req.body?.folderIds, { max: LIMITS.ids, itemMax: 80, field: 'folderIds' });
  if (folderCheck.problem) return problem(res, 422, 'Unprocessable Entity', folderCheck.problem);
  const assetIds = assetCheck.value ?? [];
  const folderIds = folderCheck.value ?? [];
  if (!assetIds.length && !folderIds.length) {
    return problem(res, 422, 'Unprocessable Entity', 'Name at least one file (assetIds) or folder (folderIds).');
  }

  const now = new Date().toISOString();
  let files = 0;
  let folders = 0;
  for (const id of assetIds) {
    const ctx = assetContext(id);
    if (ctx && markReviewed(ctx.asset, req.user.sub, now)) files += 1;
  }
  for (const id of folderIds) {
    const folder = db.folders.find((f) => f._id === id && !f.deletedAt);
    if (folder && markReviewed(folder, req.user.sub, now)) folders += 1;
  }

  if (files || folders) {
    persist();
    record(req, {
      action: 'REVIEW_DONE', entity: 'library', entityId: 'review',
      label: `Reviewed ${[
        files ? `${files} file${files === 1 ? '' : 's'}` : null,
        folders ? `${folders} folder${folders === 1 ? '' : 's'}` : null,
      ].filter(Boolean).join(' and ')} from Google Drive`,
      after: { assetIds, folderIds },
    });
  }
  res.json({ ok: true, reviewed: { files, folders }, counts: reviewCounts() });
});

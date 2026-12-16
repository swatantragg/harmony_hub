import express from 'express';
import v8 from 'node:v8';
import { db, persist, flushNow, allAssets } from '../db.js';
import { authenticate, requires, requireStepUp, problem } from '../middleware/auth.js';
import { runReconciliation, latestRun, healthSummary } from '../services/reconcile.js';
import { importDrive } from '../services/import-drive.js';
import { primeSyncState, syncDrive, syncState } from '../services/sync.js';
import { getRun, listRuns } from '../services/sync-history.js';
import { alert, record, notify, visibleTo } from '../services/audit.js';
import { context, shape } from '../services/assets.js';
import { arrivedFromDrive } from '../services/review.js';
import { findTestLeftovers, removeTestLeftovers } from '../services/leftovers.js';
import * as storage from '../services/storage.js';
import { connectionInfo } from '../db/mongo.js';
import { models } from '../db/models.js';
import {
  AUDIT_RETENTION_DAYS, CATALOGUE_LIMITS, DRIVE_ID, ENV, GOOGLE, GOOGLE_CONFIGURED,
  MIN_PASSWORD_LENGTH, ROOTS, SEED_PASSWORD, TRASH_DAYS,
} from '../config.js';
import { uuid, hashPassword } from '../util/crypto.js';
import { ROLES, PERMISSIONS, can, normaliseRole } from '../catalogue.js';
import { isSuperAdmin } from '../services/accounts.js';
import { invalidateSessions, passwordProblem } from './auth.js';
import { allTypes, resolveFamily } from '../services/vocabulary.js';
import { DETAIL_FIELDS, giveDetails } from '../services/folder-details.js';
import * as antivirus from '../services/antivirus.js';
import * as keepalive from '../services/keepalive.js';
import { LIMITS, email, fields, oneOf, str } from '../util/validate.js';
import { safeFilename, workbook } from '../util/xlsx.js';
import { csvRow } from '../util/spreadsheet.js';
import { isLiveShare } from '../util/shares.js';

export const adminRouter = express.Router();
adminRouter.use(authenticate);

adminRouter.get('/health', requires('admin:storage'), async (_req, res) => {
  const mongo = connectionInfo();
  const space = await storage.quota().catch(() => null);
  const scanner = antivirus.enabled()
    ? { enabled: true, ...(await antivirus.ping()), version: await antivirus.version() }
    : { enabled: false };
  const drive = storage.driveStatus();

  // The catalogue is resident in this process and search is an O(n) pass over
  // it, so its size is an operational number, not a curiosity. Reported here so
  // the point where that stops scaling is noticed when it is crossed rather
  // than when a page starts timing out. `npm run measure` says more.
  const assetCount = allAssets().length;
  const catalogue = {
    assets: assetCount,
    warnAssets: CATALOGUE_LIMITS.warnAssets,
    rewriteAssets: CATALOGUE_LIMITS.rewriteAssets,
    verdict: assetCount >= CATALOGUE_LIMITS.rewriteAssets
      ? 'REWRITE'
      : assetCount >= CATALOGUE_LIMITS.warnAssets ? 'WARN' : 'HOLD',
  };

  res.json({
    ok: mongo.readyState === 1 && GOOGLE_CONFIGURED && drive.ok,
    drive,
    catalogue,
    scanner,
    env: ENV,
    uptime: process.uptime(),
    // Whether the server needs more memory is a number, not a guess: resident
    // size against the instance, and the JS heap against the limit V8 enforces.
    memory: (() => {
      const mb = (bytes) => Math.round(bytes / 1048576);
      const { rss, heapUsed } = process.memoryUsage();
      return { rssMB: mb(rss), heapUsedMB: mb(heapUsed), heapLimitMB: mb(v8.getHeapStatistics().heap_size_limit) };
    })(),
    keepAlive: keepalive.status(),
    node: process.version,
    mongo: { db: mongo.db, host: mongo.host, connected: mongo.readyState === 1 },
    storage: {
      provider: 'google-drive',
      authMode: GOOGLE.mode,
      configured: GOOGLE_CONFIGURED,
      sharedDrive: Boolean(DRIVE_ID),
      rootFolderId: ROOTS.root,
      assetsFolderId: ROOTS.assets,
      account: space?.account ?? null,
    },
  });
});

adminRouter.get('/storage/quota', requires('admin:storage'), async (_req, res) => {
  try {
    const quota = await storage.quota();
    const rows = allAssets();
    const libraryBytes = rows.reduce((n, { asset }) => n + (asset.drive?.sizeBytes ?? 0), 0);
    res.json({
      ...storage.withLibraryUsage(quota, { libraryBytes, libraryFileCount: rows.length }),
      mode: GOOGLE.mode,
      sharedDrive: Boolean(DRIVE_ID),
      rootFolderId: ROOTS.root,
    });
  } catch (err) {
    return problem(res, 502, 'Bad Gateway', `Google Drive would not report its quota: ${err.message}`);
  }
});

adminRouter.get('/storage/health', requires('admin:storage'), async (_req, res) => {
  const summary = healthSummary();
  const rows = allAssets();
  const attention = rows
    .filter(({ asset }) => ['MISSING', 'MISMATCH', 'TRASHED', 'UNVERIFIED'].includes(asset.availability?.status))
    .map(shape)
    .sort((a, b) => {
      const rank = { MISSING: 0, TRASHED: 1, MISMATCH: 2, UNVERIFIED: 3 };
      return rank[a.availability.status] - rank[b.availability.status];
    })
    .slice(0, 50);

  const byFamily = {};
  const byFolder = {};
  let libraryBytes = 0;
  for (const row of rows) {
    const { asset, folder } = row;
    libraryBytes += asset.drive?.sizeBytes || 0;
    byFamily[asset.family] = byFamily[asset.family] || { count: 0, bytes: 0 };
    byFamily[asset.family].count += 1;
    byFamily[asset.family].bytes += asset.drive?.sizeBytes || 0;

    const name = folder?.name ?? 'Library root';
    byFolder[name] = byFolder[name] || { count: 0, bytes: 0 };
    byFolder[name].count += 1;
    byFolder[name].bytes += asset.drive?.sizeBytes || 0;
  }

  const raw = await storage.quota().catch(() => null);
  // The space bar splits the whole allowance into used slices plus what is
  // left. Without the breakdown every catalogued byte belonged to no slice at
  // all, so a Drive with 1.4 TB in it drew as an almost-empty bar next to the
  // words "623 GB free" — two contradictory readings of the same number.
  const quota = raw && storage.withLibraryUsage(raw, { libraryBytes, libraryFileCount: rows.length });

  res.json({
    ...summary,
    attention,
    byFamily,
    byFolder,
    quota,
    storage: {
      provider: 'Google Drive',
      mode: GOOGLE.mode,
      configured: GOOGLE_CONFIGURED,
      account: quota?.account ?? null,
      sharedDriveId: DRIVE_ID,
      rootFolderId: ROOTS.root,
      folders: ROOTS,
      trashRecoverableForDays: TRASH_DAYS,
    },
    lastRunFull: latestRun(),
  });
});

adminRouter.post('/storage/reconcile', requires('admin:storage'), async (req, res) => {
  const run = await runReconciliation(req, { trigger: 'manual', mirror: true });
  res.json(run);
});

// Whole-drive mode only widens what Drive exposes. Files that were already in the
// account have no catalogue row, so nothing lists them until they are imported.
adminRouter.post('/storage/import', requires('admin:storage'), async (req, res) => {
  const dryRun = req.body?.dryRun === true;
  const summary = await importDrive({ dryRun, userId: req.user.sub });
  if (!dryRun) {
    await flushNow();
    record(req, {
      action: 'DRIVE_IMPORT',
      entity: 'storage',
      entityId: ROOTS.assets,
      detail: `Imported ${summary.imported.assets} files and ${summary.imported.folders} folders from Drive.`,
    });
  }
  res.json(summary);
});

// The library reads MongoDB, so it only ever shows what has been catalogued.
// This pulls anything added to Drive from outside the app into the catalogue —
// the same pass the timer runs, exposed so a person can ask for it now.
//
// `wait: false` starts the run (or joins the one already going) and answers at
// once with its id; the screen then polls GET /storage/sync for progress until
// `lastFinishedRunId` reaches it. A full walk of a big Drive takes longer than
// the server lets one request live, and a request that died at that limit was
// a sync button that silently did nothing.
adminRouter.post('/storage/sync', requires('admin:storage'), async (req, res) => {
  const job = syncDrive({
    userId: req.user.sub,
    trigger: 'manual',
    mode: req.body?.full === true ? 'full' : 'auto',
  });
  const runId = job.runId ?? null;

  if (req.body?.wait === false) {
    job.catch(() => null);
    return res.status(202).json({ runId, state: syncState() });
  }

  try {
    const summary = await job;
    if (summary.changed > 0) await flushNow();
    res.json({ ...summary, runId, state: syncState() });
  } catch (err) {
    // An async throw here used to leave the request hanging until the browser
    // gave up — the button just spun.
    problem(res, 502, 'Bad Gateway', `The sync with Google Drive failed: ${err.message}`, { runId, state: syncState() });
  }
});

adminRouter.get('/storage/sync', requires('admin:storage'), async (_req, res) => {
  await primeSyncState();
  res.json(syncState());
});

// What each sync did, file by file — behind "Last synced …".
adminRouter.get('/storage/sync/history', requires('admin:storage'), async (req, res) => {
  const limit = Number.parseInt(req.query.limit, 10) || 20;
  const before = typeof req.query.before === 'string' && req.query.before ? req.query.before : null;
  try {
    res.json({ data: await listRuns({ limit, before }) });
  } catch (err) {
    problem(res, 503, 'Service Unavailable', `The sync history could not be read: ${err.message}`);
  }
});

adminRouter.get('/storage/sync/history/:id', requires('admin:storage'), async (req, res) => {
  try {
    const run = await getRun(req.params.id);
    if (!run) return problem(res, 404, 'Not Found', 'No sync with that id is in the history.');
    res.json(run);
  } catch (err) {
    problem(res, 503, 'Service Unavailable', `The sync history could not be read: ${err.message}`);
  }
});

// Folders the automated test suite left in the live Drive before its server
// was cut off from it. See services/leftovers.js for what qualifies.
adminRouter.get('/storage/test-leftovers', requires('admin:storage'), async (_req, res) => {
  try {
    res.json(await findTestLeftovers());
  } catch (err) {
    return problem(res, 502, 'Bad Gateway', `Google Drive would not list its folders: ${err.message}`);
  }
});

adminRouter.post('/storage/test-leftovers/remove', requires('admin:storage'), async (req, res) => {
  // Both sides or neither: taking a folder out of the lists here while it
  // stays in Drive would only move the litter somewhere nobody looks.
  if (!storage.driveReady()) {
    return problem(res, 503, 'Service Unavailable',
      'Google Drive is not reachable, so nothing was removed. Try again once it answers.', { degraded: true });
  }
  let out;
  try {
    out = await removeTestLeftovers();
  } catch (err) {
    return problem(res, 502, 'Bad Gateway', `Google Drive would not list its folders: ${err.message}`);
  }
  if (out.removed.length) {
    record(req, {
      action: 'TEST_LEFTOVERS_REMOVE',
      entity: 'storage',
      entityId: 'test-leftovers',
      label: `Removed ${out.removed.length} empty folder${out.removed.length === 1 ? '' : 's'} the test suite had left in Google Drive`,
      after: { names: out.removed.map((f) => f.name) },
      meta: { trashedInDrive: out.removed.filter((f) => f.inDrive).length, failed: out.failed, skipped: out.skipped.length },
    });
  }
  res.json({
    removed: out.removed.length,
    trashedInDrive: out.removed.filter((f) => f.inDrive).length,
    removedFromLibrary: out.removed.reduce((n, f) => n + f.folderIds.length, 0),
    failed: out.failed,
    skipped: out.skipped.map((f) => ({ name: f.name, reason: f.blocked })),
    recoverableForDays: TRASH_DAYS,
  });
});

adminRouter.get('/storage/runs', requires('admin:storage'), (_req, res) => {
  res.json({ data: db.reconciliationRuns, total: db.reconciliationRuns.length });
});

const REMEDIATIONS = [
  'accept-storage-truth', 'accept-drive-name', 'restore-catalogue-name', 'follow-drive-folder',
  'move-back', 'untrash', 'mark-lost', 'adopt', 'adopt-folder', 'quarantine', 'delete-orphan', 'accept',
];

adminRouter.post('/storage/findings/:findingId/resolve', requires('admin:storage'), async (req, res) => {
  const run = latestRun();
  const finding = run?.findings.find((f) => f._id === req.params.findingId);
  if (!finding) return problem(res, 404, 'Not Found', 'That finding is not part of the latest run.');

  const check = fields(req.body || {}, {
    action: (v) => oneOf(v, REMEDIATIONS, { field: 'action', required: true }),
    songId: (v) => str(v, { max: 80, field: 'songId' }),
    assetType: (v) => str(v, { max: 80, field: 'assetType' }),
  });
  if (!check.ok) return problem(res, 422, 'Unprocessable Entity', check.problem);
  const action = check.value.action;
  const fileId = finding.fileId ?? finding.key;

  const complete = (note) => {
    finding.resolvedAt = new Date().toISOString();
    finding.resolution = { action, note, by: req.user.name };
    persist();
    record(req, {
      action: 'DRIFT_REMEDIATE', entity: 'storage', entityId: finding._id,
      label: `${action} — ${finding.displayName}`, before: { kind: finding.kind }, after: { note },
    });
    return res.json({ ok: true, finding, note });
  };

  try {
    switch (action) {
      case 'accept-storage-truth': {
        const ctx = context(finding.assetId);
        if (!ctx) return problem(res, 404, 'Not Found', 'The asset no longer exists.');
        const drive = await storage.stat(ctx.asset.drive.fileId);
        ctx.asset.drive = { ...ctx.asset.drive, ...drive };
        ctx.asset.mimeType = drive.mimeType;
        if (drive.durationSec != null) ctx.asset.durationSec = drive.durationSec;
        if (drive.dimensions) ctx.asset.dimensions = drive.dimensions;
        await storage.verifyAsset(ctx.asset);
        return complete('Catalogue record updated to match Google Drive.');
      }

      case 'accept-drive-name': {
        const ctx = context(finding.assetId);
        if (!ctx) return problem(res, 404, 'Not Found', 'The asset no longer exists.');
        const drive = await storage.stat(ctx.asset.drive.fileId);
        const before = ctx.asset.displayName;
        ctx.asset.displayName = drive.name;
        ctx.asset.drive = { ...ctx.asset.drive, ...drive };
        ctx.asset.renamedAt = new Date().toISOString();
        return complete(`Catalogue renamed “${before}” → “${drive.name}” to match Drive.`);
      }

      case 'restore-catalogue-name': {
        const ctx = context(finding.assetId);
        if (!ctx) return problem(res, 404, 'Not Found', 'The asset no longer exists.');
        const drive = await storage.rename(ctx.asset.drive.fileId, ctx.asset.displayName);
        ctx.asset.drive = { ...ctx.asset.drive, ...drive };
        return complete(`Google Drive file renamed back to “${ctx.asset.displayName}”.`);
      }

      case 'follow-drive-folder': {
        const ctx = context(finding.assetId);
        if (!ctx) return problem(res, 404, 'Not Found', 'The asset no longer exists.');
        const parentId = finding.actual;
        let folder = db.folders.find((f) => f.driveFolderId === parentId && !f.deletedAt);
        if (!folder && parentId && parentId !== ROOTS.assets) {
          const now = new Date().toISOString();
          folder = {
            _id: `folder_${uuid().slice(0, 8)}`,
            name: finding.actualFolderName || 'Adopted folder',
            description: 'Adopted from Google Drive during reconciliation.',
            tags: [], parentId: null,
            driveFolderId: parentId, driveWebViewLink: null,
            songId: null, artistId: null,
            createdBy: req.user.sub, createdAt: now, updatedAt: now, deletedAt: null,
            ...arrivedFromDrive(),
          };
          db.folders.unshift(folder);
        }
        ctx.asset.folderId = folder?._id ?? null;
        ctx.asset.drive.parentId = parentId;
        ctx.asset.drive.path = `${folder?.name ? `${folder.name}/` : ''}${ctx.asset.displayName}`;
        giveDetails([ctx], { take: true, tags: true });
        return complete(folder ? `Filed under “${folder.name}” to match Drive.` : 'Returned to the library root to match Drive.');
      }

      case 'move-back': {
        const ctx = context(finding.assetId);
        if (!ctx) return problem(res, 404, 'Not Found', 'The asset no longer exists.');
        const folder = ctx.asset.folderId ? db.folders.find((f) => f._id === ctx.asset.folderId) : null;
        const drive = await storage.move(ctx.asset.drive.fileId, {
          toParentId: folder?.driveFolderId || ROOTS.assets,
          fromParentId: finding.actual,
        });
        ctx.asset.drive = { ...ctx.asset.drive, ...drive };
        return complete(`Moved back into “${folder?.name ?? 'the library root'}” in Drive.`);
      }

      case 'untrash': {
        const ctx = context(finding.assetId);
        if (!ctx) return problem(res, 404, 'Not Found', 'The asset no longer exists.');
        const drive = await storage.untrash(ctx.asset.drive.fileId);
        ctx.asset.drive = { ...ctx.asset.drive, ...drive };
        await storage.verifyAsset(ctx.asset);
        return complete('Restored from the Google Drive trash.');
      }

      case 'mark-lost': {
        const ctx = context(finding.assetId);
        if (!ctx) return problem(res, 404, 'Not Found', 'The asset no longer exists.');
        ctx.asset.availability = {
          status: 'MISSING', lastCheckedAt: new Date().toISOString(),
          lastVerifiedAt: ctx.asset.availability?.lastVerifiedAt ?? null,
          checkMethod: 'FILES_GET', detail: 'Marked permanently lost by an administrator. Put the file back in Google Drive to replace it.',
        };
        ctx.asset.permanentlyLost = true;
        return complete('Asset flagged as permanently lost.');
      }

      case 'adopt': {
        const songId = req.body?.songId;
        const song = songId ? db.songs.find((s) => s._id === songId) : null;
        if (songId && !song) return problem(res, 422, 'Unprocessable Entity', 'That song no longer exists.');
        const drive = await storage.stat(fileId);
        if (allAssets().some((r) => r.asset.drive?.fileId === fileId)) {
          return complete('That file is already in the catalogue.');
        }
        if (storage.isBlockedType(drive.mimeType) || storage.isBlockedExtension(drive.name)) {
          return problem(
            res, 422, 'Unprocessable Entity',
            `“${drive.name}” is a type the library does not accept (${drive.mimeType}). Quarantine it instead.`,
          );
        }
        const requestedType = req.body?.assetType || 'Master Audio';
        const assetType = allTypes().some((t) => t.type === requestedType) ? requestedType : 'Master Audio';
        const now = new Date().toISOString();
        // A copy made in Drive carries the id of the file it was copied from.
        const marked = drive.appProperties?.assetId;
        const assetId = marked && !context(marked) ? marked : uuid();
        const folder = db.folders.find((f) => f.driveFolderId === drive.parentId && !f.deletedAt) ?? null;

        const asset = {
          assetId,
          displayName: drive.name,
          originalName: drive.name,
          description: 'Adopted from Google Drive during reconciliation.',
          type: assetType, family: resolveFamily(assetType), format: '',
          folderId: folder?._id ?? null,
          drive: { ...drive, path: `${folder?.name ? `${folder.name}/` : ''}${drive.name}` },
          availability: { status: 'AVAILABLE', lastCheckedAt: now, lastVerifiedAt: now, checkMethod: 'FILES_GET', detail: null },
          lastHead: null, versionGroupId: `vg_${assetId.slice(0, 8)}`, version: 'V1', isCurrent: true, supersedes: null,
          mimeType: drive.mimeType, durationSec: drive.durationSec, dimensions: drive.dimensions,
          tags: [], checksumSHA256: drive.sha256,
          uploadedBy: req.user.sub, createdAt: now, updatedAt: now, renamedAt: null, deletedAt: null, relocateStatus: null,
          ...arrivedFromDrive(),
        };
        (song ? song.assets : db.unfiled).push(asset);
        // Starts from its folder's details, except a type chosen for it here.
        const row = { asset, song };
        giveDetails([row], {
          tags: true, fields: req.body?.assetType ? DETAIL_FIELDS.filter((f) => f !== 'type') : DETAIL_FIELDS,
        });
        void storage.syncMetadata(asset, { song: row.song, folder, renameFile: false });
        return complete(row.song ? `Adopted into “${row.song.title}”.` : 'Adopted as a loose library file.');
      }

      case 'adopt-folder': {
        const drive = await storage.stat(fileId);
        if (db.folders.some((f) => f.driveFolderId === fileId && !f.deletedAt)) {
          return complete('That folder is already in the catalogue.');
        }
        const now = new Date().toISOString();
        const folder = {
          _id: `folder_${uuid().slice(0, 8)}`,
          name: drive.name,
          description: 'Adopted from Google Drive during reconciliation.',
          tags: [],
          parentId: db.folders.find((f) => f.driveFolderId === drive.parentId && !f.deletedAt)?._id ?? null,
          driveFolderId: fileId, driveWebViewLink: drive.webViewLink,
          songId: null, artistId: null,
          createdBy: req.user.sub, createdAt: now, updatedAt: now, deletedAt: null,
          ...arrivedFromDrive(),
        };
        db.folders.unshift(folder);
        return complete(`Adopted “${drive.name}”. Run the check again to adopt the files inside it.`);
      }

      case 'quarantine': {
        if (!ROOTS.quarantine) {
          return problem(res, 422, 'Unprocessable Entity', 'There is no Quarantine folder when the library is the whole Drive. Move the file in Google Drive, or bin it.');
        }
        const drive = await storage.move(fileId, { toParentId: ROOTS.quarantine, fromParentId: null });
        return complete(`Moved to the Quarantine folder in Drive (${drive.name}).`);
      }

      case 'delete-orphan': {
        await storage.trash(fileId);
        return complete(`Moved to the Google Drive trash. Recoverable for ${TRASH_DAYS} days.`);
      }

      case 'accept':
        return complete('Accepted — no action needed.');

      default:
        return problem(res, 422, 'Unprocessable Entity', 'Unknown remediation action.');
    }
  } catch (err) {
    return problem(res, 502, 'Bad Gateway', `Google Drive refused the remediation: ${err.message}`);
  } finally {
    persist();
  }
});

function activityQuery(query) {
  const { action, userId, entity, q, from, to } = query;
  const fromMs = from ? Date.parse(`${from}T00:00:00`) : null;
  const toMs = to ? Date.parse(`${to}T23:59:59.999`) : null;
  return {
    action: action ? String(action) : null,
    userId: userId ? String(userId) : null,
    entity: entity ? String(entity) : null,
    q: q ? String(q) : null,
    from: from ? String(from) : null,
    to: to ? String(to) : null,
    fromMs: fromMs != null && !Number.isNaN(fromMs) ? fromMs : null,
    toMs: toMs != null && !Number.isNaN(toMs) ? toMs : null,
    active: Boolean(action || userId || entity || q || from || to),
  };
}

const matchesActivity = (f) => (e) => {
  if (f.action && e.action !== f.action) return false;
  if (f.userId && e.userId !== f.userId) return false;
  if (f.entity && e.entity !== f.entity) return false;
  if (f.q && !`${e.label} ${e.userName} ${e.action}`.toLowerCase().includes(f.q.toLowerCase())) return false;
  const at = Date.parse(e.timestamp);
  if (f.fromMs != null && at < f.fromMs) return false;
  if (f.toMs != null && at > f.toMs) return false;
  return true;
};

const ACTIVITY_SORTERS = {
  newest: (a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp),
  oldest: (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp),
  person: (a, b) => a.userName.localeCompare(b.userName) || Date.parse(b.timestamp) - Date.parse(a.timestamp),
  personDesc: (a, b) => b.userName.localeCompare(a.userName) || Date.parse(b.timestamp) - Date.parse(a.timestamp),
  label: (a, b) => String(a.label).localeCompare(String(b.label)),
  labelDesc: (a, b) => String(b.label).localeCompare(String(a.label)),
};

const activitySort = (value) => (typeof value === 'string' && Object.hasOwn(ACTIVITY_SORTERS, value) ? value : 'newest');

adminRouter.get('/activity', requires('admin:activity'), (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(5000, Math.max(1, Number(req.query.limit) || 50));

  const filters = activityQuery(req.query);
  const rows = db.activityLog.filter(matchesActivity(filters));

  const sort = activitySort(req.query.sort);
  const sorted = [...rows].sort(ACTIVITY_SORTERS[sort]);

  res.json({
    data: sorted.slice((page - 1) * limit, page * limit),
    total: sorted.length,
    page,
    limit,
    sort,
    hasMore: page * limit < sorted.length,
    actions: [...new Set(db.activityLog.map((e) => e.action))].sort(),
    earliest: db.activityLog.length
      ? db.activityLog.reduce((min, e) => (e.timestamp < min ? e.timestamp : min), db.activityLog[0].timestamp)
      : null,
  });
});


const MAX_EXPORT_ROWS = 20_000;

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function activityMongoFilter(f) {
  const where = {};
  if (f.action) where.action = f.action;
  if (f.userId) where.userId = f.userId;
  if (f.entity) where.entity = f.entity;
  if (f.fromMs != null || f.toMs != null) {
    where.timestamp = {};
    if (f.fromMs != null) where.timestamp.$gte = new Date(f.fromMs).toISOString();
    if (f.toMs != null) where.timestamp.$lte = new Date(f.toMs).toISOString();
  }
  if (f.q) {
    const like = { $regex: escapeRegex(f.q), $options: 'i' };
    where.$or = [{ label: like }, { userName: like }, { action: like }];
  }
  return where;
}

const asText = (value) => {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};

const COLUMNS = [
  { key: 'timestamp', header: 'When (UTC, ISO 8601)', width: 26 },
  { key: 'date', header: 'Date', width: 12 },
  { key: 'time', header: 'Time', width: 11 },
  { key: 'userName', header: 'Who', width: 22 },
  { key: 'userRole', header: 'Role', width: 10 },
  { key: 'action', header: 'Action', width: 26 },
  { key: 'label', header: 'What happened', width: 52 },
  { key: 'entity', header: 'Entity', width: 12 },
  { key: 'entityId', header: 'Entity id', width: 26 },
  { key: 'before', header: 'Before', width: 44 },
  { key: 'after', header: 'After', width: 44 },
  { key: 'meta', header: 'Details', width: 40 },
  { key: 'ip', header: 'IP address', width: 18 },
  { key: 'socketIp', header: 'Socket address', width: 18 },
  { key: 'forwardedFor', header: 'Forwarded-for (when it disagreed)', width: 26 },
  { key: 'userAgent', header: 'Device', width: 46 },
  { key: 'userId', header: 'Account id', width: 22 },
];

const toRow = (e) => {
  const at = new Date(e.timestamp);
  const valid = !Number.isNaN(at.getTime());
  return {
    timestamp: e.timestamp ?? '',
    date: valid ? at.toISOString().slice(0, 10) : '',
    time: valid ? at.toISOString().slice(11, 19) : '',
    userName: e.userName ?? '',
    userRole: e.userRole ?? '',
    action: e.action ?? '',
    label: e.label ?? '',
    entity: e.entity ?? '',
    entityId: e.entityId ?? '',
    before: asText(e.before),
    after: asText(e.after),
    meta: asText(e.meta),
    ip: e.ip ?? '',
    socketIp: e.socketIp ?? '',
    forwardedFor: e.forwardedFor ?? '',
    userAgent: e.userAgent ?? '',
    userId: e.userId ?? '',
  };
};

/** Everything both export formats need, gathered once. */
async function activityExport(req, extension) {
  const filters = activityQuery(req.query);
  const sort = activitySort(req.query.sort);

  let rows;
  let source = 'archive';
  try {
    rows = await models.activityLog
      .find(activityMongoFilter(filters))
      .sort({ timestamp: -1 })
      .limit(MAX_EXPORT_ROWS + 1)
      .lean()
      .exec();
  } catch {
    rows = db.activityLog.filter(matchesActivity(filters));
    source = 'in-memory tail (the database could not be read)';
  }

  const truncated = rows.length > MAX_EXPORT_ROWS;
  if (truncated) rows = rows.slice(0, MAX_EXPORT_ROWS);
  const sorted = [...rows].sort(ACTIVITY_SORTERS[sort]);

  const at = new Date();
  const stamp = at.toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const range = filters.from || filters.to
    ? `-${filters.from || 'start'}-to-${filters.to || 'now'}`
    : '';
  return {
    filters, sort, sorted, truncated, source, at,
    filename: safeFilename(`gcloud-activity${range}-${stamp}.${extension}`),
  };
}

/** The audit trail as CSV, for anything that would rather parse than open. */
adminRouter.get('/activity/export.csv', requires('admin:activity'), async (req, res) => {
  const { filters, sort, sorted, truncated, filename } = await activityExport(req, 'csv');

  const lines = [
    csvRow(COLUMNS.map((c) => c.header)),
    ...sorted.map(toRow).map((row) => csvRow(COLUMNS.map((c) => row[c.key]))),
  ];
  const body = Buffer.from(`﻿${lines.join('\r\n')}\r\n`, 'utf8');

  record(req, {
    action: 'ACTIVITY_EXPORT', entity: 'activity', entityId: 'export',
    label: `Exported ${sorted.length} activity ${sorted.length === 1 ? 'entry' : 'entries'} to CSV`,
    after: { rows: sorted.length, truncated, sort, format: 'csv', filters },
  });

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
  res.setHeader('Content-Length', String(body.length));
  res.setHeader('Cache-Control', 'no-store');
  res.send(body);
});

adminRouter.get('/activity/export.xlsx', requires('admin:activity'), async (req, res) => {
  const { filters, sort, sorted, truncated, source, at, filename } = await activityExport(req, 'xlsx');

  const details = [
    ['Exported at', at.toISOString()],
    ['Exported by', `${req.user.name} (${req.user.role})`],
    ['Rows in this file', sorted.length],
    ['Source', source === 'archive' ? 'Full audit archive' : source],
    ['Order', sort],
    ['Search text', filters.q || '— none —'],
    ['Action', filters.action || 'Every action'],
    ['Entity', filters.entity || 'Every entity'],
    ['Person (account id)', filters.userId || 'Everybody'],
    ['From date', filters.from || '— no lower bound —'],
    ['To date', filters.to ? `${filters.to} (inclusive of the whole day)` : '— no upper bound —'],
    ['Retention', `Entries older than ${AUDIT_RETENTION_DAYS} days are deleted automatically.`],
  ];
  if (truncated) {
    details.push([
      'Truncated',
      `This export hit the ${MAX_EXPORT_ROWS.toLocaleString('en-GB')}-row ceiling — there are more entries matching these filters. Narrow the date range and export again.`,
    ]);
  }

  const file = workbook([
    { name: 'Activity', columns: COLUMNS, rows: sorted.map(toRow) },
    {
      name: 'Export details',
      columns: [{ key: 'setting', header: 'Setting', width: 24 }, { key: 'value', header: 'Value', width: 76 }],
      rows: details.map(([setting, value]) => ({ setting, value })),
      filter: false,
    },
  ], { createdAt: at });

  record(req, {
    action: 'ACTIVITY_EXPORT',
    entity: 'activity',
    entityId: 'export',
    label: `Exported ${sorted.length} activity ${sorted.length === 1 ? 'entry' : 'entries'} to Excel`,
    after: {
      rows: sorted.length, truncated, sort,
      filters: {
        q: filters.q, action: filters.action, entity: filters.entity,
        userId: filters.userId, from: filters.from, to: filters.to,
      },
    },
  });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
  res.setHeader('Content-Length', String(file.length));
  res.setHeader('Cache-Control', 'no-store');
  res.send(file);
});

const publicUser = (u) => ({
  _id: u._id, name: u.name, email: u.email, role: normaliseRole(u.role),
  status: u.status, lastLoginAt: u.lastLoginAt, createdAt: u.createdAt,
  mustChangePassword: Boolean(u.mustChangePassword),
  locked: u.lockedUntil ? Date.parse(u.lockedUntil) > Date.now() : false,
  lockedUntil: u.lockedUntil ?? null,
  permissions: PERMISSIONS[normaliseRole(u.role)],
  google: u.google ? { email: u.google.email, linkedAt: u.google.linkedAt } : null,
});

const admins = () => db.users.filter((u) => normaliseRole(u.role) === 'Admin' && u.status === 'active');

// Worded as an ordinary permission refusal on purpose: to another administrator
// the super administrator is one more Admin, and this must not say otherwise.
const NOT_PERMITTED = 'You do not have permission to change this account.';

/**
 * Refuses a change to the super administrator's account made by anybody else.
 * Returns true when it has answered the request.
 */
function protectSuperAdmin(req, res, user) {
  if (!isSuperAdmin(user) || isSuperAdmin(req.user)) return false;
  problem(res, 403, 'Forbidden', NOT_PERMITTED);
  return true;
}

function attachments() {
  const uploads = new Map();
  for (const { asset } of allAssets({ includeDeleted: true })) {
    if (!asset.uploadedBy) continue;
    uploads.set(asset.uploadedBy, (uploads.get(asset.uploadedBy) ?? 0) + 1);
  }
  const shares = new Map();
  for (const s of db.shares) {
    if (!s.createdBy || !isLiveShare(s)) continue;
    shares.set(s.createdBy, (shares.get(s.createdBy) ?? 0) + 1);
  }
  return { uploads, shares };
}

adminRouter.get('/users', requires('admin:users'), (req, res) => {
  const { uploads, shares } = attachments();
  const superViewer = isSuperAdmin(req.user);
  res.json({
    data: db.users.map((u) => ({
      ...publicUser(u),
      uploadCount: uploads.get(u._id) ?? 0,
      activeShareCount: shares.get(u._id) ?? 0,
      // Only the super administrator is shown which row is theirs.
      ...(superViewer && isSuperAdmin(u) ? { superAdmin: true } : {}),
    })),
    canResetPasswords: superViewer,
    roles: ROLES,
    permissionMatrix: PERMISSIONS,
    minPasswordLength: MIN_PASSWORD_LENGTH,
  });
});

adminRouter.post('/users', requires('admin:users'), async (req, res) => {
  const check = fields(req.body || {}, {
    name: (v) => str(v, { max: LIMITS.name, field: 'name', required: true }),
    email: (v) => email(v, { field: 'email', required: true }),
    role: (v) => oneOf(v, ROLES, { field: 'role', fallback: 'User' }),
    password: (v) => str(v, { max: 200, field: 'password' }),
  });
  if (!check.ok) return problem(res, 422, 'Unprocessable Entity', check.problem);
  const { name, role, password } = check.value;
  const address = check.value.email;
  if (db.users.some((u) => u.email.toLowerCase() === address)) {
    return problem(res, 409, 'Conflict', 'That email address already has an account.');
  }

  const initial = password || SEED_PASSWORD;
  const invalid = await passwordProblem(initial, { email: address, name });
  if (invalid) return problem(res, 422, 'Unprocessable Entity', invalid);
  const passwordHash = await hashPassword(initial);
  // Looked up again after the waiting above: the same form sent twice is one account.
  if (db.users.some((u) => u.email.toLowerCase() === address)) {
    return problem(res, 409, 'Conflict', 'That email address already has an account.');
  }

  const user = {
    _id: `user_${uuid().slice(0, 8)}`,
    name,
    email: address,
    passwordHash,
    role,
    status: 'active',
    mustChangePassword: true,
    passwordChangedAt: null,
    tokenVersion: 0,
    failedLogins: 0,
    lockedUntil: null,
    createdAt: new Date().toISOString(),
    createdBy: req.user.sub,
    lastLoginAt: null,
  };
  db.users.push(user);
  persist();
  alert(req, { action: 'USER_CREATE', entity: 'user', entityId: user._id, label: `Created ${user.name} (${user.role})` });
  res.status(201).json(publicUser(user));
});

const STATUSES = ['active', 'suspended'];

adminRouter.patch('/users/:id', requires('admin:users'), async (req, res) => {
  const user = db.users.find((u) => u._id === req.params.id);
  if (!user) return problem(res, 404, 'Not Found', 'No user with that id.');
  if (protectSuperAdmin(req, res, user)) return;

  const nextRole = req.body?.role && ROLES.includes(req.body.role) ? req.body.role : null;
  if (req.body?.role && !nextRole) {
    return problem(res, 422, 'Unprocessable Entity', `Role must be one of: ${ROLES.join(', ')}.`);
  }
  const nextStatus = req.body?.status ?? null;
  if (nextStatus && !STATUSES.includes(nextStatus)) {
    return problem(res, 422, 'Unprocessable Entity', `Status must be one of: ${STATUSES.join(', ')}.`);
  }
  // The super administrator cannot step down either: the account that can reset
  // everybody else's password has to stay an active Admin.
  if (isSuperAdmin(user) && ((nextRole && nextRole !== 'Admin') || (nextStatus && nextStatus !== 'active'))) {
    return problem(res, 409, 'Conflict', 'Your own account stays an active Admin. Its role and access cannot be changed.');
  }

  const losingAdmin =
    normaliseRole(user.role) === 'Admin'
    && ((nextRole && nextRole !== 'Admin') || (nextStatus && nextStatus !== 'active'));
  if (losingAdmin && admins().length <= 1) {
    return problem(
      res, 409, 'Conflict',
      'This is the only administrator. Give somebody else the Admin role first — otherwise no account could add one back.',
    );
  }

  const before = { role: normaliseRole(user.role), status: user.status };
  if (nextRole) user.role = nextRole;
  if (nextStatus) user.status = nextStatus;

  const changed = before.role !== normaliseRole(user.role) || before.status !== user.status;
  if (changed) {
    await invalidateSessions(user, nextStatus === 'suspended' ? 'account-suspended' : 'role-changed');
    await flushNow().catch(() => null);
  }

  persist();
  alert(req, {
    action: 'USER_UPDATE', entity: 'user', entityId: user._id,
    label: `Updated ${user.name}`, before, after: { role: normaliseRole(user.role), status: user.status },
    meta: { sessionsRevoked: changed },
  });
  res.json(publicUser(user));
});

// Only the super administrator resets passwords. Any administrator who could
// would be able to take over any other account, theirs included.
const superAdminOnly = (req, res, next) =>
  (isSuperAdmin(req.user) ? next() : problem(res, 403, 'Forbidden', 'You do not have permission to reset passwords.'));

adminRouter.post('/users/:id/reset-password', requires('admin:users'), superAdminOnly, requireStepUp('Resetting a password'), async (req, res) => {
  const user = db.users.find((u) => u._id === req.params.id);
  if (!user) return problem(res, 404, 'Not Found', 'No user with that id.');
  if (user._id === req.user.sub) {
    return problem(res, 409, 'Conflict', 'Change your own password from your profile instead.');
  }

  const supplied = str(req.body?.password, { max: 200, field: 'password', required: true });
  if (supplied.problem) return problem(res, 422, 'Unprocessable Entity', supplied.problem);
  const initial = supplied.value;
  const invalid = await passwordProblem(initial, { email: user.email, name: user.name });
  if (invalid) return problem(res, 422, 'Unprocessable Entity', invalid);

  user.passwordHash = await hashPassword(initial);
  user.mustChangePassword = true;
  user.passwordChangedAt = null;
  user.failedLogins = 0;
  user.lockedUntil = null;
  await invalidateSessions(user, 'password-reset-by-admin');
  await flushNow().catch(() => null);

  alert(req, {
    action: 'USER_PASSWORD_RESET', entity: 'user', entityId: user._id,
    label: `Reset the password for ${user.name}`,
    meta: { sessionsRevoked: true, mustChangeAtNextSignIn: true },
  });
  notify({
    userId: user._id, audience: 'private', category: 'security', level: 'warn',
    title: 'An administrator reset your password',
    body: 'Every session on your account was ended. Sign in with the new password and set one of your own.',
  });
  res.json(publicUser(user));
});

adminRouter.post('/users/:id/unlock', requires('admin:users'), (req, res) => {
  const user = db.users.find((u) => u._id === req.params.id);
  if (!user) return problem(res, 404, 'Not Found', 'No user with that id.');
  user.failedLogins = 0;
  user.lockedUntil = null;
  persist();
  record(req, { action: 'USER_UNLOCK', entity: 'user', entityId: user._id, label: `Unlocked ${user.name}` });
  res.json(publicUser(user));
});

adminRouter.delete('/users/:id', requires('admin:users'), requireStepUp('Deleting an account'), async (req, res) => {
  const user = db.users.find((u) => u._id === req.params.id);
  if (!user) return problem(res, 404, 'Not Found', 'No user with that id.');
  if (protectSuperAdmin(req, res, user)) return;

  if (user._id === req.user.sub) {
    return problem(
      res, 409, 'Conflict',
      'You cannot delete the account you are signed in with. Another administrator has to do it.',
    );
  }
  const lastAdmin = () => normaliseRole(user.role) === 'Admin' && admins().length <= 1;
  const refuseLastAdmin = () => problem(
    res, 409, 'Conflict',
    'This is the only administrator. Give somebody else the Admin role first — otherwise no account could add one back.',
  );
  if (lastAdmin()) return refuseLastAdmin();

  await invalidateSessions(user, 'account-deleted');

  // Found again after the wait: other accounts may have been added or deleted
  // meanwhile, so where this one was in the list says nothing about where it is.
  const index = db.users.indexOf(user);
  if (index === -1) return problem(res, 404, 'Not Found', 'No user with that id.');
  if (lastAdmin()) return refuseLastAdmin();
  const removed = { name: user.name, email: user.email, role: normaliseRole(user.role), status: user.status };
  db.users.splice(index, 1);
  alert(req, {
    action: 'USER_DELETE', entity: 'user', entityId: user._id,
    label: `Deleted the account for ${removed.name} (${removed.email})`,
    before: removed,
    meta: { sessionsRevoked: true },
  });
  await flushNow().catch(() => null);
  res.json({ ok: true, _id: user._id, name: removed.name });
});

export const notificationsRouter = express.Router();
notificationsRouter.use(authenticate);

// Read state is per person even for shared rows, so `readBy` carries the set
// rather than a single `readAt`. A private row still uses `readAt`, because
// there is only ever one reader.
const hasRead = (n, userId) => Boolean(n.readAt) || (n.readBy || []).includes(userId);

// Security is not permission-gated, because a member has security rows of their
// own — a new device on their account, a password reset, a link of theirs being
// hammered. Hiding the tab would leave those unreadable. What each person sees
// inside it is decided by `visibleTo`, not by whether the tab exists: a member
// gets only rows addressed to them, an administrator gets the whole set.
const TABS = [
  { key: 'all', label: 'All' },
  { key: 'activity', label: 'Library' },
  { key: 'shares', label: 'Shares' },
  { key: 'security', label: 'Security' },
  { key: 'storage', label: 'Storage', permission: 'admin:storage' },
];

notificationsRouter.get('/', (req, res) => {
  const mine = db.notifications.filter((n) => visibleTo(n, req.user));

  const wanted = String(req.query.category || 'all');
  const rows = (wanted === 'all' ? mine : mine.filter((n) => (n.category ?? 'activity') === wanted))
    .slice(0, 60)
    .map((n) => ({
      _id: n._id,
      title: n.title,
      body: n.body,
      level: n.level,
      link: n.link,
      category: n.category ?? 'activity',
      createdAt: n.createdAt,
      read: hasRead(n, req.user.sub),
      mine: n.userId === req.user.sub,
    }));

  const counts = { all: 0 };
  for (const n of mine) {
    if (hasRead(n, req.user.sub)) continue;
    const c = n.category ?? 'activity';
    counts.all += 1;
    counts[c] = (counts[c] ?? 0) + 1;
  }

  res.json({
    data: rows,
    unread: counts.all,
    counts,
    tabs: TABS.filter((t) => !t.permission || can(req.user.role, t.permission)).map(({ key, label }) => ({ key, label })),
  });
});

notificationsRouter.post('/read', (req, res) => {
  const only = req.body?.category && req.body.category !== 'all' ? String(req.body.category) : null;
  const at = new Date().toISOString();
  let marked = 0;

  for (const n of db.notifications) {
    if (!visibleTo(n, req.user)) continue;
    if (only && (n.category ?? 'activity') !== only) continue;
    if (hasRead(n, req.user.sub)) continue;

    if (n.userId === req.user.sub && (n.audience ?? 'private') === 'private') n.readAt = at;
    else n.readBy = [...new Set([...(n.readBy || []), req.user.sub])];
    marked += 1;
  }
  persist();
  res.json({ ok: true, marked });
});

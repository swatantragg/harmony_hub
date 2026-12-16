import express from 'express';
import { db, persist, assetsUnderFolder, allAssets } from '../db.js';
import { authenticate, optionalAuthenticate, requires, problem } from '../middleware/auth.js';
import { context } from '../services/assets.js';
import { alert, record, notify } from '../services/audit.js';
import * as storage from '../services/storage.js';
import { can } from '../catalogue.js';
import { TTL, APP_ORIGIN, SHARE_PASSCODE, TRASH_DAYS } from '../config.js';
import { uuid, token, hashPassword, verifyPassword } from '../util/crypto.js';
import { LIMITS, str } from '../util/validate.js';
import { hasExpired, neverExpires } from '../util/shares.js';
import { fileListed } from '../services/listing.js';
import { folderPaths } from '../services/folder-paths.js';
import { recordDownloads, refreshManifest } from '../services/share-manifest.js';

export const sharesRouter = express.Router();
export const publicShareRouter = express.Router();

// `never` is null on purpose rather than a very distant date: a link with no
// expiry should read as "no expiry" everywhere, not as one that lapses in 2124.
// Revocation is what ends such a link, and it is instant.
const DURATIONS = {
  '1h': 3_600_000, '24h': 86_400_000, '7d': 604_800_000, '30d': 2_592_000_000, never: null,
};

const DURATION_LABEL = {
  '1h': '1 hour', '24h': '24 hours', '7d': '7 days', '30d': '30 days', never: 'no expiry',
};


const AUDIENCES = ['PUBLIC', 'EDITOR', 'RESTRICTED'];

const AUDIENCE_LABEL = {
  PUBLIC: 'Open to all',
  EDITOR: 'Editor',
  RESTRICTED: 'Specific allocation',
};

function shareKind(s) {
  if (s.target === 'FOLDER') return { family: null, assetType: null, kind: 'FOLDER' };
  if (s.target === 'BUNDLE') return { family: null, assetType: null, kind: 'BUNDLE' };
  if (s.family) return { family: s.family, assetType: s.assetType ?? null, kind: s.family };
  const ctx = s.assetId ? context(s.assetId) : null;
  const family = ctx?.asset?.family ?? null;
  return { family, assetType: ctx?.asset?.type ?? null, kind: family ?? 'ASSET' };
}

const recipientFor = (email) => ({
  _id: uuid(),
  email,
  token: token(24),
  createdAt: new Date().toISOString(),
  revokedAt: null,
  firstAccessedAt: null,
  lastAccessedAt: null,
  accessCount: 0,
  downloadCount: 0,
});

const publicRecipient = (r, shareUrl) => ({
  _id: r._id,
  email: r.email,
  url: shareUrl(r.token),
  createdAt: r.createdAt,
  revokedAt: r.revokedAt,
  firstAccessedAt: r.firstAccessedAt,
  lastAccessedAt: r.lastAccessedAt,
  accessCount: r.accessCount ?? 0,
  downloadCount: r.downloadCount ?? 0,
});

const decorate = (s) => ({
  ...s,
  passcodeHash: undefined,
  // A selection's list of files can run to hundreds; GET /:id/contents has it.
  items: undefined,
  // The dated record of every file the link has carried (services/share-manifest.js).
  manifest: undefined,
  manifestFiles: s.manifest ? s.manifest.entries.length : null,
  hasPasscode: Boolean(s.passcodeHash),
  recipients: (s.recipients || []).map((r) => publicRecipient(r, (t) => `${APP_ORIGIN}/#/s/${t}`)),
  ...shareKind(s),
  url: `${APP_ORIGIN}/#/s/${s.token}`,
  audienceLabel: AUDIENCE_LABEL[s.audience] ?? AUDIENCE_LABEL.PUBLIC,
  frozen: Boolean(s.frozenAt),
  failedAttempts: Number(s.failedAttempts ?? 0),
  expiresAt: s.expiresAt ?? null,
  neverExpires: neverExpires(s),
  expired: hasExpired(s),
  exhausted: s.maxDownloads != null && s.downloadCount >= s.maxDownloads,
  // null, not Infinity — JSON turns Infinity into null anyway, and a nullable
  // number is something the client can branch on honestly.
  remainingMs: neverExpires(s) ? null : Date.parse(s.expiresAt) - Date.now(),
});

const MAX_DOWNLOADS = 100_000;

/** A link's download limit, as sent: null for none, undefined for one that is not a whole number in range. */
function readMaxDownloads(value) {
  if (value == null) return null;
  const n = ['number', 'string'].includes(typeof value) && value !== '' ? Number(value) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= MAX_DOWNLOADS ? n : undefined;
}
const MAX_DOWNLOADS_PROBLEM = 'A download limit is a whole number from 1 to 100,000, or none.';

const normaliseEmails = (list) =>
  [...new Set((Array.isArray(list) ? list : [])
    .map((e) => String(e).trim().toLowerCase())
    .filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)))];

const shareableRows = (folderId) =>
  assetsUnderFolder(folderId).filter(({ asset }) => !asset.deletedAt);

// ── Selections ──────────────────────────────────────────────────────────────
// One link to several things picked from a search: whole folders, and single
// files of any kind. What was picked is what is shared — a file added to one of
// the folders afterwards is not, and a file left out of one stays out — so the
// list is stored, file by file, with the folder each came in under.

const BUNDLE_MAX_FILES = 2000;
const BUNDLE_MAX_FOLDERS = 200;
const BUNDLE_NAME_MAX = 120;

/** The files a selection shares, as allAssets() rows, in the order picked. */
function bundleRows(share) {
  const byId = new Map(allAssets().map((row) => [row.asset.assetId, row]));
  const out = [];
  for (const item of share.items ?? []) {
    const row = byId.get(item.assetId);
    if (row) out.push({ ...row, via: item.folderId ?? null });
  }
  return out;
}

/** Whether an asset is one of the files a selection shares. */
const inBundle = (share, assetId) => (share.items ?? []).some((i) => i.assetId === assetId);

/** The files a folder can share right now: below it at any depth, and in Drive. */
const folderFiles = (folderId) => assetsUnderFolder(folderId).filter(({ asset }) => fileListed(asset));

/**
 * Reads a selection from a request: { folders: [{ folderId, assetIds? }],
 * assetIds: [] }. A folder with no assetIds shares every file in it; with
 * them, those of its files. Returns the stored form, or a problem.
 */
function readBundle(body) {
  const folderSel = Array.isArray(body?.folders) ? body.folders : [];
  const looseIds = Array.isArray(body?.assetIds) ? body.assetIds.map(String) : [];
  if (folderSel.length > BUNDLE_MAX_FOLDERS) {
    return { problem: [422, `A link can hold at most ${BUNDLE_MAX_FOLDERS} folders.`] };
  }
  const tree = folderPaths();
  const seen = new Set();
  const items = [];
  const folders = [];
  const summary = {};
  let totalBytes = 0;
  const take = (asset, folderId) => {
    seen.add(asset.assetId);
    items.push({ assetId: asset.assetId, folderId, name: asset.displayName, family: asset.family });
    summary[asset.family] = (summary[asset.family] ?? 0) + 1;
    totalBytes += asset.drive?.sizeBytes ?? 0;
  };

  for (const sel of folderSel) {
    const folderId = String(sel?.folderId ?? '');
    const folder = db.folders.find((f) => f._id === folderId && !f.deletedAt);
    if (!folder) return { problem: [404, 'A folder in the selection is no longer in the catalogue.'] };
    const rows = folderFiles(folderId);
    const under = new Map(rows.map((r) => [r.asset.assetId, r.asset]));
    const wanted = Array.isArray(sel.assetIds) ? sel.assetIds.map(String) : [...under.keys()];
    const stray = wanted.find((id) => !under.has(id));
    if (stray) {
      return { problem: [422, `A file picked under “${folder.name}” is not in that folder, or is no longer in Drive.`] };
    }
    let picked = 0;
    for (const id of wanted) {
      if (seen.has(id)) continue;
      take(under.get(id), folderId);
      picked += 1;
    }
    if (picked === 0) continue;
    folders.push({
      folderId,
      name: folder.name,
      path: tree.byId.has(folderId) ? tree.pathOf(folderId).slice(0, -1).join(' > ') : '',
      fileCount: picked,
      folderFileCount: rows.length,
    });
  }

  const byId = new Map(allAssets().map((row) => [row.asset.assetId, row.asset]));
  for (const id of looseIds) {
    if (seen.has(id)) continue;
    const asset = byId.get(id);
    if (!asset) return { problem: [404, 'A file in the selection is no longer in the catalogue.'] };
    if (!fileListed(asset)) {
      return { problem: [409, `“${asset.displayName}” is in the Drive bin or missing from Drive, so it cannot be shared.`] };
    }
    take(asset, null);
  }

  if (items.length === 0) return { problem: [422, 'Nothing was selected to share.'] };
  if (items.length > BUNDLE_MAX_FILES) {
    return { problem: [422, `A link can hold at most ${BUNDLE_MAX_FILES} files. This selection has ${items.length}.`] };
  }
  summary.folders = folders.length;
  return { items, folders, summary, totalBytes };
}

/** A file as the share pages list it. */
function fileEntry({ asset, song, artist, folder: parent }, extra = {}) {
  return {
    assetId: asset.assetId,
    displayName: asset.displayName,
    type: asset.type,
    family: asset.family,
    mimeType: asset.mimeType,
    sizeBytes: asset.drive?.sizeBytes ?? 0,
    version: asset.version,
    durationSec: asset.durationSec ?? null,
    dimensions: asset.dimensions ?? null,
    songTitle: song?.title ?? null,
    artistName: artist?.name ?? null,
    folderName: parent?.name ?? null,
    availability: asset.availability?.status ?? 'UNVERIFIED',
    ...extra,
  };
}

async function folderManifest(folder, { expiresIn, shareId }) {
  const rows = shareableRows(folder._id);
  await storage.verifyAssets(rows.map((r) => r.asset));

  return Promise.all(
    rows.map(async ({ asset, song, artist, folder: parent }) => {
      const status = asset.availability.status;
      const shareable = status !== 'MISSING' && status !== 'TRASHED';
      return {
        assetId: asset.assetId,
        displayName: asset.displayName,
        subfolder: parent && parent._id !== folder._id ? parent.name : null,
        type: asset.type,
        family: asset.family,
        mimeType: asset.mimeType,
        sizeBytes: asset.drive?.sizeBytes ?? 0,
        version: asset.version,
        durationSec: asset.durationSec ?? null,
        dimensions: asset.dimensions ?? null,
        songTitle: song?.title ?? null,
        artistName: artist?.name ?? null,
        availability: status,
        previewUrl: shareable
          ? storage.signedUrl({
            fileId: asset.drive.fileId, filename: asset.displayName, mimeType: asset.mimeType,
            expiresIn, inline: true, purpose: 'share', assetId: asset.assetId,
            shareId,
          })
          : null,
      };
    }),
  );
}

sharesRouter.use(authenticate);

sharesRouter.get('/', requires('share:create'), (req, res) => {
  const rows = db.shares
    .map(decorate)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  res.json({ data: rows, total: rows.length });
});

sharesRouter.post('/', requires('share:create'), async (req, res) => {
  const {
    assetId, folderId, target: rawTarget, targetId: rawTargetId,
    audience: rawAudience = 'PUBLIC', allowedEmails,
    expiresIn = '7d', canDownload = true, maxDownloads = null, note = '', passcode,
  } = req.body || {};

  const target = rawTarget === 'BUNDLE' ? 'BUNDLE'
    : rawTarget === 'FOLDER' || (!assetId && folderId) ? 'FOLDER' : 'ASSET';
  const targetId = target === 'BUNDLE' ? null : rawTargetId || (target === 'FOLDER' ? folderId : assetId);
  if (!targetId && target !== 'BUNDLE') return problem(res, 422, 'Unprocessable Entity', 'Nothing was selected to share.');

  const noteCheck = str(note, { max: LIMITS.note, field: 'note', allowEmpty: true });
  if (noteCheck.problem) return problem(res, 422, 'Unprocessable Entity', noteCheck.problem);

  const audience = AUDIENCES.includes(rawAudience) ? rawAudience : 'PUBLIC';
  const emails = audience === 'RESTRICTED' ? normaliseEmails(allowedEmails) : [];
  if (audience === 'RESTRICTED' && emails.length === 0) {
    return problem(res, 422, 'Unprocessable Entity', 'A specific-allocation link needs at least one valid email address.');
  }
  if (emails.length > 200) {
    return problem(res, 422, 'Unprocessable Entity', 'A link can be allocated to at most 200 addresses.');
  }

  const limit = readMaxDownloads(maxDownloads);
  if (limit === undefined) return problem(res, 422, 'Unprocessable Entity', MAX_DOWNLOADS_PROBLEM);

  const duration = Object.hasOwn(DURATIONS, expiresIn) ? expiresIn : '7d';
  const lifespan = DURATIONS[duration];

  const secret = passcode == null || passcode === '' ? null : String(passcode);
  if (secret && (secret.length < SHARE_PASSCODE.minLength || secret.length > 100)) {
    return problem(
      res, 422, 'Unprocessable Entity',
      `A link passcode must be between ${SHARE_PASSCODE.minLength} and 100 characters.`,
    );
  }

  const base = {
    _id: uuid(),
    target,
    targetId,
    audience,
    allowedEmails: emails,
    canEdit: audience === 'EDITOR',
    token: token(24),
    recipients: emails.map(recipientFor),
    createdBy: req.user.sub,
    createdByName: req.user.name,
    note: noteCheck.value,
    passcodeHash: secret ? await hashPassword(secret) : null,
    createdAt: new Date().toISOString(),
    expiresAt: lifespan == null ? null : new Date(Date.now() + lifespan).toISOString(),
    canDownload: Boolean(canDownload),
    maxDownloads: limit,
    downloadCount: 0,
    revokedAt: null,
  };

  let share;
  if (target === 'BUNDLE') {
    const bundle = readBundle(req.body);
    if (bundle.problem) {
      const [status, detail] = bundle.problem;
      const title = { 404: 'Not Found', 409: 'Conflict' }[status] ?? 'Unprocessable Entity';
      return problem(res, status, title, detail);
    }
    const nameCheck = str(req.body?.name, { max: BUNDLE_NAME_MAX, field: 'name', allowEmpty: true });
    if (nameCheck.problem) return problem(res, 422, 'Unprocessable Entity', nameCheck.problem);
    const n = bundle.items.length;
    const name = nameCheck.value || `${n} file${n === 1 ? '' : 's'}`;
    // Checked against Drive now, as a single file's link is: whatever turns out
    // to be gone since the last sync is said before the link goes out.
    const rows = bundleRows({ items: bundle.items });
    await storage.verifyAssets(rows.map((r) => r.asset));
    const gone = rows.filter((r) => r.asset.availability?.status === 'MISSING');
    if (gone.length) {
      return problem(
        res, 409, 'Conflict',
        `${gone.length === 1 ? `“${gone[0].asset.displayName}” is` : `${gone.length} of the files are`} not in Google Drive any more, so ${gone.length === 1 ? 'it' : 'they'} cannot be shared. Take ${gone.length === 1 ? 'it' : 'them'} out of the selection.`,
      );
    }
    share = {
      ...base,
      assetId: null,
      assetName: name,
      targetName: name,
      fileCount: n,
      folderCount: bundle.folders.length,
      totalBytes: bundle.totalBytes,
      summary: bundle.summary,
      folders: bundle.folders,
      items: bundle.items,
      query: typeof req.body?.query === 'string' ? req.body.query.trim().slice(0, 200) : null,
      songTitle: null,
      artistName: null,
    };
  } else if (target === 'FOLDER') {
    const folder = db.folders.find((f) => f._id === targetId && !f.deletedAt);
    if (!folder) return problem(res, 404, 'Not Found', 'No folder with that id.');
    const files = shareableRows(folder._id);
    if (files.length === 0) {
      return problem(res, 409, 'Conflict', 'This folder is empty — nothing is filed in it or in any folder inside it — so there is nothing to share yet.');
    }
    share = {
      ...base,
      assetId: null,
      assetName: folder.name,
      targetName: folder.name,
      fileCount: files.length,
      songTitle: null,
      artistName: null,
    };
  } else {
    const ctx = context(targetId);
    if (!ctx || ctx.asset.deletedAt) return problem(res, 404, 'Not Found', 'No asset with that id.');
    const { availability } = await storage.verifyAsset(ctx.asset);
    if (availability.status === 'MISSING') {
      return problem(res, 409, 'Conflict', 'This file is not in storage, so it cannot be shared.');
    }
    if (availability.status === 'TRASHED') {
      return problem(res, 409, 'Conflict', 'This file is in the Google Drive bin, so it cannot be shared. Restore it first.');
    }
    share = {
      ...base,
      assetId: targetId,
      assetName: ctx.asset.displayName,
      targetName: ctx.asset.displayName,
      fileCount: 1,
      family: ctx.asset.family,
      assetType: ctx.asset.type,
      songTitle: ctx.song?.title ?? null,
      artistName: ctx.artist?.name ?? null,
    };
  }

  db.shares.unshift(share);
  // What the link carries from this moment, dated — the record edits are matched against.
  refreshManifest(share);
  persist();
  record(req, {
    action: 'SHARE_CREATE', entity: 'share', entityId: share._id,
    label: target === 'BUNDLE'
      ? `Shared ${share.fileCount} file${share.fileCount === 1 ? '' : 's'}${share.folderCount ? ` in ${share.folderCount} folder${share.folderCount === 1 ? '' : 's'} and more` : ''} as “${share.targetName}” for ${DURATION_LABEL[duration]} (${AUDIENCE_LABEL[audience]})`
      : `Shared ${share.targetName} for ${DURATION_LABEL[duration]} (${AUDIENCE_LABEL[audience]})`,
    after: {
      target, audience, expiresAt: share.expiresAt,
      fileCount: share.fileCount,
      maxDownloads: share.maxDownloads, canDownload: share.canDownload,
      recipients: emails.length || null,
    },
  });
  res.status(201).json(decorate(share));
});

/**
 * The files below a folder, for picking a selection: every one in Drive, at
 * any depth, with the folder it is directly in.
 */
sharesRouter.get('/folders/:folderId/files', requires('share:create'), (req, res) => {
  const folder = db.folders.find((f) => f._id === req.params.folderId && !f.deletedAt);
  if (!folder) return problem(res, 404, 'Not Found', 'No folder with that id.');
  const rows = folderFiles(folder._id);
  res.json({
    folderId: folder._id,
    name: folder.name,
    files: rows.map((row) => fileEntry(row, {
      subfolder: row.folder && row.folder._id !== folder._id ? row.folder.name : null,
    })),
  });
});

/**
 * What a link shares, for the person who made it: the folders, and every file
 * with its kind, size and whether it is in Drive right now. A folder link lists
 * what is in the folder today, as the link itself does.
 */
sharesRouter.get('/:id/contents', requires('share:create'), (req, res) => {
  const share = db.shares.find((s) => s._id === req.params.id);
  if (!share) return problem(res, 404, 'Not Found', 'No share with that id.');
  const target = share.target ?? 'ASSET';
  const tree = folderPaths();
  const pathOf = (id) => (id && tree.byId.has(id) ? tree.pathOf(id).slice(0, -1).join(' > ') : '');

  if (target === 'BUNDLE') {
    const rows = bundleRows(share);
    const byId = new Map(rows.map((r) => [r.asset.assetId, r]));
    const files = (share.items ?? []).map((item) => {
      const row = byId.get(item.assetId);
      if (!row || row.asset.deletedAt) {
        // Deleted from the catalogue since: listed by the name it was shared under.
        return {
          assetId: item.assetId, displayName: item.name, family: item.family, type: null, mimeType: null,
          sizeBytes: 0, version: null, durationSec: null, dimensions: null, songTitle: null, artistName: null,
          folderName: null, availability: 'MISSING', folderId: item.folderId ?? null, removed: true,
        };
      }
      return fileEntry(row, { folderId: item.folderId ?? null, removed: false });
    });
    return res.json({
      share: decorate(share),
      folders: (share.folders ?? []).map((f) => ({ ...f, path: f.path ?? pathOf(f.folderId) })),
      files,
    });
  }
  if (target === 'FOLDER') {
    const folder = db.folders.find((f) => f._id === share.targetId);
    const rows = folder && !folder.deletedAt ? shareableRows(folder._id) : [];
    return res.json({
      share: decorate(share),
      folders: folder ? [{
        folderId: folder._id, name: folder.name, path: pathOf(folder._id),
        fileCount: rows.length, folderFileCount: rows.length,
      }] : [],
      files: rows.map((row) => fileEntry(row, { folderId: share.targetId, removed: false })),
    });
  }
  const ctx = context(share.targetId ?? share.assetId);
  return res.json({
    share: decorate(share),
    folders: [],
    files: ctx
      ? [fileEntry(ctx, { folderId: null, removed: Boolean(ctx.asset.deletedAt) })]
      : [{
        assetId: share.assetId, displayName: share.assetName, family: share.family ?? null, type: share.assetType ?? null,
        mimeType: null, sizeBytes: 0, version: null, durationSec: null, dimensions: null, songTitle: share.songTitle ?? null,
        artistName: share.artistName ?? null, folderName: null, availability: 'MISSING', folderId: null, removed: true,
      }],
  });
});

/**
 * Changes a link after it has gone out, keeping its address: who it is for,
 * how long it works, downloading, its name and note — and which files it
 * carries. New files for a folder link or a single file's link turn it into a
 * selection: the files picked, fixed, at the same address.
 *
 * Everything is checked before anything changes, so a refused edit leaves the
 * link as it was.
 */
sharesRouter.patch('/:id', requires('share:create'), async (req, res) => {
  const share = db.shares.find((s) => s._id === req.params.id);
  if (!share) return problem(res, 404, 'Not Found', 'No share with that id.');
  if (share.revokedAt) return problem(res, 410, 'Gone', 'This link has been revoked. Make a new one instead.');
  const body = req.body || {};
  const changed = [];
  const before = {
    audience: share.audience ?? 'PUBLIC', expiresAt: share.expiresAt ?? null, canDownload: share.canDownload,
    maxDownloads: share.maxDownloads ?? null, fileCount: share.fileCount ?? null, target: share.target ?? 'ASSET',
    name: share.targetName ?? share.assetName ?? null, recipients: (share.allowedEmails || []).length || null,
  };

  let note;
  if (body.note !== undefined) {
    const check = str(body.note, { max: LIMITS.note, field: 'note', allowEmpty: true });
    if (check.problem) return problem(res, 422, 'Unprocessable Entity', check.problem);
    if (check.value !== (share.note ?? '')) note = check.value;
  }

  let name;
  if (body.name !== undefined) {
    const check = str(body.name, { max: BUNDLE_NAME_MAX, field: 'name', allowEmpty: true });
    if (check.problem) return problem(res, 422, 'Unprocessable Entity', check.problem);
    name = check.value || undefined;
  }

  let expiresAt;
  if (body.expiresIn !== undefined && body.expiresIn !== null && body.expiresIn !== 'keep') {
    if (!Object.hasOwn(DURATIONS, body.expiresIn)) {
      return problem(res, 422, 'Unprocessable Entity', `How long a link works is one of ${Object.keys(DURATIONS).join(', ')}.`);
    }
    const lifespan = DURATIONS[body.expiresIn];
    expiresAt = lifespan == null ? null : new Date(Date.now() + lifespan).toISOString();
  }

  let maxDownloads;
  if (body.maxDownloads !== undefined) {
    maxDownloads = readMaxDownloads(body.maxDownloads);
    if (maxDownloads === undefined) return problem(res, 422, 'Unprocessable Entity', MAX_DOWNLOADS_PROBLEM);
  }

  let access = null;
  if (body.audience !== undefined || body.allowedEmails !== undefined) {
    const audience = body.audience ?? share.audience ?? 'PUBLIC';
    if (!AUDIENCES.includes(audience)) return problem(res, 422, 'Unprocessable Entity', 'Unknown audience for a link.');
    const emails = audience === 'RESTRICTED' ? normaliseEmails(body.allowedEmails ?? share.allowedEmails) : [];
    if (audience === 'RESTRICTED' && emails.length === 0) {
      return problem(res, 422, 'Unprocessable Entity', 'A specific-allocation link needs at least one valid email address.');
    }
    if (emails.length > 200) return problem(res, 422, 'Unprocessable Entity', 'A link can be allocated to at most 200 addresses.');
    access = { audience, emails };
  }

  let bundle = null;
  if (body.files != null) {
    bundle = readBundle(body.files);
    if (bundle.problem) {
      const [status, detail] = bundle.problem;
      const title = { 404: 'Not Found', 409: 'Conflict' }[status] ?? 'Unprocessable Entity';
      return problem(res, status, title, detail);
    }
    const rows = bundleRows({ items: bundle.items });
    await storage.verifyAssets(rows.map((r) => r.asset));
    const gone = rows.filter((r) => r.asset.availability?.status === 'MISSING');
    if (gone.length) {
      return problem(
        res, 409, 'Conflict',
        `${gone.length === 1 ? `“${gone[0].asset.displayName}” is` : `${gone.length} of the files are`} not in Google Drive any more, so ${gone.length === 1 ? 'it' : 'they'} cannot be shared. Take ${gone.length === 1 ? 'it' : 'them'} out of the selection.`,
      );
    }
    const same = (share.target === 'BUNDLE')
      && (share.items ?? []).length === bundle.items.length
      && (share.items ?? []).every((it, i) => it.assetId === bundle.items[i].assetId && (it.folderId ?? null) === bundle.items[i].folderId);
    if (same) bundle = null;
  }

  // ── Everything checked: now change it. ────────────────────────────────────
  if (note !== undefined) { share.note = note; changed.push('note'); }
  if (expiresAt !== undefined) { share.expiresAt = expiresAt; changed.push('how long it works'); }
  if (body.canDownload !== undefined && Boolean(body.canDownload) !== Boolean(share.canDownload)) {
    share.canDownload = Boolean(body.canDownload);
    changed.push(share.canDownload ? 'downloading allowed' : 'preview only');
  }
  if (maxDownloads !== undefined && maxDownloads !== (share.maxDownloads ?? null)) {
    share.maxDownloads = maxDownloads;
    changed.push('download limit');
  }

  const issued = [];
  const withdrawn = [];
  if (access) {
    const { audience, emails } = access;
    const audienceChanged = audience !== (share.audience ?? 'PUBLIC');
    if (audience === 'RESTRICTED') {
      share.recipients ??= [];
      // Somebody taken off loses their own link; somebody kept keeps theirs.
      for (const r of share.recipients) {
        if (!r.revokedAt && !emails.includes(r.email)) { r.revokedAt = new Date().toISOString(); withdrawn.push(r.email); }
      }
      for (const email of emails) {
        if (share.recipients.some((r) => r.email === email && !r.revokedAt)) continue;
        share.recipients = share.recipients.filter((r) => r.email !== email);
        share.recipients.push(recipientFor(email));
        issued.push(email);
      }
    }
    // Opened up to everybody or to editors, the people already sent a link of
    // their own keep it: it now works as the link itself does.
    share.allowedEmails = emails;
    share.audience = audience;
    share.canEdit = audience === 'EDITOR';
    if (audienceChanged) changed.push(`who it is for (${AUDIENCE_LABEL[audience]})`);
    if (issued.length) changed.push(`${issued.length} new recipient${issued.length === 1 ? '' : 's'}`);
    if (withdrawn.length) changed.push(`${withdrawn.length} recipient${withdrawn.length === 1 ? '' : 's'} withdrawn`);
  }

  if (bundle) {
    const n = bundle.items.length;
    const was = share.fileCount;
    share.target = 'BUNDLE';
    share.targetId = null;
    share.assetId = null;
    delete share.family;
    delete share.assetType;
    share.fileCount = n;
    share.folderCount = bundle.folders.length;
    share.totalBytes = bundle.totalBytes;
    share.summary = bundle.summary;
    share.folders = bundle.folders;
    share.items = bundle.items;
    share.songTitle = null;
    share.artistName = null;
    if (typeof body.query === 'string' && body.query.trim()) share.query = body.query.trim().slice(0, 200);
    changed.push(`files (${was ?? '?'} → ${n})`);
  }
  if (name !== undefined && share.target === 'BUNDLE' && name !== share.targetName) {
    share.targetName = name;
    share.assetName = name;
    changed.push('name');
  }

  // Files added to or taken off the link are dated now, whatever else changed.
  const manifestChanged = refreshManifest(share);
  if (changed.length === 0) {
    if (manifestChanged) persist();
    return res.json(decorate(share));
  }
  share.updatedAt = new Date().toISOString();
  share.updatedByName = req.user.name;
  persist();
  record(req, {
    action: 'SHARE_UPDATE', entity: 'share', entityId: share._id,
    label: `Changed the link to ${share.targetName ?? share.assetName}: ${changed.join(', ')}`,
    before,
    after: {
      audience: share.audience ?? 'PUBLIC', expiresAt: share.expiresAt ?? null, canDownload: share.canDownload,
      maxDownloads: share.maxDownloads ?? null, fileCount: share.fileCount ?? null, target: share.target,
      name: share.targetName ?? share.assetName ?? null, recipients: (share.allowedEmails || []).length || null,
      issued: issued.length ? issued : undefined, withdrawn: withdrawn.length ? withdrawn : undefined,
    },
  });
  res.json(decorate(share));
});

sharesRouter.delete('/:id/recipients/:recipientId', requires('share:revoke'), (req, res) => {
  const share = db.shares.find((s) => s._id === req.params.id);
  if (!share) return problem(res, 404, 'Not Found', 'No share with that id.');
  const recipient = (share.recipients || []).find((r) => r._id === req.params.recipientId);
  if (!recipient) return problem(res, 404, 'Not Found', 'No recipient with that id on this link.');
  if (recipient.revokedAt) return res.json(decorate(share));

  recipient.revokedAt = new Date().toISOString();
  share.allowedEmails = (share.allowedEmails || []).filter((e) => e !== recipient.email);
  persist();
  record(req, {
    action: 'SHARE_RECIPIENT_REVOKE', entity: 'share', entityId: share._id,
    label: `Withdrew ${recipient.email}'s link to ${share.targetName ?? share.assetName}`,
    after: { email: recipient.email, revokedAt: recipient.revokedAt, downloadCount: recipient.downloadCount ?? 0 },
  });
  res.json(decorate(share));
});

sharesRouter.post('/:id/recipients', requires('share:create'), (req, res) => {
  const share = db.shares.find((s) => s._id === req.params.id);
  if (!share) return problem(res, 404, 'Not Found', 'No share with that id.');
  if (share.revokedAt) return problem(res, 410, 'Gone', 'This link has been revoked.');
  if ((share.audience ?? 'PUBLIC') !== 'RESTRICTED') {
    return problem(
      res, 409, 'Conflict',
      'Only a specific-allocation link has per-recipient links. This one is open to everybody who holds it.',
    );
  }

  const emails = normaliseEmails(req.body?.emails ?? [req.body?.email]);
  if (emails.length === 0) return problem(res, 422, 'Unprocessable Entity', 'Give at least one valid email address.');

  share.recipients ??= [];
  if (share.recipients.length + emails.length > 200) {
    return problem(res, 422, 'Unprocessable Entity', 'A link can be allocated to at most 200 addresses.');
  }

  const added = [];
  for (const email of emails) {
    const existing = share.recipients.find((r) => r.email === email);
    if (existing && !existing.revokedAt) continue;
    if (existing) share.recipients = share.recipients.filter((r) => r !== existing);
    const recipient = recipientFor(email);
    share.recipients.push(recipient);
    added.push(email);
  }
  share.allowedEmails = [...new Set([...(share.allowedEmails || []), ...emails])];
  persist();

  if (added.length) {
    record(req, {
      action: 'SHARE_RECIPIENT_ADD', entity: 'share', entityId: share._id,
      label: `Issued ${added.length} link${added.length === 1 ? '' : 's'} for ${share.targetName ?? share.assetName}`,
      after: { emails: added },
    });
  }
  res.status(added.length ? 201 : 200).json(decorate(share));
});

sharesRouter.delete('/:id', requires('share:revoke'), (req, res) => {
  const share = db.shares.find((s) => s._id === req.params.id);
  if (!share) return problem(res, 404, 'Not Found', 'No share with that id.');
  // Ended already: the time it stopped working is the record, and stays.
  if (share.revokedAt) return res.json(decorate(share));
  // The last look at what it carried: after this the manifest is frozen.
  refreshManifest(share);
  share.revokedAt = new Date().toISOString();
  persist();
  record(req, {
    action: 'SHARE_REVOKE', entity: 'share', entityId: share._id,
    label: `Revoked the link to ${share.targetName ?? share.assetName}`, after: { revokedAt: share.revokedAt },
  });
  res.json(decorate(share));
});

function resolveToken(value) {
  const token = String(value || '');
  const direct = db.shares.find((s) => s.token === token);
  if (direct) return { share: direct, recipient: null };
  for (const share of db.shares) {
    const recipient = (share.recipients || []).find((r) => r.token === token);
    if (recipient) return { share, recipient };
  }
  return { share: null, recipient: null };
}
async function openGate(share, req, res, recipient = null) {
  if (!share) { problem(res, 404, 'Not Found', 'This link does not exist.'); return false; }
  if (share.revokedAt) { problem(res, 410, 'Gone', 'This link has been revoked by its owner.'); return false; }
  if (hasExpired(share)) { problem(res, 410, 'Gone', 'This link has expired.'); return false; }
  if (share.frozenAt) {
    problem(
      res, 423, 'Locked',
      'This link was frozen after repeated wrong passcodes. Ask the person who sent it for a new one.',
    );
    return false;
  }
  if (share.passcodeHash) {
    const supplied = req.get('x-share-passcode') || req.body?.passcode || req.query?.passcode;
    if (!supplied) {
      problem(res, 401, 'Passcode Required', 'This link is protected by a passcode.', { passcodeRequired: true });
      return false;
    }
    if (!(await verifyPassword(String(supplied), share.passcodeHash))) {
      // A per-share counter, on top of the per-address limiter. The limiter
      // stops one machine guessing quickly; this stops a botnet guessing slowly,
      // because it counts the link's failures wherever they come from.
      share.failedAttempts = Number(share.failedAttempts ?? 0) + 1;
      share.lastFailedAt = new Date().toISOString();

      const auditReq = { ip: req.ip, socketIp: req.socketIp, get: (h) => req.get(h), user: req.user ?? null };
      record(auditReq, {
        action: 'SHARE_PASSCODE_FAILED', entity: 'share', entityId: share._id,
        label: `Wrong passcode on the link to ${share.targetName ?? share.assetName}`,
        after: { failedAttempts: share.failedAttempts },
      });

      if (share.failedAttempts >= SHARE_PASSCODE.freezeAt) {
        share.frozenAt = share.lastFailedAt;
        persist();
        alert(auditReq, {
          action: 'SHARE_PASSCODE_FROZEN', entity: 'share', entityId: share._id,
          level: 'danger',
          label: `Froze the link to ${share.targetName ?? share.assetName} after ${share.failedAttempts} wrong passcodes`,
          after: { failedAttempts: share.failedAttempts },
        });
        notify({
          userId: share.createdBy,
          audience: 'admin',
          category: 'security',
          level: 'danger',
          title: `Your link to ${share.targetName ?? share.assetName} was frozen`,
          body: `${share.failedAttempts} wrong passcodes were tried against it. Nobody can open it now. Revoke it and send a new one.`,
          link: '/shares',
        });
        problem(res, 423, 'Locked', 'This link has been frozen after too many wrong passcodes. Ask the sender for a new one.');
        return false;
      }

      // Warn the owner once, halfway to the freeze, while the link still works.
      if (share.failedAttempts === Math.ceil(SHARE_PASSCODE.freezeAt / 2)) {
        notify({
          userId: share.createdBy,
          audience: 'admin',
          category: 'security',
          level: 'warn',
          title: `Wrong passcodes are being tried on your link to ${share.targetName ?? share.assetName}`,
          body: `${share.failedAttempts} so far. It freezes itself at ${SHARE_PASSCODE.freezeAt}.`,
          link: '/shares',
        });
      }
      persist();
      problem(res, 401, 'Passcode Required', 'That passcode is not correct.', { passcodeRequired: true });
      return false;
    }
    // A success clears the count: an owner who mistyped twice this morning
    // should not find the link frozen a fortnight later.
    if (share.failedAttempts) {
      share.failedAttempts = 0;
      persist();
    }
  }
  const audience = share.audience ?? 'PUBLIC';
  if (recipient?.revokedAt) {
    problem(res, 410, 'Gone', 'This link was issued to you and has since been withdrawn. Ask the sender for a new one.');
    return false;
  }

  if (audience === 'RESTRICTED' && !recipient && (share.recipients || []).length > 0) {
    problem(
      res, 404, 'Not Found',
      'This link was issued per recipient. Use the link that was sent to your address.',
    );
    return false;
  }
  if (audience === 'PUBLIC') return true;
  if (!req.user) {
    problem(res, 401, 'Sign In Required', audience === 'EDITOR'
      ? 'This link is for GCloud editors. Sign in to open it.'
      : 'This link was sent to named people. Sign in with the address it was sent to.');
    return false;
  }
  if (audience === 'EDITOR' && !can(req.user.role, 'asset:edit')) {
    problem(res, 403, 'Forbidden', `This is an editor link, and the ${req.user.role} role cannot edit files.`);
    return false;
  }
  if (audience === 'RESTRICTED') {
    const signedInAs = String(req.user.email || '').toLowerCase();
    if (recipient && recipient.email !== signedInAs) {
      record(
        { ip: req.ip, socketIp: req.socketIp, get: (h) => req.get(h), user: req.user },
        {
          action: 'SHARE_RECIPIENT_MISMATCH', entity: 'share', entityId: share._id,
          label: `${req.user.name} opened a link issued to ${recipient.email}`,
          meta: { issuedTo: recipient.email, openedBy: signedInAs },
        },
      );
      problem(
        res, 403, 'Forbidden',
        `This link was sent to ${recipient.email}. Sign in with that address, or ask the sender for one of your own.`,
      );
      return false;
    }
    if (!recipient && !(share.allowedEmails || []).includes(signedInAs)) {
      problem(res, 403, 'Forbidden', 'This link was not shared with your account.');
      return false;
    }
  }
  return true;
}
const IN_BIN = `That file is in the owner's Google Drive trash. Ask them to restore it — Drive deletes trashed files permanently after ${TRASH_DAYS} days.`;

const capReached = (share) => share.maxDownloads != null && share.downloadCount >= share.maxDownloads;

const STAMP = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
});

/**
 * Tells the person who created a link that somebody downloaded from it.
 *
 * Addressed to `share.createdBy` and to administrators — and to nobody else.
 * Whoever shared a folder needs to know it was taken; the rest of the library
 * has no business knowing which external partner opened whose link.
 */
function notifyDownload(share, what, recipient, req) {
  notify({
    userId: share.createdBy,
    audience: 'admin',
    category: 'shares',
    level: 'info',
    title: `Download : ${what} (downloaded on ${STAMP.format(new Date())})`,
    body: [
      recipient ? `On the link issued to ${recipient.email}` : `On the ${AUDIENCE_LABEL[share.audience ?? 'PUBLIC'].toLowerCase()} link`,
      req.user ? `by ${req.user.name}` : `from ${req.socketIp ?? 'an unknown address'}`,
    ].join(' · '),
    link: '/shares',
    meta: { shareId: share._id, recipient: recipient?.email ?? null },
  });
}
publicShareRouter.get('/:token', optionalAuthenticate, async (req, res) => {
  const { share, recipient } = resolveToken(req.params.token);
  if (!await openGate(share, req, res, recipient)) return;

  // A storage URL is short-lived whatever the link's own lifetime is: a link
  // that never expires still hands out URLs that do, and the page re-signs them
  // on every open.
  const ttl = neverExpires(share)
    ? TTL.share
    : Math.min(TTL.share, Math.max(60, Math.floor((Date.parse(share.expiresAt) - Date.now()) / 1000)));
  const common = {
    share: {
      target: share.target ?? 'ASSET',
      audience: share.audience ?? 'PUBLIC',
      audienceLabel: AUDIENCE_LABEL[share.audience ?? 'PUBLIC'],
      canDownload: share.canDownload,
      canEdit: Boolean(share.canEdit),
      expiresAt: share.expiresAt ?? null,
      neverExpires: neverExpires(share),
      note: share.note,
      sharedBy: share.createdByName,
      downloadsRemaining: share.maxDownloads == null ? null : share.maxDownloads - share.downloadCount,
      recipientCount: (share.allowedEmails || []).length || null,
      hasPasscode: Boolean(share.passcodeHash),
    },
    viewer: req.user ? { name: req.user.name, email: req.user.email, role: req.user.role } : null,
  };
  const at = new Date().toISOString();
  if (!share.firstAccessedAt) {
    share.firstAccessedAt = at;
    notify({
      userId: share.createdBy,
      audience: 'admin',
      category: 'shares',
      level: 'info',
      title: `Your link to ${share.targetName ?? share.assetName} was opened`,
      body: `First opened just now from ${req.socketIp ?? 'an unknown address'}${recipient ? ` on the link issued to ${recipient.email}` : ''}${req.user ? ` by ${req.user.name}` : ''}.`,
      link: '/shares',
    });
  }
  share.lastAccessedAt = at;
  share.accessCount = Number(share.accessCount ?? 0) + 1;
  if (recipient) {
    recipient.firstAccessedAt ??= at;
    recipient.lastAccessedAt = at;
    recipient.accessCount = Number(recipient.accessCount ?? 0) + 1;
  }
  // Opening the link is when a folder link's contents matter: date what changed.
  refreshManifest(share, { now: at });
  if (share.target === 'BUNDLE') {
    const rows = bundleRows(share).filter(({ asset }) => !asset.deletedAt);
    await storage.verifyAssets(rows.map((r) => r.asset));
    const folderName = new Map((share.folders ?? []).map((f) => [f.folderId, f.name]));
    const files = rows.map((row) => {
      const status = row.asset.availability.status;
      const shareable = status !== 'MISSING' && status !== 'TRASHED';
      return fileEntry(row, {
        // Which picked folder it came in under, for the page to group by.
        group: row.via ? folderName.get(row.via) ?? null : null,
        groupId: row.via ?? null,
        subfolder: row.via && row.folder && row.folder._id !== row.via ? row.folder.name : null,
        previewUrl: shareable
          ? storage.signedUrl({
            fileId: row.asset.drive.fileId, filename: row.asset.displayName, mimeType: row.asset.mimeType,
            expiresIn: ttl, inline: true, purpose: 'share', assetId: row.asset.assetId, shareId: share._id,
          })
          : null,
      });
    });
    persist();
    return res.json({
      ...common,
      kind: 'BUNDLE',
      bundle: {
        name: share.targetName,
        fileCount: files.length,
        totalBytes: files.reduce((n, f) => n + (f.sizeBytes || 0), 0),
        folders: (share.folders ?? []).map((f) => ({
          folderId: f.folderId, name: f.name, fileCount: files.filter((x) => x.groupId === f.folderId).length,
        })).filter((f) => f.fileCount > 0),
      },
      files,
    });
  }
  if ((share.target ?? 'ASSET') === 'FOLDER') {
    const folder = db.folders.find((f) => f._id === share.targetId && !f.deletedAt);
    if (!folder) return problem(res, 404, 'Not Found', 'The shared folder is no longer in the catalogue.');
    const files = await folderManifest(folder, { expiresIn: ttl, shareId: share._id });
    persist();
    return res.json({
      ...common,
      kind: 'FOLDER',
      folder: {
        name: folder.name,
        description: folder.description,
        tags: folder.tags,
        fileCount: files.length,
        totalBytes: files.reduce((n, f) => n + (f.sizeBytes || 0), 0),
      },
      files,
    });
  }
  const ctx = context(share.targetId ?? share.assetId);
  if (!ctx || ctx.asset.deletedAt) return problem(res, 404, 'Not Found', 'The shared file is no longer catalogued.');
  const { availability } = await storage.verifyAsset(ctx.asset);
  if (availability.status === 'MISSING') {
    return problem(res, 503, 'Service Unavailable', 'The shared file is temporarily unavailable. The owner has been notified.');
  }
  if (availability.status === 'TRASHED') return problem(res, 409, 'Conflict', IN_BIN);
  persist();
  res.json({
    ...common,
    kind: 'ASSET',
    asset: {
      assetId: ctx.asset.assetId,
      displayName: ctx.asset.displayName, type: ctx.asset.type, family: ctx.asset.family,
      sizeBytes: ctx.asset.drive?.sizeBytes ?? 0, mimeType: ctx.asset.mimeType, version: ctx.asset.version,
      durationSec: ctx.asset.durationSec ?? null, dimensions: ctx.asset.dimensions ?? null,
      description: ctx.asset.description ?? '',
      songTitle: ctx.song?.title ?? null, artistName: ctx.artist?.name ?? null,
    },
    previewUrl: storage.signedUrl({
      fileId: ctx.asset.drive.fileId, filename: ctx.asset.displayName, mimeType: ctx.asset.mimeType,
      expiresIn: ttl, inline: true, purpose: 'share', assetId: ctx.asset.assetId,
      shareId: share._id,
    }),
    availability: availability.status,
  });
});
publicShareRouter.post('/:token/download', optionalAuthenticate, async (req, res) => {
  const { share, recipient } = resolveToken(req.params.token);
  if (!await openGate(share, req, res, recipient)) return;
  if (!share.canDownload) return problem(res, 403, 'Forbidden', 'This link is preview-only.');
  if (capReached(share)) return problem(res, 429, 'Too Many Requests', 'This link has reached its download limit.');
  const wanted = req.body?.assetId;
  let assetId = share.targetId ?? share.assetId;
  if (share.target === 'BUNDLE') {
    if (!wanted) return problem(res, 422, 'Unprocessable Entity', 'Name the file to download.');
    if (!inBundle(share, wanted)) return problem(res, 403, 'Forbidden', 'That file is not one of the files on this link.');
    assetId = wanted;
  } else if ((share.target ?? 'ASSET') === 'FOLDER') {
    if (!wanted) return problem(res, 422, 'Unprocessable Entity', 'Name the file to download.');
    const inFolder = shareableRows(share.targetId).some(({ asset }) => asset.assetId === wanted);
    if (!inFolder) return problem(res, 403, 'Forbidden', 'That file is not in the shared folder.');
    assetId = wanted;
  }
  const ctx = context(assetId);
  if (!ctx || ctx.asset.deletedAt) return problem(res, 404, 'Not Found', 'The shared file is no longer catalogued.');
  const { availability } = await storage.verifyAsset(ctx.asset);
  if (availability.status === 'MISSING') {
    return problem(res, 503, 'Service Unavailable', 'That file is not in storage right now.');
  }
  if (availability.status === 'TRASHED') {
    return problem(res, 409, 'Conflict', IN_BIN);
  }

  // Asked again: others may have downloaded while Drive was being asked about this file.
  if (capReached(share)) return problem(res, 429, 'Too Many Requests', 'This link has reached its download limit.');
  share.downloadCount += 1;
  if (recipient) recipient.downloadCount = Number(recipient.downloadCount ?? 0) + 1;
  // Per file, for "downloaded but never used" beside the clip usage.
  recordDownloads(share, [ctx.asset.assetId]);
  persist();
  record(
    { ip: req.ip, socketIp: req.socketIp, get: (h) => req.get(h), user: req.user ?? { sub: null, name: 'external partner', role: 'public' } },
    {
      action: 'SHARE_ACCESS', entity: 'share', entityId: share._id,
      label: `External download of ${ctx.asset.displayName}`,
      after: { downloadCount: share.downloadCount, audience: share.audience ?? 'PUBLIC' },
    },
  );
  notifyDownload(share, ctx.asset.displayName, recipient, req);

  const downloadAs = storage.downloadName(ctx.asset.displayName, ctx.asset.mimeType);
  const url = storage.signedUrl({
    fileId: ctx.asset.drive.fileId, filename: downloadAs, mimeType: ctx.asset.mimeType,
    expiresIn: TTL.download, purpose: 'share', assetId: ctx.asset.assetId, shareId: share._id,
  });
  res.json({
    url,
    downloadAs,
    downloadsRemaining: share.maxDownloads == null ? null : share.maxDownloads - share.downloadCount,
  });
});

publicShareRouter.post('/:token/download-all', optionalAuthenticate, async (req, res) => {
  const { share, recipient } = resolveToken(req.params.token);
  if (!await openGate(share, req, res, recipient)) return;
  const target = share.target ?? 'ASSET';
  if (target !== 'FOLDER' && target !== 'BUNDLE') return problem(res, 422, 'Unprocessable Entity', 'This link is a single file.');
  if (!share.canDownload) return problem(res, 403, 'Forbidden', 'This link is preview-only.');
  const rows = target === 'BUNDLE'
    ? bundleRows(share).filter(({ asset }) => !asset.deletedAt)
    : shareableRows(share.targetId);
  if (capReached(share)) return problem(res, 429, 'Too Many Requests', 'This link has reached its download limit.');

  await storage.verifyAssets(rows.map((r) => r.asset));
  // Counted only now, with nothing awaited until it is spent: read before the
  // wait on Drive, two people asking at once were each given what was left.
  if (capReached(share)) return problem(res, 429, 'Too Many Requests', 'This link has reached its download limit.');
  const remaining = share.maxDownloads == null ? Infinity : share.maxDownloads - share.downloadCount;
  const files = [];
  for (const { asset } of rows) {
    if (files.length >= remaining) break;
    const status = asset.availability.status;
    if (status === 'MISSING' || status === 'TRASHED') continue;
    files.push({
      assetId: asset.assetId,
      name: storage.downloadName(asset.displayName, asset.mimeType),
      sizeBytes: asset.drive?.sizeBytes ?? 0,
      url: storage.signedUrl({
        fileId: asset.drive.fileId, filename: storage.downloadName(asset.displayName, asset.mimeType),
        mimeType: asset.mimeType, expiresIn: TTL.download, purpose: 'share', assetId: asset.assetId,
        shareId: share._id,
      }),
    });
  }
  share.downloadCount += files.length;
  if (recipient) recipient.downloadCount = Number(recipient.downloadCount ?? 0) + files.length;
  recordDownloads(share, files.map((f) => f.assetId));
  persist();
  if (files.length) {
    notifyDownload(share, `${share.targetName ?? share.assetName} (${files.length} files)`, recipient, req);
  }
  record(
    { ip: req.ip, socketIp: req.socketIp, get: (h) => req.get(h), user: req.user ?? { sub: null, name: 'external partner', role: 'public' } },
    {
      action: 'SHARE_ACCESS', entity: 'share', entityId: share._id,
      label: `External download of ${files.length} files from ${share.targetName ?? share.assetName}`,
      after: { downloadCount: share.downloadCount },
    },
  );
  res.json({
    files,
    skipped: rows.length - files.length,
    downloadsRemaining: share.maxDownloads == null ? null : share.maxDownloads - share.downloadCount,
  });
});
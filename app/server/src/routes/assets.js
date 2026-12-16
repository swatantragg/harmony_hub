import express from 'express';
import { db, persist } from '../db.js';
import { authenticate, requires, requireStepUp, problem } from '../middleware/auth.js';
import { context, shape, validateName } from '../services/assets.js';
import { markReviewed } from '../services/review.js';
import { alert, record, notify } from '../services/audit.js';
import * as storage from '../services/storage.js';
import {
  APP_ORIGIN, CLIPS, PORT, ROOTS, TRASH_DAYS, TTL, VERIFY_BATCH_MAX,
} from '../config.js';

/** How big a preview picture is on its long side. Sharp on a retina laptop's drawer. */
const THUMB_PX = 1600;
const THUMB_MIN_BYTES = 300 * 1024;
import {
  CONTENT_STAGES, REMARKS_MAX, VERSION_LABELS, carriesLanguage, validShootDate,
} from '../catalogue.js';
import { allTypes, resolveFamily } from '../services/vocabulary.js';
import { uuid } from '../util/crypto.js';
import { LIMITS, fields, list, str } from '../util/validate.js';
import { isLiveShare, neverExpires } from '../util/shares.js';
import { fillDurations, isTimed, setDuration } from '../services/durations.js';
import { cleanLinks } from '../services/links.js';
import {
  CHAPTERS_MAX, chaptersOf, cleanChapter, formatTime, newChapter,
} from '../services/chapters.js';
import * as clips from '../services/clips.js';
import { mintFileToken } from '../services/signing.js';
import { rememberOutput } from '../services/usage.js';
import { giveDetails } from '../services/folder-details.js';

export const assetsRouter = express.Router();
assetsRouter.use(authenticate);

const notFound = (res) => problem(res, 404, 'Not Found', 'No asset with that id exists in the catalogue.');

const INTERACTIVE_VERIFY_MAX = Math.min(50, VERIFY_BATCH_MAX);

assetsRouter.post('/verify-batch', async (req, res) => {
  const ids = Array.isArray(req.body?.assetIds) ? req.body.assetIds.slice(0, INTERACTIVE_VERIFY_MAX) : [];
  const summary = { available: 0, missing: 0, trashed: 0, restoring: 0, mismatch: 0, unverified: 0 };
  const results = [];

  const found = ids.map((id) => ({ id, ctx: context(id) }));
  await storage.verifyAssets(found.filter((f) => f.ctx).map((f) => f.ctx.asset));

  for (const { id, ctx } of found) {
    if (!ctx) {
      results.push({ assetId: id, status: 'MISSING', detail: 'No catalogue record' });
      summary.missing += 1;
      continue;
    }
    const availability = ctx.asset.availability;
    summary[availability.status.toLowerCase()] += 1;
    results.push({
      assetId: id,
      displayName: ctx.asset.displayName,
      status: availability.status,
      detail: availability.detail,
      sizeBytes: ctx.asset.lastHead?.sizeBytes ?? null,
    });
  }
  persist();
  record(req, {
    action: 'ASSET_VERIFY_BATCH', entity: 'asset', entityId: 'batch',
    label: `Verified ${ids.length} assets against Google Drive`, after: summary,
  });
  res.json({ checkedAt: new Date().toISOString(), summary, results });
});

// How long each of these plays, for the Duration column of a file list. Files
// that have none yet are read from Drive — a few KB each — and keep it after.
assetsRouter.post('/durations', async (req, res) => {
  const idCheck = list(req.body?.assetIds, { max: LIMITS.ids, itemMax: 80, field: 'assetIds' });
  if (idCheck.problem) return problem(res, 422, 'Unprocessable Entity', idCheck.problem);
  const assets = (idCheck.value ?? []).map((id) => context(id)?.asset).filter(Boolean);
  const { durations, probed } = await fillDurations(assets);
  if (probed) persist();
  res.json({ durations });
});

// The player knows how long a file is once it has loaded it. A file Drive gave
// no duration for, and whose header could not be read, gets it from there.
assetsRouter.post('/:id/duration', (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);
  const seconds = Number(req.body?.durationSec);
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 48 * 3600) {
    return problem(res, 422, 'Unprocessable Entity', 'durationSec must be a number of seconds.');
  }
  if (!isTimed(ctx.asset)) return problem(res, 422, 'Unprocessable Entity', 'Only audio and video have a duration.');
  // Never overwrites one Drive or the header gave: those are read from the file itself.
  if (ctx.asset.durationSec == null) {
    setDuration(ctx.asset, seconds, 'PLAYER');
    persist();
  }
  res.json({ assetId: ctx.asset.assetId, durationSec: ctx.asset.durationSec });
});

// "Looks right as it is" for files new from Drive or changed there — takes the badge off
// without making anybody open and re-save each one. Editing a file's details
// clears it too; see PATCH /:id.
assetsRouter.post('/review', requires('asset:edit'), (req, res) => {
  const idCheck = list(req.body?.assetIds, { max: LIMITS.ids, itemMax: 80, field: 'assetIds' });
  if (idCheck.problem) return problem(res, 422, 'Unprocessable Entity', idCheck.problem);
  const ids = idCheck.value ?? [];
  if (!ids.length) return problem(res, 422, 'Unprocessable Entity', 'assetIds is required.');

  const now = new Date().toISOString();
  const reviewed = [];
  for (const id of ids) {
    const ctx = context(id);
    if (ctx && markReviewed(ctx.asset, req.user.sub, now)) reviewed.push(ctx.asset);
  }
  if (reviewed.length) {
    persist();
    record(req, {
      action: 'ASSET_REVIEW', entity: 'asset',
      entityId: reviewed.length === 1 ? reviewed[0].assetId : 'batch',
      label: reviewed.length === 1
        ? `Reviewed ${reviewed[0].displayName} from Google Drive`
        : `Reviewed ${reviewed.length} files from Google Drive`,
      after: { assetIds: reviewed.map((a) => a.assetId) },
    });
  }
  res.json({ ok: true, reviewed: reviewed.length });
});

assetsRouter.get('/catalogue', (_req, res) => {
  res.json({ types: allTypes(), versions: VERSION_LABELS, contentStages: CONTENT_STAGES });
});

assetsRouter.get('/:id', (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);
  const versions = ctx.list
    .filter((a) => a.versionGroupId === ctx.asset.versionGroupId && !a.deletedAt)
    .map((a) => ({ assetId: a.assetId, version: a.version, displayName: a.displayName, isCurrent: a.isCurrent, createdAt: a.createdAt, sizeBytes: a.drive?.sizeBytes ?? 0 }))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const activity = db.activityLog.filter((e) => e.entityId === ctx.asset.assetId).slice(0, 25);
  // Only what the drawer shows, and nothing that would let this panel become a
  // way of reading a link's secrets: the passcode hash and every recipient
  // token stay on the server.
  const shares = db.shares
    .filter((s) => s.assetId === ctx.asset.assetId && isLiveShare(s))
    .map((s) => ({
      _id: s._id,
      url: `${APP_ORIGIN}/#/s/${s.token}`,
      audience: s.audience ?? 'PUBLIC',
      canDownload: s.canDownload,
      downloadCount: s.downloadCount ?? 0,
      maxDownloads: s.maxDownloads ?? null,
      createdAt: s.createdAt,
      expiresAt: s.expiresAt ?? null,
      neverExpires: neverExpires(s),
      note: s.note ?? '',
      createdByName: s.createdByName ?? '',
    }));
  res.json({ ...shape(ctx), versions, activity, shares });
});

assetsRouter.post('/:id/verify', async (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);
  const before = ctx.asset.availability?.status;
  const { availability, head } = await storage.verifyAsset(ctx.asset);
  persist();

  if (availability.status === 'MISSING' && before !== 'MISSING') {
    notify({
      audience: 'admin',
      category: 'storage',
      level: 'danger',
      title: `${ctx.asset.displayName} is missing from Google Drive`,
      body: 'A live check found no file behind this catalogue record.',
      link: '/admin/storage',
    });
  }
  if (availability.status === 'TRASHED' && before !== 'TRASHED') {
    notify({
      audience: 'admin',
      category: 'storage',
      level: 'warn',
      title: `${ctx.asset.displayName} is in the Drive trash`,
      body: `Restore it from the file's page. Google empties the trash after ${TRASH_DAYS} days.`,
      link: '/admin/storage',
    });
  }
  record(req, {
    action: 'ASSET_VERIFY', entity: 'asset', entityId: ctx.asset.assetId,
    label: `Verified ${ctx.asset.displayName}`, before: { status: before }, after: { status: availability.status },
  });
  res.json({ assetId: ctx.asset.assetId, ...availability, drive: head });
});

assetsRouter.patch('/:id/rename', requires('asset:rename'), async (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);

  const { displayName, allowExtensionChange } = req.body || {};
  const check = validateName(displayName, {
    current: ctx.asset.displayName,
    siblings: ctx.list,
    allowExtensionChange: Boolean(allowExtensionChange),
  });
  if (!check.ok) return problem(res, 422, 'Unprocessable Entity', check.problems.join(' '));

  const before = { displayName: ctx.asset.displayName };

  let renamedInDrive = true;
  try {
    const drive = await storage.rename(ctx.asset.drive.fileId, check.value);
    ctx.asset.drive = { ...ctx.asset.drive, ...drive };
  } catch (err) {
    renamedInDrive = false;
    if (storage.isNotFound(err)) {
      return problem(res, 410, 'Gone', 'Google Drive no longer has this file, so it cannot be renamed.');
    }
  }

  ctx.asset.displayName = check.value;
  ctx.asset.renamedAt = new Date().toISOString();
  ctx.asset.updatedAt = ctx.asset.renamedAt;
  ctx.asset.drive.path = `${ctx.folder?.name ? `${ctx.folder.name}/` : ''}${check.value}`;
  persist();

  void storage.syncMetadata(ctx.asset, { song: ctx.song, artist: ctx.artist, folder: ctx.folder, renameFile: false });

  record(req, {
    action: 'ASSET_RENAME', entity: 'asset', entityId: ctx.asset.assetId,
    label: `Renamed to ${check.value}`, before, after: { displayName: check.value },
    meta: { fileIdUnchanged: ctx.asset.drive.fileId, renamedInDrive, bytesMoved: 0 },
  });
  res.json({ ...shape(ctx), renamedInDrive });
});

assetsRouter.post('/:id/rename/check', (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);
  const check = validateName(req.body?.displayName, {
    current: ctx.asset.displayName,
    siblings: ctx.list,
    allowExtensionChange: Boolean(req.body?.allowExtensionChange),
  });
  res.json({ ...check, downloadAs: check.value, fileId: ctx.asset.drive?.fileId ?? null });
});

assetsRouter.post('/:id/move', requires('asset:edit'), async (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);

  const targetId = req.body?.folderId ?? null;
  const folder = targetId ? db.folders.find((f) => f._id === targetId && !f.deletedAt) : null;
  if (targetId && !folder) return problem(res, 404, 'Not Found', 'No folder with that id.');

  const destination = folder?.driveFolderId || ROOTS.assets;
  const source = ctx.asset.drive?.parentId ?? null;
  if (destination === source) {
    return res.json({ ...shape(ctx), moved: false, reason: 'already-there' });
  }

  const before = { folderId: ctx.asset.folderId, folderName: ctx.folder?.name ?? null };

  try {
    const drive = await storage.move(ctx.asset.drive.fileId, { toParentId: destination, fromParentId: source });
    ctx.asset.drive = { ...ctx.asset.drive, ...drive };
  } catch (err) {
    if (storage.isNotFound(err)) {
      return problem(res, 410, 'Gone', 'Google Drive no longer has this file, so it cannot be moved.');
    }
    return problem(res, 502, 'Bad Gateway', `Google Drive refused the move: ${err.message}`);
  }

  ctx.asset.folderId = folder?._id ?? null;
  ctx.asset.drive.path = `${folder?.name ? `${folder.name}/` : ''}${ctx.asset.displayName}`;
  ctx.asset.updatedAt = new Date().toISOString();
  if (folder) folder.updatedAt = ctx.asset.updatedAt;
  // In its new folder it starts from what that folder says about its files.
  const given = before.folderId === ctx.asset.folderId ? null : giveDetails([ctx], { take: true, tags: true });
  persist();
  if (given?.touched.length) void storage.syncMetadata(ctx.asset, { song: ctx.song, artist: ctx.artist, folder, renameFile: false });

  record(req, {
    action: 'ASSET_MOVE', entity: 'asset', entityId: ctx.asset.assetId,
    label: folder ? `Moved ${ctx.asset.displayName} into “${folder.name}”` : `Moved ${ctx.asset.displayName} out of its folder`,
    before, after: { folderId: ctx.asset.folderId, folderName: folder?.name ?? null },
    meta: { bytesMoved: 0, driveParent: destination, replaced: given?.replaced ?? {} },
  });
  res.json({ ...shape({ ...ctx, folder }), moved: true });
});

assetsRouter.get('/:id/revisions', async (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);
  try {
    const rows = await storage.revisions(ctx.asset.drive.fileId);
    res.json({
      data: rows.map((r) => ({
        revisionId: r.id,
        modifiedAt: r.modifiedTime,
        sizeBytes: r.size == null ? null : Number(r.size),
        md5: r.md5Checksum ?? null,
        keepForever: Boolean(r.keepForever),
        originalFilename: r.originalFilename ?? null,
        modifiedBy: r.lastModifyingUser?.displayName ?? null,
        isCurrent: r.id === ctx.asset.drive.revisionId,
      })),
      note: 'Google Drive keeps 100 revisions or 30 days of them, whichever runs out first. Pinned revisions are kept indefinitely.',
    });
  } catch (err) {
    return problem(res, 502, 'Bad Gateway', `Google Drive would not list revisions: ${err.message}`);
  }
});

assetsRouter.post('/:id/download', requires('asset:download'), async (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);
  const { availability } = await storage.verifyAsset(ctx.asset);
  if (availability.status === 'MISSING') {
    return problem(res, 410, 'Gone', 'Google Drive has no file behind this record. Download is blocked.');
  }
  if (availability.status === 'TRASHED') {
    return problem(res, 409, 'Conflict', 'This file is in the Drive trash. Restore it before downloading.');
  }
  const downloadAs = storage.downloadName(ctx.asset.displayName, ctx.asset.mimeType);
  const url = storage.signedUrl({
    fileId: ctx.asset.drive.fileId,
    filename: downloadAs,
    mimeType: ctx.asset.mimeType,
    expiresIn: TTL.download,
    purpose: 'download',
    assetId: ctx.asset.assetId,
    user: req.user,
  });
  persist();
  record(req, {
    action: 'ASSET_DOWNLOAD', entity: 'asset', entityId: ctx.asset.assetId,
    label: `Downloaded ${ctx.asset.displayName}`, meta: { ttlSeconds: TTL.download },
  });
  res.json({ url, expiresIn: TTL.download, downloadAs, webViewLink: ctx.asset.drive.webViewLink ?? null });
});

assetsRouter.post('/:id/preview', requires('asset:download'), async (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);
  const url = storage.signedUrl({
    fileId: ctx.asset.drive.fileId,
    filename: ctx.asset.displayName,
    mimeType: ctx.asset.mimeType,
    inline: true,
    expiresIn: TTL.preview,
    purpose: 'preview',
    assetId: ctx.asset.assetId,
    user: req.user,
  });
  // A picture or a video gets a preview-sized picture too: Google Drive's own
  // thumbnail, a few hundred KB, instead of a 12 MB original for a 400-pixel
  // box. The page shows it at once and falls back to the original if Drive
  // has no thumbnail (yet).
  // A small picture is quicker whole than through Drive's thumbnailer; a video
  // always gets its still, shown while the first frames load.
  const mime = String(ctx.asset.mimeType ?? '');
  const pictured = !ctx.asset.drive?.googleNative && !/svg/i.test(mime)
    && (mime.startsWith('video/') || (mime.startsWith('image/') && Number(ctx.asset.drive?.sizeBytes ?? 0) > THUMB_MIN_BYTES));
  const thumbUrl = pictured
    ? storage.signedUrl({
      fileId: ctx.asset.drive.fileId,
      filename: ctx.asset.displayName,
      mimeType: ctx.asset.mimeType,
      inline: true,
      expiresIn: TTL.preview,
      purpose: 'preview',
      assetId: ctx.asset.assetId,
      user: req.user,
      thumb: THUMB_PX,
    })
    : null;
  res.json({
    url,
    thumbUrl,
    expiresIn: TTL.preview,
    contentType: ctx.asset.mimeType,
    inlineSupported: storage.isInlineSafe(ctx.asset.mimeType),
    webViewLink: ctx.asset.drive?.webViewLink ?? null,
    googleNative: Boolean(ctx.asset.drive?.googleNative),
  });
});

// ── Chapters ────────────────────────────────────────────────────────────────
// Named stretches of an audio or video file. See services/chapters.js.

const notTimed = (res) => problem(res, 422, 'Unprocessable Entity', 'Only audio and video files have chapters.');
const noChapter = (res) => problem(res, 404, 'Not Found', 'That chapter is not on this file any more.');

/**
 * The file's length as far as anybody knows: Drive, the header, or a player.
 * When the server has none yet, the length the person's own player read
 * (`mediaDurationSec`, sent with the chapter) is what a chapter is held to —
 * so a 23-second video does not take a chapter ending at 1:15.
 */
function lengthOf(asset, body = null) {
  if (Number.isFinite(asset.durationSec) && asset.durationSec > 0) return asset.durationSec;
  const seen = Number(body?.mediaDurationSec);
  return Number.isFinite(seen) && seen > 0 && seen <= 48 * 3600 ? seen : null;
}

function saveChapters(ctx, list) {
  ctx.asset.chapters = [...list].sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec || a.title.localeCompare(b.title));
  ctx.asset.updatedAt = new Date().toISOString();
  persist();
  return ctx.asset.chapters;
}

const describeChapter = (c) => `“${c.title}” (${formatTime(c.startSec)}–${formatTime(c.endSec)})`;

assetsRouter.get('/:id/chapters', (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);
  res.json({ chapters: chaptersOf(ctx.asset) });
});

assetsRouter.post('/:id/chapters', requires('asset:edit'), (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);
  if (!isTimed(ctx.asset)) return notTimed(res);
  const list = chaptersOf(ctx.asset);
  if (list.length >= CHAPTERS_MAX) {
    return problem(res, 422, 'Unprocessable Entity', `A file can have at most ${CHAPTERS_MAX} chapters.`);
  }
  const check = cleanChapter(req.body, { durationSec: lengthOf(ctx.asset, req.body) });
  if (check.problem) return problem(res, 422, 'Unprocessable Entity', check.problem);
  const same = list.find((c) => c.startSec === check.value.startSec && c.endSec === check.value.endSec
    && c.title.toLowerCase() === check.value.title.toLowerCase());
  if (same) return problem(res, 409, 'Conflict', `${describeChapter(same)} is already on this file.`);

  const chapter = newChapter(check.value, req.user);
  const chapters = saveChapters(ctx, [...list, chapter]);
  record(req, {
    action: 'CHAPTER_CREATE', entity: 'asset', entityId: ctx.asset.assetId,
    label: `Added the chapter ${describeChapter(chapter)} to ${ctx.asset.displayName}`,
    after: { title: chapter.title, startSec: chapter.startSec, endSec: chapter.endSec },
  });
  res.status(201).json({ chapter, chapters });
});

// Several at once — a list pasted in, as "0:00 : 0:18 - Intro" lines the
// client has already read. All or nothing: one that does not fit the file
// refuses the lot, saying which, so nothing is half added. One already on the
// file (or given twice) is skipped, not an error, so the same list pasted
// twice adds nothing the second time.
assetsRouter.post('/:id/chapters/bulk', requires('asset:edit'), (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);
  if (!isTimed(ctx.asset)) return notTimed(res);
  const given = req.body?.chapters;
  if (!Array.isArray(given) || given.length === 0) {
    return problem(res, 422, 'Unprocessable Entity', 'Send chapters: [{ title, startSec, endSec }, …].');
  }
  if (given.length > CHAPTERS_MAX) {
    return problem(res, 422, 'Unprocessable Entity', `A file can have at most ${CHAPTERS_MAX} chapters.`);
  }
  const length = lengthOf(ctx.asset, req.body);
  const list = chaptersOf(ctx.asset);
  const key = (c) => `${c.startSec}|${c.endSec}|${c.title.toLowerCase()}`;
  const seen = new Set(list.map(key));
  const problems = [];
  const fresh = [];
  let skipped = 0;
  given.forEach((input, index) => {
    const check = cleanChapter(input, { durationSec: length });
    if (check.problem) { problems.push({ index, detail: check.problem }); return; }
    if (seen.has(key(check.value))) { skipped += 1; return; }
    seen.add(key(check.value));
    fresh.push(check.value);
  });
  if (problems.length) {
    const first = problems[0];
    return problem(
      res, 422, 'Unprocessable Entity',
      `Line ${first.index + 1}: ${first.detail}${problems.length > 1 ? ` (and ${problems.length - 1} more)` : ''}`,
      { problems },
    );
  }
  if (list.length + fresh.length > CHAPTERS_MAX) {
    return problem(res, 422, 'Unprocessable Entity', `A file can have at most ${CHAPTERS_MAX} chapters; it has ${list.length}.`);
  }
  const now = new Date().toISOString();
  const added = fresh.map((c) => newChapter(c, req.user, now));
  const chapters = added.length ? saveChapters(ctx, [...list, ...added]) : list;
  if (added.length) {
    record(req, {
      action: 'CHAPTER_CREATE', entity: 'asset', entityId: ctx.asset.assetId,
      label: `Added ${added.length} chapter${added.length === 1 ? '' : 's'} to ${ctx.asset.displayName} from a pasted list`,
      after: { chapters: added.map((c) => ({ title: c.title, startSec: c.startSec, endSec: c.endSec })) },
    });
  }
  res.status(added.length ? 201 : 200).json({ added: added.length, skipped, chapters });
});

assetsRouter.patch('/:id/chapters/:chapterId', requires('asset:edit'), (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);
  if (!isTimed(ctx.asset)) return notTimed(res);
  const list = chaptersOf(ctx.asset);
  const current = list.find((c) => c.id === req.params.chapterId);
  if (!current) return noChapter(res);
  const check = cleanChapter(req.body, { durationSec: lengthOf(ctx.asset, req.body), partial: true, current });
  if (check.problem) return problem(res, 422, 'Unprocessable Entity', check.problem);

  const before = { title: current.title, startSec: current.startSec, endSec: current.endSec };
  const next = { ...current, ...check.value, updatedAt: new Date().toISOString(), updatedBy: req.user.sub };
  const chapters = saveChapters(ctx, list.map((c) => (c.id === current.id ? next : c)));
  record(req, {
    action: 'CHAPTER_UPDATE', entity: 'asset', entityId: ctx.asset.assetId,
    label: `Changed the chapter ${describeChapter(current)} on ${ctx.asset.displayName} to ${describeChapter(next)}`,
    before, after: { title: next.title, startSec: next.startSec, endSec: next.endSec },
  });
  res.json({ chapter: next, chapters });
});

assetsRouter.delete('/:id/chapters/:chapterId', requires('asset:edit'), (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);
  const list = chaptersOf(ctx.asset);
  const gone = list.find((c) => c.id === req.params.chapterId);
  if (!gone) return noChapter(res);
  const chapters = saveChapters(ctx, list.filter((c) => c.id !== gone.id));
  record(req, {
    action: 'CHAPTER_DELETE', entity: 'asset', entityId: ctx.asset.assetId,
    label: `Removed the chapter ${describeChapter(gone)} from ${ctx.asset.displayName}`,
    before: { title: gone.title, startSec: gone.startSec, endSec: gone.endSec },
  });
  res.json({ chapters });
});

/** A job as the browser sees it, with the link to fetch it once it is cut. */
function clipBody(job, req) {
  const body = clips.publicJob(job);
  if (job.status === 'ready') {
    body.url = storage.signedUrl({
      fileId: job.fileId ?? 'clip',
      filename: job.filename,
      mimeType: job.contentType,
      expiresIn: TTL.download,
      purpose: 'clip',
      assetId: job.assetId,
      user: req.user,
      clipId: job.id,
    });
  }
  return body;
}

// Cut one chapter out of the file, to download on its own. Answers at once
// with a job; GET /:id/clips/:jobId says how far it has got.
assetsRouter.post('/:id/chapters/:chapterId/clip', requires('asset:download'), async (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);
  if (!isTimed(ctx.asset)) return notTimed(res);
  const chapter = chaptersOf(ctx.asset).find((c) => c.id === req.params.chapterId);
  if (!chapter) return noChapter(res);

  const status = ctx.asset.availability?.status;
  if (status === 'MISSING') return problem(res, 410, 'Gone', 'Google Drive has no file behind this record, so there is nothing to cut.');
  if (status === 'TRASHED' || status === 'RESTORING') {
    return problem(res, 409, 'Conflict', 'This file is in the Drive trash. Restore it before downloading a chapter.');
  }
  if (!ctx.asset.drive?.fileId || ctx.asset.drive?.googleNative) {
    return problem(res, 422, 'Unprocessable Entity', 'This file has no audio or video in Google Drive to cut.');
  }
  if (chapter.endSec - chapter.startSec > CLIPS.maxSec) {
    return problem(res, 422, 'Unprocessable Entity', `A chapter longer than ${formatTime(CLIPS.maxSec)} cannot be cut. Download the whole file instead.`);
  }
  if (!(await clips.ffmpegAvailable())) {
    return problem(
      res, 503, 'Service Unavailable',
      'Cutting a chapter needs ffmpeg on the server, and it is not installed here. The Docker image includes it; on another machine install it (apt install ffmpeg / brew install ffmpeg). Chapters still play in the meantime.',
    );
  }

  const { asset } = ctx;
  const user = req.user;
  let job;
  try {
    job = clips.startJob({
      asset,
      chapter,
      userId: user.sub,
      // Minted when the cut starts, not when it is queued, so a long queue
      // cannot outlive the link. Loopback: ffmpeg reads through this server.
      source: () => `http://127.0.0.1:${PORT}/api/files/${mintFileToken({
        fileId: asset.drive.fileId,
        filename: asset.displayName,
        purpose: 'clip-source',
        assetId: asset.assetId,
        userId: user.sub,
        tokenVersion: Number(user.tokenVersion ?? 0),
        expiresIn: 3 * 60 * 60,
      })}`,
    });
  } catch (err) {
    return problem(res, err.status ?? 500, err.status === 429 ? 'Too Many Requests' : 'Internal Server Error', err.message);
  }
  // Counted on the chapter itself, beside the edits that used it (services/usage.js).
  chapter.downloads = Number(chapter.downloads ?? 0) + 1;
  chapter.lastDownloadedAt = new Date().toISOString();
  persist();
  record(req, {
    action: 'CHAPTER_DOWNLOAD', entity: 'asset', entityId: asset.assetId,
    label: `Downloaded the chapter ${describeChapter(chapter)} of ${asset.displayName}`,
    meta: { jobId: job.id, startSec: chapter.startSec, endSec: chapter.endSec, format: job.plan.ext },
  });
  res.status(job.status === 'ready' ? 200 : 202).json(clipBody(job, req));
});

assetsRouter.get('/:id/clips/:jobId', requires('asset:download'), (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);
  const job = clips.getJob(req.params.jobId);
  if (!job || job.assetId !== ctx.asset.assetId) {
    return problem(res, 404, 'Not Found', 'That chapter download has expired. Ask for it again.');
  }
  res.json(clipBody(job, req));
});

const EDITABLE = [
  'displayName', 'description', 'type', 'tags', 'version', 'language', 'contentStage', 'shootDate', 'remarks', 'links',
];

assetsRouter.patch('/:id', requires('asset:edit'), async (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);

  const check = fields(req.body || {}, {
    displayName: (v) => str(v, { max: LIMITS.name, field: 'displayName' }),
    description: (v) => str(v, { max: LIMITS.description, field: 'description', allowEmpty: true }),
    type: (v) => str(v, { max: 80, field: 'type' }),
    version: (v) => str(v, { max: 40, field: 'version' }),
    tags: (v) => list(v, { max: LIMITS.tags, itemMax: LIMITS.tag, field: 'tags' }),
    language: (v) => str(v, { max: 60, field: 'language', allowEmpty: true }),
    songId: (v) => str(v, { max: 80, field: 'songId', allowEmpty: true }),
    contentStage: (v) => str(v, { max: 60, field: 'contentStage', allowEmpty: true }),
    shootDate: (v) => str(v, { max: 10, field: 'shootDate', allowEmpty: true }),
    remarks: (v) => str(v, { max: REMARKS_MAX, field: 'remarks', allowEmpty: true }),
  });
  if (!check.ok) return problem(res, 422, 'Unprocessable Entity', check.problem);

  // Blank takes a stage or a shoot date off; anything else has to be one.
  if (check.value.contentStage && !CONTENT_STAGES.includes(check.value.contentStage)) {
    return problem(res, 422, 'Unprocessable Entity', `contentStage must be one of: ${CONTENT_STAGES.join(', ')}.`);
  }
  if ('contentStage' in check.value) check.value.contentStage = check.value.contentStage || null;
  if (check.value.shootDate && !validShootDate(check.value.shootDate)) {
    return problem(res, 422, 'Unprocessable Entity', 'The shoot date must be a real day, written YYYY-MM-DD.');
  }
  if ('shootDate' in check.value) check.value.shootDate = check.value.shootDate || null;
  if ('remarks' in check.value) check.value.remarks = check.value.remarks ?? '';

  // Where the file was put up for others to see. The whole list is sent, so
  // taking one off is sending the list without it.
  if ('links' in (req.body || {})) {
    const links = cleanLinks(req.body.links, { previous: ctx.asset.links, user: req.user });
    if (links.problem) return problem(res, 422, 'Unprocessable Entity', links.problem);
    check.value.links = links.value;
  }

  // Blank takes the text or the tags off. What a file is and its version have no
  // blank: sent as nothing, they stay as they are.
  if ('description' in check.value) check.value.description ??= '';
  if ('language' in check.value) check.value.language ??= '';
  if ('tags' in check.value) check.value.tags ??= [];
  for (const field of ['type', 'version']) if (!check.value[field]) delete check.value[field];

  if (check.value.type != null && !allTypes().some((t) => t.type === check.value.type)) {
    return problem(res, 422, 'Unprocessable Entity', 'That is not an asset type in this library.');
  }

  // Which release a file belongs to. Files arrive from Google Drive with none —
  // nothing in Drive says which song a file was made for — so this is where it
  // gets one, and with it the song title and artist that search matches on.
  let toSong;
  if ('songId' in (req.body || {})) {
    const wanted = check.value.songId || null;
    toSong = wanted ? db.songs.find((s) => s._id === wanted && !s.deletedAt) : null;
    if (wanted && !toSong) return problem(res, 404, 'Not Found', 'No song with that id.');
    if ((toSong?._id ?? null) === (ctx.song?._id ?? null)) toSong = undefined;
  }

  const before = {};
  const after = {};
  for (const field of EDITABLE) {
    if (!(field in check.value)) continue;
    if (field === 'displayName') {
      const nameCheck = validateName(check.value.displayName, { current: ctx.asset.displayName, siblings: ctx.list });
      if (!nameCheck.ok) return problem(res, 422, 'Unprocessable Entity', nameCheck.problems.join(' '));
    }
    before[field] = ctx.asset[field];
    ctx.asset[field] = check.value[field];
    after[field] = check.value[field];
  }
  // The activity log reads better as the addresses alone.
  if ('links' in after) {
    before.links = (Array.isArray(before.links) ? before.links : []).map((l) => l?.url).filter(Boolean);
    after.links = after.links.map((l) => l.url);
  }
  if (after.type) ctx.asset.family = resolveFamily(after.type);
  if (!carriesLanguage(ctx.asset.family) && ctx.asset.language) {
    before.language = ctx.asset.language;
    ctx.asset.language = '';
    after.language = '';
  }
  if (toSong !== undefined) {
    before.songId = ctx.song?._id ?? null;
    after.songId = toSong?._id ?? null;
    const at = ctx.list.indexOf(ctx.asset);
    if (at >= 0) ctx.list.splice(at, 1);
    const target = toSong ? toSong.assets : db.unfiled;
    target.push(ctx.asset);
    ctx.list = target;
    ctx.song = toSong;
    ctx.artist = toSong ? db.artists.find((a) => a._id === toSong.artistId) ?? null : null;
    if (toSong) toSong.updatedAt = new Date().toISOString();
  }
  ctx.asset.updatedAt = new Date().toISOString();
  // Somebody has now chosen this file's details, which is the review a file
  // adopted from Drive — or changed there — was waiting for.
  const reviewed = markReviewed(ctx.asset, req.user.sub, ctx.asset.updatedAt);
  persist();

  const synced = await storage.syncMetadata(ctx.asset, {
    song: ctx.song, artist: ctx.artist, folder: ctx.folder,
    renameFile: Boolean(after.displayName),
  });
  persist();

  record(req, {
    action: 'ASSET_UPDATE', entity: 'asset', entityId: ctx.asset.assetId,
    label: `Updated ${ctx.asset.displayName}`, before, after, meta: { drivePropertiesSynced: synced, reviewed },
  });
  res.json(shape(ctx));
});

assetsRouter.post('/:id/restore', requires('asset:restore'), async (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);
  try {
    const drive = await storage.untrash(ctx.asset.drive.fileId);
    ctx.asset.drive = { ...ctx.asset.drive, ...drive };
    const now = new Date().toISOString();
    ctx.asset.availability = {
      status: 'AVAILABLE', lastCheckedAt: now, lastVerifiedAt: now, checkMethod: 'FILES_GET', detail: null,
    };
    db.restoreRequests.unshift({
      _id: uuid(), assetId: ctx.asset.assetId, assetName: ctx.asset.displayName,
      requestedBy: req.user.sub, requestedByName: req.user.name,
      status: 'COMPLETE', requestedAt: now, completedAt: now, source: 'DRIVE_TRASH',
    });
    persist();
    record(req, {
      action: 'ASSET_RESTORE', entity: 'asset', entityId: ctx.asset.assetId,
      label: `Restored ${ctx.asset.displayName} from the Drive trash`,
    });
    res.json({ ok: true, restored: true, ...shape(ctx) });
  } catch (err) {
    if (storage.isNotFound(err)) {
      return problem(res, 410, 'Gone', 'Google Drive has already emptied this file from the trash. It cannot be recovered.');
    }
    return problem(res, 409, 'Conflict', err.message);
  }
});

assetsRouter.delete('/:id', requires('asset:delete'), async (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);
  ctx.asset.deletedAt = new Date().toISOString();

  let trashed = false;
  try {
    await storage.trash(ctx.asset.drive.fileId);
    ctx.asset.drive.trashed = true;
    trashed = true;
  } catch {
  }
  persist();
  record(req, {
    action: 'ASSET_SOFT_DELETE', entity: 'asset', entityId: ctx.asset.assetId,
    label: `Moved ${ctx.asset.displayName} to the recycle bin`,
    meta: { trashedInDrive: trashed, recoverableUntil: new Date(Date.now() + TRASH_DAYS * 86_400_000).toISOString() },
  });
  res.json({ ok: true, deletedAt: ctx.asset.deletedAt, recoverableForDays: TRASH_DAYS, trashedInDrive: trashed });
});

assetsRouter.post('/:id/undelete', requires('asset:delete'), async (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);
  ctx.asset.deletedAt = null;
  const restored = await storage.untrash(ctx.asset.drive.fileId).then(() => true).catch(() => false);
  if (restored) ctx.asset.drive.trashed = false;
  persist();
  record(req, {
    action: 'ASSET_RESTORE_DELETED', entity: 'asset', entityId: ctx.asset.assetId,
    label: `Restored ${ctx.asset.displayName}`, meta: { untrashedInDrive: restored },
  });
  return res.json({ ok: true, untrashedInDrive: restored });
});

assetsRouter.delete('/:id/purge', requires('asset:purge'), requireStepUp('Purging a file'), async (req, res) => {
  const found = context(req.params.id);
  if (!found) return notFound(res);
  if (req.body?.confirm !== found.asset.displayName) {
    return problem(res, 428, 'Precondition Required', 'Type the asset name exactly to confirm a permanent purge.');
  }
  let revisionsDestroyed = 0;
  try {
    ({ revisionsDestroyed } = await storage.destroy(found.asset.drive.fileId));
  } catch (err) {
    if (!storage.isNotFound(err)) {
      return problem(res, 502, 'Bad Gateway', `Google Drive refused the delete: ${err.message}`);
    }
  }

  // A finished video purged to save space was still made: its timelines keep what it was.
  rememberOutput(found.asset);
  const at = found.list.indexOf(found.asset);
  if (at >= 0) found.list.splice(at, 1);
  db.shares = db.shares.filter((s) => s.assetId !== req.params.id && s.targetId !== req.params.id);
  persist();
  alert(req, {
    action: 'ASSET_PURGE', entity: 'asset', entityId: req.params.id,
    level: 'danger',
    label: `Permanently purged ${found.asset.displayName}`,
    before: { fileId: found.asset.drive?.fileId, sizeBytes: found.asset.drive?.sizeBytes },
    meta: { revisionsDestroyed },
  });
  res.json({ ok: true, purged: true, revisionsDestroyed });
});

assetsRouter.get('/:id/versions', (req, res) => {
  const ctx = context(req.params.id);
  if (!ctx) return notFound(res);
  const versions = ctx.list
    .filter((a) => a.versionGroupId === ctx.asset.versionGroupId && !a.deletedAt)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  res.json(versions.map((a) => shape({ asset: a, song: ctx.song, artist: ctx.artist })));
});

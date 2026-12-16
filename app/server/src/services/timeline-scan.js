// ── Reading timelines that arrive in Drive ──────────────────────────────────
// Files reach the library one way: somebody puts them in Google Drive and the
// sync adopts them. An editor's timeline arrives the same way, beside the final
// video, so after every sync each file that might be a timeline — by extension,
// confirmed by its bytes — is opened and read once.
//
// "Once" is per content: the Drive revision is remembered, so a timeline that
// is replaced in Drive by a revised export is read again, and its usage changes
// with it. Everything a person decided about it — its links, which file is
// which, which edit it is a version of — is kept across the re-read.
//
// A timeline put in a folder that a link shares (the editor's delivery dropped
// back where the sources came from) is attached to that link on its own, when
// the link accounts by name for at least half of its files. Every other timeline waits
// for a person, with the folders and links that fit it suggested.

import { db, allAssets, persist } from '../db.js';
import * as storage from './storage.js';
import { notify } from './audit.js';
import { mightBeTimeline, parseTimeline, TIMELINE_MAX_BYTES, extOf } from './timeline-parse.js';
import {
  attachFolders, chainDeliverables, guessOutput, hasSources, isParsed, matchTimeline, LOW_MATCH, sharesFolder, timelineRows,
} from './usage.js';
import { refreshLiveManifests } from './share-manifest.js';

/** Kept from one read of a timeline to the next: what people decided. */
const DECISIONS = [
  'shareIds', 'folderIds', 'folderFiles', 'linkedAt', 'linkedBy', 'linkedByName', 'attachedBy', 'lowMatchConfirmedAt',
  'resolutions', 'deliverableId', 'deliverableManual', 'supersededBy', 'supersedes', 'outputAssetId', 'outputManual', 'outputRecord',
];
/** The most a timeline's files and cuts may take up, as text. A feature film is well under one. */
const REFS_MAX_CHARS = 4 * 1024 * 1024;
/** How long after a timeline arrives its finished video is still looked for. */
const OUTPUT_WAIT_MS = 24 * 60 * 60 * 1000;
/** After a failed read, wait this long before trying the same file again. */
const RETRY_MS = 10 * 60 * 1000;

/** What identifies the bytes Drive holds for a file now. */
export const signatureOf = (asset) => [
  asset.drive?.fileId ?? '',
  asset.drive?.revisionId ?? asset.drive?.md5 ?? asset.drive?.sha256 ?? asset.drive?.modifiedAt ?? '',
  asset.drive?.sizeBytes ?? '',
].join('|');

/** Whether a file should be read (again). */
export function needsScan(asset, now = Date.now()) {
  if (!asset || asset.deletedAt || asset.permanentlyLost) return false;
  if (!mightBeTimeline(asset.displayName) && !mightBeTimeline(asset.drive?.name)) return false;
  if (!asset.drive?.fileId || asset.drive?.googleNative) return false;
  if (['TRASHED', 'MISSING'].includes(asset.availability?.status)) return false;
  const t = asset.timeline;
  if (t?.signature === signatureOf(asset)) return false;
  if (t?.scanFailedAt && t.failedSignature === signatureOf(asset) && now - Date.parse(t.scanFailedAt) < RETRY_MS) return false;
  return true;
}

const kept = (t) => Object.fromEntries(DECISIONS.filter((k) => t?.[k] !== undefined).map((k) => [k, t[k]]));

/**
 * Reads one file and stores what it is on the asset. `read` is how the bytes
 * are fetched (Drive, normally). Returns the asset's timeline record.
 */
export async function scanAsset(asset, { read = (a) => storage.readBytes(a.drive.fileId, { maxBytes: TIMELINE_MAX_BYTES }), now = new Date().toISOString(), rows = null } = {}) {
  const signature = signatureOf(asset);
  const before = asset.timeline ?? null;
  const name = asset.displayName || asset.drive?.name || '';
  const base = { ...kept(before), signature, scannedAt: now };

  if ((asset.drive?.sizeBytes ?? 0) > TIMELINE_MAX_BYTES) {
    asset.timeline = { ...base, status: 'TOO_LARGE', kind: null, problem: `Timelines larger than ${TIMELINE_MAX_BYTES / 1024 / 1024} MB are not read.` };
    return asset.timeline;
  }

  let bytes;
  try {
    bytes = await read(asset);
  } catch (err) {
    if (err?.code === 'TOO_LARGE') {
      asset.timeline = { ...base, status: 'TOO_LARGE', kind: null, problem: err.message };
      return asset.timeline;
    }
    // Drive did not answer: nothing is known about the file yet, so nothing
    // about it changes except when to try again.
    asset.timeline = { ...(before ?? {}), scanFailedAt: now, failedSignature: signature, scanError: String(err?.message ?? err).slice(0, 300) };
    return asset.timeline;
  }

  let parsed;
  try {
    parsed = parseTimeline(name, bytes);
  } catch (err) {
    asset.timeline = { ...base, status: 'UNREADABLE', kind: extOf(name) || null, problem: String(err?.message ?? err).slice(0, 300) };
    return asset.timeline;
  }
  if (!parsed) {
    // An XML or a text file that is not a timeline. Remembered, so it is not opened again.
    asset.timeline = { status: 'NOT_TIMELINE', signature, scannedAt: now };
    return asset.timeline;
  }
  if (parsed.unsupported) {
    asset.timeline = { ...base, status: 'UNSUPPORTED', kind: parsed.kind, problem: parsed.problem };
    return asset.timeline;
  }
  if (!parsed.refs.length) {
    asset.timeline = {
      ...base, status: 'EMPTY', kind: parsed.kind, name: parsed.name, fps: parsed.fps, refs: [], clipCount: parsed.clipCount,
      problem: 'This timeline names no source files — only titles, generators or nested sequences.',
    };
    return asset.timeline;
  }

  // Kept on the file's own record, which the database holds to 16 MB.
  if (JSON.stringify(parsed.refs).length > REFS_MAX_CHARS) {
    asset.timeline = { ...base, status: 'TOO_LARGE', kind: parsed.kind, problem: 'This timeline has more cuts than can be kept. Export the parts of it separately.' };
    return asset.timeline;
  }

  const revised = isParsed({ timeline: before }) && before.signature !== signature;
  asset.timeline = {
    ...base,
    status: 'PARSED',
    kind: parsed.kind,
    name: parsed.name,
    fps: parsed.fps,
    clipCount: parsed.clipCount,
    refs: parsed.refs,
    problem: null,
    revisedAt: revised ? now : before?.revisedAt ?? null,
    firstScannedAt: before?.firstScannedAt ?? now,
  };

  const all = rows ?? allAssets();
  if (!asset.timeline.outputManual && !asset.timeline.outputAssetId) {
    asset.timeline.outputAssetId = guessOutput(asset, all);
  }
  if (!hasSources(asset)) autoAttach(asset, all, now);
  // Read again, it may name files it did not before: its folders are looked through for them.
  else if (asset.timeline.folderIds?.length) attachFolders(asset, asset.timeline.folderIds, { rows: all });
  chainDeliverables(asset, { rows: all });
  return asset.timeline;
}

/**
 * The upload-back case: a timeline in a folder that a link shares is attached
 * to that link, if the link accounts for enough of it to be believed.
 */
function autoAttach(asset, rows, now) {
  const here = db.shares.filter((s) => sharesFolder(s, asset.folderId));
  if (!here.length) return false;
  const shareIds = here.map((s) => s._id);
  const { stats, refs } = matchTimeline(asset, { shareIds, rows });
  // Attached without asking only on names: a length that happens to agree is
  // good enough to place a file inside a link somebody chose, not to choose one.
  const byName = refs.filter((r) => r.status === 'matched' && r.method !== 'duration').length;
  const considered = stats.total - stats.external - stats.ignored;
  if (byName === 0 || byName / Math.max(1, considered) < LOW_MATCH) return false;
  // Only the links that contributed a file.
  const used = new Set(refs.flatMap((r) => r.shareIds ?? []));
  Object.assign(asset.timeline, {
    shareIds: shareIds.filter((id) => used.has(id)),
    linkedAt: now,
    linkedBy: null,
    linkedByName: 'Automatically — it was put in a shared folder',
    attachedBy: 'same_folder',
  });
  return true;
}

/**
 * A timeline often reaches Drive before its finished video does. The video is
 * looked for again after each sync, for a day, unless somebody has said.
 */
export function findOutputs({ rows = allAssets(), now = Date.now() } = {}) {
  let found = 0;
  for (const { asset } of timelineRows(rows)) {
    const t = asset.timeline;
    if (!isParsed(asset) || t.outputManual || t.outputAssetId) continue;
    if (now - Date.parse(asset.drive?.createdAt ?? asset.createdAt ?? 0) > OUTPUT_WAIT_MS) continue;
    t.outputAssetId = guessOutput(asset, rows);
    if (t.outputAssetId) found += 1;
  }
  return found;
}

let running = null;

/**
 * Reads every timeline waiting to be read, up to `budget` files, one at a time.
 * Safe to call often: a call while one is running joins it.
 */
export function scanPending({ budget = 20, read } = {}) {
  if (running) return running;
  if (!storage.driveReady() && !read) return Promise.resolve({ scanned: 0, waiting: 0 });
  running = (async () => {
    refreshLiveManifests();
    const rows = allAssets();
    const waiting = rows.filter(({ asset }) => needsScan(asset));
    let scanned = 0;
    let needLinks = 0;
    for (const { asset } of waiting.slice(0, budget)) {
      const wasLinked = hasSources(asset);
      const before = asset.timeline ?? null;
      try {
        await scanAsset(asset, { rows, ...(read ? { read } : {}) });
      } catch (err) {
        // One file that cannot be dealt with must not keep the ones after it
        // unread, at every sync: it is put aside and tried again later.
        console.error(`[timelines] could not read ${asset.assetId}:`, err?.message ?? err);
        asset.timeline = {
          ...(before ?? {}), scanFailedAt: new Date().toISOString(), failedSignature: signatureOf(asset),
          scanError: String(err?.message ?? err).slice(0, 300),
        };
      }
      scanned += 1;
      if (isParsed(asset) && !wasLinked && !hasSources(asset)) needLinks += 1;
    }
    const found = findOutputs({ rows });
    if (scanned || found) persist();
    if (needLinks) {
      notify({
        audience: 'all',
        category: 'shares',
        level: 'info',
        title: `${needLinks} edit timeline${needLinks === 1 ? '' : 's'} need${needLinks === 1 ? 's' : ''} a source`,
        body: 'Choose the folders its files are in, or the link they went out on, so what it uses is counted.',
        link: '/timelines',
        meta: { kind: 'timelines', count: needLinks },
      });
    }
    return { scanned, waiting: Math.max(0, waiting.length - scanned) };
  })().finally(() => { running = null; });
  return running;
}

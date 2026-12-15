// ── What a link handed out ──────────────────────────────────────────────────
// A share link is the natural boundary of an edit: the editor downloaded what
// the link carried, so an edit made from it can only use those files. Matching
// a timeline against a link's files instead of the whole library is what keeps
// that matching small and certain.
//
// That needs a record of what the link carried, and *when*. A folder link reads
// its folder live, so what it lists today is not what the editor downloaded
// last month: files get added, moved out, renamed. So every link keeps a
// manifest — one entry per file it has ever carried:
//
//   { assetId, name, names[], durationSec, family, addedAt, removedAt,
//     downloads, lastDownloadedAt }
//
// Entries are never deleted. A file taken out of the link gets `removedAt`; one
// put back loses it. A rename adds to `names`, because the editor's timeline
// still says the name the file had when it was downloaded. Once a link is
// revoked or has lapsed its manifest freezes: it is the permanent record of
// what was shared, long after the link stops working.
//
// A link made before manifests existed gets one built from what it carries the
// first time it is asked, dated to the link's creation and marked
// `reconstructed`, because that is the best that can be known.

import { db, allAssets, assetContext, folderSubtreeIds } from '../db.js';
import { isLiveShare } from '../util/shares.js';

const nowIso = () => new Date().toISOString();

/** The asset rows a link carries right now. */
export function currentContents(share, { rows = null } = {}) {
  const target = share?.target ?? 'ASSET';
  if (target === 'FOLDER') {
    const ids = folderSubtreeIds(share.targetId);
    return (rows ?? allAssets()).filter(({ asset }) => asset.folderId && ids.has(asset.folderId));
  }
  if (target === 'BUNDLE') {
    const wanted = new Set((share.items ?? []).map((i) => i.assetId));
    return (rows ?? allAssets()).filter(({ asset }) => wanted.has(asset.assetId));
  }
  const ctx = assetContext(share?.targetId ?? share?.assetId);
  return ctx && !ctx.asset.deletedAt ? [ctx] : [];
}

/**
 * Brings a link's manifest up to date with what it carries now. A frozen link
 * (revoked, lapsed) is left as it is, unless it has no manifest yet.
 * Returns whether anything changed — the caller persists.
 */
export function refreshManifest(share, { now = nowIso(), rows = null } = {}) {
  if (!share) return false;
  const live = isLiveShare(share);
  if (share.manifest && !live) return false;

  let changed = false;
  if (!share.manifest) {
    share.manifest = {
      builtAt: now,
      // Built after the fact: the dates are the link's, not each file's.
      reconstructed: !live || Date.parse(now) - Date.parse(share.createdAt ?? now) > 60_000,
      entries: [],
    };
    changed = true;
  }
  const first = share.manifest.entries.length === 0;
  const byId = new Map(share.manifest.entries.map((e) => [e.assetId, e]));
  const seen = new Set();

  for (const { asset } of currentContents(share, { rows })) {
    seen.add(asset.assetId);
    const entry = byId.get(asset.assetId);
    if (!entry) {
      const fresh = {
        assetId: asset.assetId,
        name: asset.displayName,
        names: [asset.displayName],
        durationSec: asset.durationSec ?? null,
        family: asset.family ?? null,
        folderId: asset.folderId ?? null,
        addedAt: first ? (share.createdAt ?? now) : now,
        removedAt: null,
        downloads: 0,
        lastDownloadedAt: null,
      };
      share.manifest.entries.push(fresh);
      byId.set(asset.assetId, fresh);
      changed = true;
      continue;
    }
    if (entry.removedAt) { entry.removedAt = null; changed = true; }
    if (asset.displayName && !entry.names.includes(asset.displayName)) {
      entry.names.push(asset.displayName);
      changed = true;
    }
    if (entry.durationSec == null && asset.durationSec != null) { entry.durationSec = asset.durationSec; changed = true; }
  }
  for (const entry of share.manifest.entries) {
    if (!seen.has(entry.assetId) && !entry.removedAt) { entry.removedAt = now; changed = true; }
  }
  if (changed) share.manifest.updatedAt = now;
  return changed;
}

/** Counts a download of these files through this link. Returns whether anything changed. */
export function recordDownloads(share, assetIds, { now = nowIso() } = {}) {
  refreshManifest(share, { now });
  let changed = false;
  for (const id of assetIds) {
    const entry = share.manifest?.entries.find((e) => e.assetId === id);
    if (!entry) continue;
    entry.downloads = Number(entry.downloads ?? 0) + 1;
    entry.lastDownloadedAt = now;
    changed = true;
  }
  return changed;
}

/** Every live link's manifest, brought up to date. Returns how many changed. */
export function refreshLiveManifests({ now = nowIso() } = {}) {
  const rows = allAssets();
  let n = 0;
  for (const share of db.shares) {
    if (!isLiveShare(share) && share.manifest) continue;
    if (refreshManifest(share, { now, rows })) n += 1;
  }
  return n;
}

/** A link's manifest, built first if it has none. */
export function manifestOf(share) {
  if (!share.manifest) refreshManifest(share);
  return share.manifest?.entries ?? [];
}

/** What a link is called on screen. */
export const shareLabel = (share) => share?.targetName ?? share?.assetName ?? 'Link';

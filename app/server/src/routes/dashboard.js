import express from 'express';
import { db, allAssets, live } from '../db.js';
import { authenticate } from '../middleware/auth.js';
import { shape } from '../services/assets.js';
import { reviewCounts } from './review.js';
import { healthSummary } from '../services/reconcile.js';
import { scan } from '../services/dedupe.js';
import * as storage from '../services/storage.js';
import { can } from '../catalogue.js';
import { isLiveShare } from '../util/shares.js';
import { fileListed } from '../services/listing.js';
import { directoryNames } from '../services/directory.js';

export const dashboardRouter = express.Router();
dashboardRouter.use(authenticate);

const RECENT_ON_HOME = 5;

dashboardRouter.get('/', async (req, res) => {
  const everything = allAssets();
  // What the library lists: files in Drive. The health figures below still
  // count every row, gone ones included — those are what they are about.
  const rows = everything.filter(({ asset }) => fileListed(asset));
  const health = healthSummary();

  const quota = await storage.quota().catch(() => null);

  const duplicates = scan({ level: 'exact' });

  const recent = [...rows]
    .sort((a, b) => Date.parse(b.asset.createdAt) - Date.parse(a.asset.createdAt))
    .slice(0, RECENT_ON_HOME)
    .map(shape);

  const needsReview = everything.filter(
    ({ asset }) => ['MISSING', 'MISMATCH'].includes(asset.availability?.status),
  ).length;

  const stale = rows.filter(({ asset }) => (asset.availability?.status ?? 'UNVERIFIED') === 'UNVERIFIED').length;

  // Added or changed in Drive and not yet looked at by anybody — not to be
  // confused with `needsReview` above, which is about missing bytes.
  const fromDrive = reviewCounts();

  const activeShares = db.shares.filter(isLiveShare).length;

  const trendingTags = [...db.tags]
    .filter((t) => t.usageCount > 0)
    .sort((a, b) => b.usageCount - a.usageCount)
    .slice(0, 10);

  const artists = live(db.artists)
    .map((artist) => {
      const songs = live(db.songs).filter((s) => s.artistId === artist._id);
      const assets = songs.flatMap((s) => s.assets.filter((a) => !a.deletedAt));
      return {
        _id: artist._id, name: artist.name, genre: artist.genre,
        imageAssetId: artist.imageAssetId,
        songCount: songs.length, assetCount: assets.length,
        totalBytes: assets.reduce((n, a) => n + (a.drive?.sizeBytes || 0), 0),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  res.json({
    greetingName: req.user.name.split(' ')[0],
    role: req.user.role,
    health,
    quota,
    duplicates: {
      groups: duplicates.totals.groups,
      files: duplicates.totals.files,
      reclaimableBytes: duplicates.totals.certainReclaimableBytes,
      crossFolderGroups: duplicates.totals.crossFolderGroups,
    },
    counts: {
      // As many as the Artists and Songs pages list: the names in that tag
      // section and the catalogue's releases, each once.
      artists: directoryNames('artists').size,
      songs: directoryNames('songs').size,
      events: directoryNames('events').size,
      assets: rows.length,
      staleVerification: stale,
      activeShares,
      folders: db.folders.filter((f) => !f.deletedAt && !['TRASHED', 'MISSING', 'OUTSIDE'].includes(f.driveState)).length,
      unfiled: db.unfiled.filter(fileListed).length,
      openFindings: health.openFindings,
      duplicateGroups: duplicates.totals.groups,
      needsReview,
      fromDrive,
    },
    recent,
    trendingTags,
    artists,
    canReview: can(req.user.role, 'asset:edit'),
    // Files are added in Google Drive now; the home screen links straight to it.
    driveUrl: storage.libraryUrl(),
    canSeeStorage: can(req.user.role, 'admin:storage'),
    activity: db.activityLog.slice(0, 6),
  });
});

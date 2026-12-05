import express from 'express';
import { db, persist, allAssets, assetsInFolder, assetsUnderFolder, assetContext } from '../db.js';
import { authenticate, requires, problem } from '../middleware/auth.js';
import { shape } from '../services/assets.js';
import { awaitingReview, fileNeedsReview, markReviewed, reviewReason } from '../services/review.js';
import { record } from '../services/audit.js';
import * as storage from '../services/storage.js';
import { syncToDrive } from '../services/tags.js';
import { normalise } from '../services/vocabulary.js';
import { ROOTS } from '../config.js';
import { fileListed, folderListed } from '../services/listing.js';
import { uuid } from '../util/crypto.js';
import { folderPaths } from '../services/folder-paths.js';
import { groupsMatch, parseQuery } from '../services/search-query.js';
import { runSearch } from './search.js';
import { LIMITS, fields, list, oneOf, str } from '../util/validate.js';
import { REMARKS_MAX } from '../catalogue.js';

export const foldersRouter = express.Router();
foldersRouter.use(authenticate);

/**
 * A folder somebody trashed, deleted or moved out of the library in Google
 * Drive. The row is kept — with its tags, for when it comes back — but it is
 * off every list, because Drive is where the library is kept.
 */
const goneFromDrive = (folder) => ['TRASHED', 'MISSING', 'OUTSIDE'].includes(folder?.driveState);
const listed = folderListed;

/** Where a folder's tags go when it is edited — see tagFilesLikeFolder. */
const TAG_SCOPES = ['folder', 'files', 'tree'];

/**
 * The catalogue grouped by folder, built in one pass for a whole response.
 *
 * `assetsInFolder` and `assetsUnderFolder` each rebuild the joined asset list
 * from scratch. Every listing here called them once or twice *per folder*: at
 * 2.2k folders over 18k assets that was ~4,000 passes and tens of millions of
 * short-lived rows for one request — seconds of blocked event loop, and the
 * garbage that ran the server out of memory when a few people opened Folders.
 */
function folderIndex() {
  // Only files that are in Drive: one in the Drive bin or gone from Drive is
  // not in its folder there, so it is not counted or listed in it here.
  const assets = new Map();
  const loose = [];
  for (const row of allAssets()) {
    if (!fileListed(row.asset)) continue;
    const id = row.asset.folderId;
    if (!id) { loose.push(row); continue; }
    const rows = assets.get(id);
    if (rows) rows.push(row);
    else assets.set(id, [row]);
  }

  const byId = new Map();
  const children = new Map();
  for (const folder of db.folders) {
    // First match wins, as `db.folders.find` did.
    if (!byId.has(folder._id)) byId.set(folder._id, folder);
    if (!listed(folder)) continue;
    const key = folder.parentId ?? null;
    const siblings = children.get(key);
    if (siblings) siblings.push(folder);
    else children.set(key, [folder]);
  }

  const inFolder = (folderId) => assets.get(folderId) ?? [];
  const childrenOf = (folderId) => children.get(folderId) ?? [];

  /** Same rows as assetsUnderFolder, in folder order rather than catalogue order. */
  const under = (folderId) => {
    const out = [];
    const seen = new Set([folderId]);
    const queue = [folderId];
    while (queue.length) {
      const id = queue.pop();
      for (const row of inFolder(id)) out.push(row);
      for (const child of childrenOf(id)) {
        if (seen.has(child._id)) continue;
        seen.add(child._id);
        queue.push(child._id);
      }
    }
    return out;
  };

  // Files at the top of the library: in no folder, or filed under a folder
  // row that no longer exists at all.
  const atRoot = () => {
    const out = [...loose];
    for (const [id, rows] of assets) if (!byId.has(id) || byId.get(id).deletedAt) out.push(...rows);
    return out;
  };

  return { byId, inFolder, childrenOf, under, atRoot };
}

const stats = (folder, index) => {
  const rows = index.inFolder(folder._id);
  const byFamily = {};
  let bytes = 0;
  let newFiles = 0;
  const statuses = {};
  for (const { asset } of rows) {
    byFamily[asset.family] = (byFamily[asset.family] || 0) + 1;
    bytes += asset.drive?.sizeBytes ?? 0;
    const s = asset.availability?.status ?? 'UNVERIFIED';
    statuses[s] = (statuses[s] || 0) + 1;
    if (fileNeedsReview(asset)) newFiles += 1;
  }
  return {
    assetCount: rows.length,
    totalBytes: bytes,
    byFamily,
    byStatus: statuses,
    needsAttention: (statuses.MISSING ?? 0) + (statuses.MISMATCH ?? 0) + (statuses.TRASHED ?? 0),
    // Files put straight into Drive, inside this folder, that nobody has reviewed.
    newFileCount: newFiles,
  };
};

const childrenOf = (folderId) => db.folders.filter((f) => listed(f) && f.parentId === folderId);

const deepStats = (folder, index) => {
  const rows = index.under(folder._id);
  return {
    totalAssetCount: rows.length,
    totalBytesDeep: rows.reduce((n, { asset }) => n + (asset.drive?.sizeBytes ?? 0), 0),
  };
};

// Pass one index to every folder in a listing; the default is for one folder.
const decorate = (folder, index = folderIndex()) => {
  const song = folder.songId ? db.songs.find((s) => s._id === folder.songId) : null;
  const artist = folder.artistId
    ? db.artists.find((a) => a._id === folder.artistId)
    : song
      ? db.artists.find((a) => a._id === song.artistId)
      : null;
  const parent = folder.parentId ? index.byId.get(folder.parentId) : null;
  return {
    ...folder,
    remarks: folder.remarks ?? '',
    songTitle: song?.title ?? null,
    artistName: artist?.name ?? null,
    parentName: parent?.name ?? null,
    subfolderCount: index.childrenOf(folder._id).length,
    createdByName: db.users.find((u) => u._id === folder.createdBy)?.name ?? 'Unknown',
    awaitingReview: awaitingReview(folder),
    reviewReason: reviewReason(folder),
    driveChanges: folder.driveChanges ?? [],
    goneFromDrive: goneFromDrive(folder),
    ...stats(folder, index),
    ...deepStats(folder, index),
  };
};

function ancestry(folderId, byId = null) {
  const chain = [];
  let cursor = folderId;
  const guard = new Set();
  while (cursor && !guard.has(cursor)) {
    guard.add(cursor);
    const folder = byId ? byId.get(cursor) : db.folders.find((f) => f._id === cursor);
    if (!folder) break;
    chain.unshift({ _id: folder._id, name: folder.name });
    cursor = folder.parentId;
  }
  return chain;
}

const isDescendant = (candidateId, ofFolderId) => {
  let cursor = candidateId;
  const guard = new Set();
  while (cursor && !guard.has(cursor)) {
    if (cursor === ofFolderId) return true;
    guard.add(cursor);
    cursor = db.folders.find((f) => f._id === cursor)?.parentId ?? null;
  }
  return false;
};

foldersRouter.get('/', (req, res) => {
  const q = String(req.query.q || '').toLowerCase();
  const tags = String(req.query.tags || '').split(',').filter(Boolean);
  const parentId = req.query.parentId === 'root' ? null : req.query.parentId;
  const pendingOnly = req.query.review === 'pending';
  const index = folderIndex();

  const rows = db.folders
    .filter(listed)
    .filter((f) => !pendingOnly || awaitingReview(f))
    .filter((f) => (parentId === undefined ? true : (f.parentId ?? null) === (parentId ?? null)))
    .filter((f) => !q || `${f.name} ${f.description} ${f.remarks ?? ''} ${f.tags.join(' ')}`.toLowerCase().includes(q))
    .filter((f) => tags.length === 0 || tags.every((t) => f.tags.includes(t)))
    .map((f) => decorate(f, index))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  res.json({ data: rows, total: rows.length });
});

/**
 * The top of the library, as Drive shows it: the folders at the top level and
 * the files that sit beside them.
 */
foldersRouter.get('/root', (_req, res) => {
  const index = folderIndex();
  const rows = index.atRoot();
  const assets = rows.map(shape);
  const byFamily = {};
  for (const a of assets) (byFamily[a.family] ??= []).push(a);
  const subfolders = index.childrenOf(null).map((f) => decorate(f, index));
  res.json({
    _id: 'root',
    name: 'Library',
    subfolders,
    subfolderCount: subfolders.length,
    assets,
    assetsByFamily: byFamily,
    assetCount: assets.length,
    totalBytes: rows.reduce((n, { asset }) => n + (asset.drive?.sizeBytes ?? 0), 0),
    driveWebViewLink: storage.libraryUrl(),
  });
});

/**
 * Search inside one folder — it and every folder below it — and say where else
 * in the library the same search finds something.
 *
 * What is in the folder comes back as files. What is not comes back grouped by
 * the folder it is in, with how many and the first few names, so the page can
 * offer "3 in Shoots › Day 2" and take somebody straight there.
 */
const FOLDER_SEARCH_MAX = 300;
const ELSEWHERE_SAMPLE = 3;
const ELSEWHERE_GROUPS = 40;

foldersRouter.get('/:id/search', (req, res) => {
  const folder = db.folders.find((f) => f._id === req.params.id && !f.deletedAt);
  if (!folder) return problem(res, 404, 'Not Found', 'No folder with that id.');
  const q = String(req.query.q ?? '').trim();
  if (q.length > LIMITS.query) return problem(res, 422, 'Unprocessable Entity', 'That search term is too long.');
  const limit = Math.min(FOLDER_SEARCH_MAX, Math.max(1, Number(req.query.limit) || 100));

  const tree = folderPaths();
  const scope = tree.subtree(folder._id);
  const scopePath = tree.pathOf(folder._id);
  const relative = (folderId) => tree.pathOf(folderId).slice(scopePath.length);

  const empty = { total: 0, data: [], folders: [] };
  if (!q) {
    return res.json({ q, folderId: folder._id, inside: empty, elsewhere: { total: 0, folders: [] } });
  }

  // The ordinary search, so "and", "or" and quotes work here the same way,
  // and remarks, tags, songs and artists all count.
  const { results, parsed } = runSearch({ q }, { withFacets: false });

  const inside = [];
  const groups = new Map();
  let elsewhereTotal = 0;
  for (const row of results) {
    const home = row.asset.folderId && tree.byId.has(row.asset.folderId) ? row.asset.folderId : null;
    if (home && scope.has(home)) { inside.push({ row, home }); continue; }
    elsewhereTotal += 1;
    const key = home ?? 'root';
    const group = groups.get(key) ?? { folderId: home, count: 0, matches: [], nameMatch: false };
    group.count += 1;
    if (group.matches.length < ELSEWHERE_SAMPLE) {
      group.matches.push({ assetId: row.asset.assetId, displayName: row.asset.displayName, family: row.asset.family });
    }
    groups.set(key, group);
  }

  // Folders whose own name, description or tags match.
  const words = parseQuery(q);
  const folderHit = (f) => words.groups.length > 0
    && groupsMatch(`${f.name}\n${f.description ?? ''}\n${f.remarks ?? ''}\n${(f.tags ?? []).join(' ')}`.toLowerCase(), words.groups);
  const insideFolders = [];
  for (const f of tree.byId.values()) {
    if (f._id === folder._id || !folderHit(f)) continue;
    if (scope.has(f._id)) {
      insideFolders.push({ _id: f._id, name: f.name, path: relative(f._id).slice(0, -1), tags: f.tags ?? [] });
    } else {
      const group = groups.get(f._id) ?? { folderId: f._id, count: 0, matches: [], nameMatch: false };
      group.nameMatch = true;
      groups.set(f._id, group);
    }
  }

  const elsewhere = [...groups.values()]
    .map((g) => {
      const f = g.folderId ? tree.byId.get(g.folderId) : null;
      return {
        folderId: g.folderId,
        name: f?.name ?? 'Top of the library',
        path: g.folderId ? tree.pathOf(g.folderId) : [],
        count: g.count,
        nameMatch: g.nameMatch,
        matches: g.matches,
      };
    })
    .sort((a, b) => b.count - a.count || Number(b.nameMatch) - Number(a.nameMatch)
      || a.path.join('/').localeCompare(b.path.join('/')))
    .slice(0, ELSEWHERE_GROUPS);

  res.json({
    q,
    folderId: folder._id,
    parsed: parsed ?? null,
    inside: {
      total: inside.length,
      data: inside.slice(0, limit).map(({ row, home }) => ({
        ...shape(row),
        // Where below this folder it is: [] when it is directly inside.
        location: home === folder._id ? [] : relative(home),
      })),
      folders: insideFolders.sort((a, b) => a.name.localeCompare(b.name)),
    },
    elsewhere: { total: elsewhereTotal, folderCount: groups.size, folders: elsewhere },
  });
});

foldersRouter.get('/:id', (req, res) => {
  const folder = db.folders.find((f) => f._id === req.params.id && !f.deletedAt);
  if (!folder) return problem(res, 404, 'Not Found', 'No folder with that id.');
  const index = folderIndex();
  const assets = index.inFolder(folder._id).map(shape);
  const byFamily = {};
  for (const a of assets) (byFamily[a.family] ??= []).push(a);
  res.json({
    ...decorate(folder, index),
    breadcrumb: ancestry(folder._id, index.byId),
    subfolders: index.childrenOf(folder._id).map((f) => decorate(f, index)),
    assets,
    assetsByFamily: byFamily,
  });
});

foldersRouter.post('/', requires('asset:upload'), async (req, res) => {
  if (!storage.driveReady()) {
    const status = storage.driveStatus();
    return problem(
      res, 503, 'Service Unavailable',
      `Google Drive is not reachable, so a folder cannot be created right now. (${status.error ?? 'no detail'})`,
      { degraded: true },
    );
  }

  const check = fields(req.body || {}, {
    name: (v) => str(v, { max: LIMITS.name, field: 'name', required: true }),
    description: (v) => str(v, { max: LIMITS.description, field: 'description', allowEmpty: true }),
    remarks: (v) => str(v, { max: REMARKS_MAX, field: 'remarks', allowEmpty: true }),
    tags: (v) => list(v, { max: LIMITS.tags, itemMax: LIMITS.tag, field: 'tags' }),
    parentId: (v) => str(v, { max: 80, field: 'parentId' }),
    songId: (v) => str(v, { max: 80, field: 'songId' }),
    artistId: (v) => str(v, { max: 80, field: 'artistId' }),
  });
  if (!check.ok) return problem(res, 422, 'Unprocessable Entity', check.problem);

  const name = check.value.name;
  if (/[/\\]/.test(name)) return problem(res, 422, 'Unprocessable Entity', 'Folder names cannot contain / or \\.');

  const parentId = check.value.parentId || null;
  const parent = parentId ? db.folders.find((f) => f._id === parentId && !f.deletedAt) : null;
  if (parentId && !parent) return problem(res, 404, 'Not Found', 'The parent folder no longer exists.');

  const clash = db.folders.find((f) =>
    !f.deletedAt && (f.parentId ?? null) === parentId && f.name.toLowerCase() === name.toLowerCase());
  if (clash && !req.body?.allowDuplicateName) {
    return problem(res, 409, 'Conflict', `A folder called “${clash.name}” already exists here. Open it, or pick a different name.`);
  }

  let driveFolder;
  try {
    driveFolder = await storage.makeFolder({ name, parentId: parent?.driveFolderId || ROOTS.assets });
  } catch (err) {
    return problem(res, 502, 'Bad Gateway', `Google Drive would not create the folder: ${err.message}`);
  }

  const now = new Date().toISOString();
  const folder = {
    _id: `folder_${uuid().slice(0, 8)}`,
    name,
    description: check.value.description || '',
    remarks: check.value.remarks || '',
    tags: check.value.tags || [],
    parentId,
    driveFolderId: driveFolder.fileId,
    driveParentId: parent?.driveFolderId || ROOTS.assets,
    driveWebViewLink: driveFolder.webViewLink ?? null,
    songId: check.value.songId || null,
    artistId: check.value.artistId || null,
    createdBy: req.user.sub,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  db.folders.unshift(folder);
  persist();
  record(req, {
    action: 'FOLDER_CREATE', entity: 'folder', entityId: folder._id,
    label: `Created folder “${folder.name}”`,
    after: { name: folder.name, tags: folder.tags, driveFolderId: folder.driveFolderId },
    meta: { parent: parent?.name ?? 'Assets root' },
  });
  res.status(201).json(decorate(folder));
});

foldersRouter.patch('/:id', requires('asset:edit'), async (req, res) => {
  const folder = db.folders.find((f) => f._id === req.params.id && !f.deletedAt);
  if (!folder) return problem(res, 404, 'Not Found', 'No folder with that id.');

  const check = fields(req.body || {}, {
    name: (v) => str(v, { max: LIMITS.name, field: 'name' }),
    description: (v) => str(v, { max: LIMITS.description, field: 'description', allowEmpty: true }),
    // Notes for whoever opens the folder next. Optional; search finds folders by them.
    remarks: (v) => str(v, { max: REMARKS_MAX, field: 'remarks', allowEmpty: true }),
    tags: (v) => list(v, { max: LIMITS.tags, itemMax: LIMITS.tag, field: 'tags' }),
    parentId: (v) => str(v, { max: 80, field: 'parentId' }),
    songId: (v) => str(v, { max: 80, field: 'songId' }),
    artistId: (v) => str(v, { max: 80, field: 'artistId' }),
    // Where the folder's tags go: the folder alone, its files as well, or every
    // file in it and in the folders inside it.
    tagScope: (v) => oneOf(v, TAG_SCOPES, { field: 'tagScope', fallback: 'folder' }),
  });
  if (!check.ok) return problem(res, 422, 'Unprocessable Entity', check.problem);
  if ('name' in check.value && !check.value.name) {
    return problem(res, 422, 'Unprocessable Entity', 'A folder needs a name.');
  }
  if (check.value.name && /[/\\]/.test(check.value.name)) {
    return problem(res, 422, 'Unprocessable Entity', 'Folder names cannot contain / or \\.');
  }

  const before = {
    name: folder.name, tags: [...folder.tags], description: folder.description, remarks: folder.remarks ?? '', parentId: folder.parentId,
  };

  let renamedInDrive = null;
  let movedInDrive = null;

  if (check.value.name && check.value.name !== folder.name && folder.driveFolderId) {
    renamedInDrive = await storage.renameFolder(folder.driveFolderId, check.value.name)
      .then(() => true)
      .catch((err) => err);
    if (renamedInDrive !== true) {
      return problem(
        res, 502, 'Bad Gateway',
        `Google Drive would not rename the folder, so nothing was changed: ${renamedInDrive?.message ?? 'no detail'}`,
      );
    }
  }

  if ('parentId' in (req.body || {}) && (check.value.parentId ?? null) !== (folder.parentId ?? null)) {
    const nextParentId = check.value.parentId || null;
    if (nextParentId && isDescendant(nextParentId, folder._id)) {
      return problem(res, 422, 'Unprocessable Entity', 'A folder cannot be moved inside itself.');
    }
    const nextParent = nextParentId ? db.folders.find((f) => f._id === nextParentId && !f.deletedAt) : null;
    if (nextParentId && !nextParent) return problem(res, 404, 'Not Found', 'The destination folder no longer exists.');
    const currentParent = folder.parentId ? db.folders.find((f) => f._id === folder.parentId) : null;
    if (folder.driveFolderId) {
      movedInDrive = await storage
        .move(folder.driveFolderId, {
          toParentId: nextParent?.driveFolderId || ROOTS.assets,
          fromParentId: currentParent?.driveFolderId || ROOTS.assets,
        })
        .then(() => true)
        .catch((err) => err);
      if (movedInDrive !== true) {
        if (renamedInDrive === true) {
          folder.name = check.value.name;
          folder.updatedAt = new Date().toISOString();
          persist();
        }
        return problem(
          res, 502, 'Bad Gateway',
          `Google Drive would not move the folder, so it has not been moved: ${movedInDrive?.message ?? 'no detail'}`,
        );
      }
    }
  }

  for (const field of ['name', 'description', 'tags', 'songId', 'artistId', 'parentId']) {
    if (field in (req.body || {})) folder[field] = check.value[field] ?? null;
  }
  // Empty is "no remarks", never null, so a folder always has text to show and search.
  if ('remarks' in (req.body || {})) folder.remarks = (check.value.remarks ?? '').trim();
  if (movedInDrive === true) {
    const nextParent = folder.parentId ? db.folders.find((f) => f._id === folder.parentId) : null;
    folder.driveParentId = nextParent?.driveFolderId || ROOTS.assets;
  }
  folder.updatedAt = new Date().toISOString();
  // Editing a folder's details is the review a folder adopted from Drive was
  // waiting for. Moving it is not — that is filing, not tagging.
  const edited = ['name', 'description', 'remarks', 'tags', 'songId', 'artistId'].some((f) => f in (req.body || {}));
  const reviewed = edited && markReviewed(folder, req.user.sub, folder.updatedAt);

  const tagScope = check.value.tagScope ?? 'folder';
  const cascade = 'tags' in (req.body || {}) && tagScope !== 'folder'
    ? tagFilesLikeFolder(folder, before.tags, { tree: tagScope === 'tree', userId: req.user.sub, now: folder.updatedAt })
    : { filesTagged: 0, filesReviewed: 0 };

  persist();
  record(req, {
    action: 'FOLDER_UPDATE', entity: 'folder', entityId: folder._id,
    label: cascade.filesTagged
      ? `Updated folder “${folder.name}” and the tags on ${cascade.filesTagged} file${cascade.filesTagged === 1 ? '' : 's'} in it`
      : `Updated folder “${folder.name}”`,
    before, after: check.value,
    meta: { bytesMoved: 0, renamedInDrive, movedInDrive, reviewed, tagScope, ...cascade },
  });
  res.json({ ...decorate(folder), tagScope, ...cascade });
});

/**
 * Carries a folder's tag edit onto the files inside it.
 *
 * A folder's tags used to stay on the folder: tagging a folder dropped into
 * Drive left every file in it untagged, and each had to be opened one by one.
 * Every tag the folder now has goes onto each file, and every tag this edit
 * took off the folder comes off each file too. A file's other tags — the ones
 * the folder never had — are left exactly as they were. Files tagged this way
 * count as reviewed.
 */
function tagFilesLikeFolder(folder, previousTags, { tree, userId, now }) {
  const same = (a, b) => normalise(a) === normalise(b);
  const finalTags = folder.tags ?? [];
  const dropped = (previousTags ?? []).filter((t) => !finalTags.some((f) => same(f, t)));
  const rows = tree ? assetsUnderFolder(folder._id) : assetsInFolder(folder._id);

  const touched = [];
  let filesReviewed = 0;
  for (const row of rows) {
    const current = Array.isArray(row.asset.tags) ? row.asset.tags : [];
    const kept = current.filter((t) => !dropped.some((d) => same(d, t)));
    const next = [...kept, ...finalTags.filter((t) => !kept.some((k) => same(k, t)))].slice(0, LIMITS.tags);
    if (next.length !== current.length || next.some((t, i) => t !== current[i])) {
      row.asset.tags = next;
      row.asset.updatedAt = now;
      touched.push(row);
    }
    if (markReviewed(row.asset, userId, now)) filesReviewed += 1;
  }
  // Drive keeps a copy of each file's tags in its appProperties.
  syncToDrive(touched);
  return { filesTagged: touched.length, filesReviewed };
}

// Takes the New badge off a folder adopted from Drive. With `files: true` it
// does the same for every file directly inside it that is still waiting, which
// is usually the point: a folder dropped into Drive arrives full.
foldersRouter.post('/:id/review', requires('asset:edit'), (req, res) => {
  const folder = db.folders.find((f) => f._id === req.params.id && !f.deletedAt);
  if (!folder) return problem(res, 404, 'Not Found', 'No folder with that id.');

  const now = new Date().toISOString();
  const folderReviewed = markReviewed(folder, req.user.sub, now);
  let filesReviewed = 0;
  if (req.body?.files === true) {
    for (const { asset } of assetsInFolder(folder._id)) {
      if (markReviewed(asset, req.user.sub, now)) filesReviewed += 1;
    }
  }
  if (folderReviewed || filesReviewed) {
    persist();
    record(req, {
      action: 'FOLDER_REVIEW', entity: 'folder', entityId: folder._id,
      label: filesReviewed
        ? `Reviewed folder “${folder.name}” and ${filesReviewed} file${filesReviewed === 1 ? '' : 's'} in it`
        : `Reviewed folder “${folder.name}”`,
      after: { folderReviewed, filesReviewed },
    });
  }
  res.json({ ...decorate(folder), folderReviewed, filesReviewed });
});

foldersRouter.delete('/:id', requires('asset:delete'), async (req, res) => {
  const folder = db.folders.find((f) => f._id === req.params.id && !f.deletedAt);
  if (!folder) return problem(res, 404, 'Not Found', 'No folder with that id.');

  const subfolders = childrenOf(folder._id);
  if (subfolders.length && !req.body?.cascade) {
    return problem(res, 409, 'Conflict',
      `“${folder.name}” still holds ${subfolders.length} subfolder${subfolders.length === 1 ? '' : 's'}. Move or delete those first.`);
  }

  const released = assetsInFolder(folder._id);
  let relocated = 0;
  for (const { asset } of released) {
    if (asset.drive?.fileId && folder.driveFolderId) {
      const ok = await storage
        .move(asset.drive.fileId, { toParentId: ROOTS.assets, fromParentId: folder.driveFolderId })
        .then((d) => { asset.drive = { ...asset.drive, ...d }; return true; })
        .catch(() => false);
      if (ok) relocated += 1;
    }
    asset.folderId = null;
    asset.drive.path = asset.displayName;
    asset.updatedAt = new Date().toISOString();
  }

  const trashedInDrive = folder.driveFolderId
    ? await storage.trashFolder(folder.driveFolderId).then(() => true).catch(() => false)
    : false;

  // The folder is still standing in Drive, so it stays on the lists here: Drive
  // is the library, and the next sync would only put it back.
  if (folder.driveFolderId && !trashedInDrive) {
    persist();
    return problem(
      res, 502, 'Bad Gateway',
      `Google Drive would not put “${folder.name}” in the bin, so it is still listed. ${released.length ? `The ${released.length === 1 ? 'file' : `${released.length} files`} inside ${released.length === 1 ? 'was' : 'were'} moved to the library root.` : ''}`.trim(),
      { filesReleased: released.length, filesRelocatedInDrive: relocated },
    );
  }

  folder.deletedAt = new Date().toISOString();
  // Lets the Drive sync tell "restored from the Drive bin" from "the trash call
  // failed": only a folder the app really put in the bin comes back with it.
  folder.driveTrashedByApp = trashedInDrive;
  persist();
  record(req, {
    action: 'FOLDER_DELETE', entity: 'folder', entityId: folder._id,
    label: `Deleted folder “${folder.name}”`,
    meta: { filesReleased: released.length, filesRelocatedInDrive: relocated, filesDeleted: 0, trashedInDrive },
  });
  res.json({ ok: true, filesReleased: released.length, filesRelocatedInDrive: relocated });
});

foldersRouter.post('/:id/assets', requires('asset:edit'), async (req, res) => {
  const target = req.params.id === 'none' ? null : db.folders.find((f) => f._id === req.params.id && !f.deletedAt);
  if (req.params.id !== 'none' && !target) return problem(res, 404, 'Not Found', 'No folder with that id.');

  const destination = target?.driveFolderId || ROOTS.assets;
  const idCheck = list(req.body?.assetIds, { max: LIMITS.ids, itemMax: 80, field: 'assetIds' });
  if (idCheck.problem) return problem(res, 422, 'Unprocessable Entity', idCheck.problem);
  const ids = idCheck.value ?? [];

  let moved = 0;
  const failed = [];
  for (const id of ids) {
    const ctx = assetContext(id);
    if (!ctx) continue;
    const source = ctx.asset.drive?.parentId ?? null;
    if (ctx.asset.drive?.fileId && source !== destination) {
      const ok = await storage
        .move(ctx.asset.drive.fileId, { toParentId: destination, fromParentId: source })
        .then((d) => { ctx.asset.drive = { ...ctx.asset.drive, ...d }; return true; })
        .catch(() => false);
      if (!ok) { failed.push({ assetId: id, displayName: ctx.asset.displayName }); continue; }
    }
    ctx.asset.folderId = target ? target._id : null;
    ctx.asset.drive.path = `${target?.name ? `${target.name}/` : ''}${ctx.asset.displayName}`;
    ctx.asset.updatedAt = new Date().toISOString();
    moved += 1;
  }
  if (target) target.updatedAt = new Date().toISOString();
  persist();
  record(req, {
    action: 'FOLDER_MOVE', entity: 'folder', entityId: target?._id ?? 'none',
    label: target
      ? `Moved ${moved} file${moved === 1 ? '' : 's'} into “${target.name}”`
      : `Moved ${moved} file${moved === 1 ? '' : 's'} back to the library root`,
    after: { assetIds: ids },
    meta: { bytesMoved: 0, driveParent: destination, failed: failed.length },
  });
  res.json({ ok: failed.length === 0, moved, failed });
});

foldersRouter.get('/lookup/options', (_req, res) => {
  const index = folderIndex();
  res.json(
    db.folders
      .filter(listed)
      .map((f) => {
        const chain = ancestry(f._id, index.byId);
        return {
          _id: f._id,
          name: f.name,
          path: chain.map((a) => a.name).join(' / '),
          depth: chain.length - 1,
          assetCount: index.inFolder(f._id).length,
        };
      })
      .sort((a, b) => a.path.localeCompare(b.path)),
  );
});

foldersRouter.get('/lookup/tree', (_req, res) => {
  const index = folderIndex();
  const build = (parentId) =>
    [...index.childrenOf(parentId)]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((f) => ({
        _id: f._id,
        name: f.name,
        assetCount: index.inFolder(f._id).length,
        driveWebViewLink: f.driveWebViewLink ?? null,
        children: build(f._id),
      }));
  res.json({ root: { name: 'Library', children: build(null) } });
});

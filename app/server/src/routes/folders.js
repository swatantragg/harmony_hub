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
import {
  DETAIL_FIELDS, detailRules, detailScope, detailsProblem, giveDetails, giveToMovedFolder, noteFolderDetails,
  planDetails, rowsUnder,
} from '../services/folder-details.js';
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

/** Where a folder's tags and details go when it is edited — see tagFilesLikeFolder and services/folder-details.js. */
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
    description: folder.description ?? '',
    tags: folder.tags ?? [],
    remarks: folder.remarks ?? '',
    // What its files start from; null where the folder says nothing.
    ...Object.fromEntries(DETAIL_FIELDS.map((f) => [f, folder[f] || null])),
    detailsReach: folder.detailsReach ?? 'files',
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
    .filter((f) => !q || `${f.name} ${f.description ?? ''} ${f.remarks ?? ''} ${(f.tags ?? []).join(' ')}`.toLowerCase().includes(q))
    .filter((f) => tags.length === 0 || tags.every((t) => f.tags?.includes(t)))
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
    artistId: (v) => str(v, { max: 80, field: 'artistId' }),
    ...detailRules,
  });
  if (!check.ok) return problem(res, 422, 'Unprocessable Entity', check.problem);
  const wrong = detailsProblem(check.value);
  if (wrong) return problem(res, 422, 'Unprocessable Entity', wrong);

  const name = check.value.name;
  if (/[/\\]/.test(name)) return problem(res, 422, 'Unprocessable Entity', 'Folder names cannot contain / or \\.');

  const parentId = check.value.parentId || null;
  const parent = parentId ? db.folders.find((f) => f._id === parentId && !f.deletedAt) : null;
  if (parentId && !parent) return problem(res, 404, 'Not Found', 'The parent folder no longer exists.');

  const clash = db.folders.find((f) =>
    listed(f) && (f.parentId ?? null) === parentId && f.name.toLowerCase() === name.toLowerCase());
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
    ...Object.fromEntries(DETAIL_FIELDS.map((f) => [f, check.value[f] || null])),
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
    artistId: (v) => str(v, { max: 80, field: 'artistId' }),
    // What its files start from: content type, content stage, shoot date,
    // language and song. Blank takes one off.
    ...detailRules,
    // Where the folder's tags and details go: the folder alone, its files as
    // well, or every file in it and in the folders inside it. Files put in it
    // later get them whichever it is.
    tagScope: (v) => oneOf(v, TAG_SCOPES, { field: 'tagScope', fallback: 'folder' }),
  });
  if (!check.ok) return problem(res, 422, 'Unprocessable Entity', check.problem);
  const wrong = detailsProblem(check.value);
  if (wrong) return problem(res, 422, 'Unprocessable Entity', wrong);
  if ('name' in check.value && !check.value.name) {
    return problem(res, 422, 'Unprocessable Entity', 'A folder needs a name.');
  }
  if (check.value.name && /[/\\]/.test(check.value.name)) {
    return problem(res, 422, 'Unprocessable Entity', 'Folder names cannot contain / or \\.');
  }

  const before = {
    name: folder.name, tags: [...(folder.tags ?? [])], description: folder.description, remarks: folder.remarks ?? '', parentId: folder.parentId,
    ...detailsOf(folder),
  };

  let renamedInDrive = null;
  let movedInDrive = null;
  const movedParent = 'parentId' in (req.body || {}) && (check.value.parentId || null) !== (folder.parentId ?? null);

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

  if (movedParent) {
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

  for (const field of ['name', 'artistId', 'parentId']) {
    if (field in (req.body || {})) folder[field] = check.value[field] ?? null;
  }
  const sentDetails = DETAIL_FIELDS.filter((f) => f in (req.body || {}));
  for (const field of sentDetails) folder[field] = check.value[field] || null;
  // Empty is "no text" and "no tags", never null, so a folder always has both to show and search.
  if ('description' in (req.body || {})) folder.description = check.value.description ?? '';
  if ('tags' in (req.body || {})) folder.tags = check.value.tags ?? [];
  if ('remarks' in (req.body || {})) folder.remarks = (check.value.remarks ?? '').trim();
  if (movedInDrive === true) {
    const nextParent = folder.parentId ? db.folders.find((f) => f._id === folder.parentId) : null;
    folder.driveParentId = nextParent?.driveFolderId || ROOTS.assets;
  }
  folder.updatedAt = new Date().toISOString();
  // Editing a folder's details is the review a folder adopted from Drive was
  // waiting for. Moving it is not — that is filing, not tagging.
  const edited = ['name', 'description', 'remarks', 'tags', 'artistId', ...DETAIL_FIELDS].some((f) => f in (req.body || {}));
  const reviewed = edited && markReviewed(folder, req.user.sub, folder.updatedAt);

  const tagScope = check.value.tagScope ?? 'folder';
  const sentTags = 'tags' in (req.body || {});
  const handsDown = tagScope !== 'folder' && (sentTags || sentDetails.length > 0);
  // Files put in its subfolders later get them too, when those there now do.
  if (handsDown) folder.detailsReach = tagScope;
  const cascade = handsDown
    ? giveFilesLikeFolder(folder, before, {
      tree: tagScope === 'tree', tags: sentTags, fields: sentDetails, replace: req.body.replaceDetails === true,
      userId: req.user.sub, now: folder.updatedAt,
    })
    : { filesTagged: 0, filesReviewed: 0, filesDetailed: 0, filesKept: 0 };
  // Moved into another folder: its files get what is sent down from above it.
  const fromAbove = movedParent ? giveToMovedFolder(folder, { now: folder.updatedAt }) : null;
  if (fromAbove) {
    pushToDrive(fromAbove.touched);
    cascade.filesDetailed += fromAbove.detailed;
  }
  const { replaced = {}, ...counted } = cascade;

  persist();
  record(req, {
    action: 'FOLDER_UPDATE', entity: 'folder', entityId: folder._id,
    label: updateLabel(folder, cascade),
    before, after: check.value,
    meta: {
      bytesMoved: 0, renamedInDrive, movedInDrive, reviewed, tagScope, ...counted,
      replaced: { ...replaced, ...fromAbove?.replaced },
    },
  });
  res.json({ ...decorate(folder), tagScope, ...counted });
});

const detailsOf = (folder) => Object.fromEntries(DETAIL_FIELDS.map((f) => [f, folder[f] || null]));

function updateLabel(folder, { filesTagged, filesDetailed }) {
  const n = Math.max(filesTagged, filesDetailed);
  if (!n) return `Updated folder “${folder.name}”`;
  const what = filesTagged && filesDetailed ? 'tags and details' : filesTagged ? 'tags' : 'details';
  return `Updated folder “${folder.name}” and the ${what} on ${n} file${n === 1 ? '' : 's'} in it`;
}

/**
 * Carries a folder edit onto the files inside it: its tags, and the details
 * that were sent with it. See services/folder-details.js for which file gets
 * what. Files reached this way count as reviewed.
 */
function giveFilesLikeFolder(folder, before, {
  tree, tags, fields: sent, replace, userId, now,
}) {
  const scope = detailScope();
  const { rows } = reach(folder, { tree, scope });
  const out = sent.length
    ? giveDetails(rows, { scope, now, take: replace, fields: sent, from: (id) => id === folder._id, was: before })
    : { touched: [], detailed: 0, kept: 0, replaced: {} };
  const tagged = tags ? tagFilesLikeFolder(folder, before.tags, { tree, now }) : [];
  let filesReviewed = 0;
  for (const { asset } of rows) if (markReviewed(asset, userId, now)) filesReviewed += 1;
  // Drive keeps a copy of each file's details and tags in its appProperties.
  pushToDrive([...out.touched, ...tagged]);
  return {
    filesTagged: tagged.length, filesReviewed, filesDetailed: out.detailed, filesKept: out.kept, replaced: out.replaced,
  };
}

/** Sends these files' details and tags to Drive, each once, joined to the song and folder they are on by now. */
function pushToDrive(rows) {
  if (!rows.length) return;
  const ids = new Set(rows.map(({ asset }) => asset.assetId));
  syncToDrive(allAssets().filter(({ asset }) => ids.has(asset.assetId)));
}

/** The files an edit of this folder goes to: those directly in it, or everything below it. */
function reach(folder, { tree, scope }) {
  const { rows } = rowsUnder(folder._id, scope.folders);
  return { rows: tree ? rows : rows.filter(({ asset }) => asset.folderId === folder._id) };
}

/**
 * What a file put in this folder starts from: the folder's own details and
 * tags, and those sent down to it by the folders above. With `assetId`, the
 * content type is the one that suits that file.
 */
foldersRouter.get('/:id/details', (req, res) => {
  const scope = detailScope();
  const folder = scope.folders.get(req.params.id);
  if (!folder) return problem(res, 404, 'Not Found', 'No folder with that id.');
  const asset = req.query.assetId ? assetContext(String(req.query.assetId))?.asset ?? null : null;
  const out = Object.fromEntries(DETAIL_FIELDS.map((f) => [f, scope.wanted(folder._id, f, asset).value]));
  res.json({
    ...out,
    songTitle: out.songId ? db.songs.find((s) => s._id === out.songId)?.title ?? null : null,
    tags: scope.tags(folder._id),
  });
});

/**
 * What saving these details on the folder would do to its files, without
 * saving: how many would change, and how many have one of their own that is
 * different — which is what the edit screen offers to replace.
 */
foldersRouter.post('/:id/details/preview', requires('asset:edit'), (req, res) => {
  const folder = db.folders.find((f) => f._id === req.params.id && !f.deletedAt);
  if (!folder) return problem(res, 404, 'Not Found', 'No folder with that id.');
  const check = fields(req.body || {}, {
    ...detailRules,
    tagScope: (v) => oneOf(v, TAG_SCOPES, { field: 'tagScope', fallback: 'files' }),
  });
  if (!check.ok) return problem(res, 422, 'Unprocessable Entity', check.problem);
  const wrong = detailsProblem(check.value);
  if (wrong) return problem(res, 422, 'Unprocessable Entity', wrong);

  const sent = DETAIL_FIELDS.filter((f) => f in (req.body || {}));
  const { tagScope } = check.value;
  const edited = { ...folder, detailsReach: tagScope, ...Object.fromEntries(sent.map((f) => [f, check.value[f] || null])) };
  const scope = detailScope({ edited });
  const rows = tagScope === 'folder' ? [] : reach(edited, { tree: tagScope === 'tree', scope }).rows;
  let changes = 0;
  let changesReplacing = 0;
  let own = 0;
  const ownFields = new Set();
  for (const row of rows) {
    const plan = planDetails(row, scope, { fields: sent, from: (id) => id === folder._id, was: folder });
    // A song a file is on is never replaced, so it is not offered.
    const replaceable = plan.kept.filter((f) => f !== 'songId');
    const changed = Object.keys(plan.set).length > 0 || plan.clear.length > 0;
    if (changed) changes += 1;
    if (changed || replaceable.length) changesReplacing += 1;
    if (replaceable.length) own += 1;
    for (const f of replaceable) ownFields.add(f);
  }
  res.json({ files: rows.length, changes, changesReplacing, own, ownFields: DETAIL_FIELDS.filter((f) => ownFields.has(f)) });
});

/**
 * Carries a folder's tag edit onto the files inside it.
 *
 * A folder's tags used to stay on the folder: tagging a folder dropped into
 * Drive left every file in it untagged, and each had to be opened one by one.
 * Every tag the folder now has goes onto each file, and every tag this edit
 * took off the folder comes off each file too. A file's other tags — the ones
 * the folder never had — are left exactly as they were. Returns the rows it
 * changed.
 */
function tagFilesLikeFolder(folder, previousTags, { tree, now }) {
  const same = (a, b) => normalise(a) === normalise(b);
  const finalTags = folder.tags ?? [];
  const dropped = (previousTags ?? []).filter((t) => !finalTags.some((f) => same(f, t)));
  const rows = tree ? assetsUnderFolder(folder._id) : assetsInFolder(folder._id);

  const touched = [];
  for (const row of rows) {
    const current = Array.isArray(row.asset.tags) ? row.asset.tags : [];
    const kept = current.filter((t) => !dropped.some((d) => same(d, t)));
    const next = [...kept, ...finalTags.filter((t) => !kept.some((k) => same(k, t)))].slice(0, LIMITS.tags);
    if (next.length !== current.length || next.some((t, i) => t !== current[i])) {
      row.asset.tags = next;
      row.asset.updatedAt = now;
      touched.push(row);
    }
  }
  return touched;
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
  if (subfolders.length) {
    return problem(res, 409, 'Conflict',
      `“${folder.name}” still holds ${subfolders.length} subfolder${subfolders.length === 1 ? '' : 's'}. Move or delete those first.`);
  }

  const inside = assetsInFolder(folder._id);
  let relocated = 0;
  let released = 0;
  const stuck = [];
  for (const { asset } of inside) {
    if (asset.drive?.fileId && folder.driveFolderId) {
      const moved = await storage
        .move(asset.drive.fileId, { toParentId: ROOTS.assets, fromParentId: folder.driveFolderId })
        .then((d) => { asset.drive = { ...asset.drive, ...d }; return true; })
        .catch((err) => err);
      if (moved === true) relocated += 1;
      // Not in Drive at all any more: there is nothing the bin could take with it.
      else if (!storage.isNotFound(moved)) { stuck.push(asset); continue; }
    }
    asset.folderId = null;
    if (asset.drive) asset.drive.path = asset.displayName;
    asset.updatedAt = new Date().toISOString();
    released += 1;
  }
  const releasedText = released
    ? ` The ${released === 1 ? 'file' : `${released} files`} moved out so far ${released === 1 ? 'is' : 'are'} in the library root.` : '';

  // A file still in the folder would go into the bin with it, and be deleted for
  // good when Drive empties that. So the folder stays until every file is out.
  if (stuck.length) {
    persist();
    return problem(
      res, 502, 'Bad Gateway',
      `Google Drive would not move ${stuck.length === 1 ? `“${stuck[0].displayName}”` : `${stuck.length} of the files`} out of “${folder.name}”, so the folder was not deleted.${releasedText}`,
      { filesReleased: released, filesRelocatedInDrive: relocated, filesLeft: stuck.length },
    );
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
      `Google Drive would not put “${folder.name}” in the bin, so it is still listed.${releasedText}`,
      { filesReleased: released, filesRelocatedInDrive: relocated },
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
    meta: { filesReleased: released, filesRelocatedInDrive: relocated, filesDeleted: 0, trashedInDrive },
  });
  res.json({ ok: true, filesReleased: released, filesRelocatedInDrive: relocated });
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
  // Files that were not in this folder already: they start from its details.
  const arrived = [];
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
    if (target && ctx.asset.folderId !== target._id) arrived.push(ctx);
    ctx.asset.folderId = target ? target._id : null;
    ctx.asset.drive.path = `${target?.name ? `${target.name}/` : ''}${ctx.asset.displayName}`;
    ctx.asset.updatedAt = new Date().toISOString();
    moved += 1;
  }
  if (target) target.updatedAt = new Date().toISOString();
  // `keepDetails` is the edit screen, which showed the folder's details and let
  // the person change them before saving: what it saved stands.
  let given = { touched: [], detailed: 0, replaced: {} };
  if (req.body?.keepDetails === true) for (const ctx of arrived) noteFolderDetails(ctx);
  else given = giveDetails(arrived, { take: true, tags: true });
  persist();
  pushToDrive(given.touched);
  record(req, {
    action: 'FOLDER_MOVE', entity: 'folder', entityId: target?._id ?? 'none',
    label: target
      ? `Moved ${moved} file${moved === 1 ? '' : 's'} into “${target.name}”`
      : `Moved ${moved} file${moved === 1 ? '' : 's'} back to the library root`,
    after: { assetIds: ids },
    meta: { bytesMoved: 0, driveParent: destination, failed: failed.length, filesDetailed: given.detailed, replaced: given.replaced },
  });
  res.json({ ok: failed.length === 0, moved, failed, filesChanged: given.touched.length });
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

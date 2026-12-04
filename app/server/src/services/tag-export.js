import { db, allAssets } from '../db.js';
import { CONTROLLED_TAGS, TAG_SECTIONS } from '../catalogue.js';
import { normalise } from './vocabulary.js';
import { fileListed } from './listing.js';
import { folderPaths } from './folder-paths.js';

// ── The tags spreadsheet ────────────────────────────────────────────────────
// One row per file (and, unless asked otherwise, per folder): its name, what
// kind of file it is, its Google Drive link, where it sits, and then one column
// per tag category with the tags of that category on it.
//
// The categories are read from the vocabulary every time, never written down
// here, so a category added to it later becomes a column of its own with no
// change to this file. A cell is empty when nothing of that category is on the
// row — not "none", not "—" — so a filter on a column finds the gaps.

/** How the rows are ordered. `location` walks the folder tree, A to Z. */
export const EXPORT_ORDERS = ['location', 'locationDesc', 'name', 'nameDesc', 'type'];
/** Which rows go in. */
export const EXPORT_INCLUDES = ['all', 'files', 'folders'];

/** Where a file or folder at the very top of the library is said to be. */
export const TOP_LEVEL = 'Top level';
/** Between two folders in a Location cell, as the request asked for. */
export const PATH_SEPARATOR = ' > ';

const CUSTOM = 'Custom';

/**
 * Every tag category, in a stable order: the built-in sections, then any group
 * a tag has been filed into that is not one of them, then Custom last.
 */
export function tagCategories() {
  const extra = [];
  for (const tag of db.tags) {
    const group = typeof tag.group === 'string' ? tag.group.trim() : '';
    if (!group || group === CUSTOM || TAG_SECTIONS.includes(group) || extra.includes(group)) continue;
    extra.push(group);
  }
  return [...TAG_SECTIONS, ...extra, CUSTOM];
}

/**
 * Which category a tag belongs to. The built-in lists win, as they do on the
 * Manage tags screen; then whatever section the tag was filed into; anything
 * else is Custom.
 */
function categoryResolver() {
  const byKey = new Map();
  for (const section of TAG_SECTIONS) {
    for (const name of CONTROLLED_TAGS[section]) {
      const key = normalise(name);
      if (key && !byKey.has(key)) byKey.set(key, section);
    }
  }
  for (const tag of db.tags) {
    const key = normalise(tag.name);
    if (key && !byKey.has(key)) byKey.set(key, (typeof tag.group === 'string' && tag.group.trim()) || CUSTOM);
  }
  return (name) => byKey.get(normalise(name)) ?? CUSTOM;
}

const MIME_EXTENSION = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'audio/aac': 'aac',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/ogg': 'ogg',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'video/webm': 'webm',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/heic': 'heic',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/zip': 'zip',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.google-apps.document': 'Google Doc',
  'application/vnd.google-apps.spreadsheet': 'Google Sheet',
  'application/vnd.google-apps.presentation': 'Google Slides',
  'application/vnd.google-apps.drawing': 'Google Drawing',
  'application/vnd.google-apps.form': 'Google Form',
};

const EXTENSION = /\.([A-Za-z0-9]{1,10})$/;

/**
 * What kind of file this is, the way somebody would say it: "mp3", "wav",
 * "jpg". The extension on its name first, as that is what people see in Drive;
 * then its MIME type, for a Google Doc or a file somebody named without one.
 */
export function fileTypeOf(asset) {
  for (const name of [asset?.displayName, asset?.drive?.name, asset?.originalName]) {
    const match = EXTENSION.exec(String(name ?? '').trim());
    if (match) return match[1].toLowerCase();
  }
  const mime = String(asset?.drive?.mimeType || asset?.mimeType || '').toLowerCase().split(';')[0].trim();
  if (!mime) return '';
  if (MIME_EXTENSION[mime]) return MIME_EXTENSION[mime];
  const subtype = mime.split('/')[1] ?? '';
  return subtype.replace(/^(x-|vnd\.)/, '').slice(0, 20);
}

const DRIVE_ID = /^[A-Za-z0-9_-]{6,200}$/;

/** A link that opens the file in Google Drive. Only ever an https Drive address. */
export function fileLinkOf(asset) {
  const own = String(asset?.drive?.webViewLink ?? '');
  if (/^https:\/\//i.test(own)) return own;
  const id = asset?.drive?.fileId;
  return id && DRIVE_ID.test(id) ? `https://drive.google.com/file/d/${id}/view` : '';
}

export function folderLinkOf(folder) {
  const own = String(folder?.driveWebViewLink ?? '');
  if (/^https:\/\//i.test(own)) return own;
  const id = folder?.driveFolderId;
  return id && DRIVE_ID.test(id) ? `https://drive.google.com/drive/folders/${id}` : '';
}

const joinPath = (chain) => (chain.length ? chain.join(PATH_SEPARATOR) : TOP_LEVEL);

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const compareText = (a, b) => collator.compare(String(a ?? ''), String(b ?? ''));

/**
 * Two folder paths, one folder at a time. Joining them into one string and
 * comparing that does not work: a collator ignores most separators, so
 * "A" › "B" and a folder called "AB" would sort as the same place.
 */
function compareChain(a, b, direction = 1) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    const d = compareText(a[i], b[i]);
    if (d) return d * direction;
  }
  // A folder before what is inside it, whichever way the names run.
  return a.length - b.length;
}

/**
 * Orders rows. Location walks the tree: each folder comes straight before what
 * is in it, its subfolders after, so the sheet reads like the folder list. The
 * reverse walks the folders Z to A and keeps names A to Z inside each.
 */
function sorter(order) {
  const byGroup = (a, b) => compareChain(a._group, b._group);
  const byGroupDesc = (a, b) => compareChain(a._group, b._group, -1);
  const foldersFirst = (a, b) => (a._isFolder === b._isFolder ? 0 : a._isFolder ? -1 : 1);
  const byName = (a, b) => compareText(a.name, b.name);
  switch (order) {
    case 'locationDesc':
      return (a, b) => byGroupDesc(a, b) || foldersFirst(a, b) || byName(a, b);
    case 'name':
      return (a, b) => byName(a, b) || byGroup(a, b);
    case 'nameDesc':
      return (a, b) => byName(b, a) || byGroup(a, b);
    case 'type':
      return (a, b) => compareText(a.fileType, b.fileType) || byName(a, b) || byGroup(a, b);
    case 'location':
    default:
      return (a, b) => byGroup(a, b) || foldersFirst(a, b) || byName(a, b);
  }
}

/** The column key a category's tags are written under. */
export const categoryKey = (index) => `tags_${index}`;

/**
 * Everything the tags spreadsheet holds.
 *
 * `folderId` limits it to one folder and everything below it, the folder
 * itself included. Without one it is the whole library. Returns null when the
 * folder is not one the library lists.
 */
/** The token a file type is chosen by: "mp3", "google doc", or "unknown" when there is none. */
export const typeToken = (fileType) => String(fileType ?? '').trim().toLowerCase() || UNKNOWN_TYPE;
export const UNKNOWN_TYPE = 'unknown';
/** Chooses folder rows, among file types. */
export const FOLDER_TOKEN = 'folder';
/** Chooses every file, whatever its type. */
export const ALL_FILES_TOKEN = '*';

/**
 * Reads a `types` choice — "mp3,mp4", "folder,wav", "*" — into what it lets in.
 * Nothing chosen lets everything in, as before there was a choice.
 */
export function typeFilter(types) {
  const chosen = new Set((Array.isArray(types) ? types : String(types ?? '').split(','))
    .map((t) => String(t).trim().toLowerCase())
    .filter(Boolean));
  if (chosen.size === 0) return { any: true, folders: true, file: () => true, chosen: [] };
  const allFiles = chosen.has(ALL_FILES_TOKEN);
  return {
    any: false,
    folders: chosen.has(FOLDER_TOKEN),
    file: (fileType) => allFiles || chosen.has(typeToken(fileType)),
    chosen: [...chosen],
  };
}

/**
 * The file types in the library — or in one folder and everything below it —
 * with how many files are of each, for the download dialog to offer.
 */
export function exportTypeCounts({ folderId = null } = {}) {
  const tree = folderPaths();
  if (folderId && !tree.byId.has(folderId)) return null;
  const scope = folderId ? tree.subtree(folderId) : null;
  let folders = 0;
  for (const folder of tree.byId.values()) if (!scope || scope.has(folder._id)) folders += 1;
  const counts = new Map();
  let files = 0;
  for (const { asset } of allAssets()) {
    if (!fileListed(asset)) continue;
    const home = asset.folderId && tree.byId.has(asset.folderId) ? asset.folderId : null;
    if (scope && !(home && scope.has(home))) continue;
    files += 1;
    const token = typeToken(fileTypeOf(asset));
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return {
    folders,
    files,
    types: [...counts.entries()]
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)),
  };
}

export function buildTagExport({
  folderId = null, order = 'location', include = 'all', taggedOnly = false, types = null,
} = {}) {
  const tree = folderPaths();
  if (folderId && !tree.byId.has(folderId)) return null;
  const byType = typeFilter(types);

  const scope = folderId ? tree.subtree(folderId) : null;
  const categories = tagCategories();
  const categoryOf = categoryResolver();
  const position = new Map(categories.map((c, i) => [c, i]));

  const tagCells = (tags) => {
    const buckets = categories.map(() => []);
    const seen = new Set();
    for (const raw of Array.isArray(tags) ? tags : []) {
      const name = String(raw ?? '').trim();
      const key = normalise(name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      buckets[position.get(categoryOf(name)) ?? position.get(CUSTOM)].push(name);
    }
    const cells = {};
    let count = 0;
    buckets.forEach((names, i) => {
      count += names.length;
      cells[categoryKey(i)] = names.join(', ');
    });
    return { cells, count };
  };

  const rows = [];
  let files = 0;
  let folders = 0;
  let tagged = 0;

  if (include !== 'files' && byType.folders) {
    for (const folder of tree.byId.values()) {
      if (scope && !scope.has(folder._id)) continue;
      const chain = tree.pathOf(folder._id);
      const { cells, count } = tagCells(folder.tags);
      if (taggedOnly && count === 0) continue;
      folders += 1;
      if (count) tagged += 1;
      rows.push({
        name: folder.name,
        fileType: 'Folder',
        link: folderLinkOf(folder),
        location: joinPath(chain.slice(0, -1)),
        ...cells,
        _group: chain,
        _isFolder: true,
      });
    }
  }

  if (include !== 'folders') {
    for (const { asset } of allAssets()) {
      if (!fileListed(asset)) continue;
      // A file filed under a folder the library no longer lists sits, as far as
      // anybody browsing can tell, at the top level — which is where the folder
      // pages show it too.
      const home = asset.folderId && tree.byId.has(asset.folderId) ? asset.folderId : null;
      if (scope && !(home && scope.has(home))) continue;
      const fileType = fileTypeOf(asset);
      if (!byType.file(fileType)) continue;
      const chain = tree.pathOf(home);
      const { cells, count } = tagCells(asset.tags);
      if (taggedOnly && count === 0) continue;
      files += 1;
      if (count) tagged += 1;
      rows.push({
        name: asset.displayName,
        fileType,
        link: fileLinkOf(asset),
        location: joinPath(chain),
        ...cells,
        _group: chain,
        _isFolder: false,
      });
    }
  }

  rows.sort(sorter(EXPORT_ORDERS.includes(order) ? order : 'location'));
  for (const row of rows) { delete row._group; delete row._isFolder; }

  const columns = [
    { key: 'name', header: 'Asset name', width: 46 },
    { key: 'fileType', header: 'File type', width: 13 },
    { key: 'link', header: 'Drive link', width: 52, link: true },
    { key: 'location', header: 'Location', width: 48 },
    ...categories.map((category, i) => ({
      key: categoryKey(i),
      header: `${category} tags`,
      width: Math.max(18, Math.min(40, category.length + 16)),
    })),
  ];

  const root = folderId ? tree.byId.get(folderId) : null;
  return {
    columns,
    rows,
    categories,
    types: byType.chosen,
    counts: { rows: rows.length, files, folders, tagged },
    scope: root
      ? { folderId: root._id, name: root.name, path: joinPath(tree.pathOf(root._id)) }
      : { folderId: null, name: 'Whole library', path: TOP_LEVEL },
  };
}

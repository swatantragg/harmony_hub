import { db, allAssets } from '../db.js';
import { normalise } from './vocabulary.js';
import { CUSTOM, allSections, sectionResolver } from './tag-sections.js';
import { isTimed } from '../util/media-duration.js';
import { fileListed } from './listing.js';
import { folderPaths } from './folder-paths.js';
import { fileLinkOf, folderLinkOf } from './drive-links.js';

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

/**
 * Every tag category, in a stable order: the built-in sections, then the ones
 * people added, then any other group a tag has been filed into, Custom last.
 */
export const tagCategories = () => allSections();

/**
 * Which category a tag belongs to — the section Manage tags shows it under,
 * decided in one place (services/tag-sections.js) for every screen.
 */
const categoryResolver = () => sectionResolver();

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

export { fileLinkOf, folderLinkOf };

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

/** "36 MB", "231 KB", "1.1 GB" — the way the app shows a size. */
export function readableSize(n) {
  if (n == null || !Number.isFinite(Number(n))) return '';
  const value = Number(n);
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = value / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

/** "0:23", "3:07", "1:02:45". Empty when there is no duration. */
export function readableDuration(sec) {
  if (sec == null || !Number.isFinite(Number(sec)) || Number(sec) < 0) return '';
  const total = Math.round(Number(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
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

  // Bytes of every listed file in a folder and the folders below it.
  const direct = new Map();
  for (const { asset } of allAssets()) {
    if (!fileListed(asset) || !asset.folderId || !tree.byId.has(asset.folderId)) continue;
    direct.set(asset.folderId, (direct.get(asset.folderId) ?? 0) + (Number(asset.drive?.sizeBytes) || 0));
  }
  const deep = new Map();
  const folderBytes = (id, guard = new Set()) => {
    if (deep.has(id)) return deep.get(id);
    if (guard.has(id)) return 0;
    guard.add(id);
    let total = direct.get(id) ?? 0;
    for (const child of tree.childrenOf(id)) total += folderBytes(child._id, guard);
    deep.set(id, total);
    return total;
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
        contentType: folder.type ?? '',
        contentStage: folder.contentStage || '',
        duration: '',
        // Everything in it, its subfolders included — as the folder pages count it.
        size: readableSize(folderBytes(folder._id)),
        shootDate: folder.shootDate || '',
        link: folderLinkOf(folder),
        location: joinPath(chain.slice(0, -1)),
        ...cells,
        remarks: folder.remarks ?? '',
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
        contentType: asset.type ?? '',
        contentStage: asset.contentStage || '',
        duration: isTimed(asset) ? readableDuration(asset.durationSec) : '',
        size: readableSize(asset.drive?.sizeBytes ?? 0),
        shootDate: asset.shootDate || '',
        link: fileLinkOf(asset),
        location: joinPath(chain),
        ...cells,
        remarks: asset.remarks ?? '',
        _group: chain,
        _isFolder: false,
      });
    }
  }

  rows.sort(sorter(EXPORT_ORDERS.includes(order) ? order : 'location'));
  for (const row of rows) { delete row._group; delete row._isFolder; }

  // The tag columns sit under one "Tags" heading, each category in its own
  // soft colour, so a wide sheet still reads as file details, then tags.
  const tagColumns = categories.map((category, i) => ({
    key: categoryKey(i),
    header: category,
    width: Math.max(18, Math.min(40, category.length + 12)),
    tone: i,
  }));
  const columns = [
    { key: 'name', header: 'Asset name', width: 46 },
    { key: 'fileType', header: 'File type', width: 13 },
    { key: 'contentType', header: 'Content type', width: 24 },
    { key: 'contentStage', header: 'Content stage', width: 26 },
    { key: 'duration', header: 'Duration', width: 11 },
    { key: 'size', header: 'Size', width: 11 },
    { key: 'shootDate', header: 'Shoot date', width: 13 },
    { key: 'link', header: 'Drive link', width: 52, link: true },
    { key: 'location', header: 'Location', width: 48 },
    ...tagColumns,
    { key: 'remarks', header: 'Remarks', width: 48 },
  ];
  const firstTag = columns.indexOf(tagColumns[0]);
  const headerGroups = [{ header: 'Tags', from: firstTag, to: firstTag + tagColumns.length - 1 }];

  const root = folderId ? tree.byId.get(folderId) : null;
  return {
    columns,
    headerGroups,
    rows,
    categories,
    types: byType.chosen,
    counts: { rows: rows.length, files, folders, tagged },
    scope: root
      ? { folderId: root._id, name: root.name, path: joinPath(tree.pathOf(root._id)) }
      : { folderId: null, name: 'Whole library', path: TOP_LEVEL },
  };
}

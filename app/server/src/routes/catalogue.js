import express from 'express';
import { db, persist, live } from '../db.js';
import { authenticate, requires, problem } from '../middleware/auth.js';
import { shape } from '../services/assets.js';
import { record } from '../services/audit.js';
import { uuid } from '../util/crypto.js';
import { CONTROLLED_TAGS, TAG_SECTIONS, SEARCHABLE_TAG_GROUP, LANGUAGES, MOODS, FAMILIES } from '../catalogue.js';
import { similarTags, similarTypes, allTypes, normalise } from '../services/vocabulary.js';
import * as tagAdmin from '../services/tags.js';
import {
  buildTagExport, exportTypeCounts, EXPORT_INCLUDES, EXPORT_ORDERS, tagCategories, FOLDER_TOKEN, ALL_FILES_TOKEN,
} from '../services/tag-export.js';
import { safeFilename, workbook } from '../util/xlsx.js';
import { LIMITS, fields, list, oneOf, str } from '../util/validate.js';

export const artistsRouter = express.Router();
export const songsRouter = express.Router();
export const tagsRouter = express.Router();
export const typesRouter = express.Router();
[artistsRouter, songsRouter, tagsRouter, typesRouter].forEach((r) => r.use(authenticate));

typesRouter.get('/', (_req, res) => {
  const types = allTypes();
  res.json({
    data: types,
    families: FAMILIES,
    builtinCount: types.filter((t) => !t.custom).length,
    customCount: types.filter((t) => t.custom).length,
  });
});

typesRouter.get('/similar', (req, res) => {
  const { exact, suggestions } = similarTypes(req.query.type);
  res.json({ exact, suggestions });
});

typesRouter.post('/', requires('asset:upload'), (req, res) => {
  const check = fields(req.body || {}, {
    type: (v) => str(v, { max: 60, field: 'type', required: true }),
  });
  if (!check.ok) return problem(res, 422, 'Unprocessable Entity', check.problem);
  const type = check.value.type;
  const family = FAMILIES.includes(req.body?.family) ? req.body.family : 'Document';

  const { exact, suggestions } = similarTypes(type);
  if (exact) {
    return problem(res, 409, 'Conflict', `“${exact.type}” already exists — pick it from the list instead.`);
  }
  if (suggestions.length > 0 && !req.body?.force) {
    return res.status(409).type('application/problem+json').json({
      type: 'https://gcloud.internal/problems/similar-type-exists',
      title: 'Similar type exists',
      status: 409,
      detail: `“${type}” is very close to ${suggestions.map((s) => `“${s.type}”`).join(', ')}. Use one of those, or confirm to add a separate type.`,
      suggestions,
    });
  }

  const record_ = {
    _id: `type_${uuid().slice(0, 8)}`,
    type,
    family,
    tier: 'HOT',
    createdBy: req.user.sub,
    createdAt: new Date().toISOString(),
    deletedAt: null,
  };
  db.customTypes.push(record_);
  persist();
  record(req, {
    action: 'TYPE_CREATE', entity: 'type', entityId: record_._id,
    label: `Added asset type “${type}” under ${family}`, after: { type, family },
  });
  res.status(201).json({ ...record_, custom: true });
});

const artistStats = (artist) => {
  const songs = live(db.songs).filter((s) => s.artistId === artist._id);
  const assets = songs.flatMap((s) => s.assets.filter((a) => !a.deletedAt));
  const byFamily = { Audio: 0, Video: 0, Image: 0, Document: 0 };
  let bytes = 0;
  for (const a of assets) {
    byFamily[a.family] = (byFamily[a.family] || 0) + 1;
    bytes += a.drive?.sizeBytes || 0;
  }
  return { songCount: songs.length, assetCount: assets.length, byFamily, totalBytes: bytes };
};

artistsRouter.get('/', (req, res) => {
  const q = String(req.query.q || '').toLowerCase();
  const rows = live(db.artists)
    .filter((a) => !q || a.name.toLowerCase().includes(q) || a.genre.toLowerCase().includes(q))
    .map((a) => ({ ...a, ...artistStats(a) }));
  res.json({ data: rows, total: rows.length });
});

artistsRouter.get('/:id', (req, res) => {
  const artist = db.artists.find((a) => a._id === req.params.id && !a.deletedAt);
  if (!artist) return problem(res, 404, 'Not Found', 'No artist with that id.');

  const artistSongs = live(db.songs).filter((s) => s.artistId === artist._id);

  const songs = [...artistSongs]
    .sort((a, b) => Date.parse(b.releaseDate) - Date.parse(a.releaseDate))
    .map((s) => ({
      _id: s._id, title: s.title, language: s.language, mood: s.mood, releaseDate: s.releaseDate,
      assetCount: s.assets.filter((a) => !a.deletedAt).length,
      coverAssetId: s.assets.find((a) => a.type === 'Song Cover' && !a.deletedAt)?.assetId ?? null,
    }));

  const assets = artistSongs.flatMap((s) => s.assets.filter((a) => !a.deletedAt));

  const byType = {};
  for (const a of assets) byType[a.type] = (byType[a.type] || 0) + 1;

  const folderCounts = new Map();
  let looseCount = 0;
  for (const a of assets) {
    if (!a.folderId) { looseCount += 1; continue; }
    folderCounts.set(a.folderId, (folderCounts.get(a.folderId) || 0) + 1);
  }
  const folders = [...folderCounts.entries()]
    .map(([folderId, count]) => {
      const folder = db.folders.find((f) => f._id === folderId && !f.deletedAt);
      if (!folder) return null;
      return {
        _id: folder._id,
        name: folder.name,
        description: folder.description,
        tags: folder.tags,
        parentName: folder.parentId
          ? db.folders.find((f) => f._id === folder.parentId)?.name ?? null
          : null,
        driveWebViewLink: folder.driveWebViewLink,
        assetCount: count,
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.assetCount - a.assetCount || a.name.localeCompare(b.name));

  const gallery = artistSongs
    .flatMap((s) => s.assets.filter((a) => !a.deletedAt && a.family === 'Image').map((a) => shape({ asset: a, song: s, artist })))
    .slice(0, 12);

  res.json({
    ...artist,
    ...artistStats(artist),
    songs,
    gallery,
    folders,
    byType,
    looseCount,
  });
});

const ARTIST_FIELDS = {
  name: (v) => str(v, { max: LIMITS.name, field: 'name' }),
  genre: (v) => str(v, { max: 60, field: 'genre' }),
  label: (v) => str(v, { max: 120, field: 'label', allowEmpty: true }),
  city: (v) => str(v, { max: 80, field: 'city', allowEmpty: true }),
  bio: (v) => str(v, { max: LIMITS.description, field: 'bio', allowEmpty: true }),
  contact: (v) => str(v, { max: 200, field: 'contact', allowEmpty: true }),
};

artistsRouter.post('/', requires('catalogue:edit'), (req, res) => {
  const check = fields(req.body || {}, { ...ARTIST_FIELDS, name: (v) => str(v, { max: LIMITS.name, field: 'name', required: true }) });
  if (!check.ok) return problem(res, 422, 'Unprocessable Entity', check.problem);
  const { name, genre, label, city, bio } = check.value;
  const artist = {
    _id: `artist_${uuid().slice(0, 8)}`,
    name,
    slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
    genre: genre || 'Unclassified', label: label || '', city: city || '', bio: bio || '',
    contact: '', socials: [], imageAssetId: null,
    createdAt: new Date().toISOString(), deletedAt: null,
  };
  db.artists.push(artist);
  persist();
  record(req, { action: 'ARTIST_CREATE', entity: 'artist', entityId: artist._id, label: `Created artist ${artist.name}`, after: { name: artist.name } });
  res.status(201).json({ ...artist, ...artistStats(artist) });
});

artistsRouter.patch('/:id', requires('catalogue:edit'), (req, res) => {
  const artist = db.artists.find((a) => a._id === req.params.id);
  if (!artist) return problem(res, 404, 'Not Found', 'No artist with that id.');
  const check = fields(req.body || {}, ARTIST_FIELDS);
  if (!check.ok) return problem(res, 422, 'Unprocessable Entity', check.problem);
  if ('name' in check.value && !check.value.name) {
    return problem(res, 422, 'Unprocessable Entity', 'An artist name is required.');
  }

  const before = { name: artist.name, genre: artist.genre, label: artist.label, city: artist.city, bio: artist.bio };
  for (const field of ['name', 'genre', 'label', 'city', 'bio', 'contact']) {
    if (field in (req.body || {})) artist[field] = check.value[field] ?? '';
  }
  persist();
  record(req, {
    action: 'ARTIST_UPDATE', entity: 'artist', entityId: artist._id,
    label: `Updated ${artist.name}`, before, after: check.value, meta: { bytesMoved: 0, driveFilesTouched: 0 },
  });
  res.json({ ...artist, ...artistStats(artist) });
});

songsRouter.get('/', (req, res) => {
  const q = String(req.query.q || '').toLowerCase();
  const artistId = req.query.artistId;
  const rows = live(db.songs)
    .filter((s) => (!artistId || s.artistId === artistId) && (!q || s.title.toLowerCase().includes(q)))
    .sort((a, b) => Date.parse(b.releaseDate) - Date.parse(a.releaseDate))
    .map((s) => ({
      _id: s._id, title: s.title, artistId: s.artistId,
      artistName: db.artists.find((a) => a._id === s.artistId)?.name,
      language: s.language, mood: s.mood, isrc: s.isrc, releaseDate: s.releaseDate, tags: s.tags,
      assetCount: s.assets.filter((a) => !a.deletedAt).length,
      coverAssetId: s.assets.find((a) => a.type === 'Song Cover' && !a.deletedAt)?.assetId ?? null,
      needsAttention: s.assets.filter((a) => !a.deletedAt && ['MISSING', 'MISMATCH'].includes(a.availability?.status)).length,
    }));
  res.json({ data: rows, total: rows.length });
});

songsRouter.get('/:id', (req, res) => {
  const song = db.songs.find((s) => s._id === req.params.id && !s.deletedAt);
  if (!song) return problem(res, 404, 'Not Found', 'No song with that id.');
  const artist = db.artists.find((a) => a._id === song.artistId);
  const assets = song.assets.filter((a) => !a.deletedAt).map((asset) => shape({ asset, song, artist }));
  const byFamily = {};
  for (const a of assets) (byFamily[a.family] ??= []).push(a);
  res.json({
    ...song,
    artistName: artist?.name ?? null,
    artistGenre: artist?.genre ?? null,
    assets,
    assetsByFamily: byFamily,
    totalBytes: assets.reduce((n, a) => n + (a.drive?.sizeBytes || 0), 0),
    recycleBin: song.assets.filter((a) => a.deletedAt).map((asset) => shape({ asset, song, artist })),
  });
});

const SONG_FIELDS = {
  title: (v) => str(v, { max: LIMITS.name, field: 'title' }),
  artistId: (v) => str(v, { max: 80, field: 'artistId' }),
  language: (v) => str(v, { max: 60, field: 'language' }),
  mood: (v) => str(v, { max: 60, field: 'mood' }),
  isrc: (v) => str(v, { max: 40, field: 'isrc', allowEmpty: true }),
  releaseDate: (v) => str(v, { max: 40, field: 'releaseDate' }),
  description: (v) => str(v, { max: LIMITS.description, field: 'description', allowEmpty: true }),
  tags: (v) => list(v, { max: LIMITS.tags, itemMax: LIMITS.tag, field: 'tags' }),
};

songsRouter.post('/', requires('catalogue:edit'), (req, res) => {
  const check = fields(req.body || {}, { ...SONG_FIELDS, title: (v) => str(v, { max: LIMITS.name, field: 'title', required: true }) });
  if (!check.ok) return problem(res, 422, 'Unprocessable Entity', check.problem);
  const { title, artistId, language, mood, isrc, releaseDate, tags } = check.value;
  if (!db.artists.some((a) => a._id === artistId)) return problem(res, 422, 'Unprocessable Entity', 'Pick an existing artist.');
  if (releaseDate && Number.isNaN(Date.parse(releaseDate))) {
    return problem(res, 422, 'Unprocessable Entity', 'That release date is not a date.');
  }
  const song = {
    _id: `song_${uuid().slice(0, 8)}`,
    title, artistId, featuring: [],
    language: language || '', mood: mood || 'Romantic', isrc: isrc || '',
    releaseDate: releaseDate || new Date().toISOString(), tags: tags || [], description: '',
    assets: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null,
  };
  db.songs.unshift(song);
  persist();
  record(req, { action: 'SONG_CREATE', entity: 'song', entityId: song._id, label: `Created song ${song.title}`, after: { title: song.title } });
  res.status(201).json(song);
});

songsRouter.patch('/:id', requires('catalogue:edit'), (req, res) => {
  const song = db.songs.find((s) => s._id === req.params.id);
  if (!song) return problem(res, 404, 'Not Found', 'No song with that id.');
  const check = fields(req.body || {}, SONG_FIELDS);
  if (!check.ok) return problem(res, 422, 'Unprocessable Entity', check.problem);
  if ('title' in check.value && !check.value.title) {
    return problem(res, 422, 'Unprocessable Entity', 'A song title is required.');
  }
  if (check.value.artistId && !db.artists.some((a) => a._id === check.value.artistId)) {
    return problem(res, 422, 'Unprocessable Entity', 'Pick an existing artist.');
  }
  if (check.value.releaseDate && Number.isNaN(Date.parse(check.value.releaseDate))) {
    return problem(res, 422, 'Unprocessable Entity', 'That release date is not a date.');
  }

  const before = { title: song.title, language: song.language, mood: song.mood, artistId: song.artistId };
  for (const field of ['title', 'language', 'mood', 'isrc', 'releaseDate', 'tags', 'description', 'artistId']) {
    if (field in (req.body || {})) song[field] = check.value[field] ?? '';
  }
  song.updatedAt = new Date().toISOString();
  persist();
  record(req, {
    action: 'SONG_UPDATE', entity: 'song', entityId: song._id,
    label: `Updated ${song.title}`, before, after: check.value, meta: { bytesMoved: 0, driveFilesTouched: 0 },
  });
  res.json(song);
});

/**
 * The chips the tag picker offers, section by section.
 *
 * A section is the built-in list plus whatever has been filed into it since —
 * and the additions come first, newest first. They used to be appended, and
 * Song, Artist and Event run to hundreds of names, of which the picker shows
 * the first eighteen: a tag somebody had just added sat behind "Show all", and
 * only searching the section found it.
 *
 * Tags somebody put on a file without choosing a section are a section too,
 * Custom, and so is every tag on a file or folder that was never registered at
 * all — one typed on a file, or brought in from Drive. Before, neither was ever
 * offered again: the only way to reuse one was to remember and retype it.
 */
function pickerSections() {
  const inUse = tagAdmin.inventory();
  const byGroup = new Map();
  const add = (group, name) => {
    if (!byGroup.has(group)) byGroup.set(group, { names: [], keys: new Set() });
    const entry = byGroup.get(group);
    const key = normalise(name);
    if (!key || entry.keys.has(key)) return;
    entry.keys.add(key);
    entry.names.push(name);
  };
  const newestFirst = (rows) => [...rows].sort((a, b) =>
    String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));

  for (const group of TAG_SECTIONS) {
    for (const tag of newestFirst(db.tags.filter((t) => t.group === group))) add(group, tag.name);
    for (const name of CONTROLLED_TAGS[group]) add(group, name);
  }
  const custom = 'Custom';
  for (const tag of newestFirst(db.tags.filter((t) => !TAG_SECTIONS.includes(t.group)))) {
    if (inUse.find((i) => i.key === normalise(tag.name))?.group === custom) add(custom, tag.name);
  }
  // Tags on files and folders nobody registered, busiest first.
  for (const tag of inUse
    .filter((t) => t.group === custom && (t.fileCount > 0 || t.folderCount > 0))
    .sort((a, b) => b.fileCount + b.folderCount - (a.fileCount + a.folderCount) || a.name.localeCompare(b.name))) {
    add(custom, tag.name);
  }

  return [...TAG_SECTIONS, custom]
    .filter((group) => byGroup.get(group)?.names.length)
    .map((group) => ({
      group,
      names: byGroup.get(group).names,
      searchable: byGroup.get(group).names.length > SEARCHABLE_TAG_GROUP,
      // Custom is where a tag with no section lands, not a section to file into.
      fileable: group !== custom,
    }));
}

tagsRouter.get('/', (_req, res) => {
  res.json({
    controlled: CONTROLLED_TAGS,
    sections: pickerSections(),
    all: [...db.tags].sort((a, b) => b.usageCount - a.usageCount),
    // Every category a tag can be in — the columns of the tags spreadsheet.
    categories: tagCategories(),
    languages: LANGUAGES,
    moods: MOODS,
  });
});

tagsRouter.get('/similar', (req, res) => {
  const { exact, suggestions } = similarTags(req.query.name);
  res.json({ exact, suggestions });
});

tagsRouter.post('/', requires('asset:upload'), (req, res) => {
  const check = fields(req.body || {}, {
    name: (v) => str(v, { max: LIMITS.tag, field: 'name', required: true }),
  });
  if (!check.ok) return problem(res, 422, 'Unprocessable Entity', check.problem);
  const name = check.value.name;

  // Optional. Blank means the tag stands on its own, which is what the box did
  // before the sections existed and still the right answer for a one-off.
  const section = oneOf(req.body?.group, TAG_SECTIONS, { field: 'group', fallback: '' });
  if (req.body?.group && section.problem) {
    return problem(res, 422, 'Unprocessable Entity', section.problem);
  }
  const group = section.value || 'Custom';

  const { exact, suggestions } = similarTags(name);

  if (exact) return res.json({ ...exact, reused: true });

  if (suggestions.length > 0 && !req.body?.force) {
    return res.status(409).type('application/problem+json').json({
      type: 'https://gcloud.internal/problems/similar-tag-exists',
      title: 'Similar tag exists',
      status: 409,
      detail: `“${name}” looks very close to ${suggestions.map((s) => `“${s.name}”`).join(', ')}. Reuse one of those, or confirm to create a separate tag.`,
      suggestions,
    });
  }

  const tag = {
    _id: uuid(),
    name,
    group,
    type: group === 'Custom' ? 'custom' : 'controlled',
    usageCount: 0,
    createdAt: new Date().toISOString(),
  };
  db.tags.push(tag);
  persist();
  record(req, {
    action: 'TAG_CREATE',
    entity: 'tag',
    entityId: tag._id,
    label: group === 'Custom'
      ? `Created custom tag "${name}"`
      : `Created tag "${name}" in the ${group} section`,
  });
  res.status(201).json(tag);
});

// ── Managing the vocabulary itself ──────────────────────────────────────────
// A tag is a string copied onto every file that carries it, so editing one is a
// bulk operation over the whole catalogue rather than a row update. These three
// are the only place that happens.

tagsRouter.get('/manage', requires('catalogue:edit'), (_req, res) => {
  const sections = tagAdmin.sections();
  res.json({
    sections,
    totals: {
      tags: sections.reduce((n, s) => n + s.tags.length, 0),
      unused: sections.reduce((n, s) => n + s.tags.filter((t) => t.fileCount === 0).length, 0),
    },
  });
});

tagsRouter.patch('/manage/:key', requires('catalogue:edit'), (req, res) => {
  const existing = tagAdmin.findByKey(req.params.key);
  if (!existing) return problem(res, 404, 'Not Found', 'No tag by that name.');

  const check = fields(req.body || {}, {
    name: (v) => str(v, { max: LIMITS.tag, field: 'name', required: true }),
  });
  if (!check.ok) return problem(res, 422, 'Unprocessable Entity', check.problem);

  const name = check.value.name;
  const target = tagAdmin.findByKey(name);
  const merging = Boolean(target && target.key !== existing.key);

  // Merging is a bigger promise than renaming — two tags become one and there is
  // no way back — so it is not something a typo can trigger.
  if (merging && req.body?.merge !== true) {
    return res.status(409).type('application/problem+json').json({
      type: 'https://gcloud.internal/problems/tag-merge-required',
      title: 'That tag already exists',
      status: 409,
      detail: `“${target.name}” is already in use on ${target.fileCount} ${target.fileCount === 1 ? 'file' : 'files'}. Renaming “${existing.name}” to it merges the two, and cannot be undone.`,
      merge: { into: target.name, files: target.fileCount },
    });
  }

  const out = tagAdmin.rename(existing.name, name);
  if (!out) return problem(res, 422, 'Unprocessable Entity', 'That name has no letters or digits in it.');

  persist();
  record(req, {
    action: 'TAG_RENAME',
    entity: 'tag',
    entityId: existing._id ?? existing.key,
    label: merging
      ? `Merged tag "${existing.name}" into "${out.to}" across ${out.files} files`
      : `Renamed tag "${existing.name}" to "${out.to}" across ${out.files} files`,
  });

  tagAdmin.syncToDrive(out.touched);
  res.json({
    name: out.to,
    previousName: existing.name,
    files: out.files,
    folders: out.folders,
    merged: merging,
    mergedFiles: out.merged,
  });
});

tagsRouter.delete('/manage/:key', requires('catalogue:edit'), (req, res) => {
  const existing = tagAdmin.findByKey(req.params.key);
  if (!existing) return problem(res, 404, 'Not Found', 'No tag by that name.');

  const out = tagAdmin.remove(existing.name);
  persist();
  record(req, {
    action: 'TAG_DELETE',
    entity: 'tag',
    entityId: existing._id ?? existing.key,
    label: `Removed tag "${existing.name}" from ${out.files} files and ${out.folders} folders`,
  });

  tagAdmin.syncToDrive(out.touched);
  res.json({ name: existing.name, files: out.files, folders: out.folders });
});

// ── The tags spreadsheet ────────────────────────────────────────────────────
// Every file — and folder — with its type, its Drive link, where it sits and
// its tags, one column per tag category. For the whole library from Manage
// tags, or for one folder and everything below it from that folder's menu.

const ORDER_LABEL = {
  location: 'By folder, A to Z',
  locationDesc: 'By folder, Z to A',
  name: 'By name, A to Z',
  nameDesc: 'By name, Z to A',
  type: 'By file type',
};
const INCLUDE_LABEL = {
  all: 'Files and folders',
  files: 'Files only',
  folders: 'Folders only',
};

const exportFolderId = (raw) => (typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 200) : null);

/** `types=mp3,mp4,folder` — at most 50, each a short word. Null when it is not one. */
function exportTypes(raw) {
  if (raw == null || raw === '') return { value: [] };
  if (typeof raw !== 'string') return { problem: 'types must be a comma-separated list.' };
  const list = raw.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (list.length > 50) return { problem: 'Choose at most 50 file types.' };
  if (list.some((t) => t.length > 30)) return { problem: 'A file type is at most 30 characters.' };
  return { value: [...new Set(list)] };
}

/** The file types the download dialog can offer, with how many files are of each. */
tagsRouter.get('/export/types', requires('asset:read'), (req, res) => {
  const out = exportTypeCounts({ folderId: exportFolderId(req.query.folderId) });
  if (!out) return problem(res, 404, 'Not Found', 'No folder with that id in the library.');
  res.json(out);
});

const describeTypes = (types) => {
  if (!types.length) return 'Every file type, and folders';
  const files = types.filter((t) => t !== FOLDER_TOKEN);
  const parts = [
    ...(files.includes(ALL_FILES_TOKEN) ? ['Every file type'] : files.length ? [`${files.join(', ')} files`] : []),
    ...(types.includes(FOLDER_TOKEN) ? ['folders'] : []),
  ];
  return parts.join(', and ') || 'Nothing';
};

tagsRouter.get('/export.xlsx', requires('asset:read'), (req, res) => {
  const order = oneOf(req.query.order, EXPORT_ORDERS, { field: 'order', fallback: 'location' });
  if (req.query.order && order.problem) return problem(res, 422, 'Unprocessable Entity', order.problem);
  const include = oneOf(req.query.include, EXPORT_INCLUDES, { field: 'include', fallback: 'all' });
  if (req.query.include && include.problem) return problem(res, 422, 'Unprocessable Entity', include.problem);
  const folderId = exportFolderId(req.query.folderId);
  const taggedOnly = ['1', 'true', 'yes'].includes(String(req.query.tagged ?? '').toLowerCase());
  const types = exportTypes(req.query.types);
  if (types.problem) return problem(res, 422, 'Unprocessable Entity', types.problem);

  const out = buildTagExport({
    folderId, order: order.value, include: include.value, taggedOnly, types: types.value,
  });
  if (!out) return problem(res, 404, 'Not Found', 'No folder with that id in the library.');

  const at = new Date();
  const stamp = at.toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const typePart = types.value.length && types.value.length <= 3
    ? `-${types.value.map((t) => (t === ALL_FILES_TOKEN ? 'all-files' : t)).join('-')}`
    : '';
  const filename = safeFilename(`gcloud-tags-${folderId ? out.scope.name : 'library'}${typePart}-${stamp}.xlsx`)
    || `gcloud-tags-${stamp}.xlsx`;

  const details = [
    ['Exported at', at.toISOString()],
    ['Exported by', `${req.user.name} (${req.user.role})`],
    ['Folder', folderId ? `${out.scope.path} (and every folder inside it)` : 'The whole library'],
    ['Rows', INCLUDE_LABEL[include.value]],
    ['File types', describeTypes(types.value)],
    ['Only rows with tags', taggedOnly ? 'Yes' : 'No — rows with no tags are included, with their tag cells empty'],
    ['Order', ORDER_LABEL[order.value]],
    ['Files', out.counts.files],
    ['Folders', out.counts.folders],
    ['Rows with at least one tag', out.counts.tagged],
    ['Tag categories', out.categories.join(', ')],
    ['Location', 'Where the file or folder sits, folder by folder: Folder 1 > Folder 2 > Folder 3. “Top level” is the top of the library.'],
    ['Tag columns', 'One per tag category. A cell lists that category’s tags on the row, separated by commas, and is empty when there are none.'],
  ];

  const file = workbook([
    { name: 'Tags', columns: out.columns, rows: out.rows },
    {
      name: 'Export details',
      columns: [{ key: 'setting', header: 'Setting', width: 28 }, { key: 'value', header: 'Value', width: 90 }],
      rows: details.map(([setting, value]) => ({ setting, value })),
      filter: false,
    },
  ], { createdAt: at });

  record(req, {
    action: 'TAGS_EXPORT',
    entity: folderId ? 'folder' : 'tag',
    entityId: folderId ?? 'export',
    label: folderId
      ? `Exported the tags of ${out.counts.rows} ${out.counts.rows === 1 ? 'item' : 'items'} in "${out.scope.name}" to Excel`
      : `Exported the tags of ${out.counts.rows} ${out.counts.rows === 1 ? 'item' : 'items'} to Excel`,
    after: {
      rows: out.counts.rows, files: out.counts.files, folders: out.counts.folders,
      order: order.value, include: include.value, taggedOnly, folderId, types: types.value,
    },
  });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
  res.setHeader('Content-Length', String(file.length));
  res.setHeader('Cache-Control', 'no-store');
  res.send(file);
});

tagsRouter.patch('/:id/promote', requires('admin:users'), (req, res) => {
  const tag = db.tags.find((t) => t._id === req.params.id);
  if (!tag) return problem(res, 404, 'Not Found', 'No tag with that id.');
  const group = oneOf(req.body?.group, Object.keys(CONTROLLED_TAGS), { field: 'group', fallback: 'Format / use' });
  if (group.problem) return problem(res, 422, 'Unprocessable Entity', group.problem);
  tag.type = 'controlled';
  tag.group = group.value;
  persist();
  record(req, { action: 'TAG_PROMOTE', entity: 'tag', entityId: tag._id, label: `Promoted "${tag.name}" to the controlled vocabulary` });
  res.json(tag);
});

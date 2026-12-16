import express from 'express';
import { db, persist, live } from '../db.js';
import { authenticate, requires, problem } from '../middleware/auth.js';
import { shape } from '../services/assets.js';
import { record } from '../services/audit.js';
import { uuid } from '../util/crypto.js';
import { CONTROLLED_TAGS, SEARCHABLE_TAG_GROUP, LANGUAGES, MOODS, FAMILIES } from '../catalogue.js';
import { similarTags, similarTypes, allTypes, normalise } from '../services/vocabulary.js';
import { isPlaceholderTag } from '../services/placeholder-tags.js';
import * as tagAdmin from '../services/tags.js';
import {
  CUSTOM, SECTION_NAME_MAX, addedSections, allSections, findSection, sectionNames, sectionResolver, similarSections,
} from '../services/tag-sections.js';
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

/** Newest release first; a song with no release date comes last. */
const byRelease = (a, b) => (Date.parse(b.releaseDate) || 0) - (Date.parse(a.releaseDate) || 0);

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
    .sort(byRelease)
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
  const { name, genre, label, city, bio, contact } = check.value;
  const artist = {
    _id: `artist_${uuid().slice(0, 8)}`,
    name,
    slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
    genre: genre || 'Unclassified', label: label || '', city: city || '', bio: bio || '',
    contact: contact || '', socials: [], imageAssetId: null,
    createdAt: new Date().toISOString(), deletedAt: null,
  };
  db.artists.push(artist);
  persist();
  record(req, { action: 'ARTIST_CREATE', entity: 'artist', entityId: artist._id, label: `Created artist ${artist.name}`, after: { name: artist.name } });
  res.status(201).json({ ...artist, ...artistStats(artist) });
});

artistsRouter.patch('/:id', requires('catalogue:edit'), (req, res) => {
  const artist = db.artists.find((a) => a._id === req.params.id && !a.deletedAt);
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
    .sort(byRelease)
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
  if (!live(db.artists).some((a) => a._id === artistId)) return problem(res, 422, 'Unprocessable Entity', 'Pick an existing artist.');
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
  const song = db.songs.find((s) => s._id === req.params.id && !s.deletedAt);
  if (!song) return problem(res, 404, 'Not Found', 'No song with that id.');
  const check = fields(req.body || {}, SONG_FIELDS);
  if (!check.ok) return problem(res, 422, 'Unprocessable Entity', check.problem);
  if ('title' in check.value && !check.value.title) {
    return problem(res, 422, 'Unprocessable Entity', 'A song title is required.');
  }
  // Every song has an artist, so a blank one is refused as an unknown one is.
  if ('artistId' in check.value && !live(db.artists).some((a) => a._id === check.value.artistId)) {
    return problem(res, 422, 'Unprocessable Entity', 'Pick an existing artist.');
  }
  if (check.value.releaseDate && Number.isNaN(Date.parse(check.value.releaseDate))) {
    return problem(res, 422, 'Unprocessable Entity', 'That release date is not a date.');
  }

  const before = { title: song.title, language: song.language, mood: song.mood, artistId: song.artistId };
  for (const field of ['title', 'language', 'mood', 'isrc', 'releaseDate', 'tags', 'description', 'artistId']) {
    if (field in (req.body || {})) song[field] = check.value[field] ?? (field === 'tags' ? [] : '');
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
  const resolve = sectionResolver();
  const custom = CUSTOM;
  const added = new Set(addedSections());

  const out = [];
  for (const group of allSections()) {
    if (group === custom) continue;
    const names = sectionNames(group, resolve);
    // A section somebody just added is offered even while it is empty, so a
    // tag can be filed into it.
    if (!names.length && !added.has(group)) continue;
    out.push({ group, names, added: added.has(group) });
  }

  const customNames = [];
  const seen = new Set();
  const addCustom = (name) => {
    const key = normalise(name);
    // "Imported" and "Adopted" were stamped by the sync, not chosen: never offered.
    if (!key || seen.has(key) || resolve(name) !== custom || isPlaceholderTag(name)) return;
    seen.add(key);
    customNames.push(name);
  };
  const newestFirst = [...db.tags].sort((a, b) =>
    String(b.sectionMovedAt ?? b.createdAt ?? '').localeCompare(String(a.sectionMovedAt ?? a.createdAt ?? '')));
  for (const tag of newestFirst) {
    const entry = inUse.find((i) => i.key === normalise(tag.name));
    if (entry?.group === custom) addCustom(tag.name);
  }
  // Tags on files and folders nobody registered, busiest first.
  for (const tag of inUse
    .filter((t) => t.group === custom && (t.fileCount > 0 || t.folderCount > 0))
    .sort((a, b) => b.fileCount + b.folderCount - (a.fileCount + a.folderCount) || a.name.localeCompare(b.name))) {
    addCustom(tag.name);
  }
  if (customNames.length) out.push({ group: custom, names: customNames, added: false });

  return out.map((s) => ({
    ...s,
    searchable: s.names.length > SEARCHABLE_TAG_GROUP,
    // Custom is where a tag with no section lands, not a section to file into.
    fileable: s.group !== custom,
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
  // Any section there is — built in, or added by somebody — except Custom,
  // which is where a tag with no section lands anyway.
  let group = CUSTOM;
  if (req.body?.group != null && req.body.group !== '') {
    const found = typeof req.body.group === 'string' ? findSection(req.body.group) : null;
    if (!found) {
      return problem(res, 422, 'Unprocessable Entity', `group must be one of: ${allSections().filter((g) => g !== CUSTOM).join(', ')}.`);
    }
    group = found;
  }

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

// ── Sections ────────────────────────────────────────────────────────────────
// A section added here is in everybody's tag picker at once, and on Manage
// tags, and becomes a column of the tags spreadsheet.

tagsRouter.post('/sections', requires('asset:upload'), (req, res) => {
  const check = fields(req.body || {}, {
    name: (v) => str(v, { max: SECTION_NAME_MAX, field: 'name', required: true }),
  });
  if (!check.ok) return problem(res, 422, 'Unprocessable Entity', check.problem);
  const name = check.value.name.replace(/\s+/g, ' ');
  if (!normalise(name)) return problem(res, 422, 'Unprocessable Entity', 'A section name needs a letter or a digit.');

  const existing = findSection(name);
  if (existing) {
    return res.status(409).type('application/problem+json').json({
      type: 'https://gcloud.internal/problems/section-exists',
      title: 'That section exists',
      status: 409,
      detail: existing === CUSTOM
        ? '“Custom” is where a tag with no section goes. Choose “No section” instead.'
        : `There is already a section called “${existing}”. Pick it from the list instead.`,
      section: existing,
    });
  }

  // A near spelling of a section there is — "Format" beside "Format / use" —
  // is asked about first, so one heading does not turn into two. `force`
  // creates it anyway once somebody has said it is meant to be separate.
  const similar = req.body?.force === true ? [] : similarSections(name);
  if (similar.length) {
    return res.status(409).type('application/problem+json').json({
      type: 'https://gcloud.internal/problems/similar-section-exists',
      title: 'A similar section exists',
      status: 409,
      detail: `“${name}” looks like ${similar.map((s) => `“${s}”`).join(', ')}. Use that, or confirm to add a separate section.`,
      suggestions: similar,
    });
  }

  const row = {
    _id: `section_${uuid().slice(0, 8)}`,
    name,
    createdBy: req.user.sub,
    createdByName: req.user.name ?? null,
    createdAt: new Date().toISOString(),
  };
  db.tagSections.push(row);
  persist();
  record(req, {
    action: 'TAG_SECTION_CREATE', entity: 'tag', entityId: row._id,
    label: `Added the tag section "${name}"`, after: { name },
  });
  res.status(201).json({ ...row, group: name });
});

tagsRouter.delete('/sections/:name', requires('catalogue:edit'), (req, res) => {
  const name = findSection(req.params.name);
  if (!name || !addedSections().includes(name)) {
    return problem(res, 404, 'Not Found', 'No section by that name that can be deleted. The built-in sections stay.');
  }
  const out = tagAdmin.deleteSection(name);
  persist();
  record(req, {
    action: 'TAG_SECTION_DELETE', entity: 'tag', entityId: name,
    label: `Deleted the tag section "${name}"; ${out.moved} ${out.moved === 1 ? 'tag went' : 'tags went'} back to their own section or Custom`,
  });
  res.json(out);
});

// Move a tag to another section, for everybody. Only the tag's heading
// changes: every file keeps exactly the tags it has.
tagsRouter.patch('/manage/:key/section', requires('catalogue:edit'), (req, res) => {
  const existing = tagAdmin.findByKey(req.params.key);
  if (!existing) return problem(res, 404, 'Not Found', 'No tag by that name.');
  const to = typeof req.body?.group === 'string' ? findSection(req.body.group) : null;
  if (!to) {
    return problem(res, 422, 'Unprocessable Entity', `group must be one of: ${allSections().join(', ')}.`);
  }
  if (to === existing.group) {
    return res.json({ name: existing.name, from: existing.group, to, moved: false });
  }
  const out = tagAdmin.move(existing.name, to);
  persist();
  record(req, {
    action: 'TAG_MOVE', entity: 'tag', entityId: existing._id ?? existing.key,
    label: `Moved tag "${existing.name}" from ${out.from} to ${to}`,
    before: { group: out.from }, after: { group: to },
  });
  res.json({ name: out.name, from: out.from, to, moved: true });
});

// ── Managing the vocabulary itself ──────────────────────────────────────────
// A tag is a string copied onto every file that carries it, so editing one is a
// bulk operation over the whole catalogue rather than a row update. These three
// are the only place that happens.

tagsRouter.get('/manage', requires('catalogue:edit'), (_req, res) => {
  const sections = tagAdmin.sections();
  res.json({
    sections,
    totals: tagAdmin.totals(sections.flatMap((s) => s.tags)),
  });
});

// ── The tag list spreadsheet ────────────────────────────────────────────────
// The tags themselves, one row each — not the files. Filtered by whether a tag
// is in use and by category, as Manage tags is.

const TAG_STATUS_LABEL = { all: 'Every tag', used: 'Only tags in use', unused: 'Only tags not on anything' };
const TAG_LIST_ORDER_LABEL = { usage: 'Most used first', name: 'Tag name, A to Z', group: 'By category, most used first' };

/** `groups=Song|Mood / theme` — category names hold commas and slashes, so a bar between them. */
function tagListGroups(raw) {
  if (raw == null || raw === '') return { value: [] };
  if (typeof raw !== 'string') return { problem: 'groups must be a list separated by |.' };
  const list = raw.split('|').map((g) => g.trim()).filter(Boolean);
  if (list.length > 50) return { problem: 'Choose at most 50 categories.' };
  if (list.some((g) => g.length > 80)) return { problem: 'A category name is at most 80 characters.' };
  return { value: [...new Set(list)] };
}

tagsRouter.get('/list.xlsx', requires('catalogue:edit'), (req, res) => {
  const status = oneOf(req.query.status, tagAdmin.TAG_STATUSES, { field: 'status', fallback: 'all' });
  if (req.query.status && status.problem) return problem(res, 422, 'Unprocessable Entity', status.problem);
  const order = oneOf(req.query.order, tagAdmin.TAG_LIST_ORDERS, { field: 'order', fallback: 'usage' });
  if (req.query.order && order.problem) return problem(res, 422, 'Unprocessable Entity', order.problem);
  const groups = tagListGroups(req.query.groups);
  if (groups.problem) return problem(res, 422, 'Unprocessable Entity', groups.problem);

  const out = tagAdmin.tagList({ status: status.value, groups: groups.value, order: order.value });
  const at = new Date();
  const stamp = at.toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const filename = safeFilename(`gcloud-tag-list${status.value === 'all' ? '' : `-${status.value === 'used' ? 'in-use' : 'not-in-use'}`}-${stamp}.xlsx`);

  const tagRows = out.rows.map((t) => ({
    name: t.name,
    group: t.group,
    status: tagAdmin.inUse(t) ? 'In use' : 'Not in use',
    files: t.fileCount,
    folders: t.folderCount,
    builtIn: t.controlled ? 'Yes' : 'No',
    spellings: t.variants.filter((v) => v !== t.name).join(', '),
  }));

  const details = [
    ['Exported at', at.toISOString()],
    ['Exported by', `${req.user.name} (${req.user.role})`],
    ['Tags', TAG_STATUS_LABEL[status.value]],
    ['Categories', groups.value.length ? out.summary.map((s) => s.group).join(', ') || 'None of those exist' : 'Every category'],
    ['Order', TAG_LIST_ORDER_LABEL[order.value]],
    ['Rows', tagRows.length],
    ['Tags in these categories', out.totals.tags],
    ['In use', out.totals.inUse],
    ['Not in use', out.totals.unused],
    ['In use means', 'On at least one file or folder. Files and Folders count what carries the tag now, read from the files themselves.'],
    ['Built-in', 'Yes for a tag from the fixed lists — Song, Artist, Event and the rest — which is listed even when nothing carries it.'],
    ['Other spellings', 'Other ways the same tag is written on files — “demo” beside “Demo”. Renaming it on Manage tags settles them on one.'],
  ];

  const file = workbook([
    {
      name: 'Tags',
      columns: [
        { key: 'name', header: 'Tag', width: 36 },
        { key: 'group', header: 'Category', width: 18 },
        { key: 'status', header: 'Status', width: 13 },
        { key: 'files', header: 'Files', width: 9 },
        { key: 'folders', header: 'Folders', width: 9 },
        { key: 'builtIn', header: 'Built-in', width: 10 },
        { key: 'spellings', header: 'Other spellings', width: 36 },
      ],
      rows: tagRows,
    },
    {
      name: 'By category',
      columns: [
        { key: 'group', header: 'Category', width: 22 },
        { key: 'tags', header: 'Tags', width: 9 },
        { key: 'inUse', header: 'In use', width: 9 },
        { key: 'unused', header: 'Not in use', width: 12 },
      ],
      rows: [...out.summary, { group: 'Total', ...out.totals }],
      filter: false,
    },
    {
      name: 'Export details',
      columns: [{ key: 'setting', header: 'Setting', width: 28 }, { key: 'value', header: 'Value', width: 90 }],
      rows: details.map(([setting, value]) => ({ setting, value })),
      filter: false,
    },
  ], { createdAt: at });

  record(req, {
    action: 'TAGS_EXPORT',
    entity: 'tag',
    entityId: 'list',
    label: `Exported a list of ${tagRows.length} ${tagRows.length === 1 ? 'tag' : 'tags'} to Excel`,
    after: { rows: tagRows.length, status: status.value, groups: groups.value, order: order.value },
  });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
  res.setHeader('Content-Length', String(file.length));
  res.setHeader('Cache-Control', 'no-store');
  res.send(file);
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
    ['Tag columns', 'Under the Tags heading, one per tag category, each in its own colour. A cell lists that category’s tags on the row, separated by commas, and is empty when there are none.'],
    ['Content type', 'What the file is — Horizontal Video, Master Audio, Banner Image and so on. Empty for a folder.'],
    ['Content stage', 'Raw uploaded material, Cleaned / sorted material, Final approved assets or Published / used assets. Empty when nobody has set one.'],
    ['Duration', 'How long an audio or video file plays, as minutes:seconds (hours:minutes:seconds past an hour). Empty for other files, and for one whose length is not known yet.'],
    ['Size', 'The file’s size; for a folder, everything in it and its subfolders.'],
    ['Shoot date', 'The day it was shot, as YYYY-MM-DD, when somebody has set one.'],
    ['Remarks', 'Notes somebody wrote on the file or folder. Empty when there are none.'],
  ];

  const file = workbook([
    // The asset name stays in view however far right the tags run.
    { name: 'Tags', columns: out.columns, rows: out.rows, headerGroups: out.headerGroups, freezeColumns: 1 },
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
  const group = oneOf(req.body?.group, Object.keys(CONTROLLED_TAGS), { field: 'group', fallback: 'Mood / theme' });
  if (group.problem) return problem(res, 422, 'Unprocessable Entity', group.problem);
  tag.type = 'controlled';
  tag.group = group.value;
  persist();
  record(req, { action: 'TAG_PROMOTE', entity: 'tag', entityId: tag._id, label: `Promoted "${tag.name}" to the controlled vocabulary` });
  res.json(tag);
});

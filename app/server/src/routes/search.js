import express from 'express';
import { db, allAssets, persist } from '../db.js';
import { authenticate, problem } from '../middleware/auth.js';
import { shape, resolveLanguage } from '../services/assets.js';
import { fileNeedsReview } from '../services/review.js';
import { fileListed } from '../services/listing.js';
import * as storage from '../services/storage.js';
import { escapeQuery, listFiles, FOLDER_MIME } from '../storage/drive.js';
import { ROOTS } from '../config.js';
import { FAMILIES, validShootDate } from '../catalogue.js';
import { allTypes } from '../services/vocabulary.js';
import { folderPaths } from '../services/folder-paths.js';
import { normalise } from '../services/vocabulary.js';
import { CUSTOM, sectionResolver } from '../services/tag-sections.js';
import { linksText } from '../services/links.js';
import { aboutMatcher, folderAboutMatcher } from '../services/directory.js';
import { suggest } from '../services/suggest.js';
import {
  artistTagIndex, describeQuery, groupsMatch, parseQuery,
} from '../services/search-query.js';

export const searchRouter = express.Router();
searchRouter.use(authenticate);

/** The Content stage filter's value for a file nobody has given a stage. */
export const NO_STAGE = 'Not set';

/** `shotFrom` / `shotTo`, as days. A value that is not a real day is ignored. */
export function shootRange(query) {
  const day = (v) => (typeof v === 'string' && validShootDate(v.trim()) ? v.trim() : null);
  let from = day(query?.shotFrom);
  let to = day(query?.shotTo);
  if (from && to && from > to) [from, to] = [to, from];
  return { from, to };
}

const asArray = (v) => (v == null || v === '' ? [] : Array.isArray(v) ? v : String(v).split(',').filter(Boolean));

const languageOf = (row) => resolveLanguage(row.asset, row.song).language;

/**
 * What the folders above a file's own folder are called, and tagged.
 *
 * An event is usually a folder — "GG App Launch Event - 16th Jan" — with its
 * reels, photos and cuts in folders inside it. Searching the event's name used
 * to find only the files sitting directly in it; the ones a folder further down
 * were invisible to it. Built once per search, and cached per folder.
 */
function ancestryIndex() {
  const tree = folderPaths();
  const cache = new Map();
  return (folderId) => {
    if (!folderId) return null;
    if (cache.has(folderId)) return cache.get(folderId);
    const above = tree.chainOf(folderId).slice(0, -1);
    const out = above.length
      ? { names: above.map((f) => f.name).join(' '), tags: above.flatMap((f) => f.tags ?? []).join(' ') }
      : null;
    cache.set(folderId, out);
    return out;
  };
}

/**
 * The sections a file's tags are in — "Festival", "Platform", "Genre" — so
 * searching a section's name finds every file with a tag from it. Custom says
 * nothing about a file, so it is left out.
 */
function tagSectionsText(tags, sectionOf) {
  if (!sectionOf || !tags?.length) return '';
  const out = new Set();
  for (const tag of tags) {
    const section = sectionOf(tag);
    if (section && section !== CUSTOM) out.add(section);
  }
  return [...out].join(' ');
}

/** Everything a search looks at for one file, with how much a hit in it counts. */
function searchFields(row, above, sectionOf = null) {
  return [
    [row.asset.displayName, 6],
    [(row.asset.tags ?? []).join(' '), 6],
    // Lowest weight: a section name is a broad match, never a reason to rank
    // a file above one that matched by its name or its tags.
    [tagSectionsText(row.asset.tags, sectionOf), 1],
    [row.song?.title, 5],
    [row.artist?.name, 5],
    [row.folder?.name, 4],
    [row.folder?.tags?.join(' '), 3],
    [above?.names, 2],
    [above?.tags, 2],
    [row.asset.type, 3],
    [row.asset.description, 1],
    // Remarks are notes people write to find a file again — "used in the
    // Diwali promo", "client approved" — so they count for more than a description.
    [row.asset.remarks, 3],
    // Where it was put up: "instagram" finds the files posted there.
    [linksText(row.asset.links), 1],
    [row.asset.contentStage, 2],
    [row.asset.shootDate, 1],
    [languageOf(row), 1],
    [row.song?.mood, 1],
    [row.asset.originalName, 1],
  ];
}

/** All of a file's searchable text in one string, for the "and"/"or" parts of a search. */
const haystack = (fields) => fields.map(([value]) => String(value || '').toLowerCase()).join('\n');

function score(row, terms, ancestry = null, known = null) {
  if (!terms.length) return 0;
  const fields = known ?? searchFields(row, ancestry ? ancestry(row.folder?._id) : null);
  let total = 0;
  for (const term of terms) {
    if (row.asset.tags?.some((t) => t.toLowerCase() === term)) total += 24;
    for (const [value, weight] of fields) {
      const hay = String(value || '').toLowerCase();
      if (!hay) continue;
      if (hay === term) total += weight * 3;
      else if (hay.startsWith(term)) total += weight * 2;
      else if (hay.includes(term)) total += weight;
    }
  }
  return total;
}

/** The year a song came out, or null for one with no release date. */
const releaseYearOf = (song) => {
  const year = song?.releaseDate ? new Date(song.releaseDate).getFullYear() : NaN;
  return Number.isNaN(year) ? null : String(year);
};

function tally(rows, get) {
  const counts = new Map();
  for (const row of rows) {
    for (const value of [].concat(get(row) ?? [])) {
      if (value == null || value === '') continue;
      counts.set(value, (counts.get(value) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || String(a.value).localeCompare(String(b.value)));
}

export function runSearch(query, { withFacets = true } = {}) {
  const parsed = parseQuery(query.q);
  const { terms } = parsed;
  // Several picked in one of the multi-value fields — tags, artists — means
  // files with any of them, or, with match=all, files with every one.
  const matchAll = query.match === 'all';
  const artists = artistTagIndex();
  /** A file's artists: its artist tags, and the artist of the release it is on. */
  const artistsOf = (row) => {
    const out = new Map();
    for (const tag of row.asset.tags ?? []) {
      const key = normalise(tag);
      if (artists.has(key)) out.set(key, artists.get(key));
    }
    if (row.artist?.name) {
      const key = normalise(row.artist.name);
      if (key && !out.has(key)) out.set(key, artists.get(key) ?? row.artist.name);
    }
    return [...out.values()];
  };
  const filters = {
    family: asArray(query.family),
    type: asArray(query.type),
    language: asArray(query.language),
    mood: asArray(query.mood),
    tags: asArray(query.tags),
    availability: asArray(query.availability),
    version: asArray(query.version),
    contentStage: asArray(query.contentStage),
    artistId: asArray(query.artistId),
    artistTag: asArray(query.artistTag),
    year: asArray(query.year),
    folderId: asArray(query.folderId),
    placement: asArray(query.placement),
    review: asArray(query.review),
  };

  // With no status asked for, a file in the Drive bin or gone from Drive is
  // not a result, as it is not in My Drive. Asking for TRASHED or MISSING finds
  // them, and the status facet still counts them so that can be asked.
  const hideGone = filters.availability.length === 0;

  let rows = allAssets();

  // Shoot date, from one day to another, both included. Either end may be
  // left open. A file with no shoot date is not in any range.
  const shot = shootRange(query);
  if (shot.from || shot.to) {
    rows = rows.filter(({ asset }) => {
      const day = asset.shootDate;
      if (!day || !validShootDate(day)) return false;
      return (!shot.from || day >= shot.from) && (!shot.to || day <= shot.to);
    });
  }

  // One artist's, song's or event's page (Artists, Songs, Events): only what
  // is about that name. A scope, not a filter: it is not counted or cleared.
  const about = typeof query.about === 'string' ? query.about.trim().slice(0, 200) : '';
  if (about) rows = rows.filter(aboutMatcher(about));

  if (terms.length) {
    const ancestry = ancestryIndex();
    const sectionOf = sectionResolver();
    rows = rows
      .map((row) => {
        const fields = searchFields(row, ancestry(row.folder?._id), sectionOf);
        // With "and", "or" or a quote, which files match is decided by the
        // groups; the words still decide the order.
        if (parsed.boolean && !groupsMatch(haystack(fields), parsed.groups)) return { row, s: 0 };
        return { row, s: score(row, terms, ancestry, fields) };
      })
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .map((x) => ({ ...x.row, _score: x.s }));
  }

  const matches = (row, key) => {
    if (key === 'availability' && hideGone) return fileListed(row.asset);
    const get = {
      family: () => row.asset.family,
      type: () => row.asset.type,
      language: () => languageOf(row),
      mood: () => row.song?.mood,
      tags: () => row.asset.tags,
      availability: () => row.asset.availability?.status ?? 'UNVERIFIED',
      version: () => row.asset.version,
      contentStage: () => row.asset.contentStage || NO_STAGE,
      artistId: () => row.artist?._id,
      artistTag: () => artistsOf(row),
      year: () => releaseYearOf(row.song),
      folderId: () => row.folder?._id ?? 'none',
      placement: () => [row.song ? 'song' : 'unfiled', row.folder ? 'foldered' : 'loose'],
      review: () => (fileNeedsReview(row.asset) ? 'pending' : 'done'),
    }[key];
    const value = [].concat(get() ?? []);
    if (key === 'artistTag') {
      const have = new Set(value.map(normalise));
      const want = filters.artistTag.map(normalise);
      return matchAll ? want.every((k) => have.has(k)) : want.some((k) => have.has(k));
    }
    if (key === 'tags' && matchAll) return filters.tags.every((f) => value.includes(f));
    return filters[key].some((f) => value.includes(f));
  };

  const facetKeys = Object.keys(filters);

  // Facets are counted "as if this one filter were off", which is eleven
  // filtered passes over the catalogue plus one for the results themselves.
  // At 18k assets that was ~2M predicate calls per search, on the one thread
  // that also has to answer everything else.
  //
  // Almost all of it is redundant. A pass that skips a filter nobody set is the
  // unfiltered pass, so it is computed once and shared; with no filters set at
  // all — the common case, a bare page load — there is nothing to filter and
  // `rows` is the answer to every one of them. Only a key somebody actually
  // filtered on earns its own pass.
  const active = facetKeys.filter((k) => filters[k].length > 0 || (k === 'availability' && hideGone));
  const applyAll = (skip) =>
    rows.filter((row) => active.every((k) => k === skip || matches(row, k)));

  const base = active.length === 0 ? rows : applyAll(null);
  const byKey = new Map();
  const narrowed = (skip) => {
    if (skip === null || !active.includes(skip)) return base;
    if (!byKey.has(skip)) byKey.set(skip, applyAll(skip));
    return byKey.get(skip);
  };

  const results = [...base];

  const usual = terms.length ? 'relevance' : 'newest';
  // Only ever a name on the list: what is sent here also picks the cursor's key.
  const sort = !query.sort ? usual
    : typeof query.sort === 'string' && Object.hasOwn(SORTERS, query.sort) ? query.sort : 'newest';
  results.sort(SORTERS[sort]);

  // What matched the words but is in the Drive bin or gone from Drive, and so
  // is not a result. The inventory says how many, so "missing" can mean the
  // files as well as the kinds of file.
  const gone = hideGone && terms.length ? rows.filter((row) => !fileListed(row.asset)).length : 0;

  const read = describeQuery(parsed);
  if (!withFacets) return { results, facets: {}, sort, gone, terms, parsed: read };

  const facets = {
    family: tally(narrowed('family'), (r) => r.asset.family),
    type: tally(narrowed('type'), (r) => r.asset.type),
    language: tally(narrowed('language'), languageOf),
    mood: tally(narrowed('mood'), (r) => r.song?.mood),
    folder: tally(narrowed('folderId'), (r) => r.folder?.name),
    tags: tally(narrowed('tags'), (r) => r.asset.tags),
    availability: tally(narrowed('availability'), (r) => r.asset.availability?.status ?? 'UNVERIFIED'),
    version: tally(narrowed('version'), (r) => r.asset.version),
    contentStage: tally(narrowed('contentStage'), (r) => r.asset.contentStage || NO_STAGE),
    artist: tally(narrowed('artistId'), (r) => r.artist?.name),
    // Artists as the files are tagged with them — the Artist field in Filters.
    artistTag: tally(narrowed('artistTag'), artistsOf),
    year: tally(narrowed('year'), (r) => releaseYearOf(r.song)),
    // Only the files still waiting are worth a chip; "done" is everything else.
    review: tally(narrowed('review'), (r) => (fileNeedsReview(r.asset) ? 'pending' : null)),
  };

  return { results, facets, sort, gone, terms, parsed: read, shot };
}

const updatedAt = (row) => Date.parse(row.asset.updatedAt || row.asset.createdAt);

const SORTERS = {
  relevance: (a, b) => (b._score ?? 0) - (a._score ?? 0) || Date.parse(b.asset.createdAt) - Date.parse(a.asset.createdAt),
  newest: (a, b) => Date.parse(b.asset.createdAt) - Date.parse(a.asset.createdAt),
  oldest: (a, b) => Date.parse(a.asset.createdAt) - Date.parse(b.asset.createdAt),
  updated: (a, b) => updatedAt(b) - updatedAt(a),
  updatedOldest: (a, b) => updatedAt(a) - updatedAt(b),
  name: (a, b) => a.asset.displayName.localeCompare(b.asset.displayName),
  nameDesc: (a, b) => b.asset.displayName.localeCompare(a.asset.displayName),
  largest: (a, b) => (b.asset.drive?.sizeBytes || 0) - (a.asset.drive?.sizeBytes || 0),
  smallest: (a, b) => (a.asset.drive?.sizeBytes || 0) - (b.asset.drive?.sizeBytes || 0),
};

// ── Cursor pagination ───────────────────────────────────────────────────────
// `page` is still honoured and still what the UI sends. A cursor is offered
// alongside it because offsets and a live catalogue disagree: adopt forty files
// from Drive while somebody is on page 3 and every later page shifts under
// them, silently repeating rows and skipping others.
//
// The cursor is a keyset — the sort value of the last row served, plus its
// assetId as the tie-break — which is the same shape a `find()` with a range
// filter would need. That is deliberate: when assets move into a collection of
// their own, this becomes a Mongo query and the wire format does not change.

const SORT_KEY = {
  relevance: (row) => row._score ?? 0,
  newest: (row) => Date.parse(row.asset.createdAt),
  oldest: (row) => Date.parse(row.asset.createdAt),
  updated: updatedAt,
  updatedOldest: updatedAt,
  name: (row) => row.asset.displayName,
  nameDesc: (row) => row.asset.displayName,
  largest: (row) => row.asset.drive?.sizeBytes || 0,
  smallest: (row) => row.asset.drive?.sizeBytes || 0,
};

const DESCENDING = new Set(['relevance', 'newest', 'updated', 'largest', 'nameDesc']);

const compareKeys = (a, b) => (typeof a === 'string' || typeof b === 'string'
  ? String(a ?? '').localeCompare(String(b ?? ''))
  : (Number(a) || 0) - (Number(b) || 0));

const sortsAfter = (sort, value, key) =>
  (DESCENDING.has(sort) ? compareKeys(value, key) < 0 : compareKeys(value, key) > 0);

const encodeCursor = (payload) =>
  Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');

function decodeCursor(raw) {
  const text = String(raw ?? '');
  if (!text || text.length > 512) return null;
  try {
    const parsed = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.s !== 'string' || typeof parsed.id !== 'string') return null;
    if (!Object.hasOwn(SORT_KEY, parsed.s)) return null;
    return { s: parsed.s, k: parsed.k ?? null, id: parsed.id };
  } catch {
    return null;
  }
}

/**
 * Where the next page starts.
 *
 * Normally that is one past the row the cursor names. When that row has been
 * deleted or renamed out of the result set since, it falls forward to the first
 * row that sorts strictly after the recorded key — so a mutation mid-scroll
 * costs at most the rows that genuinely left, and never repeats one.
 */
function resolveCursor(results, cursor) {
  const at = results.findIndex((row) => row.asset.assetId === cursor.id);
  if (at >= 0) return at + 1;
  const after = results.findIndex((row) => sortsAfter(cursor.s, SORT_KEY[cursor.s]?.(row), cursor.k));
  return after < 0 ? results.length : after;
}

const MAX_PAGE = 500;
const MAX_LIVE_VERIFY = 25;

/**
 * The sections a search is broken into, in the order somebody looking for a
 * song wants them: the recording first, then what was cut from it, then the
 * artwork, then the paperwork. Anything with a family outside this list falls
 * into a final "Other" section rather than disappearing.
 */
const SECTIONS = [
  { key: 'Audio', label: 'Songs & audio' },
  { key: 'Video', label: 'Videos' },
  { key: 'Image', label: 'Images & artwork' },
  { key: 'Document', label: 'Documents' },
];
const OTHER = { key: 'Other', label: 'Everything else' };

const SECTION_KEYS = new Set(SECTIONS.map((s) => s.key));

const PER_SECTION_MAX = 96;

searchRouter.get('/', async (req, res) => {
  const limit = Math.min(MAX_PAGE, Math.max(1, Number(req.query.limit) || 24));
  const q = String(req.query.q ?? '');
  if (q.length > 200) {
    return problem(res, 422, 'Unprocessable Entity', 'That search term is too long.');
  }
  if (req.query.cursor && !decodeCursor(req.query.cursor)) {
    return problem(res, 422, 'Unprocessable Entity', 'That cursor is not one this API issued.');
  }

  const cursor = decodeCursor(req.query.cursor);
  const { results, facets, sort, parsed } = runSearch(req.query);

  // A cursor is only meaningful under the ordering it was issued for. Changing
  // the sort restarts from the top rather than landing somewhere arbitrary.
  const usable = cursor && cursor.s === sort ? cursor : null;
  const from = usable
    ? resolveCursor(results, usable)
    : (Math.max(1, Math.min(10_000, Number(req.query.page) || 1)) - 1) * limit;

  const slice = results.slice(from, from + limit);
  const page = Math.floor(from / limit) + 1;
  const last = slice[slice.length - 1];

  if (req.query.verify === 'live') {
    await storage.verifyAssets(slice.slice(0, MAX_LIVE_VERIFY).map((row) => row.asset));
    persist();
  }

  res.json({
    data: slice.map(shape),
    facets,
    sort,
    page,
    limit,
    total: results.length,
    hasMore: from + slice.length < results.length,
    nextCursor: last && from + slice.length < results.length
      ? encodeCursor({ s: sort, k: SORT_KEY[sort]?.(last) ?? null, id: last.asset.assetId })
      : null,
    verifiedLive: req.query.verify === 'live',
    parsed,
  });
});

/**
 * The same search, cut into sections by family.
 *
 * One title usually has an audio master, a video, artwork and a lyric sheet all
 * sharing its name, and a flat relevance list interleaves them. This answers
 * "what audio is there for X, and what video" in one request: each section
 * carries its own total, so "see all 40 images" is a filter the client applies
 * rather than another guess at a page size.
 */
searchRouter.get('/grouped', (req, res) => {
  const q = String(req.query.q ?? '');
  if (q.length > 200) {
    return problem(res, 422, 'Unprocessable Entity', 'That search term is too long.');
  }
  const perSection = Math.min(PER_SECTION_MAX, Math.max(1, Number(req.query.perSection) || 12));

  const { results, facets, sort, parsed } = runSearch(req.query);

  const buckets = new Map();
  for (const row of results) {
    const key = SECTION_KEYS.has(row.asset.family) ? row.asset.family : OTHER.key;
    const bucket = buckets.get(key) ?? [];
    bucket.push(row);
    buckets.set(key, bucket);
  }

  const groups = [...SECTIONS, OTHER]
    .map(({ key, label }) => {
      const rows = buckets.get(key) ?? [];
      return {
        key,
        label,
        total: rows.length,
        hasMore: rows.length > perSection,
        // Only the four real families can be turned into a family filter; the
        // catch-all section is not a filter anybody can express.
        filterable: key !== OTHER.key,
        data: rows.slice(0, perSection).map(shape),
      };
    })
    .filter((g) => g.total > 0);

  res.json({ groups, facets, sort, total: results.length, perSection, q, parsed });
});

// ── What a search found, before the files ───────────────────────────────────
// Somebody searching a song or an event name wants the shape of it first:
// which folders it has, how much audio, video, artwork and paperwork, and which
// kinds of file it has none of yet. The files come after, a section per kind.

const FAMILY_LABEL = { Audio: 'Audio', Video: 'Video', Image: 'Images', Document: 'Documents' };
const INVENTORY_FOLDERS_MAX = 48;

/**
 * How well a folder's own name, tags and description match. Not its parents':
 * every folder inside a matching one would match too, and the list would be
 * the whole subtree. Those are listed when they hold matching files.
 */
function folderScore(folder, terms) {
  const fields = [
    [folder.name, 6],
    [(folder.tags ?? []).join(' '), 6],
    [folder.description, 1],
    // A folder's remarks — "final cut sent to the label", "shot by Ravi" — find it as a file's do.
    [folder.remarks, 3],
  ];
  let total = 0;
  for (const term of terms) {
    if ((folder.tags ?? []).some((t) => String(t).toLowerCase() === term)) total += 24;
    for (const [value, weight] of fields) {
      const hay = String(value || '').toLowerCase();
      if (!hay) continue;
      if (hay === term) total += weight * 3;
      else if (hay.startsWith(term)) total += weight * 2;
      else if (hay.includes(term)) total += weight;
    }
  }
  return total;
}

export function searchInventory(query) {
  const { results, gone, terms, parsed } = runSearch(query, { withFacets: false });
  const tree = folderPaths();

  // Kinds of file: the four families, always all four, so a family with
  // nothing in it is listed as missing rather than left out.
  const families = FAMILIES.map((key) => ({ key, label: FAMILY_LABEL[key] ?? key, count: 0, bytes: 0 }));
  const familyAt = new Map(families.map((f) => [f.key, f]));
  const other = { key: 'Other', label: 'Other', count: 0, bytes: 0 };

  // Kinds of file, finer: every asset type the library knows, with how many
  // of the results are of it. One with none is what is missing.
  const known = allTypes();
  const typeRows = new Map(known.map((t) => [t.type, {
    type: t.type, family: t.family, custom: Boolean(t.custom), count: 0,
  }]));

  // Folders the results are in, directly.
  const holding = new Map();

  for (const row of results) {
    const { asset } = row;
    const family = familyAt.get(asset.family) ?? other;
    family.count += 1;
    family.bytes += asset.drive?.sizeBytes ?? 0;

    const typeRow = typeRows.get(asset.type);
    if (typeRow) typeRow.count += 1;
    else if (asset.type) {
      typeRows.set(asset.type, { type: asset.type, family: asset.family ?? 'Document', custom: true, count: 1 });
    }

    const home = asset.folderId && tree.byId.has(asset.folderId) ? asset.folderId : null;
    if (home) holding.set(home, (holding.get(home) ?? 0) + 1);
  }

  // Folders: the ones whose own name or tags match come first, best match
  // first; then the ones that only hold matching files, fullest first.
  const candidates = new Map();
  // On a name's page, the folders tagged with it or named for it come first.
  const about = typeof query.about === 'string' ? query.about.trim().slice(0, 200) : '';
  if (about) {
    const isAbout = folderAboutMatcher(about);
    for (const folder of tree.byId.values()) {
      if (isAbout(folder)) candidates.set(folder._id, { folder, score: 1000, matchedBy: 'name' });
    }
  }
  if (terms.length) {
    for (const folder of tree.byId.values()) {
      const s = folderScore(folder, terms);
      if (s > 0 && (!about || candidates.has(folder._id))) {
        candidates.set(folder._id, { folder, score: s + (candidates.get(folder._id)?.score ?? 0), matchedBy: 'name' });
      }
    }
  }
  for (const [id, count] of holding) {
    if (!candidates.has(id)) candidates.set(id, { folder: tree.byId.get(id), score: 0, matchedBy: 'files' });
    candidates.get(id).matchedFiles = count;
  }

  const ranked = [...candidates.values()].sort((a, b) =>
    (a.matchedBy === b.matchedBy ? 0 : a.matchedBy === 'name' ? -1 : 1)
    || b.score - a.score
    || (b.matchedFiles ?? 0) - (a.matchedFiles ?? 0)
    || a.folder.name.localeCompare(b.folder.name));

  // Every file below each listed folder, for the "12 files" beside it. Only
  // walked for the folders actually returned.
  const shown = ranked.slice(0, INVENTORY_FOLDERS_MAX);
  const listedFiles = new Map();
  if (shown.length) {
    for (const { asset } of allAssets()) {
      if (!fileListed(asset) || !asset.folderId || !tree.byId.has(asset.folderId)) continue;
      listedFiles.set(asset.folderId, (listedFiles.get(asset.folderId) ?? 0) + 1);
    }
  }
  const deepCount = (folderId) => {
    let n = 0;
    for (const id of tree.subtree(folderId)) n += listedFiles.get(id) ?? 0;
    return n;
  };

  const familyOrder = new Map([...FAMILIES, 'Other'].map((f, i) => [f, i]));
  const types = [...typeRows.values()]
    .map((t, i) => ({ ...t, _i: i }))
    .sort((a, b) => (familyOrder.get(a.family) ?? 9) - (familyOrder.get(b.family) ?? 9) || a._i - b._i)
    .map(({ _i, ...t }) => ({ ...t, status: t.count > 0 ? 'available' : 'missing' }));

  return {
    q: String(query.q ?? '').trim(),
    parsed,
    total: results.length,
    gone,
    families: other.count ? [...families, other] : families,
    types: {
      available: types.filter((t) => t.count > 0).length,
      expected: types.length,
      rows: types,
    },
    folders: {
      total: ranked.length,
      data: shown.map(({ folder, matchedBy, matchedFiles = 0 }) => ({
        _id: folder._id,
        name: folder.name,
        path: tree.pathOf(folder._id).slice(0, -1).join(' > '),
        tags: folder.tags ?? [],
        matchedBy,
        matchedFiles,
        // Found by what somebody wrote in its remarks, so the card can say so.
        remarks: folder.remarks ?? '',
        remarksMatch: terms.length > 0 && terms.some((t) => String(folder.remarks ?? '').toLowerCase().includes(t)),
        fileCount: deepCount(folder._id),
        subfolderCount: tree.childrenOf(folder._id).length,
        driveWebViewLink: folder.driveWebViewLink ?? null,
      })),
    },
  };
}

searchRouter.get('/inventory', (req, res) => {
  const q = String(req.query.q ?? '');
  if (q.length > 200) {
    return problem(res, 422, 'Unprocessable Entity', 'That search term is too long.');
  }
  res.json(searchInventory(req.query));
});

searchRouter.get('/facets', (req, res) => {
  const { facets } = runSearch(req.query);
  res.json(facets);
});

/**
 * Names to finish a search with, as it is typed: tags, artists, songs and
 * events. After "and" they are the names on the files that match so far, with
 * how many have both; after "or", more of the same kind.
 */
searchRouter.get('/suggest', (req, res) => {
  const q = String(req.query.q ?? '');
  if (q.length > 200) return problem(res, 422, 'Unprocessable Entity', 'That search term is too long.');
  res.json(suggest(q, { search: (text) => runSearch({ q: text }, { withFacets: false }).results }));
});

/** The most files the share picker lists from one search. */
export const PICK_MAX = 2000;

/**
 * Every file a search finds, lean: enough to tick it for a share link and say
 * what it is. The results list pages and carries everything about a file;
 * picking from a search wants all of it at once and very little about each.
 */
searchRouter.get('/pick', (req, res) => {
  const q = String(req.query.q ?? '');
  if (q.length > 200) return problem(res, 422, 'Unprocessable Entity', 'That search term is too long.');
  const { results } = runSearch(req.query, { withFacets: false });
  res.json({
    total: results.length,
    truncated: results.length > PICK_MAX,
    data: results.slice(0, PICK_MAX).map(({ asset, song, folder }) => ({
      assetId: asset.assetId,
      displayName: asset.displayName,
      type: asset.type,
      family: asset.family,
      mimeType: asset.mimeType,
      sizeBytes: asset.drive?.sizeBytes ?? 0,
      folderId: folder?._id ?? null,
      folderName: folder?.name ?? null,
      songTitle: song?.title ?? null,
      availability: asset.availability?.status ?? 'UNVERIFIED',
    })),
  });
});

searchRouter.get('/quick', (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  if (!q) return res.json({ assets: [], tags: [], folders: [], songs: [], artists: [] });
  // "raju singh + sonu nigam" offers both artists, not a tag spelled that way.
  const parts = parseQuery(q);
  const wanted = parts.boolean ? parts.groups.flat().map((c) => c.text) : [q];
  const hit = (s) => wanted.some((w) => String(s || '').toLowerCase().includes(w));
  const { results } = runSearch({ q });

  const rows = allAssets();
  const tagCounts = new Map();
  for (const { asset } of rows) {
    for (const t of asset.tags ?? []) if (hit(t)) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
  }

  res.json({
    assets: results.slice(0, 6).map((r) => ({
      assetId: r.asset.assetId, displayName: r.asset.displayName, type: r.asset.type,
      family: r.asset.family,
      songTitle: r.song?.title ?? r.folder?.name ?? 'Unfiled',
      status: r.asset.availability?.status,
    })),
    tags: [...tagCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, count]) => ({ name, count })),
    folders: db.folders.filter((f) => !f.deletedAt && (hit(f.name) || f.tags?.some(hit))).slice(0, 4)
      .map((f) => ({
        _id: f._id, name: f.name, tags: f.tags,
        assetCount: rows.filter(({ asset }) => asset.folderId === f._id).length,
      })),
    songs: db.songs.filter((s) => !s.deletedAt && hit(s.title)).slice(0, 4)
      .map((s) => ({ _id: s._id, title: s.title, artistName: db.artists.find((a) => a._id === s.artistId)?.name, assetCount: s.assets.filter((a) => !a.deletedAt).length })),
    artists: db.artists.filter((a) => !a.deletedAt && hit(a.name)).slice(0, 4)
      .map((a) => ({ _id: a._id, name: a.name, genre: a.genre })),
  });
});


searchRouter.get('/drive', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ data: [], total: 0, query: null });
  if (q.length > 200) return problem(res, 422, 'Unprocessable Entity', 'That search term is too long.');

  const escaped = escapeQuery(q);
  const clauses = [
    `name contains '${escaped}'`,
    `fullText contains '${escaped}'`,
  ];
  for (const key of ['tags', 'artist', 'song', 'assetType']) {
    clauses.push(`appProperties has { key='${key}' and value='${escaped}' }`);
  }

  try {
    const out = await listFiles({
      q: `(${clauses.join(' or ')}) and trashed = false`,
      pageSize: 50,
      orderBy: 'modifiedTime desc',
    });
    const known = new Set();
    for (const { asset } of allAssets()) if (asset.drive?.fileId) known.add(asset.drive.fileId);

    const libraryFolders = new Set([
      ...Object.values(ROOTS).filter(Boolean),
      ...db.folders.filter((f) => !f.deletedAt && f.driveFolderId).map((f) => f.driveFolderId),
    ]);

    res.json({
      query: q,
      total: (out.files || []).length,
      data: (out.files || []).map((f) => ({
        fileId: f.id,
        name: f.name,
        mimeType: f.mimeType,
        isFolder: f.mimeType === FOLDER_MIME,
        sizeBytes: f.size == null ? null : Number(f.size),
        modifiedAt: f.modifiedTime,
        webViewLink: f.webViewLink,
        appProperties: f.appProperties || {},
        catalogued: known.has(f.id),
        inLibraryFolder: (f.parents || []).some((id) => libraryFolders.has(id)) || libraryFolders.has(f.id),
      })),
      note: 'Searched the whole connected Drive, not just the library. Results outside the library folder are shown so a file that was put in the wrong place can be found; anything marked uncatalogued is invisible to normal search until it is adopted from Storage health.',
    });
  } catch (err) {
    return problem(res, 502, 'Bad Gateway', `Google Drive would not run the search: ${err.message}`);
  }
});

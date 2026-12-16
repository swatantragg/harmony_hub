import { db } from '../db.js';
import {
  CONTENT_STAGES, carriesLanguage, tagKey, validShootDate,
} from '../catalogue.js';
import { LIMITS, str } from '../util/validate.js';
import { allTypes, resolveFamily } from './vocabulary.js';
import { familyFromMime, typeForFamily } from './file-kind.js';

// ── What a folder hands to its files ────────────────────────────────────────
// A folder has the details a file has: content type, content stage, shoot
// date, language, song, and its tags. They are the starting point for every
// file in it — the ones there when the folder is edited, the ones moved in, and
// the ones that arrive in it in Google Drive — and any of them can be changed
// on one file afterwards.
//
// `asset.fromFolder` remembers the value each field was handed. While the file
// still has that value it follows its folder; once somebody changes it on the
// file it is the file's own, and editing the folder leaves it alone unless it
// is told to replace those too.

export const DETAIL_FIELDS = ['type', 'contentStage', 'shootDate', 'language', 'songId'];

/** The rules a request's folder details are read by — see `fields` in util/validate.js. */
export const detailRules = {
  type: (v) => str(v, { max: 80, field: 'type' }),
  contentStage: (v) => str(v, { max: 60, field: 'contentStage' }),
  shootDate: (v) => str(v, { max: 10, field: 'shootDate' }),
  language: (v) => str(v, { max: 60, field: 'language' }),
  songId: (v) => str(v, { max: 80, field: 'songId' }),
};

/** What is wrong with them, or null. Blank is always fine: the folder sets nothing there. */
export function detailsProblem(value) {
  if (value.type && !allTypes().some((t) => t.type === value.type)) return 'That is not a content type in this library.';
  if (value.contentStage && !CONTENT_STAGES.includes(value.contentStage)) {
    return `contentStage must be one of: ${CONTENT_STAGES.join(', ')}.`;
  }
  if (value.shootDate && !validShootDate(value.shootDate)) return 'The shoot date must be a real day, written YYYY-MM-DD.';
  if (value.songId && !db.songs.some((s) => s._id === value.songId && !s.deletedAt)) return 'No song with that id.';
  return null;
}

/** A file's real family: what its bytes are, or its type's when the MIME type does not say. */
const kindOf = (asset) => {
  const mime = String(asset.mimeType ?? asset.drive?.mimeType ?? '');
  return /^(audio|video|image)\//.test(mime) ? familyFromMime(mime) : asset.family ?? 'Document';
};

/**
 * The folders, types and songs one pass works from, read once. `edited` stands
 * in for a folder that is not saved yet, to see what saving it would do.
 */
export function detailScope({ edited = null } = {}) {
  const folders = new Map();
  for (const f of db.folders) if (!f.deletedAt && !folders.has(f._id)) folders.set(f._id, f);
  if (edited) folders.set(edited._id, edited);
  const types = allTypes();
  const chains = new Map();

  /** The folders that have a say over what is directly in this one, nearest first. */
  const givers = (folderId) => {
    const known = chains.get(folderId);
    if (known) return known;
    const out = [];
    const seen = new Set();
    let cursor = folderId;
    while (cursor && folders.has(cursor) && !seen.has(cursor)) {
      seen.add(cursor);
      const folder = folders.get(cursor);
      // One further up counts only when its details were sent to its subfolders too.
      if (cursor === folderId || folder.detailsReach === 'tree') out.push(folder);
      cursor = folder.parentId;
    }
    chains.set(folderId, out);
    return out;
  };

  const fits = (type, asset) => types.some((t) => t.type === type) && resolveFamily(type) === kindOf(asset);

  return {
    folders,
    givers,
    /** { value, from } for one field of one file, from the nearest folder that has it. */
    wanted(folderId, field, asset) {
      for (const folder of givers(folderId)) {
        const value = folder[field];
        if (!value) continue;
        // A picture does not become a video because its folder is for videos.
        if (field === 'type' && asset && !fits(value, asset)) continue;
        return { value, from: folder._id };
      }
      return { value: null, from: null };
    },
    /** Every tag those folders carry, nearest folder first, each once. */
    tags(folderId, from = () => true) {
      const out = [];
      for (const folder of givers(folderId)) {
        if (!from(folder._id)) continue;
        for (const t of folder.tags ?? []) if (!out.some((x) => tagKey(x) === tagKey(t))) out.push(t);
      }
      return out;
    },
    /** The type the sync gives such a file, which nobody has chosen. */
    guess: (asset) => typeForFamily(familyFromMime(asset.mimeType ?? asset.drive?.mimeType), types),
  };
}

const valueOf = (row, field) => (field === 'songId' ? row.song?._id : row.asset[field]) || null;

/**
 * What one file would get, without giving it: { set, clear, kept }.
 *
 * `take` replaces what the file has of its own — a file moved into a folder
 * takes that folder's details — except its song, which is never taken off it.
 * Otherwise what it has of its own is kept. `from` says which folders' values
 * count, and `was` what the folder handed out before this edit, so a detail
 * taken off the folder comes off the files that only had it from there.
 */
export function planDetails(row, scope, {
  take = false, fields = DETAIL_FIELDS, from = () => true, was = null,
} = {}) {
  const { asset } = row;
  const set = {};
  const clear = [];
  const kept = [];
  for (const field of fields) {
    const value = valueOf(row, field);
    const handed = asset.fromFolder?.[field] ?? null;
    const follows = handed != null && handed === value;
    const next = scope.wanted(asset.folderId, field, asset);

    if (!from(next.from)) {
      if (!was || !follows || handed !== was[field]) continue;
      if (next.value == null) { clear.push(field); continue; }
    }
    if (next.value == null || next.value === value) continue;
    if (field === 'language' && !carriesLanguage(resolveFamily(set.type ?? asset.type))) continue;

    const guessed = field === 'type' && handed == null && value === scope.guess(asset);
    if (value && !follows && !guessed && (!take || field === 'songId')) { kept.push(field); continue; }
    set[field] = next.value;
  }
  return { set, clear, kept };
}

/** Puts a file on a song, or on none, the way Edit details does. */
function fileUnder(row, song, now) {
  const list = row.song ? row.song.assets : db.unfiled;
  const at = list.indexOf(row.asset);
  if (at >= 0) list.splice(at, 1);
  const target = song ? song.assets : db.unfiled;
  target.push(row.asset);
  row.list = target;
  row.song = song ?? null;
  row.artist = song ? db.artists.find((a) => a._id === song.artistId) ?? null : null;
  if (song) song.updatedAt = now;
}

function carryOut(row, { set, clear }, scope, now) {
  const { asset } = row;
  const before = {};
  for (const [field, value] of [...Object.entries(set), ...clear.map((f) => [f, null])]) {
    before[field] = valueOf(row, field);
    if (field === 'songId') {
      const song = value ? db.songs.find((s) => s._id === value && !s.deletedAt) : null;
      if (value && !song) { delete before[field]; continue; }
      fileUnder(row, song, now);
    } else if (field === 'type') {
      asset.type = value ?? scope.guess(asset);
      asset.family = resolveFamily(asset.type);
      if (!carriesLanguage(asset.family) && asset.language) asset.language = '';
    } else {
      asset[field] = value ?? (field === 'language' ? '' : null);
    }
    const handed = { ...asset.fromFolder };
    if (value) handed[field] = value; else delete handed[field];
    asset.fromFolder = handed;
  }
  if (Object.keys(before).length) asset.updatedAt = now;
  return before;
}

/** How many files' overwritten values one activity entry keeps. */
const REPLACED_KEPT = 200;

/**
 * Gives files the details of the folders they are in, by `planDetails`' rules.
 * `tags` adds those folders' tags to what each file has. The rows are
 * { asset, song } as everywhere, and the folder is the one `asset.folderId`
 * names by now.
 *
 * → { touched, detailed, kept, replaced }: the rows that changed at all, how
 * many got a detail, how many kept one of their own, and what was replaced.
 */
export function giveDetails(rows, {
  scope = detailScope(), tags = false, now = new Date().toISOString(), ...how
} = {}) {
  const touched = [];
  const replaced = {};
  let detailed = 0;
  let kept = 0;
  for (const row of rows) {
    const { asset } = row;
    if (!asset.folderId) continue;
    const plan = planDetails(row, scope, how);
    const before = carryOut(row, plan, scope, now);
    if (plan.kept.length) kept += 1;
    let changed = Object.keys(before).length > 0;
    if (changed) {
      detailed += 1;
      const lost = Object.fromEntries(Object.entries(before).filter(([, v]) => v != null));
      if (Object.keys(lost).length && Object.keys(replaced).length < REPLACED_KEPT) replaced[asset.assetId] = lost;
    }
    if (tags) {
      const has = Array.isArray(asset.tags) ? asset.tags : [];
      const extra = scope.tags(asset.folderId, how.from).filter((t) => !has.some((x) => tagKey(x) === tagKey(t)));
      const next = [...has, ...extra].slice(0, Math.max(has.length, LIMITS.tags));
      if (next.length > has.length) {
        asset.tags = next;
        asset.updatedAt = now;
        changed = true;
      }
    }
    if (changed) touched.push(row);
  }
  return { touched, detailed, kept, replaced };
}

/**
 * Notes which of a file's details are its folder's, changing none: for a file
 * whose details were chosen on the same screen that moved it, where the folder's
 * were already filled in to start from.
 */
export function noteFolderDetails(row, scope = detailScope()) {
  const handed = { ...row.asset.fromFolder };
  for (const field of DETAIL_FIELDS) {
    const { value } = scope.wanted(row.asset.folderId, field, row.asset);
    if (value && value === valueOf(row, field)) handed[field] = value;
  }
  row.asset.fromFolder = handed;
}

/** Every file in a folder and the folders below it, as { asset, song }. */
export function rowsUnder(folderId, folders) {
  const ids = new Set([folderId]);
  // A child can come before its parent in the list, so go round until nothing is added.
  for (let size = 0; size !== ids.size;) {
    size = ids.size;
    for (const f of folders.values()) if (f.parentId && ids.has(f.parentId)) ids.add(f._id);
  }
  const rows = [];
  for (const song of db.songs) {
    if (song.deletedAt) continue;
    for (const asset of song.assets ?? []) if (!asset.deletedAt && ids.has(asset.folderId)) rows.push({ asset, song });
  }
  for (const asset of db.unfiled) if (!asset.deletedAt && ids.has(asset.folderId)) rows.push({ asset, song: null });
  return { ids, rows };
}

/**
 * A folder moved into another one: its files get what the folders above it now
 * send down to their subfolders. What the moved folder and the folders inside
 * it set themselves still comes first.
 */
export function giveToMovedFolder(folder, { now } = {}) {
  const scope = detailScope();
  const above = scope.givers(folder._id).some((f) => f._id !== folder._id);
  if (!above) return { touched: [], detailed: 0, kept: 0, replaced: {} };
  const { ids, rows } = rowsUnder(folder._id, scope.folders);
  return giveDetails(rows, { scope, take: true, tags: true, now, from: (id) => Boolean(id) && !ids.has(id) });
}

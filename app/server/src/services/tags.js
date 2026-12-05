import { db, allAssets, live } from '../db.js';
import { CONTROLLED_TAGS, TAG_SECTIONS } from '../catalogue.js';
import { normalise } from './vocabulary.js';
import {
  CUSTOM, addedSections, allSections, isBuiltIn, sectionResolver,
} from './tag-sections.js';
import { uuid } from '../util/crypto.js';
import * as storage from './storage.js';
import { HEAD_CONCURRENCY } from '../config.js';

// ── Why this exists ─────────────────────────────────────────────────────────
// A tag is a string repeated across every file that carries it. There is no
// join, so renaming one meant editing every file by hand and deleting one was
// not possible at all — the name simply stayed on the files forever, turning up
// in facets and search long after it stopped meaning anything.
//
// This module owns the two operations that have to touch every carrier at once:
// rename and remove. Both run over the whole catalogue, folders included, and
// both are written to be safe to run twice.
//
// Matching is case-insensitive and punctuation-insensitive, using the same
// `normalise` that decides two tags are the same everywhere else in the app.
// That means renaming "Demo" also rewrites "demo" and "DEMO" — which is the
// point. Those three are one tag that search already treats as three, and
// unifying them is usually the reason somebody opened this screen.

/** Every section, built in or added, with Custom last. */
export const SECTIONS = () => allSections();

/** Every tag array in the library: the assets', and the folders'. */
function carriers({ includeDeleted = true } = {}) {
  const out = [];
  for (const row of allAssets({ includeDeleted })) {
    if (Array.isArray(row.asset.tags)) out.push({ kind: 'asset', row, holder: row.asset });
  }
  for (const folder of db.folders) {
    if (Array.isArray(folder.tags)) out.push({ kind: 'folder', row: null, holder: folder });
  }
  return out;
}

const groupOf = (name) => sectionResolver()(name);

/**
 * Every tag that exists anywhere, with how many files actually carry it.
 *
 * The count is recomputed from the files rather than read from `usageCount`,
 * which is incremented on upload and has no way of noticing an edit that took a
 * tag off a file. A number on this screen that disagrees with what clicking it
 * shows is worse than no number.
 */
export function inventory() {
  const byKey = new Map();
  const resolve = sectionResolver();

  const touch = (name) => {
    const key = normalise(name);
    if (!key) return null;
    if (!byKey.has(key)) {
      byKey.set(key, {
        key,
        name,
        group: resolve(name),
        variants: new Set([name]),
        fileCount: 0,
        folderCount: 0,
      });
    }
    const entry = byKey.get(key);
    entry.variants.add(name);
    return entry;
  };

  // The controlled lists first, so a name nobody has used yet still appears —
  // with a zero beside it, which is itself worth knowing.
  for (const section of TAG_SECTIONS) {
    for (const name of CONTROLLED_TAGS[section]) touch(name);
  }
  for (const tag of db.tags) touch(tag.name);

  for (const { asset } of allAssets()) {
    for (const name of asset.tags ?? []) {
      const entry = touch(name);
      if (entry) entry.fileCount += 1;
    }
  }
  for (const folder of live(db.folders)) {
    for (const name of folder.tags ?? []) {
      const entry = touch(name);
      if (entry) entry.folderCount += 1;
    }
  }

  return [...byKey.values()].map((entry) => {
    const registered = db.tags.find((t) => normalise(t.name) === entry.key) ?? null;
    return {
      _id: registered?._id ?? null,
      key: entry.key,
      name: registered?.name ?? entry.name,
      group: entry.group,
      controlled: isBuiltIn(entry.name),
      // More than one spelling in circulation. Renaming collapses them.
      variants: [...entry.variants].sort(),
      fileCount: entry.fileCount,
      folderCount: entry.folderCount,
    };
  });
}

export function sections() {
  const all = inventory();
  const added = new Set(addedSections());
  // Every section — built in, added, or a group only the database names — so
  // no tag drops out of the counts.
  return SECTIONS()
    .map((group) => ({
      group,
      // Added by somebody here, so it can be deleted again. The built-in
      // sections and Custom cannot.
      added: added.has(group),
      tags: all
        .filter((t) => t.group === group)
        .sort((a, b) => b.fileCount - a.fileCount || a.name.localeCompare(b.name)),
    }))
    // An added section shows while it is still empty, so tags can be moved in.
    .filter((s) => s.tags.length > 0 || s.added);
}

/** The built-in section a name is listed in, ignoring any move. */
const builtInSectionOf = (name) => {
  const key = normalise(name);
  return TAG_SECTIONS.find((s) => CONTROLLED_TAGS[s].some((n) => normalise(n) === key)) ?? null;
};

/**
 * File a tag under another section, for everybody. The files carrying it are
 * not touched — a tag's section is about the tag, not about them. A built-in
 * name is pinned to its new section, so the built-in list no longer claims it.
 */
export function move(name, section) {
  const key = normalise(name);
  if (!key) return null;
  const from = groupOf(name);
  const at = new Date().toISOString();
  const rows = db.tags.filter((t) => normalise(t.name) === key);
  if (rows.length === 0) {
    db.tags.push({
      _id: uuid(),
      name: String(name).trim(),
      group: section,
      type: section === CUSTOM ? 'custom' : 'controlled',
      usageCount: 0,
      createdAt: at,
      sectionMovedAt: at,
    });
  } else {
    for (const row of rows) {
      row.group = section;
      row.type = section === CUSTOM ? 'custom' : 'controlled';
      row.sectionMovedAt = at;
    }
  }
  return { name: rows[0]?.name ?? String(name).trim(), from, to: section };
}

/**
 * Delete a section somebody added. Its tags are not deleted: a built-in name
 * goes back to its own list, anything else to Custom. Returns how many moved.
 */
export function deleteSection(section) {
  const row = (db.tagSections ?? []).find((s) => !s.deletedAt && s.name === section);
  if (!row) return null;
  let moved = 0;
  for (const tag of db.tags) {
    if (tag.group !== section) continue;
    const home = builtInSectionOf(tag.name);
    tag.group = home ?? CUSTOM;
    tag.type = home ? 'controlled' : 'custom';
    delete tag.sectionMovedAt;
    moved += 1;
  }
  db.tagSections.splice(db.tagSections.indexOf(row), 1);
  return { section, moved };
}

export const findByKey = (key) => inventory().find((t) => t.key === normalise(key)) ?? null;

/**
 * On at least one file or folder. The one test of "in use", wherever tags are
 * counted — the Manage tags header, its filter and the tag list download — so
 * the three can never disagree about the same tag.
 */
export const inUse = (tag) => tag.fileCount > 0 || tag.folderCount > 0;

/** How many tags there are, and how many of them are on something. */
export function totals(tags) {
  const used = tags.filter(inUse).length;
  return { tags: tags.length, inUse: used, unused: tags.length - used };
}

// ── The tag list download ───────────────────────────────────────────────────
// One row per tag rather than one per file: its category, whether it is in use,
// and how many files and folders carry it.

export const TAG_STATUSES = ['all', 'used', 'unused'];
export const TAG_LIST_ORDERS = ['usage', 'name', 'group'];

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const groupKey = (group) => String(group ?? '').trim().toLowerCase();

/**
 * The tags the list download holds. `status` keeps only the tags in use, or
 * only the ones on nothing; `groups` keeps only those categories (none given
 * is all of them). `summary` is per category over every status, so the sheet
 * says what share of a category is used even when only the unused are listed.
 */
export function tagList({ status = 'all', groups = [], order = 'usage' } = {}) {
  const wanted = new Set(groups.map(groupKey).filter(Boolean));
  const listed = sections().filter((s) => !wanted.size || wanted.has(groupKey(s.group)));
  const position = new Map(listed.map((s, i) => [s.group, i]));

  const rows = listed
    .flatMap((s) => s.tags)
    .filter((t) => status === 'all' || (status === 'used') === inUse(t));

  const byUsage = (a, b) => b.fileCount - a.fileCount || b.folderCount - a.folderCount;
  const byName = (a, b) => collator.compare(a.name, b.name);
  rows.sort(
    order === 'name' ? (a, b) => byName(a, b) || byUsage(a, b)
      : order === 'group' ? (a, b) => position.get(a.group) - position.get(b.group) || byUsage(a, b) || byName(a, b)
        : (a, b) => byUsage(a, b) || byName(a, b),
  );

  return {
    rows,
    summary: listed.map((s) => ({ group: s.group, ...totals(s.tags) })),
    totals: totals(listed.flatMap((s) => s.tags)),
  };
}

/**
 * Replace one tag with another everywhere it appears.
 *
 * `to` may be a name already in use, in which case this is a merge: a file
 * carrying both ends up with one. Order is preserved, so a rename does not
 * quietly reshuffle every file's tag list.
 */
export function rename(from, to) {
  const fromKey = normalise(from);
  const toKey = normalise(to);
  const name = String(to).trim();
  if (!fromKey || !toKey) return null;

  let files = 0;
  let folders = 0;
  let merged = 0;
  const touched = [];

  for (const { kind, row, holder } of carriers()) {
    const tags = holder.tags;
    if (!tags.some((t) => normalise(t) === fromKey)) continue;

    const out = [];
    const seen = new Set();
    let mergedHere = false;
    for (const tag of tags) {
      const key = normalise(tag);
      const next = key === fromKey ? name : tag;
      const nextKey = normalise(next);
      if (seen.has(nextKey)) { mergedHere = true; continue; }
      seen.add(nextKey);
      out.push(next);
    }

    holder.tags = out;
    if (mergedHere) merged += 1;
    if (kind === 'folder') folders += 1;
    else { files += 1; if (row && !row.asset.deletedAt) touched.push(row); }
  }

  // Fold the vocabulary rows together too, keeping the busier of the two so a
  // merge does not reset a usage count that took a year to accumulate.
  const rows = db.tags.filter((t) => [fromKey, toKey].includes(normalise(t.name)));
  const keep = rows.sort((a, b) => (b.usageCount ?? 0) - (a.usageCount ?? 0))[0];
  if (keep) {
    keep.name = name;
    if (normalise(keep.group) === '' || !keep.group) keep.group = groupOf(name);
    for (const other of rows) {
      if (other === keep) continue;
      keep.usageCount = (keep.usageCount ?? 0) + (other.usageCount ?? 0);
      db.tags.splice(db.tags.indexOf(other), 1);
    }
  }

  return { from, to: name, files, folders, merged, touched };
}

/** Take a tag off everything that carries it. The files themselves are untouched. */
export function remove(target) {
  const key = normalise(target);
  if (!key) return null;

  let files = 0;
  let folders = 0;
  const touched = [];

  for (const { kind, row, holder } of carriers()) {
    if (!holder.tags.some((t) => normalise(t) === key)) continue;
    holder.tags = holder.tags.filter((t) => normalise(t) !== key);
    if (kind === 'folder') folders += 1;
    else { files += 1; if (row && !row.asset.deletedAt) touched.push(row); }
  }

  for (let i = db.tags.length - 1; i >= 0; i -= 1) {
    if (normalise(db.tags[i].name) === key) db.tags.splice(i, 1);
  }

  return { name: String(target), files, folders, touched };
}

/**
 * Push the new tag list out to Drive's appProperties, in the background.
 *
 * Deliberately not awaited by the request. The catalogue is the thing being
 * edited and it is already correct by the time this starts; Drive carries a
 * copy of the tags for people browsing at drive.google.com, and it catching up
 * a few seconds later costs nothing. Bounded, because a rename can touch
 * thousands of files and Drive will start returning 429 long before that.
 */
export function syncToDrive(touched) {
  if (!touched?.length || !storage.driveReady()) return;
  void storage.mapLimit(touched, HEAD_CONCURRENCY, (row) =>
    storage.syncMetadata(row.asset, {
      song: row.song,
      artist: row.artist,
      folder: row.folder,
      renameFile: false,
    }).catch(() => null));
}

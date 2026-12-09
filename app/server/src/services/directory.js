// Artists, Songs and Events as directories of names, each name a page of
// everything about it.
//
// The names are the tags in that section — the Artist, Song and Event lists
// from the sheets, plus every tag anybody filed there since — and, for artists
// and songs, the releases in the catalogue. A tag added to the Artist section
// is an artist here the moment it is added.
//
// What is "about" a name: a file tagged with it; a file in a folder tagged with
// it, at any depth (an event is usually a folder with folders inside); a file
// on that release; and a file whose own name, or whose folders' names, have the
// name in them as whole words ("Aaron <> Akash" is about Akash). The folders
// are the ones tagged with it or named for it.

import { db, allAssets, live } from '../db.js';
import { folderPaths } from './folder-paths.js';
import { fileListed } from './listing.js';
import { normalise } from './vocabulary.js';
import { sectionNames } from './tag-sections.js';

export const DIRECTORY_KINDS = {
  artists: { section: 'Artist', one: 'artist' },
  songs: { section: 'Song', one: 'song' },
  events: { section: 'Event', one: 'event' },
};

/** Lowercase words, accents and punctuation gone: "Aaron <> Akash" → "aaron akash". */
export const words = (s) => String(s ?? '')
  .toLowerCase()
  .normalize('NFKD')
  .replace(/[̀-ͯ]/g, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim();

// A name shorter than this is matched by tag only: "Om" in a file name is
// more often a word than the artist.
const MIN_PHRASE = 3;
// The longest name, in words, looked for inside file and folder names.
const MAX_WORDS = 8;

/** Every run of up to MAX_WORDS consecutive words in a text. */
export function phrasesIn(text, into = new Set()) {
  const list = words(text).split(' ').filter(Boolean);
  for (let i = 0; i < list.length; i += 1) {
    let run = '';
    for (let j = i; j < Math.min(list.length, i + MAX_WORDS); j += 1) {
      run = run ? `${run} ${list[j]}` : list[j];
      into.add(run);
    }
  }
  return into;
}

/**
 * A name's key: normalise() for names in Latin letters, the way tags are
 * compared everywhere else; the words themselves for a name in another script,
 * which normalise() would empty.
 */
export const keyOf = (s) => normalise(s) || words(s);

/** The names in a directory, keyed by keyOf(): key → name as written. */
export function directoryNames(kind) {
  const spec = DIRECTORY_KINDS[kind];
  const out = new Map();
  const add = (name, from) => {
    const key = keyOf(name);
    if (!key) return;
    const entry = out.get(key);
    if (entry) entry.from.add(from);
    else out.set(key, { key, name: String(name).trim(), from: new Set([from]) });
  };
  for (const name of sectionNames(spec.section)) add(name, 'tag');
  if (kind === 'artists') for (const a of live(db.artists)) add(a.name, 'release');
  if (kind === 'songs') for (const s of live(db.songs)) add(s.title, 'release');
  return out;
}

/** The release record behind a name, when the catalogue has one. */
export function releaseFor(kind, name) {
  const key = keyOf(name);
  if (kind === 'artists') return live(db.artists).find((a) => keyOf(a.name) === key) ?? null;
  if (kind === 'songs') return live(db.songs).find((s) => keyOf(s.title) === key) ?? null;
  return null;
}

/**
 * Per folder, once: the tags on it and every folder above it, and the words
 * of their names.
 */
export function folderIndex() {
  const tree = folderPaths();
  const cache = new Map();
  const of = (folderId) => {
    if (!folderId || !tree.byId.has(folderId)) return null;
    if (cache.has(folderId)) return cache.get(folderId);
    const chain = tree.chainOf(folderId);
    const tagKeys = new Set(chain.flatMap((f) => (f.tags ?? []).map(keyOf)));
    const text = ` ${chain.map((f) => words(f.name)).join(' | ')} `;
    const entry = { tagKeys, text, names: chain.map((f) => f.name) };
    cache.set(folderId, entry);
    return entry;
  };
  return { tree, of };
}

/**
 * A test for one name: is this file about it? Rows as allAssets() gives them.
 */
export const wordsWorthMatching = (phrase) => phrase.replace(/\s/g, '').length >= MIN_PHRASE
  && phrase.split(' ').length <= MAX_WORDS;

export function aboutMatcher(name, index = folderIndex()) {
  const key = keyOf(name);
  const phrase = words(name);
  const byWords = wordsWorthMatching(phrase);
  const padded = ` ${phrase} `;
  return (row) => {
    if (!key) return false;
    const { asset } = row;
    if ((asset.tags ?? []).some((t) => keyOf(t) === key)) return true;
    if (row.artist?.name && keyOf(row.artist.name) === key) return true;
    if (row.song?.title && keyOf(row.song.title) === key) return true;
    const home = index.of(asset.folderId ?? row.folder?._id);
    if (home?.tagKeys.has(key)) return true;
    if (!byWords) return false;
    if (` ${words(asset.displayName)} `.includes(padded)) return true;
    return Boolean(home && home.text.includes(padded));
  };
}

/** A test for one name: is this folder about it — tagged with it, or named for it? */
export function folderAboutMatcher(name) {
  const key = keyOf(name);
  const phrase = words(name);
  const byWords = wordsWorthMatching(phrase);
  const padded = ` ${phrase} `;
  return (folder) => {
    if (!key) return false;
    if ((folder.tags ?? []).some((t) => keyOf(t) === key)) return true;
    return byWords && ` ${words(folder.name)} `.includes(padded);
  };
}

/**
 * Every name in a directory, with how many files and folders are about it.
 * One pass over the files: each one's tags, folder tags, release and the word
 * runs in its names are looked up against the names, not the other way round.
 */
export function directory(kind) {
  const names = directoryNames(kind);
  // Word runs → the names they spell, for names long enough to look for.
  const byPhrase = new Map();
  for (const entry of names.values()) {
    const phrase = words(entry.name);
    if (!wordsWorthMatching(phrase)) continue;
    const list = byPhrase.get(phrase);
    if (list) list.push(entry.key);
    else byPhrase.set(phrase, [entry.key]);
  }

  const stats = new Map([...names.keys()].map((k) => [k, { files: 0, bytes: 0, byFamily: {}, folders: 0 }]));
  const index = folderIndex();

  for (const row of allAssets()) {
    const { asset } = row;
    if (!fileListed(asset)) continue;
    const hits = new Set();
    for (const t of asset.tags ?? []) {
      const k = keyOf(t);
      if (stats.has(k)) hits.add(k);
    }
    for (const n of [row.artist?.name, row.song?.title]) {
      const k = keyOf(n);
      if (k && stats.has(k)) hits.add(k);
    }
    const home = index.of(asset.folderId ?? row.folder?._id);
    if (home) for (const k of home.tagKeys) if (stats.has(k)) hits.add(k);
    if (byPhrase.size) {
      const runs = phrasesIn(asset.displayName);
      if (home) for (const n of home.names) phrasesIn(n, runs);
      for (const run of runs) for (const k of byPhrase.get(run) ?? []) hits.add(k);
    }
    for (const k of hits) {
      const s = stats.get(k);
      s.files += 1;
      s.bytes += asset.drive?.sizeBytes ?? 0;
      s.byFamily[asset.family] = (s.byFamily[asset.family] ?? 0) + 1;
    }
  }

  for (const folder of index.tree.byId.values()) {
    const hits = new Set();
    for (const t of folder.tags ?? []) {
      const k = keyOf(t);
      if (stats.has(k)) hits.add(k);
    }
    for (const run of phrasesIn(folder.name)) for (const k of byPhrase.get(run) ?? []) hits.add(k);
    for (const k of hits) stats.get(k).folders += 1;
  }

  // The release behind a name, so a picker can link a file to it by id.
  const releaseIds = new Map();
  if (kind === 'artists') for (const a of live(db.artists)) if (!releaseIds.has(keyOf(a.name))) releaseIds.set(keyOf(a.name), a._id);
  if (kind === 'songs') for (const so of live(db.songs)) if (!releaseIds.has(keyOf(so.title))) releaseIds.set(keyOf(so.title), so._id);

  return [...names.values()].map((entry) => {
    const s = stats.get(entry.key);
    return {
      key: entry.key,
      name: entry.name,
      tagged: entry.from.has('tag'),
      release: entry.from.has('release'),
      releaseId: releaseIds.get(entry.key) ?? null,
      fileCount: s.files,
      folderCount: s.folders,
      totalBytes: s.bytes,
      byFamily: s.byFamily,
    };
  });
}

/** One name's page header: the counts, and its release when there is one. */
export function directoryEntry(kind, name) {
  const key = keyOf(name);
  if (!key) return null;
  const row = directory(kind).find((e) => e.key === key);
  const release = releaseFor(kind, name);
  if (!row && !release) return null;
  return {
    ...(row ?? {
      key, name: String(name).trim(), tagged: false, release: true, fileCount: 0, folderCount: 0, totalBytes: 0, byFamily: {},
    }),
    releaseId: release?._id ?? null,
  };
}

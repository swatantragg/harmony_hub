// ── Suggestions while a search is typed ─────────────────────────────────────
// "raju sing" offers Raju Singh. "Raju Singh and " offers the names that are
// on files with Raju Singh — Sonu Nigam, the event they played, the song — with
// how many files have both. "Raju Singh or " offers other names of the same
// kind: other artists, for an artist.
//
// The names are the ones a search finds things by: the Artist, Song and Event
// directories (their tags, and the releases in the catalogue), and every other
// tag on a file or folder. A name nothing is tagged with or named for is not
// offered: picking it would find nothing.

import { db, allAssets } from '../db.js';
import { fileListed } from './listing.js';
import { levenshtein } from './vocabulary.js';
import { sectionResolver } from './tag-sections.js';
import { isPlaceholderTag } from './placeholder-tags.js';
import {
  DIRECTORY_KINDS, directoryNames, folderIndex, keyOf, phrasesIn, words, wordsWorthMatching,
} from './directory.js';
import { parseQuery } from './search-query.js';

const KIND_OF_DIRECTORY = { artists: 'artist', songs: 'song', events: 'event' };
/** When two kinds share a name, the one listed first wins. */
const KIND_RANK = { artist: 0, song: 1, event: 2, tag: 3 };

export const SUGGEST_LIMIT = 8;

// Operators as the search reads them (search-query.js): and + , & are "all of
// these", or | is "any of these". A word operator needs a space before it, so
// "android" is a word and "raju singh and" is about to name someone else.
const OPERATOR = /\s+(and|or)(?=\s|$)\s*|\s*([+,&|])\s*/gi;

/**
 * Splits a search being typed at its last operator: what is before it, the
 * operator, and the part still being typed. Operators inside quotes are words.
 *
 *   "raju singh and sonu"  →  before "raju singh", op and, partial "sonu"
 *   "raju singh | "        →  before "raju singh", op or,  partial ""
 *   "raju sing"            →  before "",           op null, partial "raju sing"
 */
export function lastClause(raw) {
  const text = String(raw ?? '');
  // Same length, quotes blanked: indices in one are indices in the other.
  const masked = text.replace(/"[^"]*"?/g, (m) => 'x'.repeat(m.length));
  let last = null;
  for (const m of masked.matchAll(OPERATOR)) {
    // "and" at the very start is a word somebody is typing, not an operator.
    if (m.index === 0 && m[1]) continue;
    last = m;
  }
  if (!last) return { before: '', op: null, prefix: '', partial: text.trim() };
  const end = last.index + last[0].length;
  const symbol = (last[1] ?? last[2]).toLowerCase();
  return {
    before: text.slice(0, last.index).trim(),
    op: symbol === 'or' || symbol === '|' ? 'or' : 'and',
    prefix: text.slice(0, end),
    partial: text.slice(end).trim(),
  };
}

/**
 * How well a name answers what is typed, 0 for not at all. Both in words()
 * form. A start beats a word start beats anywhere beats a near miss.
 */
export function matchScore(name, typed) {
  if (!typed) return 1;
  if (name === typed) return 100;
  if (name.startsWith(typed)) return 80;
  const nameWords = name.split(' ');
  const typedWords = typed.split(' ');
  let j = 0;
  for (const w of nameWords) if (j < typedWords.length && w.startsWith(typedWords[j])) j += 1;
  if (j === typedWords.length) return 60;
  if (name.includes(typed)) return 40;
  // A slip of a letter or two: "sonu nigm", "raju sigh".
  const letters = typed.replace(/ /g, '').length;
  if (letters >= 4) {
    const allowed = letters >= 8 ? 2 : 1;
    if (levenshtein(name.slice(0, typed.length), typed) <= allowed) return 20;
    if (nameWords.some((w) => w.length >= 4 && levenshtein(w.slice(0, typed.length), typed) <= allowed)) return 15;
  }
  return 0;
}

/**
 * For each name, how many of these files are about it: tagged with it, on its
 * release, in a folder tagged with it (at any depth), or with it in the file's
 * or a folder's name as whole words. The test directory.js applies, run once
 * over the files rather than once per name.
 */
function countAbout(rows, names, index) {
  const byPhrase = new Map();
  for (const entry of names.values()) {
    const phrase = words(entry.name);
    if (!wordsWorthMatching(phrase)) continue;
    const list = byPhrase.get(phrase);
    if (list) list.push(entry.key);
    else byPhrase.set(phrase, [entry.key]);
  }
  const counts = new Map();
  for (const row of rows) {
    const { asset } = row;
    const hits = new Set();
    for (const t of asset.tags ?? []) {
      const k = keyOf(t);
      if (names.has(k)) hits.add(k);
    }
    for (const n of [row.artist?.name, row.song?.title]) {
      const k = keyOf(n);
      if (k && names.has(k)) hits.add(k);
    }
    const home = index.of(asset.folderId ?? row.folder?._id);
    if (home) for (const k of home.tagKeys) if (names.has(k)) hits.add(k);
    if (byPhrase.size) {
      const runs = phrasesIn(asset.displayName);
      if (home) for (const n of home.names) phrasesIn(n, runs);
      for (const run of runs) for (const k of byPhrase.get(run) ?? []) hits.add(k);
    }
    for (const k of hits) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return counts;
}

// The names change when somebody tags something, not between keystrokes.
const TTL_MS = 20_000;
let cached = null;

const fingerprint = () => [
  db.tags.length, db.folders.length, db.unfiled.length, db.songs.length, db.artists.length,
  (db.tagSections ?? []).length,
].join('|');

/** Every name worth offering, with how many files are about it. */
function nameIndex() {
  const print = fingerprint();
  if (cached && cached.print === print && Date.now() - cached.at < TTL_MS) return cached;

  const resolve = sectionResolver();
  const names = new Map();
  const add = (name, kind, section) => {
    const text = String(name ?? '').trim();
    const key = keyOf(text);
    if (!key || isPlaceholderTag(text)) return;
    const there = names.get(key);
    if (there && KIND_RANK[there.kind] <= KIND_RANK[kind]) return;
    names.set(key, { key, name: there?.name ?? text, kind, section });
  };
  for (const [dir, spec] of Object.entries(DIRECTORY_KINDS)) {
    for (const entry of directoryNames(dir).values()) add(entry.name, KIND_OF_DIRECTORY[dir], spec.section);
  }
  const listed = allAssets().filter(({ asset }) => fileListed(asset));
  for (const { asset } of listed) for (const t of asset.tags ?? []) add(t, 'tag', resolve(t));
  for (const f of db.folders) if (!f.deletedAt) for (const t of f.tags ?? []) add(t, 'tag', resolve(t));

  const index = folderIndex();
  const counts = countAbout(listed, names, index);
  const list = [...names.values()]
    .map((n) => ({ ...n, words: words(n.name), fileCount: counts.get(n.key) ?? 0 }))
    .filter((n) => n.fileCount > 0 && n.words);

  cached = { print, at: Date.now(), list, names, index };
  return cached;
}

/** Drops the cached names — for tests, and after an import. */
export const forgetSuggestions = () => { cached = null; };

const publicName = (n, together = null) => ({
  name: n.name, kind: n.kind, section: n.section, fileCount: n.fileCount, together,
});

/**
 * Suggestions for a search as typed so far.
 *
 * `search(q)` runs a search and returns the matching rows; it is passed in so
 * this module does not import the search route.
 */
export function suggest(raw, { search, limit = SUGGEST_LIMIT } = {}) {
  const text = String(raw ?? '').slice(0, 200);
  const { before, op, partial } = lastClause(text);
  const typed = words(partial);
  const empty = {
    op, before, partial, with: [], suggestions: [],
  };
  if (!op && typed.replace(/ /g, '').length < 2) return empty;
  if (op && !before) return empty;

  const { list, names, index } = nameIndex();

  // The names already in the search are not offered again.
  const parsed = parseQuery(before);
  const used = new Set(parsed.groups.flat().map((c) => keyOf(c.text)));
  // The and-group the new name joins: "a or b and " joins b, not a.
  const group = parsed.groups.at(-1) ?? [];
  const withNames = group.map((c) => names.get(keyOf(c.text))?.name ?? c.text);

  const scored = (pool) => pool
    .filter((n) => !used.has(n.key))
    .map((n) => ({ n, score: matchScore(n.words, typed) }))
    .filter((s) => s.score > 0);

  const byKind = (a, b) => KIND_RANK[a.n.kind] - KIND_RANK[b.n.kind];

  if (op === 'and' && group.length) {
    // Files with everything before the operator, and what else is on them.
    const q = group.map((c) => (c.exact ? `"${c.text}"` : c.text)).join(' and ');
    const rows = search(q);
    const together = countAbout(rows, names, index);
    const pool = list.filter((n) => (together.get(n.key) ?? 0) > 0);
    const ranked = scored(pool).sort((a, b) =>
      (typed ? b.score - a.score : 0)
      || (together.get(b.n.key) ?? 0) - (together.get(a.n.key) ?? 0)
      || byKind(a, b)
      || a.n.name.localeCompare(b.n.name));
    return {
      ...empty,
      with: withNames,
      suggestions: ranked.slice(0, limit).map(({ n }) => publicName(n, together.get(n.key) ?? 0)),
    };
  }

  if (op === 'or') {
    // Another of the same kind: an artist or another artist.
    const lastKey = keyOf(group.at(-1)?.text ?? '');
    const kind = names.get(lastKey)?.kind ?? null;
    const section = names.get(lastKey)?.section ?? null;
    const sameKind = (n) => (kind === 'tag' ? n.section === section : n.kind === kind);
    const ranked = scored(list).sort((a, b) =>
      (typed ? b.score - a.score : 0)
      || (kind ? Number(sameKind(b.n)) - Number(sameKind(a.n)) : 0)
      || b.n.fileCount - a.n.fileCount
      || byKind(a, b)
      || a.n.name.localeCompare(b.n.name));
    return {
      ...empty,
      with: withNames,
      suggestions: ranked.slice(0, limit).map(({ n }) => publicName(n)),
    };
  }

  const ranked = scored(list).sort((a, b) =>
    b.score - a.score
    || b.n.fileCount - a.n.fileCount
    || byKind(a, b)
    || a.n.name.localeCompare(b.n.name));
  return { ...empty, suggestions: ranked.slice(0, limit).map(({ n }) => publicName(n)) };
}

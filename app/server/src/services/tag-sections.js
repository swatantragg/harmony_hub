import { db } from '../db.js';
import { CONTROLLED_TAGS, TAG_SECTIONS } from '../catalogue.js';
import { normalise } from './vocabulary.js';

// ── Tag sections ────────────────────────────────────────────────────────────
// A section is a heading tags are filed under: Mood / theme, Song, Artist,
// Event and the rest. The first five are built in; anybody tagging can add
// another, and it is there for everybody at once — it lives in the database,
// not in a list somebody has to redeploy.
//
// A tag's section is decided in one place, here, because four screens ask:
// the tag picker, Manage tags, Filters and the tags spreadsheet. In order:
//   1. a section somebody moved the tag into on Manage tags;
//   2. the built-in list it is on;
//   3. the section it was filed into when it was created;
//   4. Custom.

export const CUSTOM = 'Custom';
export const SECTION_NAME_MAX = 40;

/** Whether a section is one of the built-in ones, whatever its spelling. */
export const isBuiltInSection = (name) => {
  const key = normalise(name);
  return Boolean(key) && TAG_SECTIONS.some((s) => normalise(s) === key);
};

/**
 * The sections people have added, oldest first. One somebody added before it
 * became built in — "Genre", say, before the label's sheet listed it — is not
 * counted: it is a built-in section now, and cannot be deleted.
 */
export const addedSections = () =>
  (db.tagSections ?? []).filter((s) => !s.deletedAt && !isBuiltInSection(s.name)).map((s) => s.name);

/**
 * Every section, in the order they are shown: the built-in ones, the added
 * ones, any group a tag carries that is neither (an older export, a typo in
 * the database), and Custom last.
 */
export function allSections() {
  const out = [...TAG_SECTIONS];
  const keys = new Set(out.map(normalise));
  const add = (name) => {
    const text = typeof name === 'string' ? name.trim() : '';
    const key = normalise(text);
    if (!key || keys.has(key) || key === normalise(CUSTOM)) return;
    keys.add(key);
    out.push(text);
  };
  addedSections().forEach(add);
  for (const tag of db.tags) add(tag.group);
  return [...out, CUSTOM];
}

/** The section of that name, spelt the way it was created, or null. */
export function findSection(name) {
  const key = normalise(name);
  if (!key) return null;
  return allSections().find((s) => normalise(s) === key) ?? null;
}

/** Whether a tag was moved out of its built-in list on Manage tags. */
const moved = (tag) => Boolean(tag?.sectionMovedAt);

/**
 * name → section, built once for a request. Faster than asking per tag, and
 * every caller sees the same answer for the same name.
 */
export function sectionResolver() {
  const pinned = new Map();
  const filed = new Map();
  for (const tag of db.tags) {
    const key = normalise(tag.name);
    if (!key) continue;
    const group = typeof tag.group === 'string' && tag.group.trim() ? tag.group.trim() : CUSTOM;
    if (moved(tag)) { if (!pinned.has(key)) pinned.set(key, group); } else if (!filed.has(key)) filed.set(key, group);
  }
  const builtIn = new Map();
  for (const section of TAG_SECTIONS) {
    for (const name of CONTROLLED_TAGS[section]) {
      const key = normalise(name);
      if (key && !builtIn.has(key)) builtIn.set(key, section);
    }
  }
  return (name) => {
    const key = normalise(name);
    if (!key) return CUSTOM;
    return pinned.get(key) ?? builtIn.get(key) ?? filed.get(key) ?? CUSTOM;
  };
}

/** The section one tag is in. For many, build a sectionResolver once. */
export const sectionOf = (name) => sectionResolver()(name);

/**
 * The names a section lists: its built-in names that were not moved out, and
 * every tag moved or filed into it. Newest additions first, so a tag just
 * added is not hidden behind "Show all".
 */
export function sectionNames(section, resolve = sectionResolver()) {
  const out = [];
  const seen = new Set();
  const add = (name) => {
    const key = normalise(name);
    if (!key || seen.has(key) || resolve(name) !== section) return;
    seen.add(key);
    out.push(name);
  };
  const newestFirst = [...db.tags].sort((a, b) =>
    String(b.sectionMovedAt ?? b.createdAt ?? '').localeCompare(String(a.sectionMovedAt ?? a.createdAt ?? '')));
  for (const tag of newestFirst) add(tag.name);
  for (const name of CONTROLLED_TAGS[section] ?? []) add(name);
  return out;
}

/** Whether a name is on one of the built-in lists. */
export function isBuiltIn(name) {
  const key = normalise(name);
  return TAG_SECTIONS.some((s) => CONTROLLED_TAGS[s].some((n) => normalise(n) === key));
}
